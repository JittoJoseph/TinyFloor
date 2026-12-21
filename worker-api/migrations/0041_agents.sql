-- AI agents in an office (shared-protocol agent.ts): each one is a user row,
-- for its name, character and face wherever people show, and a row here for
-- the office it works in, who brought it in, and the hash of the key it
-- connects with over MCP. It isn't a membership, so it never takes a seat.
CREATE TABLE agents (
  id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  office_id TEXT NOT NULL REFERENCES offices (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE INDEX agents_office ON agents (office_id);
