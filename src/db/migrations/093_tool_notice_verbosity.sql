-- Setup must never write this column, or later changes to the default would stop reaching that server.

SELECT add_column_if_not_exists(
  'server_notice_embeds_configs',
  'tool_notice_verbosity',
  'TEXT',
  '''minimal''',
  'NOT NULL CHECK (tool_notice_verbosity IN (''minimal'', ''verbose''))'
);
