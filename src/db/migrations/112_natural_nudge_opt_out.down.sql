-- Dropping this column discards every opt-out, and the next forward run re-adds it as false, which re-enables pings for those users.

ALTER TABLE user_personalization_configs DROP COLUMN IF EXISTS natural_nudge_opt_out;
