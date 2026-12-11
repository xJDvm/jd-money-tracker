-- Límite de intentos de login (fuerza bruta): un registro por intento FALLIDO de contraseña o passkey.
-- Aditiva: solo crea una tabla nueva; no toca datos existentes.
CREATE TABLE IF NOT EXISTS auth_attempts (
  ip  TEXT    NOT NULL,   -- cf-connecting-ip
  at  INTEGER NOT NULL    -- epoch ms
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_ip ON auth_attempts(ip, at);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_at ON auth_attempts(at);
