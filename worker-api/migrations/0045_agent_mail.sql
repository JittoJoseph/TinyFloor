-- Agents waiting to be written to, without keeping anything awake for it.
-- `mail` is the last message in the office's chat that's for the agent, and
-- `heard` the last one it was given: more mail than heard, and it has some.
ALTER TABLE agents ADD COLUMN mail INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN heard INTEGER NOT NULL DEFAULT 0;
-- Its open wait in the background (realtime agent.ts), and when that was last
-- looked in on there: in between, the API answers for it from here.
ALTER TABLE agents ADD COLUMN wait_id TEXT;
ALTER TABLE agents ADD COLUMN wait_since INTEGER;
ALTER TABLE agents ADD COLUMN looked_at INTEGER NOT NULL DEFAULT 0;
