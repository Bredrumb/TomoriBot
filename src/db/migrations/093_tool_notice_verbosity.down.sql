-- Dropping discards every server's verbosity choice, and re-adding the column resets all servers to Minimal.

ALTER TABLE server_notice_embeds_configs DROP COLUMN IF EXISTS tool_notice_verbosity;
