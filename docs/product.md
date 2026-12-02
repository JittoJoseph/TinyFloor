# What keeps a team on the floor

Findings and decisions about the product itself, October 2026: who tries it,
what makes a team stay, and what we deliberately don't build.

## Who tries it, and the two moments that matter

Someone on a small remote team (2–10 people) tries TinyFloor alone first,
decides in minutes whether it feels right, and only then brings the team. On
11 October, 22 of our 28 offices had one person: people who tried and didn't
stay. Two moments decide everything: **the first minutes alone**, and **the
day the team arrives**. The team trial (`pricing.md`) is for the second.

**Retention is a team property.** Slack's best-known finding is that teams
that had exchanged about 2,000 messages (a week for a team of ten) almost
all stayed. A person on an empty floor leaves; a team that has made it its
place stays. Anything that makes the team's presence visible matters more
than anything built for one person.

The number to watch: the share of new offices where three or more people are
on the floor on the same day within the first week.

## For real work, not a game

TinyFloor should be like Linear: people come back because it's where the
work happens. What we don't build, though each would raise usage numbers:

- streaks, points, badges, levels or leaderboards;
- emails or notifications to pull people back (arrival pings, invite
  follow-ups and trial reminders were proposed and turned down on 11 October);
- reminders to sit at your desk;
- anything that shows anyone how long someone was online or idle. A team that
  feels watched closes the tab. Hours present are never counted or shown.

## What the research says, and what we did with it

- **Seeing others work motivates, and leads to talking.** Ambient-awareness
  studies (AmbiTeam, 2021; Hello.Wall, 2004) found that showing colleagues'
  presence at a glance raised the sense that others are working and led to
  more informal contact. Small studies, but they describe the floor exactly:
  desks with names, people arriving and sitting, statuses. Not a feed.
- **Your own desk.** People value what's theirs more than what's merely
  available, and the feeling comes from choosing and using it (psychological
  ownership; the endowment and IKEA effects). A desk is a home base, and
  being at it or away says whether you're available. So: you claim a desk by
  sitting at it. A free desk offers "Claim desk" while you sit there, and
  only then: no hovering, nothing while standing beside it or passing by, and
  never as a prompt above the dock, so nobody claims a desk by accident and
  the floor stays quiet. Offering it on hover and from a few steps away was
  tried; sitting down is the clearer signal of meaning that desk. The chip
  sits on the desk, clear of your head and name: just under a chair north of
  its desk, at the back of a desk south of its chair.
  A desk is claimed, not moved to: what you make of yours (customisation,
  later) stays with that desk, so claiming another while you have one asks
  first, the chip opening into the question on that desk, over everything
  else on the floor ("Your current desk will be freed"); standing up takes
  the question with you. Claimed, the
  chip says so itself, its plus turning into a check in a green dot, before
  your face takes its place; nothing pops up elsewhere. Nobody else sits
  there. The claim is the
  base desk customisation will build on. While its owner
  isn't at it, a claimed desk carries their face, with a dot while they're in
  the office, so the floor reads as a seating chart from across the room;
  walk up and it opens to their name. Yours says "Your desk" from anywhere,
  so you can find it. A name card on every desk all the time was noise; one
  only up close hid who sits where.
- **Arriving is a moment.** Remote work lost the commute, which marked the
  switch into work; Microsoft built a "virtual commute" into Teams on that
  reasoning, and the point researchers make is that the ritual's form hardly
  matters, only that there is one. You appear two steps from your desk and
  walk in and sit down: half a second, no prompt. Arriving already seated was
  tried and dropped (static, and nobody sees you come in); making people walk
  and sit themselves was rejected (a click every day for nothing). Without a
  desk yet, you appear beside a free one, where claiming it is something you
  can act on.
- **Being noticed when you come in.** In Gallup's 2024 data, 25% of fully
  remote workers reported loneliness against 16% on site, and what lowers it
  is feeling part of a team, not perks. So when a teammate walks in, people
  already on the floor get a quiet "Ana is in · 👋 Wave" for a few seconds;
  a wave puts a hand up over you for everyone and tells Ana. Only on walking
  in, only to people present, one toast per person, no counts.
- **A pinned tab should say what's new.** People keep work tools pinned, and a
  pinned tab shows only its title. The office's tab reads "(2) Northwind ·
  TinyFloor": the office, and unread messages. It brings you back only when
  something is waiting.
- **Guardrails that are features.** Video-call fatigue comes mostly from being
  watched (Bailenson, *Nonverbal Overload*, 2021). Cameras resting after quiet
  minutes and no video to a hidden tab save money (`costs.md`) and are things
  we can say out loud: TinyFloor won't keep you on camera when nobody's
  talking.

## What a team needs before it drops its other tools (20 October)

The rail (chat, meetings, people, settings) was the step that made TinyFloor
something a team could use instead of a toy beside Slack. Where we stand
after it, from PostHog (30 days to 20 October) and the admin:

- **Teams try it for one sitting and don't come back.** 26 people reached an
  office floor; 20 of them on one day only. Of five offices that ever had two
  or more people in them, the busiest (five people) spent 55 minutes walking
  in one after another, calling and meeting (11 calls, 19 meeting joins),
  and never opened it again. Nobody was turned away or shown a price.
- **People mostly arrive to an empty floor**: 46 of 60 arrivals found nobody
  there. The median visit to an office lasts 73 seconds.
- **Meetings are the most used thing after the floor**, chat the least: 27
  people opened Chat and 4 sent anything; Floor is the most clicked thing in
  it. People also try meetings alone (18 of 32 office meeting joins).

What the tools a small team already uses do that we don't (checked in the
code on 20 October):

- **Nothing reaches you when you aren't looking.** There are no system
  notifications at all: a message or a call only makes a sound while the
  office's tab is open, and nothing at all once it's closed. Slack and every
  virtual office with a desktop app notify.
