// Единое округление (round half up), как в SAP Mock
export const round2 = (n) => Number(Math.round(Number(Number(n).toFixed(8) + 'e2')) + 'e-2');

// Скидка за объём: запись с наибольшим minQty <= общего количества товара в заказе
export function getVolumeDiscountPct(totalQty, tiers) {
  const sorted = [...tiers].sort((a, b) => a.minQty - b.minQty);
  let pct = 0;
  for (const t of sorted) if (t.minQty <= totalQty) pct = t.discountPct;
  return pct;
}

// priceUsd НЕ округляется, округляется только результат в BYN
export function calcUnitPriceByn(basePriceUsd, baseDiscountPct, volumeDiscountPct, rate) {
  const priceUsd = basePriceUsd * (1 - baseDiscountPct / 100) * (1 - volumeDiscountPct / 100);
  return round2(priceUsd * rate);
}

export function calcLineTotalByn(unitPriceByn, qty) {
  return round2(unitPriceByn * qty);
}

// lines: [{ qty, deliveryCostUsd }]
export function calcPlantDeliveryByn(lines, rate) {
  const usd = lines.reduce((s, l) => s + l.deliveryCostUsd * l.qty, 0);
  return round2(usd * rate);
}

// trucks: [{ count, freightCostUsd }]
export function calcFreightByn(trucks, rate) {
  const usd = trucks.reduce((s, t) => s + t.freightCostUsd * t.count, 0);
  return round2(usd * rate);
}

export function calcGrandTotalByn(linesTotalByn, plantDeliveryByn, freightByn) {
  return round2(linesTotalByn + plantDeliveryByn + freightByn);
}