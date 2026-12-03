# What TinyFloor costs to run

Measured from our own usage tables and Cloudflare's dashboard, September to
December 2026. Re-check Cloudflare's Realtime prices once a year; they are the
only ones that matter.

## Only media costs money

| | Price |
|---|---|
| Video and voice (Cloudflare Realtime: TURN and the SFU) | **$0.05 per GB sent to browsers**, after **1 TB free a month shared by TURN and the SFU** together. Ingress is free. |
| Compute, Durable Objects, D1, R2 | A rounding error. Sockets hibernate, so a floor of people standing still isn't billed as running; a message wakes a room for about a millisecond. A busy ten-person office uses about 1/1000 of the free Durable Object allowance. |
| Fixed | About $10 a month (Workers paid plan at $5, needed past 100k requests a day; the domain). |
| Creem | 3.9% + 40¢ per payment, so $29 nets **$27.47**. Payouts cost $7 or 1%, whichever is more: withdraw once a month, not twice. |

So everything below is about bytes sent to people.

## Measured rates

A month in production (2 Nov to 3 Dec 2026), Cloudflare's bytes sent divided
by our own minutes (`usage_daily`), production app and TURN key only:

| | Minutes (per person) | Sent | Rate |
|---|---|---|---|
| Meetings (SFU) | 1,895 | 2.09 GB (1.90 video, 0.18 voice) | **147 kbps**, 0.066 GB per person-hour |
| Floor calls (TURN) | 904 (207 with video) | 0.86 GB | **126 kbps**, 0.057 GB per person-hour |
| On the floor, no call | ~43,000 | nothing | Being there is free |

- Days of voice-only meetings ran ~55 kbps per person; the most camera-heavy
  days 265–363 kbps. Real webcams send about a third of their caps.
- Voice in meetings averaged 13 kbps per person: with DTX and muted mics, a
  meeting is mostly silence on the wire.
- Calls: voice days 45–70 kbps; a day of camera-on calls ~400 kbps (calls
  enlarged to HD, or screens).
- The whole month was 2.9 GB, 0.3% of the free terabyte: $0. Workers (770k
  requests), Durable Objects (150k requests) and D1 (0.9M rows read) stayed
  inside what the $5 plan includes.

Earlier measurements:

| What | Measured | Note |
|---|---|---|
| A 2 h 45 min camera-on call in the lobby (25 Sep) | 624 MB through TURN, **~0.22 GB per call-hour**, ~245 kbps each way | 1.7× what the settings promised; the quality cap was silently skipped when a browser reported no encodings (fixed). |
| A two-person meeting (SFU, early) | ~1.8 MB per participant-minute (~240 kbps) | One subscribed stream each. |
| Proximity calls before relay-only | TURN carried 3× what the SFU did | Direct peer-to-peer almost never connected, so calls are always relayed now (see `calls.md`). |

What one person receives per hour, at most (every camera on, sending at its
cap; real ones send about a third), with today's settings (`lib/media.ts`,
`lib/meetingStage.ts`). Layers: 720p 800 kbps, 360p 300 kbps, 180p 120 kbps.

| What's on screen | Video received | Rate | GB / hour |
|---|---|---|---|
| A voice (Opus with redundancy), while talking | none | ~65 kbps | 0.029 |
| Meeting, voices only (measured) | none | ~55 kbps | 0.025 |
| Floor call with camera | their 180p | ~190 kbps | 0.086 |
| Floor call, camera enlarged | their 720p | ~870 kbps | 0.39 |
| Meeting grid, 1 other | 720p | ~870 kbps | 0.39 |
| Meeting grid, 2–3 others | 360p each | 670–970 kbps | 0.30–0.44 |
| Meeting grid, 4–8 others | 180p each | 550–1,030 kbps | 0.25–0.46 |
| Meeting spotlight, 9+ others, a screen, or a pin | 720p + three 180p | ~1.2 Mbps | 0.55 |
| Meeting on a phone, spotlight | 360p + two 180p | ~610 kbps | 0.27 |
| Meeting's card on the floor | one 180p | ~190 kbps | 0.086 |
| Tab in the background | none | voices | ~0.03 |

