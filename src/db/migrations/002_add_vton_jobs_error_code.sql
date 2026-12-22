-- A stable code next to error_message, so callers never need Google's text
-- to tell a safety block from a quota limit (see vertexAI.service.js).
ALTER TABLE vton_jobs ADD COLUMN IF NOT EXISTS error_code TEXT;