- **A meeting can't be sent to anyone.** Office meetings have no link a
  client, candidate or guest can open, and no time: nothing can go in a
  calendar invite, so scheduled and external calls stay in Meet or Zoom.
- **Chat lacks what makes Slack work for a team**: @mentions that reach the
  person, threads, message search, and files (images say "shortly").
- **It's a tab, not an app.** The site is installable (a manifest with
  standalone display) but nothing offers it. The floor draws 60 frames a
  second all day unless battery saver is on, which is what a window left
  open on a laptop pays for.
- **Presence only exists while the tab is open**: closed, you are "Not on
  the floor", with no calendar status ("In a meeting until 3").

An integration earns its place by answering a question a teammate has. A
calendar answers "are they free?": a day timeline on the card that opens
when you click someone, and an "in a meeting" status from it. Local time on
that card costs nothing and answers "is it late for them?". Sharing what
you're listening to, or decorating the floor when code ships, answers
neither.

Project tracking in the Linear manner doesn't fit: it's a product of its
own that a team already has (Linear, Jira, GitHub), it can't be explained in
the one line a virtual office gets on its landing page, and none of the
virtual offices that added work features kept them central. A link that
unfurls (an issue's title and state in chat) does the part that matters.

Outside, the advice that recurs for moving a team into a virtual office is
behavioural, not a feature: run one existing recurring meeting there first,
start with a few people who already work together, and have the lead be
there visibly (SoWork); and keep the common hours modest (core-hours
guides). Reviews of virtual offices complain about price per seat,
audio problems, missing integrations and heavy clients, rarely about
missing features on the map.

## The floor's labels, and chat (21 October)

- **Name tags are HTML over the floor, not drawn into it.** The canvas paints
  one pixel per CSS pixel, so on any screen past 100% anything drawn in it is
  scaled up and soft. Four tags were tried on the real floor: the pixel font,
  the app's font in the canvas, and two HTML styles (dark glass, light
  paper). The canvas ones stay soft; dark glass reads best on the pale floor
  and matches the floor's own cards. Tags hang from their bottom edge 4 units
  clear of the head, so one scaled up for a distant camera grows away from it.
- **A claimed desk shows its owner's face in a circle**, with a dot while
  they're in the office, and opens to their name as you walk up. Yours is
  ringed in ink, and pressing it walks you there and sits you down.
- **Replies** quote the message they answer above them, a line curling from
  the reply's face to a small face, the name and how it began; pressing it
  brings the message back into view. The quote is read whenever the reply is
  sent out, so an edit shows and a deleted message says it's gone rather
  than keeping its words.
- **Typing** shows above the box while someone's box has words in it: their
  browser says "on" when the box fills, again every few seconds while
  they're in it, and "off" when it empties; the message itself ends it, and
  a closed tab's goes by itself. Nothing is stored.
- **The box's tools** are emoji, a picture (on a phone, the camera and
  gallery first) and a file, in that order, with send on the right.

## Your menu (21 October)

- **Two of you, by what each is for** (1 November). The dock's first key is
  you on this floor: your status (one press, a call sets its own) and your
  note, and, sitting at your desk, customizing it, and how you look. The
  rail's circle is your account, the same on every page: your profile, your
  music, the app's theme, notifications, microphone and camera, installing
  it. The circle carries no status, only the name tag's three bars while
  music plays, so you know where to stop it. Under Chat and Settings, where
  there's no floor and so no dock, the presence strip takes the circle's
  place and its menu is both: your account with your status and note under
  who you are. One face per corner, never two side by side.
- **Status, note and music are one row each**, saying what they are now.
  Pressing one opens its choices beneath it, inset, while the other two fold
  away; who you are and your profile stay where they are. A pick closes it.
  Every pick has its place before Spotify names it, since the menu grows
  upward from the dock and a late row would move the rest under the pointer.
  Switching the whole menu to a new view read as a new popup each time. No
  dropdowns inside the menu, and no modal. Playing, the music row is what's
  playing, so its choices add only the seek bar, stop and what to play next.
- **Notes have icons, not emoji**: sixteen from the app's own icon set, each
  in a colour of its own (headphones, a bowl, a thermometer, a beach…), the
  same on every device and on the floor's name tags. Notes kept with an emoji
  took the nearest icon.
- **No email addresses in your menu or on chat cards**: the name is enough
  there, and an address is for your profile and the office's member list.
- **A usual note is one press**: Heads down and Lunch clear in an hour, Back
  soon in 30 minutes, Out sick today, On holiday this week, so none goes stale.
  Your own words take Enter and last the day unless you pick 30 minutes, an
  hour or "Don't clear"; new words drop a usual note's icon. The old dialog
  filled a usual note in and still wanted Save, and defaulted to never clearing.

## Music, from Spotify (21 October)

- **Music plays in TinyFloor, from your menu, not from signing in to
  Spotify.** Reading what someone plays in Spotify needs its Web API, which
  since February 2026 serves 5 hand-added accounts in development mode, is
  "for personal, non-commercial" projects there, and needs the app owner on
  Premium; more needs extended quota, open only to registered businesses with
  250,000 monthly users. The same rules rule out search. So your menu offers
  picks and a field for any Spotify link, and Spotify's oEmbed (no key) and
  the Open Graph tags on its public pages give the name, cover and artist.
- **One press to play.** The picks are The Office Theme first, then Spotify's
  own work playlists (Deep Focus, lofi beats, Peaceful Piano, Jazz Vibes,
  Chill Hits), with what you chose lately above them (up to 4, kept in the
  browser), so the list turns into your own as you listen.
