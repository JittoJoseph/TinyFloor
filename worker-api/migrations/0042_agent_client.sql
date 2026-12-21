-- The tool an agent runs in (shared-protocol AGENT_CLIENTS): picked when it's
-- added, then set from what the tool says it is when it connects. Its mark
-- shows beside the agent on People and on the floor.
ALTER TABLE agents ADD COLUMN client TEXT;
