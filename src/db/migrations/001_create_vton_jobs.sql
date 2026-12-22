-- Initial schema: job status tracking for virtual try-on generation.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'vton_job_status') THEN
    CREATE TYPE vton_job_status AS ENUM ('queued', 'processing', 'completed', 'failed');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS vton_jobs (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status             vton_job_status NOT NULL DEFAULT 'queued',
  person_image_ref   TEXT NOT NULL,
  garment_image_ref  TEXT NOT NULL,
  result_url         TEXT,
  error_message      TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vton_jobs_status_created_at_idx
  ON vton_jobs (status, created_at DESC);

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS vton_jobs_set_updated_at ON vton_jobs;
CREATE TRIGGER vton_jobs_set_updated_at
  BEFORE UPDATE ON vton_jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
