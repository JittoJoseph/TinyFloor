-- People who came to a full office (by its link, an invitation or their work
-- email): they wait for a seat instead of being turned away, and come in by
-- themselves, oldest first, as soon as one is free.
CREATE TABLE seat_waits (
  office_id TEXT NOT NULL REFERENCES offices(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (office_id, user_id)
);

CREATE INDEX seat_waits_user ON seat_waits (user_id);
