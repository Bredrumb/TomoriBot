ALTER TABLE message_proxy_identities ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- Only nicknames equal to the service snapshot are cleared so later service changes apply, and a manual nickname that
-- matches it clears too because the two are indistinguishable.
UPDATE user_personalization_configs upc
SET user_nickname = NULL
FROM users u
JOIN external_identities ei ON ei.user_id = u.user_id
JOIN message_proxy_identities mpi ON mpi.external_identity_id = ei.external_identity_id
WHERE upc.user_id = u.user_id AND upc.user_nickname = mpi.display_name;
