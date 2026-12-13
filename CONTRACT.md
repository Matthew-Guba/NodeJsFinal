# CONTRACT.md — B2B-портал дилеров

Версия: 1.0 · Статус: утверждён Матвеем и Владиславом
Правило: любое изменение контракта делается отдельным коммитом в этот файл и подтверждается обоими разработчиками.

## 0. Архитектура и порты

```
Vanilla JS Frontend  ──REST/JSON + JWT──▶  Main Backend :3000  ──REST/JSON + Basic Auth──▶  SAP Mock :4000
```

| Сервис | Владелец | Базовый URL |
| --- | --- | --- |
| Frontend (статика) | Матвей | `http://localhost:5500` (Live Server) / `npx serve` |
| Main Backend | Владислав | `http://localhost:3000/api` |
| SAP Mock | Матвей | `http://localhost:4000/sap/bc/z_dealer_api` |

Swagger UI: `http://localhost:3000/api-docs` (Владислав).

## 1. Общие соглашения

- Формат: JSON, UTF-8, заголовок `Content-Type: application/json`.
- Имена полей: `camelCase`. Идентификаторы SAP остаются как есть: `matnr`, `plant`.
- Даты: ISO 8601 в UTC, например `2026-12-07T14:22:10Z`.
- Деньги: числа (не строки), в USD или BYN, как указано в имени поля (`...Usd`, `...Byn`).
- Округление: до 2 знаков, «половина вверх» (round half up). Курс НБ РБ хранится с 4 знаками.
- CORS: Main Backend разрешает origin фронтенда (`http://localhost:5500` и `http://localhost:3000`).
- CORS на SAP Mock не нужен (его вызывает только Main Backend).

### 1.1. Формат ошибки (везде одинаковый)

```json
{
  "status": "ERROR",
  "code": "INSUFFICIENT_STOCK",
  "message": "Недостаточно товара MAT-10045 на складе MIN1 (доступно: 40)"
}
```

### 1.2. Коды ошибок

| HTTP | code | Когда |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Неверное тело запроса / параметры |
| 401 | `UNAUTHORIZED` | Нет или неверный JWT / Basic Auth |
| 403 | `FORBIDDEN` | `dealerId` в запросе не совпадает с дилером из токена |
| 404 | `NOT_FOUND` | Дилер или товар не найден |
| 409 | `INSUFFICIENT_STOCK` | Не хватает остатков на складе |
| 409 | `TOTAL_MISMATCH` | Контрольная сумма SAP не совпала с суммой фронтенда |
| 502 | `SAP_UNAVAILABLE` | Main Backend не смог достучаться до SAP Mock |
| 500 | `INTERNAL_ERROR` | Прочее |

## 2. SAP Mock (:4000) — внутренний контур

Базовый URL: `http://localhost:4000/sap/bc/z_dealer_api`
Авторизация: `Authorization: Basic base64(user:password)`, технический пользователь (`SAP_USER` / `SAP_PASSWORD` из `.env`).

### 2.1. GET /catalog?dealer_id=DLR-1001

Возвращает профиль дилера, шкалу скидок за объём, товары с остатками по складам.

Ответ 200:

```json
{
  "status": "OK",
  "dealer": {
    "dealerId": "DLR-1001",
    "name": "ООО СтройКомплект",
    "city": "Минск",
    "baseDiscountPct": 7.5
  },
  "volumeDiscounts": [
    { "minQty": 10, "discountPct": 3.0 },
    { "minQty": 50, "discountPct": 7.0 },
    { "minQty": 100, "discountPct": 12.0 }
  ],
  "products": [
    {
      "matnr": "MAT-10045",
      "name": "Кабель силовой ВВГнг(А)-LS 3х2.5 (бухта 100м)",
      "unit": "БУХ",
      "basePriceUsd": 68.50,
      "weightKg": 11.4,
      "dimensionsCm": { "length": 45, "width": 45, "height": 18 },
      "stocks": [
        { "plant": "MIN1", "city": "Минск",  "qty": 45,  "deliveryCostUsd": 0 },
        { "plant": "BRS1", "city": "Брест",  "qty": 120, "deliveryCostUsd": 1.20 },
        { "plant": "GOM1", "city": "Гомель", "qty": 80,  "deliveryCostUsd": 1.10 }
      ]
    }
  ]
}
```

Ошибки: 401 `UNAUTHORIZED`, 404 `NOT_FOUND` (нет такого дилера), 400 `VALIDATION_ERROR` (нет `dealer_id`).

Примечания:
- `deliveryCostUsd` — доплата **за одну единицу товара** с этого склада (склад в городе дилера = 0).
- `volumeDiscounts` отсортирован по `minQty` по возрастанию.

