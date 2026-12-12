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
    (4, 'Settle This', 'settle this',
      'Give each side of the current disagreement a fair hearing. Deliver your own verdict in character and explain what tipped the balance. Say what information is missing if you cannot decide.'),
    (5, 'Hot Take', 'hot take',
      E'Give a surprising opinion that fits your personality. Defend it briefly. Use the topic below or, if blank, the current conversation.\n\n{input}'),
    (6, 'Previously On...', 'previously on...',
      'Recap recent events like the opening narration of a TV episode. End on a cliffhanger grounded in what actually happened.'),
    (7, 'Plot Twist', 'plot twist',
      'Introduce one unexpected but plausible development into the current roleplay scene. Preserve continuity and leave the participants free to decide how they react.'),
    (8, 'Side Quest', 'side quest',
      'Invent a short, amusing challenge inspired by this conversation. Give it a quest title, an objective the group can try together and a fictional reward.')
)
INSERT INTO server_skills (server_id, name, name_key, prompt)
SELECT s.server_id, starter.name, starter.name_key, starter.prompt
FROM servers s CROSS JOIN starters starter
WHERE s.is_dm_channel IS NOT TRUE
  AND EXISTS (SELECT 1 FROM personas p WHERE p.server_id = s.server_id AND NOT p.is_alter)
  AND NOT EXISTS (SELECT 1 FROM server_skills existing WHERE existing.server_id = s.server_id)
ORDER BY s.server_id, starter.position
ON CONFLICT (server_id, name_key) DO NOTHING;
