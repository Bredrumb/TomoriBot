CREATE TABLE IF NOT EXISTS server_skills (
  skill_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
  name_key TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '' CHECK (char_length(purpose) <= 160),
  prompt TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 2000),
  UNIQUE (server_id, name_key)
);

WITH starters (position, name, name_key, prompt) AS (
  VALUES
    (1, 'Catch Me Up', 'catch me up',
      'Catch someone up on the recent conversation in a few short bullets. Include the main topic, any decisions and what is still open. Stick to what you can see in this channel.'),
    (2, 'Explain Like I''m Five', 'explain like i''m five',
      E'Explain the topic below, or the current conversation topic if blank. Use everyday words, one familiar analogy and a concrete example. Assume no prior knowledge.\n\n{input}'),
    (3, 'Devil''s Advocate', 'devil''s advocate',
      'Challenge the main argument being discussed. Identify its weakest assumption, give the strongest reasonable counterargument and suggest how to improve the original idea. Stay in character.'),
    (4, 'Fact Check', 'fact check',
      E'Check the claim below, or the most recent factual claim in the conversation if blank. Search the web first if you can. Say whether it is accurate, misleading or false, explain why in a few sentences and say how confident you are. Stay in character.\n\n{input}')
)
INSERT INTO server_skills (server_id, name, name_key, prompt)
SELECT s.server_id, starter.name, starter.name_key, starter.prompt
FROM servers s CROSS JOIN starters starter
WHERE s.is_dm_channel IS NOT TRUE
  AND EXISTS (SELECT 1 FROM personas p WHERE p.server_id = s.server_id AND NOT p.is_alter)
  AND NOT EXISTS (SELECT 1 FROM server_skills existing WHERE existing.server_id = s.server_id)
ORDER BY s.server_id, starter.position
ON CONFLICT (server_id, name_key) DO NOTHING;
