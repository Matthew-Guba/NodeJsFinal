import express from 'express';
import Database from 'better-sqlite3';

const PORT = process.env.PORT || 4000;
const SAP_USER = process.env.SAP_USER || 'sap';
const SAP_PASSWORD = process.env.SAP_PASSWORD || 'sap123';
const BASE = '/sap/bc/z_dealer_api';

const db = new Database('data/sap.db');
db.pragma('foreign_keys = ON');

// Единое округление (round half up). Такую же функцию положите в frontend/js/pricing.js
const round2 = (n) => Number(Math.round(Number(Number(n).toFixed(8) + 'e2')) + 'e-2');

class ApiError extends Error {
  constructor(http, code, message) {
    super(message);
    this.http = http;
    this.code = code;
  }
}

const app = express();
app.use(express.json());

// --- Basic Auth ---
app.use(BASE, (req, res, next) => {
  const h = req.headers.authorization || '';
  const [scheme, encoded] = h.split(' ');
  if (scheme === 'Basic' && encoded) {
    const [user, ...rest] = Buffer.from(encoded, 'base64').toString().split(':');
    if (user === SAP_USER && rest.join(':') === SAP_PASSWORD) return next();
  }
  throw new ApiError(401, 'UNAUTHORIZED', 'Неверные учетные данные SAP');
});

const router = express.Router();

// --- GET /catalog?dealer_id=... ---
router.get('/catalog', (req, res) => {
  const dealerId = req.query.dealer_id;
  if (!dealerId) throw new ApiError(400, 'VALIDATION_ERROR', 'Не указан dealer_id');

  const d = db.prepare('SELECT * FROM dealers WHERE dealer_id = ?').get(dealerId);
  if (!d) throw new ApiError(404, 'NOT_FOUND', `Дилер ${dealerId} не найден`);

  const volumeDiscounts = db
    .prepare('SELECT min_qty AS minQty, discount_pct AS discountPct FROM volume_discounts ORDER BY min_qty')
    .all();

  const stocksStmt = db.prepare(
    'SELECT plant, city, qty, deliv_cost_usd AS deliveryCostUsd FROM stocks WHERE matnr = ? ORDER BY plant'
  );
  const products = db.prepare('SELECT * FROM products').all().map((p) => ({
    matnr: p.matnr,
    name: p.name,
    unit: p.unit,
    basePriceUsd: p.base_price_usd,
    weightKg: p.weight_kg,
    dimensionsCm: { length: p.length_cm, width: p.width_cm, height: p.height_cm },
    stocks: stocksStmt.all(p.matnr),
  }));

  res.json({
    status: 'OK',
    dealer: { dealerId: d.dealer_id, name: d.name, city: d.city, baseDiscountPct: d.discount_pct },
    volumeDiscounts,
    products,
  });
});