- **An album, playlist or artist plays whole in Spotify's player, and what's
  playing is always named as a song.** Loaded one song at a time (as it was
  until 6 November), the music stopped at the first song's end in a
  background tab: Spotify's player won't start anything newly loaded while
  its tab is hidden, though it goes on through a list it already has, song
  after song. So the list goes in whole and plays in its own order (Spotify's
  player has no shuffle for it). Signed out, the player names each song as it
  comes; signed in, it reports only what it was given, never the song inside,
  so the song is followed by the list its embed page shows (`__NEXT_DATA__`,
  up to 100), a new song told by its length changing or its place going back
  to the start, and which song it is by its length (the embed gives each
  song's), the next one that long, or from the top when the player skipped
  some or started elsewhere (`lib/musicFollow`). The length it reports wavers
  by a few milliseconds for one song (341054, 341102, 341055): until 18
  November any change counted as the next song, so the name ran ahead of the
  music. A length no song has shows the list's own name, never a wrong song. The menu, the dock and your
  card name the song, and Listen on someone's card plays that song. Next
  skips to the end of the song, and the player goes on to the following one.
- **A song's end is its full length, not a pause.** Spotify's last word on a
  song is its full length while still "playing"; waiting for a pause, the
  30-second previews that people not signed in to Spotify hear never went on
  to the next song.
- **When the songs run out it plays on**, the nearest thing to radio Spotify's
  player offers (it has no "up next" outside Spotify's apps): three of the
  best-known songs of the last song's artist, then three from an artist in
  the "Fans also like" row of that artist's public page, Spotify's own idea
  of who's close, and so on, drifting from artist to close artist. A
  Malayalam song plays on into Malayalam music. Featured artists aren't
  followed: a guest verse can be a world away. It stops when there's no one
  new. What plays on by itself stays out of the recent list. Starting it needs
  a new load, so when the tab is in the background it waits, named, and
  starts the moment the tab is back.
- **Name tags that would cover a nearer one step away** (fade out) until
  there's room, rather than folding to a dot: a lone dot over someone's head
  says little the avatar doesn't. Yours always shows.
- **On your name tag, three small bars** while you play something, so people
  walking past on the floor see it without opening your card.
- **Spotify's own player plays it, out of sight; our controls drive it**
  through its iFrame API: play and pause, a seek bar with the time, change
  and stop, in the menu, and the name with Spotify's mark on the dock's
  second line while it plays. It keeps playing from page to page, not across
  a reload. The player has to sit in the viewport, see-through: Chrome stops
  one off screen (it also lazy-loads, so off screen it never loads) or behind
  the page. Signed in to Spotify in that browser it plays whole songs;
  otherwise 30-second previews, and the menu says so with a sign-in link.
- **What plays shows on your card** (the chat card, and a Spotify button on
  the card you get walking up to someone) while it plays: shared when it
  starts, said again every 10 minutes, gone 30 seconds after a pause, and a
  closed tab's lapses in 15.
- **Listen plays it for you too**, in your own player, so it shows on your
  card as well. Never synced: Spotify's policy bars playing one source to many
  listeners. Listening in step is Spotify's Jam: a pasted Jam link goes on
  your card as Join Jam (starting one needs Premium).

## The dock (1 November)

- **Everything over the floor is in the dock**, a tab of the frame at the
  floor's foot; the floor's top stays clear (but for "Reconnecting" while
  it is). It holds what the moment needs: on the floor you, your
  microphone, the way back to your desk and how many are here (Invite too
  while you're the only one in an office); in a call only the call's keys;
  decorating your desk, only your microphone. Keys come and go with a
  scale and a fade while the rest slide over.
- **Pressed, the dock itself opens**, rather than a popup over it: out to
  the panel's width, then up; closing, straight down, then in. One move at
  a time read calmer than both at once. The panels stay mounted under it,
  so opening only uncovers one.
- **The count is a number with a people icon, not faces**: people's faces
  looked like the office's own mark beside it on the rail. Opened, it lists
  who's on the floor as their characters, and pressing someone walks you
  over. In the demo office the key is Your office instead, and opens on an
  office of your own, one line and one button to /create.
- **The dock is light in both themes** (2 November). In the dark theme it
  was the frame's black, the darkest thing on a light floor, and it took
  all the attention. See-through glass looked fine over plain tiles but
  went muddy over Campus's grass and furniture, and lighter dark greys still
  read as a block. In the light theme's colours it reads as part of the
  floor. Its outline is the frame's black, and its last few pixels fade
  into the frame, so it still grows out of it.
- **Pressed things answer before anything else happens** (2 November): a
  chair you can sit on hops, one that's taken (someone's in it, or it's
  someone's desk) shakes, and it hops again as you sit. A press on the dock
  no longer reaches the floor under it: Phaser hands a release over the
  page to whatever on the floor lies beneath, so opening your panel over a
  meeting chair walked you to it.

## What's at hand on the floor, and the whiteboard (21 October)

- **One hint for what you can do where you stand**: sit, stand up, open the
  whiteboard. Never desks: those are claimed on the desk itself. The nearest
  wins, E does it, and the hint is a small pill at the floor's top right (its
  key and a word or two), a button for a finger. It was a pill above the dock
  until 18 November, and before that a label drawn on the map, in the same
  dark pill as name tags, stacked under your own and moving with the way a
  chair faced.
- **Never more than one thing above the dock.** A meeting about to start and
  a seasonal offer share one place (the hint for what's at hand is apart, top
  right), and the plan lives in a bar at the top of the office: a stack of
  floating notices read as clutter.
- **Every time, once you've stopped.** The hint shows whenever you stand at
  something, however often you've done it (since 18 November; it used to show
  only until you had done that thing once, in that browser). Going past a
  chair shows nothing: only standing still counts, so running by a row of
  chairs doesn't flash the hint on and off.
- **The whiteboard has one shape everywhere (2:1).** Points are fractions of
  the board, and the drawing view used to fill the screen, so a circle drawn
  on a laptop was an oval on a phone and on the wall. The view now keeps the
  board's shape, and the wall shows it the same. (Replaced on 3 December by
  boards without edges; see Boards.)
