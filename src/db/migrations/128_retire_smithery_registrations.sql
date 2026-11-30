-- Smithery's relay is closed, and an enabled `.run.tools` row would send the retired account key to that host as a bearer token.
UPDATE guild_mcp_servers
SET is_enabled = false, auth_token = NULL, failing_since = NULL, failure_reason = NULL
WHERE url ~* '^https?://[^/?#]*\.run\.tools(:[0-9]+)?([/?#]|$)';
