-- Fallback spends the server's credentials and quota, so the account paying for the personal route decides it, and the
-- default is true so accounts keep the fallback they already had.

SELECT add_column_if_not_exists('user_personalization_configs', 'personal_server_fallback_enabled', 'BOOLEAN', 'true', 'NOT NULL');
