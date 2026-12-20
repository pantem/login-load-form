BEGIN;

CREATE TABLE IF NOT EXISTS lltf_users (
  id BIGSERIAL PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lltf_users_email_unique UNIQUE (email),
  CONSTRAINT lltf_users_email_lowercase CHECK (email = LOWER(email)),
  CONSTRAINT lltf_users_role_check CHECK (role IN ('user', 'admin'))
);

CREATE TABLE IF NOT EXISTS lltf_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  category VARCHAR(20) NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  notes TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lltf_submissions_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES lltf_users (id) ON DELETE CASCADE,
  CONSTRAINT lltf_submissions_full_name_length CHECK (CHAR_LENGTH(full_name) BETWEEN 2 AND 120),
  CONSTRAINT lltf_submissions_category_check CHECK (category IN ('general', 'finance', 'support', 'sales', 'other')),
  CONSTRAINT lltf_submissions_amount_range CHECK (amount >= 0.01 AND amount <= 999999999.99),
  CONSTRAINT lltf_submissions_notes_length CHECK (notes IS NULL OR CHAR_LENGTH(notes) <= 6000),
  CONSTRAINT lltf_submissions_status_check CHECK (status IN ('pending', 'approved', 'rejected'))
);

CREATE INDEX IF NOT EXISTS lltf_submissions_user_created_at_idx
  ON lltf_submissions (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS lltf_submissions_created_at_idx
  ON lltf_submissions (created_at);

COMMIT;
