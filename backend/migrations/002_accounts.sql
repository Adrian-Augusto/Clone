-- Contas, sessões e cota diária. Senhas só existem como hash scrypt; tokens de sessão só como SHA-256.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  password_hash text NOT NULL,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro')),
  pro_until timestamptz,
  mp_preapproval_id text,
  mp_status text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (lower(email));
CREATE INDEX IF NOT EXISTS users_mp_idx ON users (mp_preapproval_id) WHERE mp_preapproval_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_exp_idx ON sessions (expires_at);

-- Falhas e cancelamentos não consomem a cota diária.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS quota_counted boolean NOT NULL DEFAULT true;
CREATE INDEX IF NOT EXISTS jobs_quota_idx ON jobs (device_id, created_at) WHERE quota_counted;
