-- Pro in sizes of 5 seats, from 15 to 30 (src/billing.ts). A subscription records the size
-- it's on, the most seats paid for in its current period (so growing back to them costs
-- nothing more that month), and when that period started (for what growing costs today).
ALTER TABLE subscriptions ADD COLUMN seats INTEGER;
ALTER TABLE subscriptions ADD COLUMN paid_seats INTEGER;
ALTER TABLE subscriptions ADD COLUMN current_period_start INTEGER;

-- A trial has room for 30 now: the ones running get it too.
UPDATE offices SET seats = 30 WHERE plan = 'pro' AND trial_ends_at > unixepoch() * 1000;
