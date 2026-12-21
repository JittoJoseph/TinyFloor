-- Agents brought in by signing in from Claude, ChatGPT or another app (oauth.ts),
-- instead of pasting a key: the app registers itself as a client, the person
-- signs in and picks an office, and the app trades a one-time code for the
-- agent's key and a refresh token to get a new one later.

-- Which app connected it this way (its client id), and the hash of its refresh token.
ALTER TABLE agents ADD COLUMN oauth_client TEXT;
ALTER TABLE agents ADD COLUMN refresh_hash TEXT;
CREATE UNIQUE INDEX agents_refresh ON agents (refresh_hash) WHERE refresh_hash IS NOT NULL;

-- Apps that registered themselves (dynamic client registration). Apps that
-- name themselves by a URL instead (client ID metadata documents) aren't kept.
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- One-time codes, from signing in to the app trading them, for two minutes.
CREATE TABLE oauth_codes (
  code_hash TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
