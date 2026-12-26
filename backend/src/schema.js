// PostgreSQL schema. Safe to run on every start (IF NOT EXISTS everywhere).
// Timestamps are timestamptz (UTC); booleans kept as 0/1 integers for simplicity.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS images (
  id SERIAL PRIMARY KEY,
  owner_type TEXT NOT NULL,                 -- pharmacy_logo | patient_avatar | inventory | medicine
  owner_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  data BYTEA NOT NULL,
  width INTEGER,
  height INTEGER,
  source_url TEXT,                          -- credit for photos imported from Wikimedia Commons
  author TEXT,
  license TEXT,
  auto INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS patients (
  id SERIAL PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT,
  age INTEGER,
  password_hash TEXT NOT NULL,
  address TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  phone_verified INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',    -- active | suspended
  push_token TEXT,
  avatar_image_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id SERIAL PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL,                    -- verify | reset
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes (phone, purpose);

CREATE TABLE IF NOT EXISTS pharmacies (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  whatsapp TEXT,
  password_hash TEXT NOT NULL,
  license_number TEXT NOT NULL,
  address TEXT NOT NULL,
  area TEXT,
  city TEXT NOT NULL DEFAULT 'Accra',
  region TEXT NOT NULL DEFAULT 'Greater Accra',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  bio TEXT,
  opening_hours TEXT,
  offers_delivery INTEGER NOT NULL DEFAULT 0,
  delivery_fee DOUBLE PRECISION NOT NULL DEFAULT 0,
  delivery_radius_km DOUBLE PRECISION NOT NULL DEFAULT 5,
  approval_status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | suspended
  rejection_reason TEXT,
  subscription_status TEXT NOT NULL DEFAULT 'trial', -- trial | active | expired
  subscription_expires_at TIMESTAMPTZ,
  sync_key TEXT UNIQUE,
  last_sync_at TIMESTAMPTZ,
  logo_image_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS medicines (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  strength TEXT NOT NULL DEFAULT '',
  form TEXT,
  category TEXT,
  requires_prescription INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  image_id INTEGER,
  photo_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS medicines_name_strength ON medicines (lower(name), lower(strength));

CREATE TABLE IF NOT EXISTS inventory (
  id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  medicine_id INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  price DOUBLE PRECISION NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 10,
  sku TEXT,
  image_id INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, medicine_id)
);
CREATE INDEX IF NOT EXISTS idx_inventory_medicine ON inventory (medicine_id);
-- Discount on a stock item (phase 3): percent off or a new price, for everyone or insured patients.
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS discount_kind TEXT;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS discount_value DOUBLE PRECISION;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS discount_for TEXT;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS discount_ends_on DATE;

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id),
  method TEXT NOT NULL,                     -- pickup | delivery
  delivery_address TEXT,
  delivery_lat DOUBLE PRECISION,
  delivery_lng DOUBLE PRECISION,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_method TEXT NOT NULL DEFAULT 'cash',
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  subtotal DOUBLE PRECISION NOT NULL,
  delivery_fee DOUBLE PRECISION NOT NULL DEFAULT 0,
  total DOUBLE PRECISION NOT NULL,
  note TEXT,
  pharmacy_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_pharmacy ON orders (pharmacy_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_patient ON orders (patient_id);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  medicine_id INTEGER NOT NULL REFERENCES medicines(id),
  name TEXT NOT NULL,
  strength TEXT,
  unit_price DOUBLE PRECISION NOT NULL,
  quantity INTEGER NOT NULL
);
-- What the patient paid vs the normal price, when a discount applied (phase 3).
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS list_price DOUBLE PRECISION;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS price_tag TEXT;

CREATE TABLE IF NOT EXISTS order_events (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  recipient_type TEXT NOT NULL,             -- patient | pharmacy | admin
  recipient_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notif_recipient ON notifications (recipient_type, recipient_id, read);

CREATE TABLE IF NOT EXISTS restock_alerts (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  medicine_id INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notified_at TIMESTAMPTZ,
  UNIQUE (patient_id, medicine_id)
);

CREATE TABLE IF NOT EXISTS recent_searches (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  query TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS favorites (
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id, pharmacy_id)
);

CREATE TABLE IF NOT EXISTS complaints (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
  pharmacy_id INTEGER REFERENCES pharmacies(id) ON DELETE CASCADE,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',      -- open | investigating | resolved
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS subscription_payments (
  id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  amount DOUBLE PRECISION NOT NULL,
  months INTEGER NOT NULL DEFAULT 1,
  method TEXT NOT NULL,
  reference TEXT NOT NULL,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS import_logs (
  id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  filename TEXT,
  rows_total INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  zeroed_count INTEGER NOT NULL DEFAULT 0,
  errors TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS feature_flags (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT,
  audience TEXT NOT NULL DEFAULT 'all',     -- patient | pharmacy | all
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS push_devices (
  id SERIAL PRIMARY KEY,
  account_type TEXT NOT NULL,               -- patient | pharmacy | admin
  account_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                       -- fcm (phone) | web (browser)
  token TEXT NOT NULL UNIQUE,               -- FCM token, or the Web Push endpoint
  p256dh TEXT,
  auth TEXT,
  platform TEXT NOT NULL,                   -- android | ios | web
  session_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_devices_account ON push_devices (account_type, account_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  admin_id INTEGER,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS patient_addresses (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  address TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patient_addresses_patient ON patient_addresses (patient_id);

-- Columns added after the first release (safe to run on an existing database).
ALTER TABLE patients ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}';
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}';
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS brand_color TEXT;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS cover_image_id INTEGER;

-- ---------- Phase 1: identity, sessions, 2FA, private files, consent, audit ----------
CREATE TABLE IF NOT EXISTS verification_codes (
  id SERIAL PRIMARY KEY,
  account_type TEXT NOT NULL,               -- patient | pharmacy | admin
  account_id INTEGER,
  channel TEXT NOT NULL,                    -- email | sms
  destination TEXT NOT NULL,                -- normalised email address or phone number
  purpose TEXT NOT NULL,                    -- verify_email | reset_password
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vcodes_dest ON verification_codes (destination, purpose);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                      -- random, carried inside the login token
  account_type TEXT NOT NULL,
  account_id INTEGER NOT NULL,
  device TEXT,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions (account_type, account_id);

CREATE TABLE IF NOT EXISTS login_challenges (
  id TEXT PRIMARY KEY,                      -- the 2FA step between password and session
  account_type TEXT NOT NULL,
  account_id INTEGER NOT NULL,
  device TEXT,
  ip TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private_files (
  id TEXT PRIMARY KEY,                      -- random UUID, never guessable
  kind TEXT NOT NULL,                       -- prescription | insurance_card
  owner_type TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  key_id TEXT NOT NULL,                     -- which encryption key (for rotation)
  iv BYTEA NOT NULL,
  auth_tag BYTEA NOT NULL,
  ciphertext BYTEA NOT NULL,                -- AES-256-GCM, never stored in the clear
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_private_files_owner ON private_files (owner_type, owner_id);

ALTER TABLE patients ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS first_failed_at TIMESTAMPTZ;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;  -- last authenticator time step used (no replays)
ALTER TABLE patients ADD COLUMN IF NOT EXISTS backup_codes TEXT;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS password_weak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS consent_version TEXT;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS consented_at TIMESTAMPTZ;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS first_failed_at TIMESTAMPTZ;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;  -- last authenticator time step used (no replays)
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS backup_codes TEXT;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS password_weak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS consent_version TEXT;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS consented_at TIMESTAMPTZ;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS first_failed_at TIMESTAMPTZ;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;  -- last authenticator time step used (no replays)
ALTER TABLE admins ADD COLUMN IF NOT EXISTS backup_codes TEXT;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS password_weak INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_email_unique ON patients (lower(email)) WHERE email IS NOT NULL;

ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS actor_type TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS actor_id INTEGER;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS ip TEXT;
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at);

-- Pharmacies and admins that existed before email verification keep working (one time only).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM settings WHERE key = 'migration_email_verified_v1') THEN
    UPDATE pharmacies SET email_verified = 1;
    UPDATE admins SET email_verified = 1;
    UPDATE audit_log SET actor_type = 'admin', actor_id = admin_id WHERE actor_type IS NULL AND admin_id IS NOT NULL;
    INSERT INTO settings (key, value) VALUES ('migration_email_verified_v1', 'done');
  END IF;
END $$;

-- Phase 2: prescriptions (the file itself lives encrypted in private_files).
-- Health insurance card (phase 3): one per patient, checked by admins. Photos live in private_files.
CREATE TABLE IF NOT EXISTS insurance_cards (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
  insurer TEXT NOT NULL,
  member_no_enc TEXT NOT NULL,
  expires_on DATE NOT NULL,
  front_file_id TEXT NOT NULL,
  back_file_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | verified | rejected (expired is worked out)
  reason TEXT,
  decided_by INTEGER,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_insurance_status ON insurance_cards (status, created_at);

CREATE TABLE IF NOT EXISTS prescriptions (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  file_id TEXT NOT NULL,
  mime TEXT,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_prescriptions_patient ON prescriptions (patient_id) WHERE deleted_at IS NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS prescription_id INTEGER REFERENCES prescriptions(id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rx_status TEXT NOT NULL DEFAULT 'none';  -- none | pending | checked | approved_without | rejected
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rx_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rx_note TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rx_checked_at TIMESTAMPTZ;

-- Paying in the app (Paystack). Amounts in pesewas. Money goes to the pharmacy's sub-account.
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  reference TEXT UNIQUE NOT NULL,
  amount_pesewas INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'GHS',
  commission_percent NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'initialized',  -- initialized | success | failed | mismatch
  channel TEXT,
  gateway_fee_pesewas INTEGER,
  return_to TEXT,
  paid_at TIMESTAMPTZ,
  refund_status TEXT,                          -- pending | refunded | failed
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_order ON payments (order_id);
CREATE TABLE IF NOT EXISTS pharmacy_payout_accounts (
  pharmacy_id INTEGER PRIMARY KEY REFERENCES pharmacies(id) ON DELETE CASCADE,
  type TEXT NOT NULL,                          -- mobile_money | bank
  bank_code TEXT NOT NULL,
  bank_name TEXT,
  account_number_enc TEXT NOT NULL,            -- encrypted with DATA_ENCRYPTION_KEY
  last4 TEXT NOT NULL,
  account_name TEXT,
  subaccount_code TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_channel TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reference TEXT;
-- Orders for someone else: who receives it (empty = the patient).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_phone TEXT;
ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS rider_collects_cash INTEGER NOT NULL DEFAULT 1;

-- Supabase exposes the public schema through its web API (PostgREST) to anyone
-- holding the project's anon key. Only the MedFinder server should touch this
-- data, so: row level security on with no policies (blocks the API roles), and
-- no table privileges for those roles. The server connects as the database
-- owner, which is not affected.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated';
  END IF;
END $$;
`;
