-- How many different people were on each floor each day (NULL before this was
-- counted). The room counts them and forgets who after a day; only the number
-- is kept here.
ALTER TABLE usage_daily ADD COLUMN people INTEGER;
