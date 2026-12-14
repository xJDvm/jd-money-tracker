-- Gastos fijos con calendario propio (absorben las suscripciones) y recordatorios push.

-- Próximo cobro confirmado, ciclo y si se avisa. next_date manda sobre `day` cuando existe.
ALTER TABLE fixed_items ADD COLUMN cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (cycle IN ('monthly', 'yearly'));
ALTER TABLE fixed_items ADD COLUMN next_date TEXT;                 -- YYYY-MM-DD: siguiente cobro pendiente
ALTER TABLE fixed_items ADD COLUMN remind INTEGER NOT NULL DEFAULT 1;

-- Al pagar se guarda el próximo cobro anterior para poder deshacerlo sin perderlo.
ALTER TABLE fixed_payments ADD COLUMN paid_on TEXT;
ALTER TABLE fixed_payments ADD COLUMN prev_next_date TEXT;
ALTER TABLE fixed_payments ADD COLUMN next_set TEXT;     -- próximo cobro que dejó este pago (null si no lo cambió)

-- Las suscripciones pasan a ser gastos fijos (monto 0 = "sin monto": se pide al pagar).
-- La tabla subscriptions se conserva como respaldo, pero la app ya no la usa.
INSERT INTO fixed_items (id, name, amount_minor, currency, account_id, category_id, day, active, notes, sort, cycle, next_date, remind)
SELECT s.id, s.name, s.amount_minor, s.currency, s.account_id, NULL, CAST(substr(s.next_date, 9, 2) AS INTEGER), s.active, s.notes, 50,
       s.cycle, s.next_date, 1
FROM subscriptions s
WHERE true
ON CONFLICT(id) DO NOTHING;

-- Dispositivos suscritos a notificaciones (Web Push).
CREATE TABLE push_subscriptions (
  endpoint    TEXT PRIMARY KEY,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

-- Avisos ya enviados (uno por fijo, fecha de cobro y tipo), para no repetirlos.
CREATE TABLE reminder_log (
  fixed_id  TEXT NOT NULL,
  due_date  TEXT NOT NULL,
  kind      TEXT NOT NULL,      -- 'before' (día anterior) | 'due' (el mismo día)
  sent_at   TEXT NOT NULL,
  PRIMARY KEY (fixed_id, due_date, kind)
);
