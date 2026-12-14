-- Suscripciones: servicios que se renuevan solos (mensual o anual).
-- next_date es una fecha de referencia de la renovación; la API calcula la próxima desde ahí.
CREATE TABLE subscriptions (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  amount_minor  INTEGER NOT NULL DEFAULT 0,       -- 0 = monto aún sin definir
  currency      TEXT NOT NULL DEFAULT 'USD',
  cycle         TEXT NOT NULL DEFAULT 'monthly' CHECK (cycle IN ('monthly', 'yearly')),
  next_date     TEXT NOT NULL,                    -- YYYY-MM-DD
  account_id    TEXT REFERENCES accounts(id),
  notes         TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);
