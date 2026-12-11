-- Índices para consultas frecuentes. Aditiva: solo CREATE INDEX IF NOT EXISTS (no toca datos).

-- /api/meta cuenta usos por categoría y persona (antes: índice automático temporal en cada consulta).
CREATE INDEX IF NOT EXISTS idx_movements_category ON movements(category_id) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_movements_person   ON movements(person_id)   WHERE voided_at IS NULL;

-- Saldos: suma por cuenta leyendo solo el índice (cubre account_id, movement_id y montos).
CREATE INDEX IF NOT EXISTS idx_legs_account_cover ON legs(account_id, movement_id, amount_minor, amount_usd_minor);

-- Plan: aportes de cada meta (antes: recorrido completo por meta).
CREATE INDEX IF NOT EXISTS idx_goal_contributions_goal ON goal_contributions(goal_id);

-- Pagos de gastos fijos por movimiento (anular/restaurar).
CREATE INDEX IF NOT EXISTS idx_fixed_payments_movement ON fixed_payments(movement_id);

-- Limpieza de retos de passkey vencidos.
CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires ON auth_challenges(expires_at);
