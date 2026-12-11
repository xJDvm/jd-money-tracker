-- Fase 2/3: planificación (gastos fijos, metas, % objetivo) y ajustes.

-- Gastos fijos: recordatorios mensuales ("Claude $20 el día 24").
CREATE TABLE fixed_items (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  amount_minor  INTEGER NOT NULL,
  currency      TEXT NOT NULL DEFAULT 'USD',
  account_id    TEXT REFERENCES accounts(id),
  category_id   TEXT REFERENCES categories(id),
  day           INTEGER,                          -- día del mes (opcional)
  active        INTEGER NOT NULL DEFAULT 1,
  notes         TEXT,
  sort          INTEGER NOT NULL DEFAULT 0
);

-- Marca "pagado" de un fijo en un mes; enlaza con el movimiento creado.
CREATE TABLE fixed_payments (
  fixed_id     TEXT NOT NULL REFERENCES fixed_items(id),
  month        TEXT NOT NULL,                     -- YYYY-MM
  movement_id  TEXT REFERENCES movements(id),
  PRIMARY KEY (fixed_id, month)
);

-- Metas / fondos (regalos de diciembre, viaje, fondo de emergencia...).
CREATE TABLE goals (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  target_minor  INTEGER NOT NULL,
  deadline      TEXT,                             -- YYYY-MM-DD opcional
  emoji         TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE TABLE goal_contributions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id       TEXT NOT NULL REFERENCES goals(id),
  amount_minor  INTEGER NOT NULL,                 -- negativo = retiro
  date          TEXT NOT NULL,
  note          TEXT
);

-- Ajustes simples clave/valor (JSON): % objetivo por grupo, etc.
CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

INSERT INTO settings (key, value) VALUES
  ('plan_targets', '{"necesidad":50,"deseo":30,"ahorro_inversion":20}');
