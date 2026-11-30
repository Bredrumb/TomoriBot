-- Main persona avatars are Discord guild state and cannot live-resolve, so they must be PATCHed per guild.
SELECT add_column_if_not_exists('persona_presets', 'preset_avatar_shared_url', 'TEXT');
SELECT add_column_if_not_exists('persona_presets', 'preset_avatar_hash', 'TEXT');

-- NULL means the guild avatar was never synced.
SELECT add_column_if_not_exists('personas', 'applied_avatar_hash', 'TEXT');
