# Calls and meetings: what we learned

What testing and research showed about calls, September to November 2026.
How they're built is in `lib/CallManager.ts`, `lib/SfuMeeting.ts` and
`worker-realtime`; what they cost is in `costs.md`.

## Two kinds of call, two services

- **Walking up to someone** is a one-to-one call through Cloudflare's TURN
  relay. The room passes the WebRTC handshake; the API hands out short-lived
  TURN credentials (four hours). Each refresh, before they run out, goes to
  every call open, which gathers again through them: the relay drops an
  allocation soon after its credentials expire, and calls once kept the
  first set for good. A ringing call carries nothing either way, even with
  the microphone already open for a meeting's preview, until it's answered.
- **Three or more is a meeting**, through Cloudflare's SFU: everyone sends
  once, the SFU forwards. The room opens SFU sessions server-side, so browsers
  never hold the app credentials. Walking up to a third person while on a call
  offers a meeting instead.

## Always relayed

In testing, direct peer-to-peer connections almost never worked (firewalls,
NATs, mobile networks), and the relay carried nearly every call anyway. So
calls are relay-only (`iceTransportPolicy: "relay"`): one path, faster setup,
the same behaviour on any network.

## UDP first, TCP only when needed

Offered every relay address, Chrome often settles on TCP, where one late
packet holds up all the rest. Measured on 28 September: voice arriving up to
a second late, a fifth of it patched over. Calls now offer only the relay's
UDP addresses; TCP and TLS join after 2 s without a UDP address of our own,
or 4.5 s without a connection (`widenRelay`), on both ends at once. Counted
from when both sides agreed.

Those were 3.5 s and 10 s, and only the end that noticed widened. In testing
(November) the relay's UDP side didn't answer one end in about a third of
calls, and over UDP two relays sometimes never connected: calls waited out
the 10 s, and the other end its own timer after that, for 11–13 s. A
connection over UDP takes under a second when it works.

## Answering a call

A call used to show as on the moment it was answered, but the connection was
only started then: the offer, the relay, the encryption handshake, the
microphones. Measured from pressing Answer to hearing each other: 2.5–13.7 s
(median 5.7), while the call already looked live. What people said first was
lost.

- **The connection is made while it rings**, on both ends, with nothing sent
  on it. The caller's microphone opens when they call; the other person's
  only when they answer, never while it rings. On answering, only the voices
  have to start: 0.35–1.1 s to hearing each other (median 0.4 and 0.7 s, the
  two directions).
- **A call shows as connected only once the other's voice is arriving** (their
  audio track's first packets), with "Connecting..." and a faded face until
  then, and the connect sound when it's ready. Linked but silent for 6 s (no
  microphone on their end), it counts as ready anyway.
- Declined, cancelled, busy or unanswered, the ring's connection closes on
  both ends and the caller's microphone is let go.
- An older app on the other end, during a deploy: the answer carries `early`
  when the answering end took the ring's offer; without it the caller offers
  again after the answer, so calls still connect (in 4–6 s, as before).
  Guessing from a missing reply instead broke calls answered within moments,
  whose reply was still on its way.

## Voice sent twice (RED)

Each voice packet carries the one before, so a lost packet is still heard. In
the same tests the audible gaps fell from 8–9 per half minute to 0–1. It
costs ~30 kbps more, about 0.03 GB per call-hour.

Chrome's stats name the codec as plain `audio/opus` even when RED is on,
which makes RED look inactive. The bitrate shows it working: measured on
4 November in Chrome 156, a voice sent 66 kbps with RED and 32 kbps without.

## Silence costs almost nothing (DTX)

Opus can stop sending while nobody talks (DTX), but only if the receiver asks
for it with `usedtx=1` in its SDP. Browsers don't ask by default, and neither
does the SFU, so we add it to what each side applies (`lib/sdp.ts`). Measured
on 3 November:

- Silence goes from ~30 kbps to ~1 kbps; speech is unchanged at 60–70 kbps
  with RED. Through the app, with pauses and noise: 59 kbps while quiet
  before, 12 after.