The grid (December) costs less than the spotlight it replaced for small
meetings: four others on camera were one HD card and three small (0.55 GB an
hour); now four 180p cards (0.25). Cameras still multiply cost by about 5×
over voice, and HD by more; every default (camera off, audio first) follows
from that.

## What an office costs a month

Per person, 22 working days, list price, before the free terabyte:

| Use | A day | A month | Cost |
|---|---|---|---|
| Typical, as measured (1 h of meetings, 30 min of calls) | 0.09 GB | 2 GB | $0.10 |
| Camera-heavy, as measured (2 h of meetings, 1 h of calls) | 0.5 GB | 11 GB | $0.55 |
| Worst case at the caps (4 h of meetings, 4 h of calls, cameras always on) | 2.5 GB | 56 GB | $2.80 |

The free terabyte covers about 480 typical people a month, 90 camera-heavy,
or 18 at the worst case. The table below is the worst-case view.

22 working days, list price, ignoring the free 1 TB. Floor calls are one to
one (groups go to meetings), and a meeting sends each person only the four
videos on their stage, so cost grows with people, not with people squared.

| Team | Typical (calls, a little meeting video) | Meetings on camera 4 h a day + floor calls 4 h | Left of $27.47 in that case |
|---|---|---|---|
| 5 | ~$0.50 | $13.80 | +$14 |
| 8 | ~$0.80 | $22.00 | +$5 |
| 10 | ~$1.00 | $27.60 | about even |
| 15 | ~$1.50 | $41.20 | −$14 |

- **Cost is per person: about $0.10 a month typical as measured, $0.55
  camera-heavy, up to ~$2.80 for someone on camera all day.** A flat price is
  a bet on the average, like a gym.
- If one ten-person office in ten lives on camera and the rest are typical,
  the average is ~$3.70 a month: **~87% margin** after fees.
- The losses are only big teams that live on camera. That is why Pro holds
  up to 15 (`pricing.md`).
- A free office of three on camera all day costs ~$7 a month. A few hundred
  of those would be real money; the guardrails below are what keep it small.
- The 1 TB free covers roughly eight ten-person teams doing an hour of
  all-camera meetings every working day.

**Revisit the price at 20 paying offices**, with real per-office costs from
`usage_daily` (it counts floor-call minutes and meeting minutes per office).
If the average cost passes ~$8, or many teams are above 10, go to $39 or add
a per-person price past 10. Creem prices apply only to new checkouts, so
raising for new offices is easy; cutting a price that didn't sell is not.

## The guardrails, and what each saves

None of these is visible in normal use. Each is in the code; this is why.

| Rule | Why |
|---|---|
| A meeting receives only the cards on screen: a grid of up to eight others (nine on screen with you), or one big and three small | A 25-person meeting costs four streams per person, not 24. |
| Grid cards past three are received at 180p | Nine cameras in a grid cost less than one HD card and three small. |
| Each camera is sent in three layers (720p 800k, 360p 300k, 180p 120k); a viewer gets what its card needs | HD only where it's seen big. |
| No video to a hidden tab, on calls and in meetings | People leave the office open in a background tab all day; probably the biggest saving. |
| Cameras rest after 10 quiet minutes | Working side by side in silence doesn't need video. One press brings it back. |
| Nothing is sent while you're alone in a meeting; a muted mic sends nothing (the slot is emptied, not filled with silence) | Free. |
| Your own camera is shown from your device, never round-tripped | Free. |
| The room refuses more than 9 video tracks per person | A bad client can't run up the bill (the grid's eight, and one to swap in). |
| Meetings past the fair-use hours carry on voice only | The backstop for the worst case (`pricing.md`). |

## Reading the numbers

Cloudflare keeps Realtime usage for 32 days: GraphQL `callsUsageAdaptiveGroups`
(SFU, by app, day and track type) and `callsTurnUsageAdaptiveGroups` (TURN, by
key), a month at most per query. Wrangler's own login can read them. Filter to
the production app and key: local development has its own. Divide by
`usage_daily` (`sfu_minutes` and `call_minutes` are per person) for rates.

## Storage

Image attachments in R2, compressed to ~200 KB WebP in the browser: a
thousand images cost under a cent a month, and R2 has no egress fee. Storage
is not a reason to limit anything.
