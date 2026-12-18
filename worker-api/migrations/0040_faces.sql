-- How someone shows outside the floor (shared-protocol profile.ts): a colour
-- they picked and the version of a photo they put up, as one short string.
-- Empty for neither: their initials on a colour from their id.
ALTER TABLE users ADD COLUMN face TEXT NOT NULL DEFAULT '';