### 2.2. POST /orders

Проверяет остатки, пересчитывает сумму, списывает остатки, создаёт заказ. Всё в одной транзакции.

Запрос:

```json
{
  "dealerId": "DLR-1001",
  "currency": "BYN",
  "exchangeRate": 3.2450,
  "logistics": {
    "trucks": [
      { "type": "GAZELLE_1_5T", "count": 1, "freightCostUsd": 45.00 }
    ],
    "totalFreightByn": 146.03,
    "plantDeliveryByn": 0.00
  },
  "items": [
    {
      "matnr": "MAT-10045",
      "plant": "MIN1",
      "qty": 45,
      "unitPriceByn": 199.44,
      "lineTotalByn": 8974.80
    }
  ],
  "grandTotalByn": 9120.83
}
```

Ответ 201:

```json
{
  "status": "CREATED",
  "sapOrderNumber": "4500000184",
  "createdAt": "2026-12-07T14:22:10Z",
  "verifiedTotalByn": 9120.83,
  "message": "Заказ успешно проведен, остатки зарезервированы"
}
```

Ошибка 409 (нехватка остатков):

```json
{
  "status": "ERROR",
  "code": "INSUFFICIENT_STOCK",
  "message": "Недостаточно товара MAT-10045 на складе MIN1 (доступно: 40)"
}
```

Ошибка 409 (сумма не сошлась):

```json
{
  "status": "ERROR",
  "code": "TOTAL_MISMATCH",
  "message": "Контрольная сумма не совпала: получено 9120.83, расчет SAP 9125.10"
}
```

Правила проверки на стороне SAP Mock:
1. Для каждой позиции остаток `stocks.qty >= qty`, иначе 409 `INSUFFICIENT_STOCK`; транзакция откатывается целиком.
2. Скидка за объём считается по **суммарному количеству товара (`matnr`) во всём заказе** (по всем складам), а не по отдельной строке.
3. SAP пересчитывает `unitPriceByn` и `grandTotalByn` по формулам из раздела 4. Допуск расхождения: ±0.01 BYN на сумму, иначе 409 `TOTAL_MISMATCH`.
4. `grandTotalByn = Σ lineTotalByn + plantDeliveryByn + totalFreightByn`.
5. Номер документа: 10 цифр, начинается с `45`, растёт на 1 с каждым заказом.

## 3. Main Backend (:3000) — клиентский контур

Базовый URL: `http://localhost:3000/api`
Авторизация: `Authorization: Bearer <JWT>` (кроме `/auth/login`).
JWT содержит `dealerId`; время жизни 8 часов.

### 3.1. POST /api/auth/login

Запрос:

```json
{ "login": "dealer1", "password": "secret" }
```

Ответ 200:

```json
{ "token": "eyJhbGciOi...", "dealerId": "DLR-1001" }
```

Ошибки: 400 `VALIDATION_ERROR`, 401 `UNAUTHORIZED` (неверный логин или пароль).

### 3.2. GET /api/bootstrap

Единый запрос при загрузке страницы. `dealerId` берётся из JWT.

Ответ 200:

```json
{
  "dealer": {
    "dealerId": "DLR-1001",
    "name": "ООО СтройКомплект",
    "city": "Минск",
    "baseDiscountPct": 7.5
  },
  "volumeDiscounts": [
    { "minQty": 10, "discountPct": 3.0 },
    { "minQty": 50, "discountPct": 7.0 },
    { "minQty": 100, "discountPct": 12.0 }
  ],
  "products": [ /* массив products из пункта 2.1 без изменений */ ],
  "rates": {
    "USD": 3.2450,
    "EUR": 3.4120,
    "RUB": 0.0350,
    "RUB_scale": 100,
    "date": "2026-12-07",
    "source": "nbrb"
  }
}
```

Примечания:
- `rates.USD` и `rates.EUR` — BYN за 1 единицу валюты; для RUB в НБ РБ курс даётся за 100 единиц (`RUB_scale`), Владислав приводит его к цене за 1 RUB; значение выше — пример.
- Если НБ РБ недоступен, отдаётся последний сохранённый курс и добавляется поле `"source": "cache"`.

Ошибки: 401, 502 `SAP_UNAVAILABLE`.

### 3.3. POST /api/orders

Принимает корзину, рассчитанную на фронтенде (маршрутизация складов и Bin Packing). Тело — **ровно то же**, что в п. 2.2, без `dealerId` (он берётся из JWT). Main Backend подставляет `dealerId`, пересылает запрос в SAP Mock, пишет лог и возвращает ответ SAP как есть.

Запрос:

