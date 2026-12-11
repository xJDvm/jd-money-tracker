-- Datos de ejemplo para estrenar la app (opcional): npm run db:seed:local
-- Cuentas, categorías y personas genéricas; edítalas desde Ajustes o cambia este archivo a tu gusto.
-- Es re-ejecutable: no duplica lo que ya existe.

INSERT OR IGNORE INTO accounts (id, name, currency, kind, active, aliases, sort) VALUES
  ('efectivo', 'Efectivo', 'USD',  'efectivo', 1, '["efectivo","cash","ef"]', 1),
  ('banco',    'Banco',    'USD',  'banco',    1, '["banco","tarjeta"]', 2),
  ('cripto',   'Cripto',   'USDT', 'exchange', 1, '["cripto","usdt","binance"]', 3),
  ('euros',    'Euros',    'EUR',  'efectivo', 1, '["euros","eur","€"]', 4);

INSERT OR IGNORE INTO categories (id, name, kind, grp, active) VALUES
  ('g-comida',      'Comida',          'gasto',   'necesidad',        1),
  ('g-transporte',  'Transporte',      'gasto',   'necesidad',        1),
  ('g-servicios',   'Servicios',       'gasto',   'necesidad',        1),
  ('g-salud',       'Salud',           'gasto',   'necesidad',        1),
  ('g-ocio',        'Ocio',            'gasto',   'deseo',            1),
  ('g-compras',     'Compras',         'gasto',   'deseo',            1),
  ('g-inversion',   'Inversión',       'gasto',   'ahorro_inversion', 1),
  ('i-salario',     'Salario',         'ingreso', NULL,               1),
  ('i-freelance',   'Freelance',       'ingreso', NULL,               1);

INSERT OR IGNORE INTO people (id, name, aliases) VALUES
  ('ana',  'Ana',  '["ana"]'),
  ('beto', 'Beto', '["beto","alberto"]');