// --- POST /orders ---
const createOrder = db.transaction((body) => {
  const { dealerId, currency, exchangeRate, logistics, items, grandTotalByn } = body || {};
  if (!dealerId || !exchangeRate || !Array.isArray(items) || items.length === 0 || grandTotalByn == null) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Некорректное тело запроса');
  }

  const dealer = db.prepare('SELECT * FROM dealers WHERE dealer_id = ?').get(dealerId);
  if (!dealer) throw new ApiError(404, 'NOT_FOUND', `Дилер ${dealerId} не найден`);

  // 1. Проверка и списание остатков
  const stockStmt = db.prepare('SELECT qty, deliv_cost_usd FROM stocks WHERE matnr = ? AND plant = ?');
  const takeStmt = db.prepare('UPDATE stocks SET qty = qty - ? WHERE matnr = ? AND plant = ? AND qty >= ?');
  const qtyByMatnr = {};
  let plantDeliveryUsd = 0;

  for (const it of items) {
    if (!it.matnr || !it.plant || !(it.qty > 0)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Некорректная позиция заказа');
    }
    const s = stockStmt.get(it.matnr, it.plant);
    if (!s) throw new ApiError(404, 'NOT_FOUND', `Нет остатка ${it.matnr} на складе ${it.plant}`);
    const r = takeStmt.run(it.qty, it.matnr, it.plant, it.qty);
    if (r.changes === 0) {
      throw new ApiError(
        409,
        'INSUFFICIENT_STOCK',
        `Недостаточно товара ${it.matnr} на складе ${it.plant} (доступно: ${s.qty})`
      );
    }
    qtyByMatnr[it.matnr] = (qtyByMatnr[it.matnr] || 0) + it.qty;
    plantDeliveryUsd += s.deliv_cost_usd * it.qty;
  }

  // 2. Пересчет суммы по формулам из CONTRACT.md (раздел 4)
  const tiers = db.prepare('SELECT min_qty, discount_pct FROM volume_discounts ORDER BY min_qty').all();
  let linesTotal = 0;
  const unitPrice = {};
  for (const [matnr, totalQty] of Object.entries(qtyByMatnr)) {
    const p = db.prepare('SELECT base_price_usd FROM products WHERE matnr = ?').get(matnr);
    if (!p) throw new ApiError(404, 'NOT_FOUND', `Товар ${matnr} не найден`);
    const vol = tiers.filter((t) => t.min_qty <= totalQty).pop()?.discount_pct ?? 0;
    const priceUsd = p.base_price_usd * (1 - dealer.discount_pct / 100) * (1 - vol / 100);
    unitPrice[matnr] = round2(priceUsd * exchangeRate);
  }
  for (const it of items) linesTotal += round2(unitPrice[it.matnr] * it.qty);

  const freightUsd = (logistics?.trucks || []).reduce((s, t) => s + t.freightCostUsd * t.count, 0);
  const freightByn = round2(freightUsd * exchangeRate);
  const plantDeliveryByn = round2(plantDeliveryUsd * exchangeRate);
  const expectedTotal = round2(linesTotal + plantDeliveryByn + freightByn);

  if (Math.abs(expectedTotal - grandTotalByn) > 0.01) {
    throw new ApiError(
      409,
      'TOTAL_MISMATCH',
      `Контрольная сумма не совпала: получено ${grandTotalByn}, расчет SAP ${expectedTotal}`
    );
  }

  // 3. Номер документа и сохранение заказа
  const last = db.prepare('SELECT MAX(CAST(order_id AS INTEGER)) AS n FROM orders').get().n;
  const orderId = String((last ?? 4500000183) + 1);
  const createdAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  db.prepare(
    `INSERT INTO orders (order_id, dealer_id, created_at, currency, rate, freight_byn, plant_delivery_byn, total_byn)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(orderId, dealerId, createdAt, currency || 'BYN', exchangeRate, freightByn, plantDeliveryByn, expectedTotal);

  const itemStmt = db.prepare(
    'INSERT INTO order_items (order_id, matnr, plant, qty, price_byn) VALUES (?, ?, ?, ?, ?)'
  );
  for (const it of items) itemStmt.run(orderId, it.matnr, it.plant, it.qty, unitPrice[it.matnr]);

  return { orderId, createdAt, expectedTotal };
});

router.post('/orders', (req, res) => {
  const r = createOrder(req.body);
  res.status(201).json({
    status: 'CREATED',
    sapOrderNumber: r.orderId,
    createdAt: r.createdAt,
    verifiedTotalByn: r.expectedTotal,
    message: 'Заказ успешно проведен, остатки зарезервированы',
  });
});

app.use(BASE, router);

// --- Обработка ошибок в формате контракта ---
app.use((err, req, res, next) => {
  if (err instanceof ApiError) {
    return res.status(err.http).json({ status: 'ERROR', code: err.code, message: err.message });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Невалидный JSON' });
  }
  console.error(err);
  res.status(500).json({ status: 'ERROR', code: 'INTERNAL_ERROR', message: 'Внутренняя ошибка SAP Mock' });
});

app.listen(PORT, () => console.log(`SAP Mock запущен: http://localhost:${PORT}${BASE}`));