- A call with ordinary pauses sends ~30% less (34 and 29 kbps per side, from
  48 and 42).
- No gaps from it: over alternating runs through the relay, audible gaps were
  0.8% with DTX and 1.2–2.1% without.

## Noise removal

The microphone goes through GTCRN, a small speech-enhancement model
(MIT licence, `@sapphi-red/web-noise-suppressor`), in an AudioWorklet before it's
sent (`lib/noiseFilter.ts`). The setting "Noise suppression" switches it; if
it can't start, the raw microphone is sent. Compared on the same noisy
recording, 3 November:

| | Browser's own | RNNoise | GTCRN |
|---|---|---|---|
| Key clicks, below speech | 8 dB | 29 dB | 29–46 dB |
| Fan hum, below speech | 41 dB | 58 dB | 70 dB |
| Speech kept (match with clean) | 0.92 | 0.95 | 0.97 |

None of them removes a dog's bark. GTCRN costs ~5% of one core. Details
that matter:

- **The call never waits for it.** Loading the filter (code, model, worklet)
  took 5–7 s on a first call, and the microphone waited: the start of every
  call was silent. Now the microphone goes out as it is at once, and the
  filtered track replaces it when it runs (0.4–1.8 s from the microphone
  opening to the call having it, as without the filter). The filter starts
  loading while the call rings or a meeting is joined.
- **Muting applies to what's sent**, never to the microphone under the
  filter: a call started muted, then unmuted, was otherwise silent.
- **A filter that goes silent is taken out** (28 November). Until its model
  loads, and for good if loading fails or it throws, the worklet sends exact
  silence while the microphone under it hears you. Once a second the sound
  going in and coming out are compared; sound in and exact zero out three
  times running, and the microphone goes back in its place, muted as it was.
  A working filter turns noise down to very little, never to exact zero.
- The filter's output must be forced to mono, or the voice arrives 6 dB
  quieter (the worklet leaves the second channel silent).
- The package must be imported only in the browser: it breaks server
  prerendering.
- The browser's own `voiceIsolation` is asked for as well where it's
  supported.

## Who's talking

The talk light and the meeting stage read the microphone's level against a
noise floor that follows the room: it falls quickly and rises slowly, so a fan
becomes "the room" within ~10 s and a voice over it still stands out by
12 dB. Sharp sounds (crest above 19 dB, like key clicks or a dropped pen) are
never talking. Talking starts once 300 ms of the last 600 were loud, and
ends after a pause (`lib/speech.ts`): a dog's bark (about 250 ms, as loud and
smooth as a voice, and not removed by noise removal) used to light people up
and put them on the stage. Before all this, a fan or typing kept people on
the stage: with only room noise, the talk light came on 4–5 times in 46 s
(10 s lit); now 0–2 times (1.7 s).

## Meetings recover on their own

A meeting connection that fails, or stays disconnected for 8 s, rejoins the
same meeting on a fresh connection, without sounds and keeping the
microphone, camera and shared screen. A second loss within 20 s is left
alone, so a dead network doesn't loop.

The room's own connection coming back (a network blip, or the room
restarting, which drops everyone at once) rejoins the same way: before, it
left the meeting and joined afresh, with the leave and join sounds, and the
shared screen and camera went off. Measured with a screen and a camera on,
both sockets dropped at once: before, three sounds and both off for good;
after, no sounds, both still on, and the screen reaching the other person
again within a few seconds. A call with one person goes on through it: the
other end waits 12 s for them back on the floor before ending the call.

## Everyone heard, and sooner

Repeated two-person meetings through the real SFU (November, on a lossy
connection) found people who stayed unheard for the whole meeting, about one
meeting in four, and voices that took 5–15 s to arrive. Four causes, all in
the code before too, each fixed:

- **A track asked for before it's live** (its owner's connection still
  opening, or the microphone not yet open) fails with
  `not_found_track_error`, and was never asked for again. Now it is, from
  0.3 s and half as long again each time, up to 4 s apart, for a minute.