- **A sketch going on is visible across the room**: while someone else draws,
  the board carries "Drawing · Riley", like the meeting table's tag. Its frame
  lightens when you're close, instead of an orange outline.
- **Your own desk's plate folds back while you're at its chair**, rather than
  open over your name.

## Staying connected, chat that can't get lost, ink and straight walks (5 November)

- **A connection that died is noticed.** A laptop that slept or a Wi-Fi
  change could leave a socket the browser still called open: the room let us
  go after 90 s and the others saw us leave, while we thought we were there
  and anything we sent went nowhere. Both sockets now ping every 15 s (the
  room and the chat answer without waking, so it costs nothing) and drop one
  that hasn't answered in 15 s, reconnect at once when the tab, the network or
  the laptop comes back, give up on one still opening after 8 s, and spread
  their retries out at random so a deploy doesn't bring everyone back in the
  same instant. Measured with the socket silenced mid-session: back in 40 s,
  or 6 s when the network says it's back; before, never. (It first waited
  10 s for an answer; a network that stalls for a few seconds mends itself,
  so it waits longer now.)
- **A dropped connection doesn't drop the call.** The room restarts now and
  then (Cloudflare moves or updates it; every deploy does it) and drops every
  socket at once; on 5 November one did, mid-meeting, three sockets in the
  same millisecond. Coming back used to leave the meeting and join it afresh:
  the leave and join sounds played, and the shared screen and the camera
  went off. Now a meeting is rejoined as a move: no sounds, the same
  microphone, camera and shared screen, only the meeting's connection new
  (about a second without each other's voices). A call with one person runs
  between the two of you, not through the room, so it goes on: the one who
  dropped keeps it, and the other waits 12 s for them back on the floor
  before ending it. Someone coming back to the floor no longer plays the
  arrival sound for everyone.
- **What you say shows at once, and is never lost or posted twice.** A
  message appears faded the moment you send it and is replaced by the room's
  copy; one that can't go says "Not sent", with "Send again" and "Discard",
  and goes again by itself when the connection is back. Each carries an id
  from your app, so one sent twice is posted once. Measured: shown in a
  third of a second; sent while the socket was dead, posted once after the
  reconnect; sent but its answer lost, posted once.
- **Search finds anything ever said.** It read the newest 20,000 messages
  and looked through them; older ones were never found. Messages are now in
  SQLite's full-text index (as Signal Desktop does it), words found by how
  they start ("meet tomorrow" finds "Meeting's tomorrow?"), case and accents
  folded. Chinese, Japanese and Korean, written without spaces, are still
  looked for anywhere in the newest messages.
- **The whiteboard draws ink.** Strokes were straight segments of one width,
  so a quick circle came out a polygon. They're now drawn through every point
  the pen reported, on a curve, and swell and thin with its speed
  (perfect-freehand, which tldraw and Excalidraw draw with), the same on every
  screen and on the wall. The board takes every point the browser had
  between frames, not just the last.
- **Walks go straight.** A click on the floor walked the grid: diagonally,
  then straight, a bend nobody would make. The way is now pulled straight
  wherever there's room for a body to pass, so it's one line across an open
  room and still goes round desks and through doors.
- **Away isn't guessed.** People keep the office open in a tab while they
  work in other apps, so being idle in it says nothing; nobody is marked away
  for it.
- **A new look or name doesn't walk you out** (6 November). Saving either
  rebuilt the floor, which left the room and came back in: your call ended,
  the people with you heard you arrive again. Now the floor you're on is
  told, your character changes where it stands, and everyone sees it at
  once; the room keeps it for whoever arrives after. A name changes on the
  floor the same way in any office, not only the demo's.
- **Characters face the way they walk** (13 November). Any walk slightly off
  straight counted as a diagonal, and diagonals faced up or down, so a walk
  across the room often faced the floor. A character now faces the way it
  goes furthest, and near a diagonal keeps facing as it was. Everyone else's
  copy of you faces the heading you send, worked out the same way, and slides
  to where you stopped without turning round. Standing up, you keep facing
  the way the seat did.
- **The floor stays even when the camera stops** (13 November). On a
  high-density screen Phaser sampled the floor's art nearest-pixel, so a line
  came out a pixel wider or narrower depending on where the camera stopped.
  It's now drawn with the crisp shader on every screen.

## Google Calendar (13 and 14 November)

- **A Calendar page on the rail, laid out as a calendar**: down the side,
  what's coming up (with the way in as it gets close) and the calendars on
  the week (yours, and each teammate's with one connected, ticked to show over
  yours in their colour, the choice kept in the browser); beside it, the week
  as a grid (a day on a phone) with today marked, all-day things along the
  top, a later meeting set in over the one it overlaps (side by side when
  they start together) and a red line at now. Each meeting is tinted in its
  calendar's colour with its words in a deep shade of it; past ones fade, the
  one on now is solid. Your meetings
  open their details (when, where online, Join, Open in Google Calendar); an
  empty half hour opens Google's new-event page for that slot, with the
  teammates on the week as guests. Not connected, Connect is right there.
  (A team timeline and an agenda view were tried first and dropped: people
  read a calendar as a calendar.)
- **Your office sees when you're in a meeting, and until when.** Your own
  page reads your week every 5 minutes and tells the room when you're busy;
  teammates see it as your note, "In a meeting until 3:30", wherever notes
  show, while you haven't written one (a note you wrote wins). A call
  somewhere else gets the phone icon.
- **Teammates' busy times come from the server**, read with each person's own
  connected calendar and kept 5 minutes (`calendar_busy`), so the team's day
  is current even for people who aren't on the floor. Only when, and whether
  it's out of office or focus time; a title only if its owner shows titles,
  never a private one. Free time, declined invites, plain all-day events and
  where-you-work entries never count.
- **Add to Google Calendar** opens Google's own new-event page with the
  office's Meetings link as the place: no write access needed. A minute
  before an online meeting, a prompt over the dock offers the way in.
- **How the access is kept**: Google's popup code flow with
  `calendar.events.readonly`; the refresh token encrypted (AES-GCM, a key
  from the ticket secret) in `calendar_links`; Disconnect revokes it at
  Google and drops the kept busy times.
- **Its own Google Cloud project, never sign-in's.** Adding the scope to
  the sign-in project (`tinyfloor`) on 14 November turned every Google
  sign-in into an "unverified app" screen until it was taken out. Calendar
  connects through the `tinyfloor-calendar` project's client
  (`NEXT_PUBLIC_GOOGLE_CALENDAR_CLIENT_ID` in the app's build,
  `GOOGLE_CALENDAR_CLIENT_ID` and the secret `GOOGLE_CALENDAR_CLIENT_SECRET`
  in the API), so its review can't touch sign-in. Where the app has no
  calendar client (production, until Google verifies the scope) there's no
  calendar at all: no rail item, no Settings section, nothing read. Calendars
  connected through the old client are dropped on their next read and
  connect again.
  (21 November) Anyone who granted the calendar to sign-in's client in that
  window still got the "unverified" screen on every sign-in: Google's popup
  asks again for every scope a person ever granted a client unless told not
  to. Sign-in and calendar now ask with `include_granted_scopes: false`, so
  each gets only its own scopes. Google verified the calendar's access by 21
  November.
- **Open to everyone once Google verifies the scope.** Until then the
  calendar project's own consent screen says "unverified" (and is capped at
  100 people); sign-in stays verified either way. Asked of other calendar apps and not
  here yet: Outlook, more than the primary calendar, RSVP from here, a daily
  agenda message, status from event titles ("lunch" sets away).

