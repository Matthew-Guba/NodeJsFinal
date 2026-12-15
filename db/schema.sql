PRAGMA foreign_keys = ON;

DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS stocks;
DROP TABLE IF EXISTS volume_discounts;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS dealers;

CREATE TABLE dealers (
  dealer_id    TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  city         TEXT NOT NULL,
  discount_pct REAL NOT NULL
);

CREATE TABLE volume_discounts (
  min_qty      INTEGER PRIMARY KEY,
  discount_pct REAL NOT NULL
);

CREATE TABLE products (
  matnr          TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  unit           TEXT NOT NULL,
  base_price_usd REAL NOT NULL,
  weight_kg      REAL NOT NULL,
  length_cm      REAL NOT NULL,
  width_cm       REAL NOT NULL,
  height_cm      REAL NOT NULL
);

CREATE TABLE stocks (
  matnr           TEXT NOT NULL REFERENCES products(matnr),
  plant           TEXT NOT NULL,
  city            TEXT NOT NULL,
  qty             INTEGER NOT NULL CHECK (qty >= 0),
  deliv_cost_usd  REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (matnr, plant)
);

CREATE TABLE orders (
  order_id           TEXT PRIMARY KEY,
  dealer_id          TEXT NOT NULL REFERENCES dealers(dealer_id),
  created_at         TEXT NOT NULL,
  currency           TEXT NOT NULL,
  rate               REAL NOT NULL,
  freight_byn        REAL NOT NULL,
  plant_delivery_byn REAL NOT NULL DEFAULT 0,
  total_byn          REAL NOT NULL
);

CREATE TABLE order_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   TEXT NOT NULL REFERENCES orders(order_id),
  matnr      TEXT NOT NULL REFERENCES products(matnr),
  plant      TEXT NOT NULL,
  qty        INTEGER NOT NULL,
  price_byn  REAL NOT NULL
);