- **Requests out of order.** The browser sends its answer to the SFU's offer
  and its next request back to back; the room handled them at once, the SFU
  got a new track before the answer, refused it, and could leave the session
  stuck. The room now passes each person's requests to the SFU one at a
  time, in order.
- **One failed track failed the whole request.** Asked for two tracks with
  one not live, the SFU still offered the other; the room dropped that offer,
  and the session waited for an answer that never came. Now the offer goes
  through, and the failed track is named to be asked for again.
- **The connection opened late**, only after the microphone had. It now opens
  on joining, its slots filled when the microphone is ready.

## Joining a meeting

Measured locally through the real SFU, Join to the first voice took 5–6 s,
and in half the runs one side never heard the other at all. Now about 1.7 s
both ways, 8 joins out of 8 (most of what's left is the room reaching the
SFU's API from a laptop; from Cloudflare it is shorter). What changed:

- **Connected before Join.** The meeting's own page, an invitation ringing,
  and standing in the meeting room set up the connection to the SFU ahead
  (the room takes a publish before joining, mic and camera only, and tells
  the meeting of it on joining); the meeting's page opens the microphone too,
  its level showing on the mic button. Join then only has to ask for the
  others' voices. Not joining, the connection goes 5 s after the page does.
- **The page's first connection freezes it for about a second** (Chrome
  setting up WebRTC, headed and headless alike; the next one takes 1 ms).
  It happened just after Join was pressed; now on the pre-join page, while
  nothing moves.
- **Your voice is sent while you are alone** (with the mic on). Started only
  when someone joined, at the moment the connection was renegotiated for
  theirs, the SFU never found it: `not_found_track_error` for as long as they
  tried. Sending to the SFU costs nothing (only what it forwards does), and
  video still waits for someone to see it.
- **Unmuting asks for the voice again**, for someone muted since they came,
  whose voice was asked for until the tries ran out.
- **Who has what on isn't queued** behind that person's SFU requests: a
  camera switched on reached the others a second or more late.
- **Someone's SFU requests go strictly one after another** (28 November). A
  request that hangs fails by itself after 8 s (`sfu_timeout`) and the next
  goes after it; the queue used to let the next go after 10 s while the first
  could still be changing the same session.
- **Leaving closes everything** at the SFU: what you sent and what you were
  receiving (a client that kept its connection kept receiving the meeting),
  and a connection made ready ahead of joining when you go. A subscription the
  SFU answers after you left, or switched meetings, is closed, not offered.
- **A meeting left empty is kept 15 s, unlisted**, so its last person coming
  straight back (a lost media connection is made again by leaving and
  joining) finds it; joining a meeting that's gone ended it for them.
- **The SFU's own renegotiations say so** (`renegotiate`): a quality change's
  offer was taken for a subscription's reply, whose tracks were then never
  matched to people.
- **A camera for a big card starts on its middle layer** (360p), a small
  card's on its smallest, and steps up once pictures come in. Asked for the
  sharpest straight away, it showed nothing while the sender's browser held
  that layer back for bandwidth, once for 20 s; the SFU didn't fall back to
  the layers it had. The middle layer needs little bandwidth, and one that's
  off gets the smallest from the SFU until it's on. No picture within 6 s, it
  goes down to the smallest for 15 s, as does a step up with no new picture
  for 3 s. Measured 22 December, one viewer on the Meetings page, the local
  stack on Cloudflare's SFU: the first picture came at 3.2–3.4 s either way,
  but 640 wide instead of 320, and 1280 followed at about 6.3 s. The three
  seconds before full size used to be 180p stretched over the stage.

While a voice is on its way the person's card says Connecting, and a
connection that drops says Reconnecting at the top of the stage and on the
floor's card.