## Desks in the demo office (16 November)

Claiming a desk and making it yours is most of what an office does that the
demo office didn't, so the demo office has desks too, under rules for people
who come and go and mostly don't come back (shared-protocol `lobby.ts`):

- **Anyone there can claim a free desk**, guests included, the same way: sit
  at it and press Claim desk. It's yours while you're on that floor; leaving
  lets it go. An office's desks stay their members' as before.
- **Twelve desks, twenty people a copy.** Once every desk is taken, a desk
  held 5 minutes or more can be claimed by whoever sits at it, and its holder
  lets go of it. A desk held less than that stays theirs, and nobody else sits
  there. So a busy demo office always has a desk to try, and nobody loses one
  they just made theirs.
- **Each change to a desk goes back by itself 5 minutes after it was made**,
  one change at a time, with the same animation everyone sees when a thing is
  put down or taken away. Leaving or losing the desk doesn't undo them all at
  once; the next person finds the last one's desk slowly going back to the
  floor's own. The room wakes for each one by its alarm, which it shares with
  the meeting hours.
- Every change to a desk, in an office or the demo office, reaches everyone on
  the floor as it's made, and every floor animates it the same way.

## Walking, running, and calls that cross (18 November)

- **A long walk is run.** A click (or an errand: your desk, a teammate, the
  meeting room) more than 5 tiles away is run at 320 px/s, a nearer one walked
  at 120. The keys walk, and run with Shift held. The others are told (`r` on
  `walk_to` and on a heading `move`), so they see the same speed and agree on
  where you stopped within a few pixels.
  (19 November) A run eases in and out: it starts at walking speed, reaches
  full speed over the first tile and a half, and slows over the last tile and
  a quarter. The speed comes from how far you've gone and how far is left, not
  from time, so every screen draws the same run. Shift with the keys ramps up
  over a quarter of a second. The stride lengthens with the speed.
- **Two people calling each other at the same moment talk.** Each used to
  answer the other's ring with busy. Now both ends decide alike from their ids:
  the lower id's call goes ahead and the other answers it at once, and both
  keep showing Calling until the call can be heard, then go straight to it.
- **The call's small window has no button.** It opens by itself when you
  leave the tab during a call or meeting, and closes when you're back.

## Talk, poke, and people who answer (19 November)

- **"Talk", not "Call".** The button beside someone says Talk. Asking shows
  them "Ana wants to talk", with Not now and Talk; the asker sees "Asking to
  talk", and a no comes back as "Not now", not "declined". Walking up to
  someone and talking is what the office is for; "call" sounded like a phone.
- **Wave and Poke beside Talk.** A wave puts a hand up over you; a poke jabs
  a finger at them twice and they jolt, on every screen. The one poked gets a
  note with Poke back, and a system notification if the tab is hidden. Each
  button rests for a second and a half after a press, and the room limits
  them like waves, so neither can be used to flood someone.
- **People answer.** A character bobs when clicked (you included), waved at,
  or when their status changes; jolts when poked; and gives a small shake,
  without you walking over, when clicked while in a meeting you're not in.
  It's scale and tilt from the feet only, so it never fights walking, and it
  is skipped with reduced motion. Clicking someone else walks you over.
- **What you can do with someone grows out of their name tag** (later the
  same day). It was a bar beside them repeating their face and name, with
  line icons nobody could read as a wave or a poke. Eight layouts were tried
  on the floor: a bubble over the head, the same with words, a ring of
  buttons, only "Talk", a menu on click, the floor's corner, and the tag
  itself growing. The tag won: nothing new floats over the floor, the name
  stays where it was, and it reads as theirs.
  - Only the nearest person, and only once you've stood still a moment;
    moving shrinks it back into the tag, so passing people shows nothing.
  - Their dot and name, then 👋 and 👉 (the very hand and finger they'll
    see, named on hover), a message, and Talk. On a call with others: "In a
    call" and a message only.
  - The tags it would cover step aside, yours included (it joins the tags'
    declutter as the first, widest box). A wave that would land behind it is
    lifted over it: the page draws over the floor.
  - It is placed every frame after the camera moves, not through React, so
    it holds within a pixel of the tag and writes nothing while still.
- **No pulse on the incoming ask.** The face has a steady green ring; the
  panel already asks for attention.

