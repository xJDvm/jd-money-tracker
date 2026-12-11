-- Passkeys (WebAuthn): entrar con Face ID / Touch ID en vez de la contraseña.
-- Solo se guarda la clave PÚBLICA; la privada nunca sale del dispositivo.

CREATE TABLE passkeys (
  id            TEXT PRIMARY KEY,          -- credential ID (base64url)
  public_key    TEXT NOT NULL,             -- clave pública COSE (base64url)
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT,                      -- JSON: ["internal","hybrid"]
  name          TEXT NOT NULL,             -- "iPhone", "Mac"… (editable)
  created_at    TEXT NOT NULL,
  last_used_at  TEXT
);

-- Retos de un solo uso (expiran en 5 minutos).
CREATE TABLE auth_challenges (
  challenge   TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('registro','login')),
  expires_at  INTEGER NOT NULL             -- epoch ms
);
