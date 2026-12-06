CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS analyses (
  id uuid PRIMARY KEY,
  device_id text NOT NULL,
  platform text NOT NULL,
  content_id text NOT NULL,
  canonical_url text NOT NULL,
  available boolean NOT NULL,
  reason_code text,
  info jsonb NOT NULL DEFAULT '{}'::jsonb,
  qualities jsonb NOT NULL DEFAULT '[]'::jsonb,
  formats jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS analyses_expires_idx ON analyses (expires_at);
CREATE INDEX IF NOT EXISTS analyses_url_idx ON analyses (canonical_url, created_at DESC);

CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY,
  analysis_id uuid NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  platform text NOT NULL,
  canonical_url text NOT NULL,
  format text NOT NULL,
  quality text NOT NULL,
  dedupe_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','processing','completed','failed','canceled','expired')),
  stage text,
  progress integer NOT NULL DEFAULT 0,
  error_code text,
  cancel_requested boolean NOT NULL DEFAULT false,
  title text,
  file_name text,
  file_key text,
  file_size bigint,
  thumbnail_key text,
  duration_seconds double precision,
  width integer,
  height integer,
  video_codec text,
  worker_id text,
  heartbeat_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz
);
CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs (created_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS jobs_device_idx ON jobs (device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_expires_idx ON jobs (expires_at) WHERE status IN ('completed','failed','canceled');
-- Impede duas tarefas ativas idênticas para o mesmo dispositivo (dedupe).
CREATE UNIQUE INDEX IF NOT EXISTS jobs_dedupe_idx ON jobs (dedupe_key) WHERE status IN ('queued','processing','completed');