## Settling in (27 November)

New people were dropped onto the floor and left to find everything. Now the
few things that make an office feel like yours are pointed at, one at a
time, where they're done: no tour, no modal, nothing to read first.

- **In order**: walk, your look, a desk of your own, making it yours, saying
  hi (whenever someone's beside you, ahead of the rest while it lasts, and so
  is the Claim chip of a free desk you're sitting at), your team (an office
  of two or fewer), then your calendar, only offered. Being walked somewhere
  you asked for (the dock's desk key) counts as walking.
- **One small card**: a coach mark in the dock's own style, joined to the
  very button or chip by a caret, with a few words and a × (the desk steps
  also show a thing off a desk), and a clear two-tone outline on the thing
  itself (the page's colour, then ink). It nudges toward the thing twice now
  and then; no pulse. It follows you in: the dock's key, then the row inside
  the open dock, then the Claim chip on the desk. Walking points at the floor
  itself: a clear tile a few steps away (never under a chair) gets the corner
  marks a click would (lib/WalkSpot), and the card reaches away from you.
  Ignored for 14 seconds it folds into the app's own small "something new"
  dot on the thing, without the outline; the dot, or hovering the thing,
  opens it again. The × leaves that step alone for good.
- **Done however it's done**, from the pointer or not, and found counts:
  opening the character creator or the desk's panel, or the Calendar page,
  is enough. Having a desk (once the room says it's yours, not when Claim is
  pressed: someone may have got there first) or a decorated desk counts by
  itself. Kept per browser, merged across its tabs. Walking
  counts only when you walk (a click or keys), not the walk in on arrival.
  Done while pointed at, a few square pixels in the office's colours pop off
  the thing and your character bobs, then a beat before the next.
- **Never in the way**: nothing shows while you're busy (a dialog, the
  character creator, the desk being decorated, the whiteboard, a call) or
  while a view covers the floor (Chat, People); the
  demo office's "make your own office" prompt now waits the same way
  instead of landing on top of a desk being decorated (lib/attention).
- **Only for someone new**: everyone in the demo office, and in an office
  whoever joined it in the last 14 days; and only for 14 days from the first
  pointer. Kept in the browser per person (`tf:settle:<id>`): walking, your
  look and saying hi are yours everywhere, a desk and inviting are per office.
  A demo guest who signs up keeps their id, so what they did there is done.

## Boards (3 December)

The gray panel on the meeting room's wall, which could only take ink, is
gone. Boards are now a proper whiteboard: pen, highlighter, eraser,
rectangles, ellipses, arrows, lines, text and notes, on a board without
edges, with select, move, resize, undo, copy and paste.

- **The whiteboards on the walls are the boards.** The asset pack's own
  whiteboard (board-chart) is what you walk up to; every one on the floor
  opens the office's one board, so two people at one and three at the other
  draw together. Walking up and pressing E, or pressing it from anywhere,
  opens it (a board behind desks is walked to as near as the floor allows),
  and the board grows out of the one on the wall, and shrinks back into it
  on closing (a transform, run by the browser off the page's thread, so it
  stays smooth while the board sets up). While anyone else is at it, the
  boards on the wall have a green outline: in use, seen from across the room
  (it was a "Drawing · Riley" tag under each, which read as clutter).
- **Tools that say what they are.** Light, like the board, whatever the app's
  theme: one toolbar along the bottom (select, hand, pen, highlighter,
  eraser, shapes in one menu, text, note), each named with its key on
  hover; colours and sizes just above it for the tool in hand or what's
  selected; a small bar over a selection (duplicate, front, back, delete);
  Close at the top left, undo bottom left, zoom bottom right. Who else is at
  the board is at the top right, overlapping faces, each ringed in the same
  colour as their pointer; pressed, their names. An empty board says where
  to start; a board with something on it opens framed to show it. On a phone
  the hand goes (two fingers move the board) and undo sits by Close.
- **One outline for anything you can use.** Chairs, boards: the same orange
  outline when you're near enough or point at it (lib/floorOutline).
- **Calls and meetings have their own.** In a call or a meeting, the dock has
  a Board key. Opening it pulls nobody in: the others see who's on it and a
  Join, as with an activity in a voice channel. The call's people sit in a
  column beside the board, two large pictures for a one-on-one. Two people
  share one board across their calls; a meeting's board is cleared when the
  meeting ends.
- **Each board is its own Durable Object** (worker-realtime board.ts), apart
  from the room, so a crowd drawing never holds up walking, calls or chat.
  The room only hands out a minute-long ticket and shows who's at which
  board. Shapes are rows in the board's SQLite, written once a stroke is
  finished; points of a stroke being drawn go to the others as they come,
  every 50 ms, and are never stored.
- **Changes show at once and can't conflict for long.** Your change applies
  on your screen first and is sent in a batch; the board applies changes in
  the order they reach it, and yours are put back on top of anyone's that
  land first, so every screen ends up the same. Shapes live in tldraw's
  record store (MIT, @tldraw/store); the editor, the renderer and the sync
  are ours, on the same model as tldraw's own sync:
  - the board counts a clock and remembers deletions, so a page coming back,
    or opening a board this browser has a copy of, is sent only what changed
    since (the whole board only when it's been too long);
  - a change the board can't keep comes back to its sender as the board has
    it, so nothing lingers on one screen;
  - others' changes are taken in once a frame however many arrive;
  - alone at a board, changes go every 0.6 s (with others, every 50 ms) and
    strokes being drawn aren't sent at all; whatever's waiting goes when the
    tab is hidden or the board closes;
  - a push stays under 400 KB (a connection takes 1 MB).
- **Strokes are packed**: the first point as 32-bit floats, each after as a
  16-bit step from the point as it reads back (so rounding never adds up),
  about 2.3 times smaller than JSON; within 0.01 px over 1,500 points. A
  stylus's own pressure is kept and draws the line. Stacking order is a
  fractional index (@tldraw/utils, MIT), ties broken by id, so shapes added
  at the same moment stack the same on every screen.
- **A tab in the background still sends.** The store tells its listeners
  once a frame, and a hidden tab has no frames: a change made just before
  switching away stayed in the tab, unsent, and a closed tab lost it. Every
  change now sets the next batch going, and the batch takes what the store
  has, frames or not.
- **What's kept, and for how long.** An office's board stays as long as the
  office; a meeting's goes when the meeting ends; a call's goes after 90 days
  nobody opens it; the demo office's is wiped once nobody is at it. The old
  whiteboard's strokes (in each room's own storage) were deleted on 3
  December.
- **The pointer that starts something finishes it.** A second pointer (a
  mouse resting on the board while a pen draws) used to join the stroke.
- **Fast however much is drawn.** Finished shapes are painted into tiles
  that are kept, so moving round the board only lays tiles out again, and a
  change repaints only the tiles it touches; what's moving is on a layer
  above. Measured on a board with 4,000 long scribbles all in view: panning
  takes 0.5 ms a frame against about 50 ms to paint every stroke each frame;
  opening it fills in over a few seconds at about 8 ms a frame (median)
  instead of freezing. A stroke is thinned to the points that matter when the
  pen lifts (a third of a pixel from the line drawn).
- **Desk owners' names open on hover too**, pointing at their chair or the
  face on the desk, as they do when you walk up.

## Small decisions worth remembering

- **The accent is ink, not a hue** (21 October). Emphasis comes from
  contrast (foreground on background); colour is kept for status (ok, warn,
  destructive) and for the floor itself, which brings plenty. The orange
  that was the accent everywhere read as generic; it stays only as `signal`:
  the logo's square and the plan bar's warning, where it means "look here".
- **The joystick's corner is still the floor** (27 November). On a phone
  the stick takes a thumb anywhere in the bottom-left corner, which used to
  swallow taps there, so you couldn't walk to that part of the floor. Now a
  press away from the waiting stick is a tap (passed through to the floor or
  the chip under it) unless it slides 10px or is held 220ms; then it's the
  stick, from where it landed. A press on the stick itself is the stick at once.
- **"Office", not "workspace".** The whole product is the metaphor (a floor,
  desks, walking over), "workspace" is Slack's and Notion's abstract word,
  and "virtual office" is what people search for.
- **Google sign-in first**, email behind "Continue with email": one tap, a
  verified email and a real name. Two equal choices slow people down.
- **No dashboard, no account page** (23 October). Everything happens inside
  an office: your profile and how you sign in are in its settings. The app's
  front door, `/home`, has nothing on it; it only sends you on: signed out,
  to the sign-in; with an office, onto the floor you were last on (else the
  busiest); with none, to making one, which also offers your team's office.
  The site's "Get started" goes there, so it suits someone new and someone
  coming back alike. `/`, `/dashboard` and `/account` redirect to it.
- **No passwords** (23 October). Email sign-in is a 6-digit code sent to the
  address, which also makes the account the first time, so signing in and
  signing up are one step. A password could already be reset by email, so it
  was never safer than the inbox; it only added a reset flow, lockouts and
  hashing. A code works when the email is read on another device, and email
  scanners can't use it up the way they open links. Codes last 10 minutes,
  take 5 tries, and an address gets 5 an hour. Sessions last 90 days from
  the last visit, renewed once a day, so people who keep coming back rarely
  need one; each sign-in is an email, and Resend's free plan sends 100 a day.
- **Google One Tap costs the worker nothing until it's used**: whether to show
  it comes from the browser alone (a hint saved when an account signs in),
  never from asking the API, which was one request per landing view and why
  the first version was removed.
- **One invite link per office**, good for as many people as there are seats.
  One-use invitations piled up unread, and a link sent to a group chat only
  worked for the first person. An invite is sent the ways people actually
  send things: a ready message for the team's chat, an email from their own
  address, the phone's share sheet. The link comes first with one button to copy it;
  a full office says so instead of showing a link that would turn people away.
- **A phone sheet closes the way its handle says**: pulled down past a point
  or flicked, it goes; a small pull springs back.
- **The doors' main button never moves**: every step is the same height, so
  people can keep pressing the same place, with a thumb on a phone.
- **No way out within a click's reach** (17 October). The menu under your
  face opened upward with Sign out as the item nearest the pointer, so a slip
  took you off the floor in front of your team; it now holds only your status
  and profile, and signing out lives in Settings › Signing in (a guest, with no
  account settings, still signs out from the menu). Leaving or closing an
  office is one quiet line at the foot of its settings, not a red card, and
  leaving, closing and removing someone each ask first, with staying as the
  button and going as plain words beside it. Closing also wants the office's
  name typed. An owner can hand the office to a teammate instead of closing it.
- **The office menu is for the office you're in**: invite, its plan, its
  settings, your other offices, a new one. The demo office isn't there, or on
  the screen after stepping out of an office; someone with an office has no
  use for it.
- **A status note says why you're away** (17 October). Most of a remote team
  is off the floor most of the day, and "Not on the floor" alone reads as
  absent; a few words and an emoji ("🌴 On holiday until Monday") answer the
  question before anyone asks it. The note shows on your name tag, the card
  when someone walks up, People, the presence dock and your menu, and stays
  while you're signed out. Picking one of the five usual notes fills it in
  with the time it usually lasts (lunch an hour, sick until midnight), as
  Slack's do, so a stale note doesn't sit there for a week; one save sets
  it. Guests don't get one.
- **A welcome, the same for every office** (17 October). Someone who has just
  joined sees it once, the first time they reach the floor: the office, the
  faces of who's in it, and one line on walking up to talk. An admin-written
  note was tried and dropped: one more thing to set up before an office
  feels finished, and most would have stayed empty. Not shown to the owner,
  or to anyone who joined more than three days ago.
- **Who can invite** is everyone by default, which is how a team grows
  without asking. An admin can limit it to admins, and then members see no
  invite button anywhere, and the empty floor stops telling them to send the
  link.
- **Colleagues find their team's office by their work email** (19 October).
  People from the same company were signing up on their own and landing on
  "make your office": on 19 October four people from one company signed up
  within the hour; two joined a colleague's office and two never got into
  any, and another company had two offices with different members. Now
  anyone signed in with a verified address at the domain of an office's
  owner sees "Your team is already here" before "make your own" (and on the
  new-office screen, and outside an office), and walks straight in: nobody
  has to be online to let them in. An admin can change that under Inviting,
  "People at your domain": have them ask first (a company with several teams
  might), when the request waits in People for the office's admins, with a
  count on the rail, and the asker's page walks them in the moment they're
  let in; or keep the office out of sight. A university's domain is out of
  sight until an admin changes it. A full office turns the next one away, as an invite
  would. Personal addresses (Gmail, Outlook, Yahoo, UOL and the like) never
  match, only the owner's domain counts, and only verified addresses do (by
  Google, or by signing in with a code sent to them).
