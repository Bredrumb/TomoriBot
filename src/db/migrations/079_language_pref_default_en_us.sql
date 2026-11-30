-- The localizer does not resolve 'en', so the default must be 'en-US', while existing rows stay untouched because they
-- may be user choices.

ALTER TABLE users ALTER COLUMN language_pref SET DEFAULT 'en-US';
