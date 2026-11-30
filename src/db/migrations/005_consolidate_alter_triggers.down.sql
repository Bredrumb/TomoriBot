-- Re-adds only the empty column, so recovering row data needs a pre-migration backup.
ALTER TABLE tomoris ADD COLUMN IF NOT EXISTS alter_triggers TEXT[] NOT NULL DEFAULT '{}';
