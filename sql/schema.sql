BEGIN;

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_email_unique UNIQUE (email),
  CONSTRAINT users_email_lowercase CHECK (email = LOWER(email)),
  CONSTRAINT users_role_check CHECK (role IN ('user', 'admin'))
);

CREATE TABLE IF NOT EXISTS submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  full_name VARCHAR(120) NOT NULL,
  category VARCHAR(20) NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  notes TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT submissions_full_name_length CHECK (CHAR_LENGTH(full_name) BETWEEN 2 AND 120),
  CONSTRAINT submissions_category_check CHECK (category IN ('general', 'finance', 'support', 'sales', 'other')),
  CONSTRAINT submissions_amount_range CHECK (amount >= 0.01 AND amount <= 999999999.99),
  CONSTRAINT submissions_notes_length CHECK (notes IS NULL OR CHAR_LENGTH(notes) <= 6000),
  CONSTRAINT submissions_status_check CHECK (status IN ('pending', 'approved', 'rejected'))
);

CREATE INDEX IF NOT EXISTS idx_submissions_user_created_at
  ON submissions (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_submissions_created_at
  ON submissions (created_at);

COMMIT;
