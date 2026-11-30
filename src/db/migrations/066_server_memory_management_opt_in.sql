-- Only the default changes, so administrator choices already stored are not overwritten.

ALTER TABLE server_member_permissions_configs
  ALTER COLUMN server_memteaching_enabled SET DEFAULT false;
