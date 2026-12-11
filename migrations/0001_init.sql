-- Money Tracker: esquema base (fase 0).
-- Montos en enteros de centavos (amount_minor) para evitar errores de redondeo.

-- Cuentas = "bolsillos" donde está el dinero, cada uno con su moneda.
CREATE TABLE accounts (
  id         TEXT PRIMARY KEY,               -- slug: efectivo, standby, bitget...
  name       TEXT NOT NULL,
  currency   TEXT NOT NULL,                  -- USD | USDT | EUR | VES
  kind       TEXT NOT NULL,                  -- efectivo | exchange | banco | por_cobrar
  active     INTEGER NOT NULL DEFAULT 1,
  aliases    TEXT NOT NULL DEFAULT '[]',     -- JSON: palabras con que lo nombras al dictar
  sort       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE categories (
  id      TEXT PRIMARY KEY,
  name    TEXT NOT NULL,
  kind    TEXT NOT NULL,                     -- gasto | ingreso
  grp     TEXT,                              -- necesidad | deseo | ahorro_inversion (fase 3)
  active  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE people (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  aliases  TEXT NOT NULL DEFAULT '[]'
);

-- Un movimiento = un hecho económico. Sus "patas" (legs) dicen qué cuentas tocó.
--   gasto / ingreso:          1 pata
--   transferencia / cambio:   2 patas (+ comisión/pérdida como ajuste aparte)
CREATE TABLE movements (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN
                  ('gasto','ingreso','transferencia','cambio_p2p','ajuste','saldo_inicial','prestamo')),
  description   TEXT NOT NULL,
  category_id   TEXT REFERENCES categories(id),
  person_id     TEXT REFERENCES people(id),
  occurred_at   TEXT NOT NULL,               -- cuándo pasó (fecha o fecha+hora ISO)
  created_at    TEXT NOT NULL,               -- cuándo se registró
  source        TEXT NOT NULL,               -- atajo | mcp | web | notion
  raw_text      TEXT,                        -- lo que dictaste/escribiste tal cual
  status        TEXT NOT NULL DEFAULT 'confirmado' CHECK (status IN ('confirmado','por_revisar')),
  review_reason TEXT,
  excluded      INTEGER NOT NULL DEFAULT 0,  -- 1 = no cuenta en reportes de gasto/ingreso
  archived      INTEGER NOT NULL DEFAULT 0,  -- 1 = histórico, oculto en listas
  notes         TEXT,
  external_id   TEXT UNIQUE,                 -- url de Notion al importar
  voided_at     TEXT                         -- deshecho (no se borra, se anula)
);

CREATE TABLE legs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  movement_id       TEXT NOT NULL REFERENCES movements(id),
  account_id        TEXT NOT NULL REFERENCES accounts(id),
  amount_minor      INTEGER NOT NULL,        -- en moneda de la cuenta, negativo = sale
  currency          TEXT NOT NULL,
  amount_usd_minor  INTEGER,                 -- equivalente USD en el momento (NULL = falta tasa)
  rate              REAL                     -- USD por 1 unidad de la moneda
);

CREATE INDEX idx_movements_occurred ON movements(occurred_at);
CREATE INDEX idx_movements_status   ON movements(status) WHERE voided_at IS NULL;
CREATE INDEX idx_legs_movement      ON legs(movement_id);
CREATE INDEX idx_legs_account       ON legs(account_id);

-- (Sin datos semilla: crea tus cuentas en Ajustes o carga seed/demo.sql con `npm run db:seed:local`.)
