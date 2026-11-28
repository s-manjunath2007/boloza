-- Boloza schema v1.
-- Visitors are identified by an anonymous, signed guest id (owner_id). Every query in the
-- application is scoped by owner_id; RLS below adds defence in depth for Supabase deployments.

CREATE TABLE IF NOT EXISTS complaints (
  id          uuid PRIMARY KEY,
  owner_id    text NOT NULL CHECK (length(owner_id) BETWEEN 16 AND 64),
  status      text NOT NULL CHECK (status IN ('draft','processing','needs_clarification','ready_for_review','saved','exported','submitted_externally','submission_failed')),
  category    text,
  urgency     text CHECK (urgency IN ('low','medium','high','critical')),
  data        jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS complaints_owner_created_idx ON complaints (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS complaint_events (
  id            bigserial PRIMARY KEY,
  complaint_id  uuid NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  owner_id      text NOT NULL,
  type          text NOT NULL CHECK (type IN ('saved','edited','exported','evidence_added','evidence_removed')),
  detail        jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS complaint_events_complaint_idx ON complaint_events (complaint_id, created_at);

CREATE TABLE IF NOT EXISTS complaint_evidence (
  id            uuid PRIMARY KEY,
  owner_id      text NOT NULL,
  complaint_id  uuid REFERENCES complaints(id) ON DELETE SET NULL,
  mime          text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  size          integer NOT NULL CHECK (size > 0 AND size <= 5242880),
  width         integer,
  height        integer,
  sha256        text NOT NULL,
  bytes         bytea NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS complaint_evidence_owner_idx ON complaint_evidence (owner_id);

-- Reserved for a future, real integration with an official grievance API. Boloza never marks a
-- complaint "submitted_externally" unless a row here records a confirmed success.
CREATE TABLE IF NOT EXISTS external_submission_attempts (
  id            bigserial PRIMARY KEY,
  complaint_id  uuid NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  owner_id      text NOT NULL,
  target        text NOT NULL,
  status        text NOT NULL CHECK (status IN ('pending','confirmed','failed')),
  reference     text,
  response      jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Supabase: block direct access through the public API roles. The app connects as the
-- database owner via DATABASE_URL on the server, which bypasses RLS.
ALTER TABLE complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE complaint_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE complaint_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_submission_attempts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS schema_migrations (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);