```json
{
  "currency": "BYN",
  "exchangeRate": 3.2450,
  "logistics": {
    "trucks": [ { "type": "GAZELLE_1_5T", "count": 1, "freightCostUsd": 45.00 } ],
    "totalFreightByn": 146.03,
    "plantDeliveryByn": 0.00
  },
  "items": [
    { "matnr": "MAT-10045", "plant": "MIN1", "qty": 45, "unitPriceByn": 199.44, "lineTotalByn": 8974.80 }
  ],
  "grandTotalByn": 9120.83
}
```

Ответ 201: тело ответа SAP (п. 2.2).
Ошибки: 400, 401, 409 (`INSUFFICIENT_STOCK` / `TOTAL_MISMATCH` из SAP пробрасываются без изменений), 502.

### 3.4. GET /api/logs

Последние 50 записей обмена Main Backend ↔ SAP Mock, новые первыми.

Ответ 200:

```json
[
  {
    "id": 17,
    "timestamp": "2026-12-07T14:22:10Z",
    "direction": "OUT",
    "method": "POST",
    "url": "http://localhost:4000/sap/bc/z_dealer_api/orders",
    "statusCode": 201,
    "durationMs": 84,
    "requestPayload": { },
    "responsePayload": { }
  }
]
```

- `direction`: `OUT` (запрос к SAP) или `IN` (ответ SAP). Для простоты MVP одна запись = пара запрос/ответ, `direction` = `OUT`.
- В `requestPayload` заголовок `Authorization` не сохраняется.

## 4. Формулы расчёта (единые для фронтенда и SAP Mock)

```
volumeDiscountPct = discountPct записи volumeDiscounts с наибольшим minQty <= totalQty(matnr);
                    если ни одна не подходит — 0
priceUsd          = basePriceUsd × (1 − baseDiscountPct/100) × (1 − volumeDiscountPct/100)
unitPriceByn      = round2(priceUsd × exchangeRate)          // priceUsd НЕ округляется
lineTotalByn      = round2(unitPriceByn × qty)
plantDeliveryByn  = round2( Σ (deliveryCostUsd склада × qty) × exchangeRate )
totalFreightByn   = round2( Σ (freightCostUsd × count) × exchangeRate )
grandTotalByn     = Σ lineTotalByn + plantDeliveryByn + totalFreightByn
```

Скидки перемножаются, а не складываются. Округляется только то, что указано выше.

## 5. Справочники

### 5.1. Склады

| plant | Город |
| --- | --- |
| MIN1 | Минск |
| BRS1 | Брест |
| GOM1 | Гомель |

### 5.2. Транспорт (используется фронтендом в Bin Packing)

| type | Грузоподъёмность | Объём | Фрахт | Коэффициент укладки |
| --- | --- | --- | --- | --- |
| `GAZELLE_1_5T` | 1 500 кг | 9 м³ | $45 | 0.85 |
| `TRUCK_20T` | 20 000 кг | 82 м³ | $180 | 0.85 |

Эффективная вместимость = лимит × 0.85. Алгоритм: First Fit Decreasing.

## 6. Тестовые данные и контрольные примеры

### 6.1. Сид для SAP Mock

- Дилер: `DLR-1001`, ООО СтройКомплект, Минск, `baseDiscountPct = 7.5`.
- Товар: `MAT-10045`, 68.50 USD, 11.4 кг, 45×45×18 см.
- Остатки: MIN1 = 45, BRS1 = 120, GOM1 = 80.
- Тестовый дилер в портале: login `dealer1`, dealerId `DLR-1001`.
- Курс для тестов: USD = 3.2450.

### 6.2. Контрольные расчёты (для сверки фронтенда и SAP)

| Сценарий | Результат |
| --- | --- |
| 45 шт. (скидка за объём 3%) | `unitPriceByn = 199.44`, `lineTotalByn = 8974.80` |
| 60 шт. (скидка за объём 7%) | `unitPriceByn = 191.22` |
| Фрахт: 1 Газель ($45) | `totalFreightByn = 146.03` |
| 45 шт. MIN1 + 1 Газель | `grandTotalByn = 9120.83` |
| Вес 60 шт. | 684 кг → 1 Газель |
| 60 шт. по складам | 45 шт. MIN1 ($0) + 15 шт. BRS1 (15 × $1.20 = $18 → `plantDeliveryByn = 58.41`) |

Оба сервиса обязаны давать такие значения на этих входных данных.

## 7. Порядок работы

1. Контракт меняется только PR-ом в `CONTRACT.md`, оба подтверждают.
2. До готовности :4000 Владислав использует заглушку с JSON из п. 2.1; до готовности :3000 Матвей использует заглушки по п. 3.
3. Переключение на боевые адреса: `SAP_BASE_URL`, `SAP_USER`, `SAP_PASSWORD` в `.env` Main Backend.
