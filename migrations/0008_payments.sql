-- Pagos móviles: lista propia de contactos y órdenes que aprueba el dueño y ejecuta el equipo del banco.

CREATE TABLE pay_contacts (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  aliases     TEXT NOT NULL DEFAULT '[]',
  bank_code   TEXT NOT NULL,               -- 0105
  id_number   TEXT NOT NULL,               -- V12345678
  phone       TEXT NOT NULL,               -- 04141234567
  created_at  TEXT NOT NULL
);

CREATE TABLE pay_orders (
  id            TEXT PRIMARY KEY,
  query         TEXT NOT NULL,             -- a quién, como lo dijiste
  amount_minor  INTEGER NOT NULL CHECK (amount_minor > 0), -- céntimos de bolívar
  concept       TEXT,
  status        TEXT NOT NULL CHECK (status IN ('buscando','elegir','por_aprobar','aprobado','ejecutando','codigo',
                  'pagado','fallido','por_verificar','cancelado','vencido')),
  beneficiary   TEXT,                      -- JSON {source,name,bank_code,id_number,phone,key}
  candidates    TEXT,                      -- JSON: opciones si hay varias personas parecidas
  detail        TEXT,
  reference     TEXT,
  receipt       TEXT,                      -- JSON del comprobante {date,account,to,fee}
  created_at    TEXT NOT NULL,
  expires_ms    INTEGER NOT NULL,          -- límite para pasar al siguiente paso
  approved_day  TEXT,                      -- YYYY-MM-DD: cuenta para el tope diario
  claim         TEXT,                      -- quién la ejecuta: se entrega una sola vez
  otp           TEXT,                      -- código SMS de un solo uso; se borra al entregarlo
  otp_ms        INTEGER
);
CREATE INDEX idx_pay_orders_status ON pay_orders(status);
CREATE INDEX idx_pay_orders_day ON pay_orders(approved_day);

-- Captura del comprobante del banco (JPEG en base64), aparte para no cargarla en las listas.
CREATE TABLE pay_receipts (
  order_id    TEXT PRIMARY KEY,
  image       TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

-- Retos de Face ID atados a una orden concreta (monto y destinatario incluidos en la huella).
CREATE TABLE pay_challenges (
  challenge   TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL,
  digest      TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);
