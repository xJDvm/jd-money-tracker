-- Cuentas de prueba (los tests de integración asumen estos ids). Se cargan tras las migraciones.
INSERT OR IGNORE INTO accounts (id, name, currency, kind, active, aliases, sort) VALUES
  ('standby',  'StandBy',  'USDT', 'exchange',   1, '["standby","stand by","sb","binance"]', 1),
  ('efectivo', 'EFECTIVO', 'USD',  'efectivo',   1, '["efectivo","cash","ef","fisico","físico"]', 2),
  ('bitget',   'Bitget',   'USDT', 'exchange',   1, '["bitget","bg"]', 3),
  ('euros',    'Euros',    'EUR',  'efectivo',   1, '["euros","eur","€"]', 4),
  ('spot',     'SPOT',     'USDT', 'exchange',   0, '["spot"]', 5),
  ('funding',  'FUNDING',  'USD',  'por_cobrar', 0, '["funding"]', 6);
