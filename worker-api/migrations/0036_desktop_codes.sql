-- One-time codes that carry a sign-in from the browser to the desktop app (src/desktop.ts).
-- Only the code's hash is kept, with the challenge the app sent, for two minutes.
CREATE TABLE desktop_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