- **Files, mentions and search in chat** (20 October), the three things that
  kept a team in Slack beside us; threads were left out. Files go in by the
  paperclip, a paste or a drop, start going up at once and are sent the
  moment they're there; a picture is made small in the browser first (2048
  pixels on its long side, WebP: a 20 MB screenshot went up as 1.6 MB) and
  takes its room before it loads. Up to four on a message, 10 MB each, for
  every office, free included. They're kept in a private R2 bucket and read
  only through the API after a membership check; anything that isn't a
  picture downloads rather than opens. A file goes when its message does.
  "@" offers the office's people, and the words stay plain ("@Ana Lima")
  with the ids beside them, so a typed name works too. In a channel only
  mentions are counted (on the rail and in the list); the rest only makes it
  bold, as in Slack, while a direct message counts everything. Search is
  in the ⌘K palette: words and file names in the office's channels and your
  own direct messages, case and accents folded, and picking a result opens
  the conversation at that message.
- **Voice messages** (30 October), for when typing would take longer. With
  the box empty, send becomes a microphone (or ⌘/Ctrl + Shift + Space, from
  anywhere in the conversation); recording keeps the box's shape: the line you
  type on shows the time and a waveform moving as you speak, delete takes the
  attachment buttons' place, and the same corner button sends. Escape throws
  it away and Enter sends it, up to 5 minutes. It goes up like any
  file (Opus in WebM, AAC on Safari, about 4 KB a second) carrying its
  length and 48 bars of waveform, so it draws before any sound loads, and it
  plays with seeking and 1×, 1.5×, 2×; one plays at a time. The demo office
  asks for an office instead, as it does for pictures.
