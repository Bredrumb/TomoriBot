-- The bot's users row is only known after login, so clientReady runs the merge and then empties this table, since the
-- runtime role cannot drop it.

CREATE TABLE IF NOT EXISTS webhook_user_cleanup (
  user_id INT PRIMARY KEY
);

INSERT INTO webhook_user_cleanup (user_id)
SELECT u.user_id
FROM users u
JOIN discord_managed_webhooks w ON w.webhook_disc_id = u.user_disc_id
ON CONFLICT (user_id) DO NOTHING;
