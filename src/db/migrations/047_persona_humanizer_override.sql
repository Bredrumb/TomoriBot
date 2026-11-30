-- NULL means the persona inherits server_chat_configs.humanizer_degree.
SELECT add_column_if_not_exists('persona_configs', 'humanizer_degree', 'INT', NULL, 'CHECK (humanizer_degree BETWEEN 0 AND 3)');