- **The floor's nudges** (30 October) sit at the top of the floor between
  its two rows of controls, dark like them. A wave or an arrival is a slim
  pill with one button ("Wave back" turns to "Waved" and goes); a message is
  a card with who, where and how it begins, and a box that answers it from
  the floor. More than one stack, newer over older, and pointing at them
  spreads and holds them. One person still talking in one place stays one
  card with a count, rather than a pile.
- **The main meeting in #general** (30 October), the way a group call shows
  in a group chat: a card when the first person joins, with who's in, how
  long, and Join; when the last one leaves it says how long it ran and who
  came. Only the main meeting, not ones people start. The floor writes it,
  so it's no one's unread message and never notifies; whether it is still
  going is the floor's live word, so a card can't offer a meeting that has
  ended, and one left open by a restart closes when the floor next wakes.
- **Notifications for what's yours** (20 October): a direct message, a
  mention, a call or an ask into a meeting, a wave, shown by the system while
  the office is open in another window, and only then; in front of it, the
  sound and the floor's nudges say it. A busy channel never notifies or makes
  a sound, the same rule as the counts. One notification per conversation,
  replaced by the next, and a call's stays until it stops ringing. The
  browser is asked from a card in Chat (once there's someone to hear from)
  or from Settings, never on arrival. A message that lands in the open
  conversation while the tab is hidden stays unread until you're back. The
  installed app's icon carries the same count as the tab's title, and the
  menu under your face offers "Install app" whenever the browser can.
  With TinyFloor closed, direct messages and mentions still arrive, as Web
  Push: the office's chat sends one to each browser the person subscribed,
  but only if none of their tabs has the office open (an open tab says it
  itself, so nothing comes twice). No separate service: the chat object
  encrypts and signs each push with WebCrypto, one VAPID key for production
  and preview. A subscription belongs to the session that made it, so
  signing out stops it, and leaving the office stops its pushes; one the
  push service says is gone is deleted. Only browsers' own push services
  are accepted (Google, Mozilla, Apple, Microsoft). Calls and waves don't
  push: answering needs the office open.
- **Chat picks up where you left it** (19 October). Coming back to Chat
  opens the conversation you were last in, not #general; what you'd started
  writing waits in each conversation, across trips to the floor; typing
  anywhere on the page writes in the box; Up in an empty box edits your last
  message, and finishing the edit hands the cursor back. Sending always
  shows what you sent, links open, and on a phone Enter is a new line.
  (20 October) It goes there directly: the rail's Chat link is that
  conversation, so #general no longer shows for a moment first. Its messages
  are fetched as soon as the chat connects, and any conversation's when the
  pointer rests on it in the list, so most open with their messages already
  there; one that has to wait shows nothing (not its empty-conversation
  intro) and fades its messages in, and a message said after it opened eases
  into place. After a dropped connection the open conversation is read again,
  so what was said meanwhile appears. A file taken out of the box, or left in
  it, is deleted rather than kept with no message showing it. One attach
  button takes pictures and files alike; a second, pictures-only button would
  be clutter, and the system's picker already offers photos.