**A floor call outlives a dropped connection to the room** (December). The
media runs between the two browsers, so only the signalling is lost for a
moment. The room used to answer any signal for someone away with "call
ended": muting while the other side reconnected ended the call on your side
only, and they came back still in it, showing your mic as it was ("shown as
muted, but wasn't", seen in a real office). Now only a ring or an answer is
refused; signals for someone away are dropped, what each side has on is
sent again when they're back (and every 30 s), and a call ended while they
were away is ended again on their side when their first signal arrives.

## The call in a small window

A call or a meeting can sit in a small window that stays on top of other
apps (Chrome's Document Picture-in-Picture): the person talking, or a
shared screen, your camera in the corner while it's on, the time, and mic,
camera and hang up. It opens by itself when you leave the tab during a call
or a meeting, where Chrome allows it (its automatic picture-in-picture for
pages using the camera or microphone), and closes again when you come back;
hanging up closes it. There is no button for it (since 18 November): it's
there when you've gone, and only then. Chrome decides when a page may open
it: in a fresh profile driven by automation (Playwright, or Chrome's
DevTools socket with a real tab switch) it didn't open for Google's own
sample either, so it can only be checked by hand. Firefox and Safari have no
such window.

The meeting's card on the floor is the same small dark card: who's talking,
the meeting and its time, pressed to go back to it. The mic, camera and leave are in the bar right below it, so the card
doesn't repeat them.

## Simulcast layers named in order

When a viewer's bandwidth runs short, the SFU steps down through the layers
by name, a before z. Named h, m, l, a camera went from 720p straight to
180p, skipping 360p. The layers are now a, b, c, sharpest first; clients
still on h, m, l keep working (the room asks each in its own names).

## Layers nobody watches are not sent

Every camera sends three layers (720p, 360p, 180p), and the SFU forwards
each viewer the one it asked for. In a meeting of twenty-four, most people
have it in a background tab and watch no video, so most layers went nowhere.
The room knows what everyone watches, and now tells each camera which of its
layers anyone does; the others are turned off at the sender
(`syncLayers` in room.ts, `applyLayers` in SfuMeeting.ts).

- The 180p layer always stays on: a new viewer sees something at once, and
  the SFU has a layer to step down to.
- Whoever is talking, or talked in the last minute, keeps all three. A layer
  turned back on reaches the viewer only about 8 s later: the sender has it
  running within a second, the SFU waits before forwarding it, and asking
  again doesn't hurry it. Speakers are who the stages put in front, so their
  sharp layers are already running when a viewer asks.
- Layers set while a negotiation is under way can come back on when it
  completes; they are set again once the connection is stable.

Measured on 15 December, twenty-four test participants from one machine,
cameras playing conference footage (Xiph's test clips): a camera nobody
watches sends ~95 kbps instead of ~400, and spends about a tenth of the
encoding time (122 ms/s against 966). What viewers receive is unchanged, so
egress is too; the saving is the sender's laptop and upload.

## Big meetings, measured against preview

On 15 December, headless test participants on a separate server joined
the preview stack (API, realtime worker, Cloudflare's SFU and TURN) in
one office. They ran the app's own meeting client and stage, played
Xiph conference clips as cameras and spoke in turns from a scripted
conversation. Runs used 4 to 16 participants, joining one by one or all at
once, with everyone on the meeting page or a mix of stage, phone, board
and hidden views.

- Joining took 0.4–1 s (median) and at most 2.7 s, also when 16 joined at
  once. The first video arrived after about 2.2 s, or 4.3 s (7.3 s at
  worst) when everyone joined together.
- No packets were lost. Freezes stayed at 0.2–0.4% of the time and voice
  concealment at or below 0.5%, except where the test machine ran out of
  CPU (up to 2%).
- Each viewer received about 1.5 Mbps in an eight-person grid, and
  0.8–1.3 Mbps in the speaker view (nine people or more). The speaker view
  shows at most four cameras, so what a viewer receives no longer grows
  with the size of the meeting. A hidden meeting received voices only, at
  about 0.35 Mbps.
- A camera sent 0.8–1.3 Mbps while its owner had spoken in the last
  minute, and about 0.1–0.2 Mbps otherwise.
- Each participant needed about 0.3 of a CPU core, or about 0.5 with a
  camera, because the test machine encodes VP8 in software. A shared
  12-thread server could hold about 12 participants before the senders
  ran short of CPU and lowered their own quality. Figures from the runs
  where that happened are left out above.

Fixed after those runs, then measured again on preview (10 people, 3
cameras, 2 phones and a board):

- In a meeting the grid holds (nine people or fewer), nobody is shown above
  360p, so a speaker no longer encodes and uploads 720p. They keep 360p for
  phones and boards. A camera there now sends 160–470 kbps instead of
  about 1.2 Mbps.
- When a viewer asks for a layer that is turned off, the SFU gives them the
  next one it has ("the next available RID in alphabetical priority
  order") and stays on it after the asked-for layer comes back. Phones
  asking 360p got 720p for whole runs, and big cards stayed at 180p. Now
  the room asks the SFU again 10 s after it turns a layer back on, and
  once more 15 s later (`askAgainLater` in room.ts). The layers each
  camera was told are saved on its socket, so this survives hibernation.
  After the fix, phones and boards got the 360p they asked for 97–100% of
  the time, viewers on the stage got 720p 93–94% of the time, and a new
  speaker reached the asked-for layer after 2 s (median).
- The side column ranked people by who spoke most recently, before
  whether their camera was on, so people who had spoken long ago with
  their camera off kept cameras that were on out of view. Now people who
  talked in the last 30 s come first, then cameras, then everyone else.
  The stage looks again when that 30 s runs out. A phone has room for one
  person beside the big card: when two people with their cameras off trade
  words, it shows them and no video, which is intended.

People who send a camera themselves got the speaker at 720p only 10–37%
of the time, against 93–94% for everyone else in the same run: the SFU
stepped them down to 360p on its bandwidth estimate (`priorityOrdering:
"asciibetical"`). With `priorityOrdering: "none"` they got it 90–97% of the
time, and everyone else 93–98%.

Without the SFU's step-down, a viewer on a weak link would get the layer
they asked for even when it doesn't fit. So the viewer's browser judges each
camera it receives once a second (videoStrain.ts): packets lost, the picture
frozen, or packets arriving with nothing new to show. Three such seconds
within five step that camera down a layer. Lost packets mean the link is
short, so no camera is asked for above that layer for 20 s (twice as long if
it happens again within two minutes, up to 160 s). A picture that only froze
may be the sender's or this computer's doing, so only that camera is held.

Measured on preview, 10 people, 3 cameras, two viewers relayed through a
TURN server that carried at most 900 kbps each way:

| two capped viewers | without the check | with it |
|---|---|---|
| packets lost | 41–46% | 13–18% |
| time frozen | 9–15% | 2–3% |
| big card, frames per second | 8–11 | 15–16.5 |
| voice concealed | 3% | 0.5–1% |

What loss remains came with every video already at 180p and the lab's nine
voices taking about 240 kbps (they talk all the time; real meetings send
little from quiet mics), so that link can't carry the meeting at any layer.
At 1.5 Mbps the check left 720p alone: 0.7–1.3% loss, one step down in two
and a half minutes for one viewer and none for the other.

## Voices asked for together

Joining a meeting of twenty-four, the newcomer is told of twenty-three
voices one by one, and asked for each on its own: twenty-three requests to
the SFU, each with an offer to answer. Now voices asked for while a request
is still going go out together in the next one (up to 30). Joining
twenty-four people, the requests fell from 694 to 307, and the last to
join heard everyone within 2–10 s.

## A session the SFU stopped answering

With many people joining at once, a request to the SFU that took longer than
the room waits (8 s) could still have gone through: the SFU's session then
waited for an answer the browser never got the offer for, and refused every
request after it (`invalid_session_description`, then `session_error`). The
client kept asking, and the person stayed unheard until the connection
dropped about 30 s later. Those two errors now count as a lost connection,
and a new one is made at once (`BROKEN_SESSION`). In the same twenty-four
person joins, 4–9 sessions broke before the voices were asked for together;
none after.

The slow replies came from the local worker running next to twenty-four
browsers: Cloudflare's API itself answered 24 requests at once in ~200 ms.

## Screen sharing

Measured by sharing a real browser tab (an editor with code and a document
of 13px text, on a 2880×1800 laptop screen) and comparing what the other
side received, frame by frame, with the tab itself. What was wrong:

- **A call showed the screen as a small card**, received at 320×180 and
  5 fps until clicked: unreadable, and most people never click.
- **Capped at 720p and 10 fps**: 13px text is soft at 720p, and scrolling
  was a slideshow.
- **Meetings forwarded the thumbnail to the stage.** A still screen sends
  next to nothing, so the SFU's estimate of the viewer's bandwidth stays
  low, and with the camera's rule (step down when bandwidth looks short) it
  forwarded the 320-wide layer to someone watching full size. Screens now
  keep the layer asked for (`priorityOrdering: "none"`).

Before and after, through the real app, two runs each (4 November):

| | Before | After |
|---|---|---|
| Call: text match 8 s into sharing | 0.55 (small card) | 0.90 |
| Call: full size after | 19 s (when clicked) | 5 s |
| Call: frames a second while scrolling | 1.3 | 6.9 |
| Meeting: picture on the stage | 1280×672, thumbnail often | 1768×928 throughout |
| Meeting: frames a second while scrolling | 5 (one run froze) | 13 |

What changed: a shared screen opens big on a call; up to 1080p at 15 fps;
calls send it in AV1 where both browsers have it (VP8 otherwise; meetings
stay on VP8, which every viewer can decode); the picker doesn't offer
TinyFloor's own tab, and Chrome's bar can switch tabs without stopping.

Codecs on the same screen, same machine (loopback, 4 November):

| | Text match | Bitrate while scrolling |
|---|---|---|
| VP8, 720p 10 fps (before) | 0.93 | 1.4 Mbps |
| VP8, higher resolution | 0.99 | 1.7 Mbps |
| H.264 (hardware encoder) | 0.996 | 0.5 Mbps |
| AV1 | 0.996 | 0.25 Mbps |
| VP9 (hardware encoder) | 0.96 | 1.2 Mbps |

The camera on a call is sent in VP9 where both browsers have it (VP8
otherwise). Conference clips (Xiph) through a loopback at the call's 800 kbps,
received frames compared with the frames sent (22 December):

| Clip | Codec | Width sent | PSNR | SSIM | Encoding per frame |
|---|---|---|---|---|---|
| johnny | VP8 | 960 | 33.7 dB | 0.921 | 3.1 ms |
| johnny | VP9 | 1280 | 36.7 dB | 0.948 | 5.5 ms |
| johnny | AV1 | 1280 | 37.0 dB | 0.953 | 5.2 ms |
| fp1 | VP8 | 640 | 36.5 dB | 0.948 | 3.4 ms |
| fp1 | VP9 | 1280 | 38.5 dB | 0.959 | 6.5 ms |
| fp1 | AV1 | 1280 | 39.8 dB | 0.967 | 10.6 ms |
| sara | VP8 | 960 | 36.3 dB | 0.961 | 3.4 ms |
| sara | VP9 | 1280 | 39.2 dB | 0.971 | 6.0 ms |
| sara | AV1 | 1280 | 39.6 dB | 0.974 | 8.3 ms |

At the same bitrate VP8 can't afford 720p and drops to 640–960 wide; VP9
and AV1 keep 720p, 2–3 dB better. VP9 takes about twice VP8's encoding time
(still ~15% of a core at 24 fps), AV1 more and less evenly, and older
computers have no AV1 decoder, so the camera uses VP9. Under CPU pressure
the browser lowers the resolution itself. Meetings stay on VP8: every viewer
would decode it, and each sender encodes three layers.

Two things that aren't obvious:

- **Bitrate matters more than resolution once the network is involved.**
  After a still screen, the first scroll's burst made the connection's
  bandwidth estimate collapse (3.9 Mbps to under 0.1) and take ~20 s to
  recover: the picture lagged seconds behind. AV1 needs a fifth of VP8's
  bitrate for the same text, which is why calls use it.
- **H.264's quality depends on the machine's encoder**, and VP9's hardware
  encoder did worse than VP8 on text, so neither is used.
- **A still screen on a call settles at 0.90**, against 0.996 in the lab:
  through the relay the encoder stops refining once the connection's
  bandwidth estimate is low. Readable, not pin-sharp.
- **Meetings now cost more while a screen scrolls**: about 2.5 Mbps to each
  viewer, against 1.5 before (when it showed at all). A still screen is a few
  tens of kbps either way.

## A picture that's stretched or stopped

- **Stretched well past its size** (more than 2.6 device pixels per frame
  pixel, as while a card waits for a sharper layer), a camera is softened a
  touch: 0.3 px of blur per CSS pixel of stretch, at most 2 px. Blown-up
  blocks read as broken; a soft picture reads as one coming into focus.
- **No new frame for 1.2 s**, the picture goes blurred and dim under the
  person's own picture until frames come back (about 0.3 s after they do).
  A face stuck mid-blink is the worst a call shows. Shared screens are never
  judged frozen: a still screen sends no frames. A tab coming back from the
  background isn't a freeze either.

Checked on a call between two browsers: video stopped at the sender, the
card went quiet within 2.5 s and came back within 2 s of the video
resuming; a running call never showed it.

## Talking while muted

With the microphone off on a call or in a meeting, a copy of it is listened
to on the device, and talking into it brings up "You're muted · Unmute" for
5 s, at most once in 20 s. Nothing is sent. It waits for a second of talk
within two: with the talk light's 300 ms, room noise alone (fan, keys, a
dog) brought it up once in 45 s; with a second, never in three runs.

## Microphones and cameras that change mid-call

Unplugging the microphone in use used to leave the call silent; plugging in
headphones (which become the system's default) didn't move the call to them;
a microphone or camera picked in Settings took effect only at the next call,
and one picked last week and unplugged since failed the call outright. Now
the call reopens the default microphone when its own goes, follows the
system's default, switches to what's picked in Settings at once, turns the
camera off when it's unplugged, and falls back to the default device when the
picked one is gone.

## Audio first

- **Slack huddles launched with no video at all**, and still start audio-only
  in a small window. By mid-2022, 44% of paying enterprise customers used
  them weekly (Wired). Discord's voice channels are the same. Quick talk is
  audio; video is for when there's something to see.
- Our camera used to start on and be remembered, so every call started on
  video, which nobody chose and which costs 5× voice. Now **a call starts with
  voice, the camera is a button, and it's off again at the next call**. The
  mic preference is remembered; the camera isn't.
- Echo cancellation and noise removal run in the browser; no audio is
  ever processed on a server.

## Google Meet, tried and dropped

On 25–27 September we built meetings that opened the office's Google Meet
instead of our own. Taken out because:

- **Meet can't be embedded**: framed, it answers 403, and there's no embed
  SDK. It always opens in another tab.
- **Free Gmail organisers are cut off at 60 minutes** for groups of three or
  more.
- Creating Meet spaces needs `meetings.space.created`, a sensitive scope:
  Google verification, or an "unverified app" screen for everyone.
- Alternatives were no better: `meet.jit.si` no longer allows embedding and
  JaaS's free tier is 25 monthly users for the whole app; Zoom's SDK needs a
  Zoom account per participant and cuts free group calls at 40 minutes.

Once a meeting only receives what's on screen (`costs.md`), our own SFU
became cheap enough, and meetings stayed in TinyFloor.

## The meeting stage

Copied from Meet's spotlight: one big card and a column beside it. What's
not obvious from the code is the timing: the big card switches to a new
speaker only once the previous one has paused for 1.2 s and has been up for
at least 2.5 s. Faster than that and the stage flickers on every "mm-hm".
Who's talking comes from each person's own microphone, as a short on/off
message, never as streamed audio levels.

## Floor calls turned out to be one to one

We planned for groups standing together on the floor (a mesh through TURN,
everyone receiving everyone). In practice a call is two people and groups go
to meetings, so the floor never needed speaker-only video.
