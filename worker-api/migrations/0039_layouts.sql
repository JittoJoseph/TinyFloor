-- An office's own layout (shared-protocol layout.ts): the room keeps the layout
-- and its floor; this is which version of it the floor is on, so opening the
-- office knows which floor to fetch without asking the room. 0: Campus.
ALTER TABLE offices ADD COLUMN layout_version INTEGER NOT NULL DEFAULT 0;
