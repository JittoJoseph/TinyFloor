import {
  LAYER_RID,
  MEDIA_KINDS,
  SUBSCRIBE_BATCH,
  type MediaFlags,
  type MediaKind,
  type SfuClientMessage,
  type SfuPulled,
  type SfuServerMessage,
  type VideoKind,
  type VideoQuality,
} from "shared-protocol/messages";
import { simulcastEncodings } from "./media";
import { withOpusDtx } from "./sdp";
import { SHARPNESS, VideoStrain } from "./videoStrain";

export interface MeetingPeer {
  id: string;
  name: string;
  /** Everyone's voice is received, muted too, so one unmuted is heard at once: a muted mic sends a stand-in (~1 kbps). */
  audio: MediaStream | null;
  /** Only while it's received (`want`). */
  camera: MediaStream | null;
  screenStream: MediaStream | null;
  connected: boolean;
  mic: boolean;
  cameraOn: boolean;
  screen: boolean;
}

export interface VideoWant {
  userId: string;
  kind: VideoKind;
  quality: VideoQuality;
}

export type MeetingLink = "connecting" | "connected" | "reconnecting";

interface PeerMedia extends MeetingPeer {
  /** What they publish, as the room announces it. */
  published: Set<MediaKind>;
  /** The SFU session it's on: a new one means what we received of the old one is dead. */
  session?: string;
  /** Our receiving transceivers for their tracks. */
  mids: Partial<Record<MediaKind, string>>;
  /** What changing the layer of their received video needs (the route's pull token). */
  pulls: Partial<Record<VideoKind, string>>;
  tracks: Partial<Record<MediaKind, MediaStreamTrack>>;
  quality: Partial<Record<VideoKind, VideoQuality>>;
  pending: Set<MediaKind>;
  /** Not asked for again until then: a retry is due, or the room or SFU refused and asking again won't change it yet. */
  heldUntil: Partial<Record<MediaKind, number>>;
  /** Whether the room has said what they have on (`media`); until then their voice is asked for anyway. */
  flagsKnown: boolean;
}

type Item = { peer: PeerMedia; kind: MediaKind; quality?: VideoQuality };
type Grant = Extract<SfuServerMessage, { op: "grant" }>;
type PullResult = { session: string; sdp?: string; tracks: SfuPulled[]; failed: { userId: string; kind: MediaKind; code: string }[] };
type RouteOp = "publish" | "pull" | "answer" | "layer" | "close";

class RouteError extends Error {}

/** The route's own requests take at most two SFU requests (8 s each at worst, sfu.ts); a close may be tried twice. */
const ROUTE_TIMEOUT_MS: Record<RouteOp, number> = { publish: 15_000, pull: 15_000, answer: 10_000, layer: 8_000, close: 12_000 };
const GRANT_TIMEOUT_MS = 10_000;
const NO_REPLY = "no_reply";
/** Whether the SFU did what was asked is unknown: that session can't be trusted with the next request. */
const UNKNOWN = new Set(["timeout", "network", "sfu_timeout"]);
/** The SFU's word for a session that no longer takes requests, and the route's for a session that isn't ours any more. */
const BROKEN_SESSION = new Set(["invalid_session_description", "session_error", "unauthorized"]);
/** A publish that failed short of the SFU (or was refused by it) is tried again once, a moment later, with the same offer. */
const PUBLISH_TRIES = 2;
const PUBLISH_RETRY_MS = 1_000;
/**
 * A track asked for too soon (its sender still connecting, a microphone still
 * opening) isn't found until its first packets arrive: it is asked for again,
 * from 0.3 s, half as long again each time, up to 4 s apart, for about a
 * minute. Five tries once left someone slow to connect unheard all meeting.
 */
const SUBSCRIBE_RETRIES = 20;
const SUBSCRIBE_RETRY_MS = 300;
const SUBSCRIBE_RETRY_GROWTH = 1.5;
const SUBSCRIBE_RETRY_MAX_MS = 4000;
/** Refusals that asking again won't change. */
const FINAL_ERRORS = new Set(["video_paused", "too_much_video", "no_tracks", "no_track", "bad_request"]);
/** Refused for good, or out of retries: not asked for again for this long, unless something changes (`unhold`). */
const REFUSED_HOLD_MS = 30_000;
/**
 * A video slot left with nothing waits this long for its stand-in: its viewers keep
 * the last picture until the room says the camera is off, where a black frame could
 * reach them first. Well inside the SFU's 30 s.
 */
const STAND_IN_AFTER_MS = 10_000;
/** Someone whose room connection dropped is out of the meeting for the room, but their media still flows: kept this long. */
const DEPART_GRACE_MS = 20_000;
/** A close that failed is tried once more; failing again, the receiving connection is made again so nothing unwanted keeps coming. */
const CLOSE_TRIES = 2;
/** Disconnected this long, and the connection counts as lost: Chrome takes far longer to call it failed. */
const LOST_AFTER_MS = 8_000;
/**
 * A receiving connection made again (recvLost) asks for everything again
 * after a moment spread over RECV_SPREAD_MS, so a meeting's worth of people
 * whose sessions the SFU dropped at once don't all ask at once; and not
 * sooner than RECV_REBUILD_MS after the last time, so one that keeps breaking doesn't spin.
 */
const RECV_SPREAD_MS = 1500;
const RECV_REBUILD_MS = 5000;
/**
 * A camera steps up once pictures are coming in. Asked for the sharpest
 * straight away, it showed nothing while the sender's browser held that layer
 * back (until it knows there's bandwidth), sometimes for 20 s: the SFU didn't
 * fall back. Stepped up and no new picture after STEP_UP_GRACE_MS, it goes
 * back down for STEP_UP_BACKOFF_MS.
 *
 * A camera for a big card starts on the middle layer, not the smallest: 180p
 * stretched over the stage was the blurriest moment of every meeting. That
 * layer needs little bandwidth, so a browser sends it almost from the start,
 * and a layer that's off (not a recent speaker) gets the smallest from the SFU
 * until it's on. No picture within FIRST_PICTURE_GRACE_MS (the first one takes
 * about 2.7 s), it goes down to the smallest like any other step.
 */
const LAYER_CHECK_MS = 1000;
const STEP_UP_GRACE_MS = 3000;
const FIRST_PICTURE_GRACE_MS = 6000;
const STEP_UP_BACKOFF_MS = 15_000;
/**
 * A camera layer turned back on reaches the SFU's viewers some 8 s later.
 * Until then a viewer who asked for it gets the next one the SFU has, and the
 * SFU stays on that one after the asked-for layer arrives: so it is asked for
 * again once it's had time to, and once more a little later.
 */
const LAYER_BACK_MS = [10_000, 25_000];
/**
 * What a sending slot carries when it has nothing to send: Cloudflare drops a
 * published track that gets no packets for 30 s, and everything pulled of it
 * with it: a camera turned on after a while alone was never seen, a voice
 * unmuted after a while never heard. A tone at -120 dB (never the microphone;
 * exact silence sends no packets at all, and DTX keeps this to ~1 kbps) and a
 * black frame a second, which the stage never shows (cameraOn).
 */
class StandIn {
  private audio?: { context: AudioContext; track: MediaStreamTrack };
  private video?: { tracks: Partial<Record<"camera" | "screen", MediaStreamTrack>>; source: CanvasCaptureMediaStreamTrack; timer: ReturnType<typeof setInterval> };

  voice(): MediaStreamTrack | null {
    if (!this.audio) {
      if (typeof AudioContext === "undefined") return null;
      const context = new AudioContext();
      void context.resume().catch(() => {});
      const out = context.createMediaStreamDestination();
      const hum = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 1e-6;
      hum.connect(gain).connect(out);
      hum.start();
      this.audio = { context, track: out.stream.getAudioTracks()[0] };
    }
    return this.audio.track;
  }

  picture(kind: "camera" | "screen"): MediaStreamTrack | null {
    if (!this.video) {
      if (typeof document === "undefined") return null;
      const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
      canvas.getContext("2d")?.fillRect(0, 0, 320, 180);
      const source = canvas.captureStream(0).getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
      this.video = { tracks: {}, source, timer: setInterval(() => source.requestFrame(), 1000) };
    }
    // One track to a sender: the screen's slot gets its own copy.
    return (this.video.tracks[kind] ??= kind === "camera" ? this.video.source : this.video.source.clone());
  }

  stop() {
    if (this.audio) {
      this.audio.track.stop();
      void this.audio.context.close().catch(() => {});
    }
    if (this.video) {
      clearInterval(this.video.timer);
      this.video.tracks.screen?.stop();
      this.video.source.stop();
    }
    this.audio = this.video = undefined;
  }
}

interface ReceivedStats {
  id: string;
  frozenS: number;
  lost: number;
  received: number;
}

/**
 * A meeting's media through Cloudflare's SFU. The browser makes its own
 * requests to the SFU, through the realtime Worker's route (sfu-route.ts),
 * with grants from the room for what it may receive; the room never waits on
 * the SFU, and a slow request holds up only the connection it is for.
 *
 * One peer connection sends our mic, our camera in three layers and a shared
 * screen; another receives the others. What the SFU forwards is the bill, so
 * everyone's voice is received but only the video the stage shows (`want`),
 * each at the layer its card needs; no video is sent while we're alone (a
 * stand-in keeps the slot, StandIn); and our voice is sent only while there
 * is something to hear (withOpusDtx).
 *
 * Each connection's requests run one at a time, from the request to the
 * answer to the SFU's offer: the SFU takes nothing else meanwhile. The
 * receiving connection broken is made again by itself (recvLost); the sending
 * one lost for good is said so (`lost`), and the meeting is joined again. The
 * sessions are ours, not the room's: after a dropped room connection, or a
 * room restarted, the room is only told again what we have (`resume`).
 */
export class SfuMeeting {
  private readonly sendPc: RTCPeerConnection;
  private recvPc: RTCPeerConnection;
  /** Which receiving connection is current: work queued for one since replaced does nothing. */
  private recvEpoch = 0;
  /** Each connection's SFU session, as the route's token for it. */
  private sendSession: string | null = null;
  private recvSession: string | null = null;
  private sendChain: Promise<unknown> = Promise.resolve();
  private recvChain: Promise<unknown> = Promise.resolve();
  /** What the SFU has from us, and what the room was last told of it. */
  private readonly publishedKinds = new Set<MediaKind>();
  private announced = "";
  private readonly grants = new Map<number, { resolve: (grant: Grant) => void; reject: (error: Error) => void }>();
  private nextRef = 1;
  /** Asking for tracks waits until then, after the receiving connection was made again. */
  private recvHeldUntil = 0;
  /** Received video whose layer changes go in the next request, with the quality the SFU had (to go back to if refused). */
  private readonly layerChanges = new Map<string, VideoQuality>();
  private layersQueued = false;
  /** Received tracks let go of, closed at the SFU in the next request. */
  private closing: string[] = [];
  private closeQueued = false;
  private readonly layerTimers = new Map<string, ReturnType<typeof setTimeout>[]>();
  private readonly peers = new Map<string, PeerMedia>();
  /** People gone from the meeting a moment ago, with what we received of them, should they come straight back. */
  private readonly departed = new Map<string, { peer: PeerMedia; timer: ReturnType<typeof setTimeout> }>();
  private readonly byMid = new Map<string, { userId: string; kind: MediaKind }>();
  private list: MeetingPeer[] = [];
  private fresh = true;
  private mic?: RTCRtpTransceiver;
  private camera?: RTCRtpTransceiver;
  private screen?: RTCRtpTransceiver;
  private screenTrack: MediaStreamTrack | null = null;
  private readonly standIn = new StandIn();
  private idleSince: Partial<Record<"camera" | "screen", number>> = {};
  private standInTimers: Partial<Record<"camera" | "screen", ReturnType<typeof setTimeout>>> = {};
  /** The camera layers anyone watches, as the room last said; null until it does. */
  private cameraLayers: string[] | null = null;
  private layersBusy = false;
  private layersAgain = false;
  private layersTries = 0;
  /** Tracks asked for whose request hasn't gone yet: more join it. */
  private waiting: Item[] | null = null;
  private local: MediaStream | null = null;
  private flags: MediaFlags = { mic: false, camera: false, screen: false };
  private wanted: VideoWant[] = [];
  /** Past the meeting hours: voices only (docs/pricing.md). */
  private videoPaused = false;
  private closed = false;
  private wasConnected = false;
  /** Per received camera (by mid): pictures decoded at the last check, and whether that grew. */
  private frames = new Map<string, number>();
  private flowing = new Set<string>();
  /** Cameras stepped up and not yet seen sharper, and those held on their smallest layer until a time. */
  private steppedUp = new Map<string, number>();
  private heldLow = new Map<string, number>();
  private readonly strain = new VideoStrain();
  private lastStats = new Map<string, ReceivedStats>();
  private checking = false;
  private layerTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly send: (message: SfuClientMessage) => void,
    private readonly changed: () => void,
    private readonly iceServers: RTCIceServer[],
    private readonly lost: () => void,
    /** The realtime Worker's address (https), where the route is. */
    private readonly routeBase: () => string | null,
  ) {
    this.sendPc = this.connect("send");
    this.recvPc = this.connect("recv");
    this.layerTimer = setInterval(() => void this.checkLayers(), LAYER_CHECK_MS);
  }

  private connect(role: "send" | "recv"): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: "max-bundle" });
    const current = () => (role === "recv" ? this.recvPc : this.sendPc) === pc;
    let lostTimer: ReturnType<typeof setTimeout> | undefined;
    if (role === "recv") pc.ontrack = ({ track, transceiver }) => current() && this.receive(track, transceiver.mid);
    // Layers turned off mid-negotiation can come back on when it completes.
    else pc.onsignalingstatechange = () => pc.signalingState === "stable" && this.applyLayers();
    pc.onconnectionstatechange = () => {
      if (this.closed || !current()) return;
      const state = pc.connectionState;
      const connected = state === "connected";
      if (connected && role === "send") {
        this.wasConnected = true;
        this.announce();
      }
      if (role === "recv") this.peers.forEach((peer) => (peer.connected = connected && peer.published.size > 0));
      const gone = () => (role === "recv" ? this.recvLost() : this.lost());
      // A moment's drop comes back by itself.
      clearTimeout(lostTimer);
      if (state === "failed") gone();
      else if (state === "disconnected") lostTimer = setTimeout(() => !this.closed && current() && gone(), LOST_AFTER_MS);
      this.notify();
    };
    return pc;
  }

  /** Everyone's view; a person's object, and the array, stay the same while nothing of them changed. */
  get peerList(): MeetingPeer[] {
    if (this.fresh) return this.list;
    this.fresh = true;
    const before = new Map(this.list.map((view) => [view.id, view]));
    const list = [...this.peers.values()].map(({ id, name, audio, camera, screenStream, connected, mic, cameraOn, screen }): MeetingPeer => {
      const view = { id, name, audio, camera, screenStream, connected, mic, cameraOn, screen };
      const old = before.get(id);
      return old && (Object.keys(view) as (keyof MeetingPeer)[]).every((key) => old[key] === view[key]) ? old : view;
    });
    if (list.length !== this.list.length || list.some((view, index) => view !== this.list[index])) this.list = list;
    return this.list;
  }

  get link(): MeetingLink {
    if (this.sendPc.connectionState === "connected") return "connected";
    return this.wasConnected ? "reconnecting" : "connecting";
  }

  /** Until someone else is here, nobody hears you and no video is sent. */
  get alone(): boolean {
    return this.peers.size === 0;
  }

  get size(): number {
    return this.peers.size;
  }

  get usable(): boolean {
    return !this.closed && !["failed", "closed", "disconnected"].includes(this.sendPc.connectionState);
  }

  /** Whether it can carry on through a new room connection (`resume`): its sending session is up. */
  get resumable(): boolean {
    return this.usable && this.sendSession !== null;
  }

  /**
   * Opens our mic and camera slots, and with them the connection to the SFU:
   * called while getting ready to join, or on joining before the microphone
   * has opened, so the connection is made meanwhile. Called again, it only
   * fills them.
   */
  publishLocal(local: MediaStream | null, flags: MediaFlags, announce = true) {
    if (!this.mic) {
      this.mic = this.sendPc.addTransceiver("audio", { direction: "sendonly" });
      this.camera = this.sendPc.addTransceiver("video", { direction: "sendonly", sendEncodings: simulcastEncodings("camera") });
      this.publish([
        { transceiver: this.mic, kind: "mic" },
        { transceiver: this.camera, kind: "camera" },
      ]);
    }
    this.updateLocal(local, flags, announce);
  }

  addMembers(members: readonly { id: string; name?: string }[]) {
    const fresh = members.filter((member) => !this.peers.has(member.id));
    if (!fresh.length) return;
    const back: PeerMedia[] = [];
    for (const { id, name = "Someone" } of fresh) {
      const departed = this.departed.get(id);
      if (departed) {
        clearTimeout(departed.timer);
        this.departed.delete(id);
        this.peers.set(id, departed.peer);
        back.push(departed.peer);
        continue;
      }
      this.peers.set(id, {
      id,
      name,
      audio: null,
      camera: null,
      screenStream: null,
      connected: false,
      mic: false,
      cameraOn: false,
      screen: false,
      published: new Set(),
      mids: {},
      pulls: {},
      tracks: {},
      quality: {},
      pending: new Set(),
      heldUntil: {},
      flagsKnown: false,
      });
    }
    // Their video, still received, counted by the room again (it stopped when they left).
    const video = this.receivedVideo().filter((one) => back.some((peer) => peer.id === one.userId));
    if (video.length && this.recvSession) this.send({ op: "pulled", session: this.recvSession, items: video });
    this.fillSlots();
    this.reconcile();
    this.notify();
  }

  /**
   * Out of the meeting. What we receive of them is kept a moment: a dropped
   * room connection takes someone out, but their media flows on, and back in
   * on the same session they're seen and heard at once. `now` lets go at once.
   */
  removeMember(id: string, now = false) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.layerTimers.get(id)?.forEach(clearTimeout);
    this.layerTimers.delete(id);
    this.peers.delete(id);
    const received = MEDIA_KINDS.some((kind) => peer.mids[kind]);
    if (now || !received) this.letGo(MEDIA_KINDS.map((kind) => ({ peer, kind })));
    else {
      peer.pending.clear();
      this.departed.set(id, { peer, timer: setTimeout(() => this.forget(id), DEPART_GRACE_MS) });
    }
    this.fillSlots();
    this.notify();
  }

  /** Someone departed who didn't come back: what we received of them goes. */
  private forget(id: string) {
    const departed = this.departed.get(id);
    if (!departed) return;
    clearTimeout(departed.timer);
    this.departed.delete(id);
    this.letGo(MEDIA_KINDS.map((kind) => ({ peer: departed.peer, kind })));
  }

  /**
   * The room connection came back (dropped, or the room restarted) and we're
   * in the meeting again: the SFU kept sending and receiving all along, so the
   * room is only told again what we have, and who is here is taken in.
   */
  resume(members: readonly { id: string; name?: string }[]) {
    for (const waiter of this.grants.values()) waiter.reject(new RouteError(NO_REPLY));
    this.grants.clear();
    this.send({ op: "media", ...this.flags });
    this.announced = "";
    this.announce();
    if (this.recvSession) this.send({ op: "pulled", session: this.recvSession, items: this.receivedVideo() });
    this.addMembers(members);
  }

  /** Lets go of everyone not among these: after a resume, whoever hasn't come back by then has left. */
  keepOnly(ids: ReadonlySet<string>) {
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this.removeMember(id, true);
  }

  handle(message: SfuServerMessage) {
    if (this.closed) return;
    switch (message.op) {
      case "grant":
        this.grants.get(message.ref)?.resolve(message);
        this.grants.delete(message.ref);
        break;
      case "error":
        if (message.ref !== undefined && this.grants.has(message.ref)) {
          this.grants.get(message.ref)!.reject(new RouteError(message.code));
          this.grants.delete(message.ref);
        }
        // The room closed what we receive, after we were gone too long: a new receiving connection.
        if (message.code === "revoked") this.recvLost();
        break;
      case "tracks": {
        const peer = this.peers.get(message.userId);
        if (!peer) return;
        // On a new session: what we received of the old one is dead, and asked for again on this one.
        if (peer.session && message.s !== peer.session) {
          this.letGo(MEDIA_KINDS.map((kind) => ({ peer, kind })));
          peer.published.clear();
          // A request for the old one still going doesn't stand for the new one.
          peer.pending.clear();
        }
        peer.session = message.s;
        message.kinds.forEach((kind) => {
          peer.published.add(kind);
          delete peer.heldUntil[kind];
        });
        // Voices always; video only when the stage asks for it.
        if (message.kinds.includes("mic") && this.wantsVoice(peer)) this.subscribe([{ peer, kind: "mic" }]);
        this.reconcile();
        this.notify();
        break;
      }
      case "untracks": {
        const peer = this.peers.get(message.userId);
        if (!peer) return;
        message.kinds.forEach((kind) => peer.published.delete(kind));
        this.letGo(message.kinds.map((kind) => ({ peer, kind })));
        this.notify();
        break;
      }
      case "media": {
        const peer = this.peers.get(message.userId);
        if (!peer) return;
        const unmuted = message.mic && (!peer.mic || !peer.flagsKnown);
        peer.mic = message.mic;
        peer.flagsKnown = true;
        peer.cameraOn = message.camera;
        peer.screen = message.screen;
        // A voice that failed while muted is asked for again now, at once.
        if (unmuted) delete peer.heldUntil.mic;
        if (unmuted && peer.published.has("mic") && this.wantsVoice(peer)) this.subscribe([{ peer, kind: "mic" }]);
        this.notify();
        break;
      }
      case "layers":
        this.cameraLayers = message.rids;
        this.applyLayers();
        break;
      case "layers_back": {
        const peer = this.peers.get(message.userId);
        if (peer) this.layersBack(peer, message.rids);
        break;
      }
    }
  }

  /** Their voice, not yet received or asked for. */
  private wantsVoice(peer: PeerMedia): boolean {
    return !peer.mids.mic && !peer.pending.has("mic") && !held(peer, "mic");
  }

  /** Layers of someone's camera just turned back on: the one we receive, if among them, is asked for again once the SFU has it. */
  private layersBack(peer: PeerMedia, back: string[]) {
    this.layerTimers.get(peer.id)?.forEach(clearTimeout);
    this.layerTimers.set(
      peer.id,
      LAYER_BACK_MS.map((ms) =>
        setTimeout(() => {
          const mid = peer.mids.camera;
          const rid = LAYER_RID[peer.quality.camera ?? "low"];
          if (this.closed || this.peers.get(peer.id) !== peer || !mid || !back.includes(rid)) return;
          if (!this.layerChanges.has(mid)) this.layerChanges.set(mid, peer.quality.camera ?? "low");
          this.flushLayers();
        }, ms),
      ),
    );
  }

  /**
   * Only the camera layers someone watches are encoded and sent: in a big
   * meeting most people see a small card or none, and 720p nobody looks at was
   * most of a laptop's encoding work and upload.
   */
  private applyLayers() {
    // One change at a time; the next looks at the latest rids once it's done.
    if (this.layersBusy) {
      this.layersAgain = true;
      return;
    }
    const sender = this.camera?.sender;
    const rids = this.cameraLayers;
    if (!sender || !rids) return;
    const parameters = sender.getParameters();
    if (!parameters.encodings?.length) return;
    let changed = false;
    for (const encoding of parameters.encodings) {
      const active = !encoding.rid || rids.includes(encoding.rid);
      if ((encoding.active ?? true) === active) continue;
      encoding.active = active;
      changed = true;
    }
    if (!changed) return;
    this.layersBusy = true;
    sender
      .setParameters(parameters)
      .then(
        () => (this.layersTries = 0),
        // Refused mid-negotiation, usually ("stable" sets them again): tried a few more times.
        () => {
          if (++this.layersTries <= 3) window.setTimeout(() => this.applyLayers(), 1000);
        },
      )
      .finally(() => {
        this.layersBusy = false;
        if (!this.layersAgain) return;
        this.layersAgain = false;
        this.applyLayers();
      });
  }

  updateLocal(local: MediaStream | null, flags: MediaFlags, announce = true) {
    this.local = local;
    this.flags = flags;
    this.fillSlots();
    if (announce) this.send({ op: "media", ...flags });
  }

  /**
   * The mic's slot carries our voice while it's on, alone too: a voice started
   * while the connection was renegotiated for someone joining was never found
   * by the SFU, and they didn't hear us. Camera and screen are sent only to
   * company, and not while video is paused. A slot with nothing carries a stand-in.
   */
  private fillSlots() {
    if (!this.mic || !this.camera) return;
    const video = !this.alone && !this.videoPaused;
    const voice = (this.flags.mic ? this.local?.getAudioTracks()[0] : null) ?? this.standIn.voice();
    const face = this.videoSlot("camera", video && this.flags.camera ? (this.local?.getVideoTracks()[0] ?? null) : null);
    const screen = this.screenTrack && this.videoSlot("screen", video ? this.screenTrack : null);
    if (this.mic.sender.track !== voice) void this.mic.sender.replaceTrack(voice).catch(() => {});
    if (this.camera.sender.track !== face) void this.camera.sender.replaceTrack(face).catch(() => {});
    if (this.screen && this.screen.sender.track !== screen) void this.screen.sender.replaceTrack(screen).catch(() => {});
  }

  /** What a video slot sends: the track, or after STAND_IN_AFTER_MS with nothing, the stand-in. */
  private videoSlot(kind: "camera" | "screen", track: MediaStreamTrack | null): MediaStreamTrack | null {
    clearTimeout(this.standInTimers[kind]);
    if (track) {
      delete this.idleSince[kind];
      return track;
    }
    const idle = Date.now() - (this.idleSince[kind] ??= Date.now());
    if (idle >= STAND_IN_AFTER_MS) return this.standIn.picture(kind);
    this.standInTimers[kind] = setTimeout(() => !this.closed && this.fillSlots(), STAND_IN_AFTER_MS - idle);
    return null;
  }

  setScreen(stream: MediaStream | null) {
    const track = stream?.getVideoTracks()[0] ?? null;
    this.screenTrack = track;
    if (track && !this.screen) {
      this.screen = this.sendPc.addTransceiver("video", { direction: "sendonly", sendEncodings: simulcastEncodings("screen") });
      this.fillSlots();
      this.publish([{ transceiver: this.screen, kind: "screen" }]);
    } else if (!track && this.screen) {
      const screen = this.screen;
      void screen.sender.replaceTrack(null).catch(() => {});
      this.screen = undefined;
      clearTimeout(this.standInTimers.screen);
      delete this.idleSince.screen;
      // In the queue, so it can't overtake a publish of the share still waiting there.
      this.sendTask(async () => {
        if (!this.publishedKinds.delete("screen") || !this.sendSession || !screen.mid) return;
        this.announce();
        await this.route("close", { session: this.sendSession, mids: [screen.mid] }).catch(() => {});
      });
    }
  }

  /** The video the stage shows, and how sharp: everything else is let go first, so the room's cap is never crossed. */
  want(videos: VideoWant[]) {
    this.wanted = videos;
    this.reconcile();
  }

  pauseVideo(paused: boolean) {
    if (this.videoPaused === paused) return;
    this.videoPaused = paused;
    if (!paused) this.unhold();
    this.fillSlots();
    this.reconcile();
  }

  private reconcile() {
    if (this.closed) return;
    const wanted = new Map((this.videoPaused ? [] : this.wanted).map((video) => [`${video.userId}:${video.kind}`, video]));

    const drop: { peer: PeerMedia; kind: MediaKind }[] = [];
    for (const peer of this.peers.values()) {
      for (const kind of ["camera", "screen"] as const) {
        if (peer.mids[kind] && !wanted.has(`${peer.id}:${kind}`)) drop.push({ peer, kind });
      }
    }
    this.letGo(drop);
    // Room under the cap again.
    if (drop.length) this.unhold();

    const add: Item[] = [];
    const now = Date.now();
    for (const video of wanted.values()) {
      const peer = this.peers.get(video.userId);
      if (!peer || !peer.published.has(video.kind)) continue;
      const mid = peer.mids[video.kind];
      if (!mid) {
        if (!peer.pending.has(video.kind) && !held(peer, video.kind)) add.push({ peer, kind: video.kind, quality: video.kind === "camera" ? firstLayer(video.quality) : video.quality });
        continue;
      }
      const camera = video.kind === "camera";
      const current = peer.quality[video.kind] ?? "low";
      // No camera goes sharper while the connection struggles to carry it (videoStrain.ts).
      const quality = camera ? this.strain.allowed(mid, video.quality, now) : video.quality;
      if (current === quality) continue;
      const up = SHARPNESS[quality] > SHARPNESS[current];
      // Down is always safe; a camera goes up only once pictures are coming.
      if (up && camera && !this.canStepUp(mid)) continue;
      if (up && camera) this.steppedUp.set(mid, now);
      else this.steppedUp.delete(mid);
      if (camera) this.strain.changed(mid, now);
      this.askQuality(peer, video.kind, mid, quality);
    }
    if (add.length) this.subscribe(add);
    if (drop.length) this.notify();
  }

  private askQuality(peer: PeerMedia, kind: VideoKind, mid: string, quality: VideoQuality) {
    if (!this.layerChanges.has(mid)) this.layerChanges.set(mid, peer.quality[kind] ?? "low");
    peer.quality[kind] = quality;
    this.flushLayers();
  }

  /** The layer changes asked for so far, in one request in the receiving connection's turn. */
  private flushLayers() {
    if (this.layersQueued) return;
    this.layersQueued = true;
    this.recvTask(async (epoch) => {
      this.layersQueued = false;
      const session = this.recvSession;
      const changes = [...this.layerChanges].flatMap(([mid, before]) => {
        const owner = this.byMid.get(mid);
        const peer = owner && this.peers.get(owner.userId);
        if (!peer || owner.kind === "mic" || peer.mids[owner.kind] !== mid || !peer.pulls[owner.kind]) return [];
        return [{ peer, kind: owner.kind, quality: peer.quality[owner.kind] ?? ("low" as VideoQuality), before, pull: peer.pulls[owner.kind]! }];
      });
      this.layerChanges.clear();
      if (!session || !changes.length) return;
      let offered = false;
      try {
        const result = await this.route<{ sdp?: string }>("layer", { session, changes: changes.map(({ pull, quality }) => ({ pull, quality })) });
        offered = !!result.sdp;
        if (result.sdp) await this.answer(result.sdp, epoch);
        if (epoch !== this.recvEpoch) return;
        for (const { peer, kind, quality } of changes) this.send({ op: "watch", userId: peer.id, kind, quality });
      } catch (error) {
        if (epoch !== this.recvEpoch) return;
        // Back to what the SFU had, so the next look asks again.
        for (const { peer, kind, quality, before } of changes) if (peer.quality[kind] === quality) peer.quality[kind] = before;
        // An offer may be out that was never answered: the session takes nothing else until it is.
        const code = codeOf(error);
        if (offered || UNKNOWN.has(code) || BROKEN_SESSION.has(code)) this.recvLost();
      }
    });
  }

  private canStepUp(mid: string): boolean {
    return this.flowing.has(mid) && (this.heldLow.get(mid) ?? 0) <= Date.now();
  }

  /**
   * Which received cameras have pictures coming in. One stepped up that still
   * shows nothing new goes back to its smallest layer for a while; one that
   * keeps freezing or losing packets goes down a layer (videoStrain.ts); the
   * rest that can go up, do (reconcile).
   */
  private async checkLayers() {
    if (this.checking || this.closed) return;
    const cameras = new Set<string>();
    for (const [mid, owner] of this.byMid) if (owner.kind === "camera") cameras.add(mid);
    for (const map of [this.frames, this.steppedUp, this.heldLow, this.lastStats]) {
      for (const mid of map.keys()) if (!cameras.has(mid)) map.delete(mid);
    }
    for (const mid of this.strain.mids()) if (!cameras.has(mid)) this.strain.forget(mid);
    if (!cameras.size) return;
    this.checking = true;
    const decoded = new Map<string, number>();
    const stats = new Map<string, ReceivedStats>();
    try {
      await Promise.all(
        this.recvPc.getTransceivers().map(async ({ mid, receiver }) => {
          if (!mid || !cameras.has(mid)) return;
          (await receiver.getStats()).forEach((report) => {
            if (report.type !== "inbound-rtp") return;
            // One stream per receiver; should there be more, the one carrying the most.
            const received = report.packetsReceived ?? 0;
            if ((stats.get(mid)?.received ?? -1) >= received) return;
            decoded.set(mid, report.framesDecoded ?? 0);
            stats.set(mid, { id: report.id, frozenS: report.totalFreezesDuration ?? 0, lost: report.packetsLost ?? 0, received });
          });
        }),
      );
    } catch {
      return;
    } finally {
      this.checking = false;
    }
    if (this.closed) return;
    const now = Date.now();
    for (const mid of cameras) {
      const frames = decoded.get(mid) ?? 0;
      if (frames > (this.frames.get(mid) ?? 0)) this.flowing.add(mid);
      else this.flowing.delete(mid);
      this.frames.set(mid, frames);

      const owner = this.byMid.get(mid);
      const peer = owner && this.peers.get(owner.userId);
      if (!peer) continue;
      const latest = stats.get(mid);
      const before = this.lastStats.get(mid);
      if (latest) this.lastStats.set(mid, latest);
      const quality = peer.quality.camera ?? "low";
      // Judged above the smallest layer, against the same stream a second ago, and not just stepped up (its own check below).
      if (latest && before && latest.id === before.id && latest.received >= before.received && quality !== "low" && !this.steppedUp.has(mid)) {
        const lower = this.strain.sample(
          mid,
          quality,
          {
            frozenS: Math.max(0, latest.frozenS - before.frozenS),
            lost: Math.max(0, latest.lost - before.lost),
            received: latest.received - before.received,
            decoded: this.flowing.has(mid),
          },
          now,
        );
        if (lower) {
          this.askQuality(peer, "camera", mid, lower);
          continue;
        }
      }

      const since = this.steppedUp.get(mid);
      if (since === undefined || now - since < STEP_UP_GRACE_MS) continue;
      this.steppedUp.delete(mid);
      if (this.flowing.has(mid)) continue;
      this.heldLow.set(mid, now + STEP_UP_BACKOFF_MS);
      this.strain.changed(mid, now);
      this.askQuality(peer, "camera", mid, "low");
    }
    this.reconcile();
  }

  /** Ends it: what we sent, the room is told is gone (the SFU closes the sessions once the connections go). */
  close() {
    if (this.closed) return;
    if (this.sendSession && this.publishedKinds.size) this.send({ op: "tracks", session: this.sendSession, kinds: [] });
    this.closed = true;
    clearInterval(this.layerTimer);
    for (const waiter of this.grants.values()) waiter.reject(new RouteError("closed"));
    this.grants.clear();
    this.layerTimers.forEach((timers) => timers.forEach(clearTimeout));
    this.departed.forEach(({ timer }) => clearTimeout(timer));
    this.departed.clear();
    this.sendPc.close();
    this.recvPc.close();
    Object.values(this.standInTimers).forEach(clearTimeout);
    this.standIn.stop();
    this.peers.clear();
    this.fresh = false;
  }

  /**
   * Publishes slots of the sending connection, the session made first (with a
   * grant from the room) the first time. Once the SFU has them and the
   * connection is up, the room is told (announce): asked for any sooner, they
   * weren't found.
   */
  private publish(slots: { transceiver: RTCRtpTransceiver; kind: MediaKind }[]) {
    this.sendTask(async () => {
      const pc = this.sendPc;
      for (let attempt = 1; ; attempt++) {
        // A share stopped before its turn came isn't published.
        const live = slots.filter(({ transceiver, kind }) => kind !== "screen" || transceiver === this.screen);
        if (!live.length || this.closed) return;
        try {
          if (pc.signalingState !== "have-local-offer") await pc.setLocalDescription(await pc.createOffer());
          const auth = this.sendSession ? { session: this.sendSession } : { grant: (await this.grant()).grant };
          const result = await this.route<{ session: string; sdp: string; failed?: MediaKind[] }>("publish", {
            ...auth,
            sdp: pc.localDescription!.sdp,
            tracks: live.map(({ transceiver, kind }) => ({ mid: transceiver.mid!, kind })),
          });
          if (this.closed) return;
          this.sendSession = result.session;
          await pc.setRemoteDescription({ type: "answer", sdp: withOpusDtx(result.sdp) });
          live.forEach(({ kind }) => this.publishedKinds.add(kind));
          this.announce();
          // Something the SFU didn't take would never reach anyone: a new connection is made.
          if (result.failed?.length) this.lost();
          return;
        } catch (error) {
          if (this.closed) return;
          const code = codeOf(error);
          // Whether the SFU took the offer is unknown, or it never will: that connection can't go on. The first
          // publish failing leaves the connection "new", which no state change reports, so that is said here too.
          const unknown = UNKNOWN.has(code) || BROKEN_SESSION.has(code);
          if (!unknown && attempt < PUBLISH_TRIES) {
            await sleep(PUBLISH_RETRY_MS * (1 + Math.random()));
            continue;
          }
          // Out of tries, an offer is left out unanswered, and the next publish couldn't go: made again.
          this.lost();
          throw error;
        }
      }
    });
  }

  /** Tells the room what we publish, once it's at the SFU and the connection is up, and whenever that changes. */
  private announce() {
    if (!this.sendSession || this.sendPc.connectionState !== "connected") return;
    const kinds = MEDIA_KINDS.filter((kind) => this.publishedKinds.has(kind));
    const key = `${this.sendSession}|${kinds.join()}`;
    if (key === this.announced) return;
    this.announced = key;
    this.send({ op: "tracks", session: this.sendSession, kinds });
  }

  /**
   * Asks for tracks together with any others asked for while the request
   * before was still going: someone joining a meeting of twenty-four is told
   * of twenty-three voices one by one, and asked for one at a time they took
   * twenty-three round trips (and as many offers to answer) before everyone
   * could be heard.
   */
  private subscribe(items: Item[], attempt = 0) {
    items.forEach(({ peer, kind }) => peer.pending.add(kind));
    if (attempt === 0 && this.waiting && this.waiting.length + items.length <= SUBSCRIBE_BATCH) {
      this.waiting.push(...items);
      return;
    }
    if (attempt === 0) this.waiting = items = [...items];
    this.recvTask(async (epoch) => {
      // Held after the receiving connection was made again, and joined meanwhile by the rest asked for.
      const hold = this.recvHeldUntil - Date.now();
      if (hold > 0) await sleep(hold);
      if (this.waiting === items) this.waiting = null;
      const clear = () => epoch === this.recvEpoch && items.forEach(({ peer, kind }) => peer.pending.delete(kind));
      try {
        await this.pull(items, attempt, epoch);
      } finally {
        clear();
      }
      // The stage may have moved on meanwhile.
      if (epoch === this.recvEpoch) this.reconcile();
    });
  }

  /** One request for tracks: a grant from the room, the SFU's tracks through the route, and our answer to its offer. */
  private async pull(items: Item[], attempt: number, epoch: number) {
    // Someone who left and came back meanwhile is a new peer, asked for on their own.
    const still = items.filter(({ peer, kind }) => this.peers.get(peer.id) === peer && peer.published.has(kind) && !peer.mids[kind]);
    if (this.closed || epoch !== this.recvEpoch || !still.length) return;
    let grant: Grant;
    try {
      grant = await this.grant(still.map(({ peer, kind, quality }) => ({ userId: peer.id, kind, ...(kind === "mic" ? {} : { quality: quality ?? "low" }) })));
    } catch (error) {
      if (FINAL_ERRORS.has(codeOf(error))) hold(still, REFUSED_HOLD_MS);
      else this.retry(still, attempt);
      return;
    }
    if (epoch !== this.recvEpoch) return;
    const sources = new Map(grant.pull.map((one) => [keyOf(one), one.s]));
    const asked = new Map(still.filter((item) => sources.has(itemKey(item))).map((item) => [itemKey(item), item]));
    const pick = (keys: Iterable<string>) => [...keys].flatMap((key) => asked.get(key) ?? still.find((item) => itemKey(item) === key) ?? []);
    const refused = grant.refused ?? [];
    hold(pick(refused.filter(({ code }) => FINAL_ERRORS.has(code)).map(keyOf)), REFUSED_HOLD_MS);
    this.retry(pick(refused.filter(({ code }) => !FINAL_ERRORS.has(code)).map(keyOf)), attempt);
    if (!asked.size) return;

    let result: PullResult;
    try {
      result = await this.route<PullResult>("pull", { grant: grant.grant, ...(this.recvSession ? { session: this.recvSession } : {}) });
    } catch (error) {
      if (epoch !== this.recvEpoch) return;
      const reserved = grant.pull.filter(({ kind }) => kind !== "mic").map(({ userId, kind }) => ({ userId, kind }));
      if (reserved.length) this.send({ op: "unpull", items: reserved });
      const code = codeOf(error);
      // An offer may be out that we'll never see, or the session isn't ours any more: a new receiving connection.
      if (UNKNOWN.has(code) || BROKEN_SESSION.has(code)) return this.recvLost();
      return this.retry([...asked.values()], attempt);
    }
    if (epoch !== this.recvEpoch) return;
    this.recvSession = result.session;

    const kept: SfuPulled[] = [];
    const stale: SfuPulled[] = [];
    // Not taken yet (not sending yet), or from a session they've since left for another: asked for again.
    const again = new Set<string>();
    for (const track of result.tracks) {
      const key = keyOf(track);
      const peer = asked.get(key)?.peer;
      const current = !!peer && this.peers.get(peer.id) === peer;
      const wanted = track.kind === "mic" || (!this.videoPaused && this.wanted.some((one) => keyOf(one) === key));
      // Still theirs and still wanted, from the session they're on now.
      if (current && wanted && !peer.mids[track.kind] && peer.published.has(track.kind) && peer.session === sources.get(key)) {
        this.byMid.set(track.mid, { userId: peer.id, kind: track.kind });
        peer.mids[track.kind] = track.mid;
        if (track.kind !== "mic") {
          peer.pulls[track.kind] = track.pull;
          peer.quality[track.kind] = asked.get(key)!.quality ?? "low";
          // Started above the smallest layer: held to the same check as a step up, given the first picture's time.
          if (track.kind === "camera" && peer.quality.camera !== "low") this.steppedUp.set(track.mid, Date.now() + FIRST_PICTURE_GRACE_MS - STEP_UP_GRACE_MS);
        }
        kept.push(track);
      } else {
        stale.push(track);
        if (current && peer.session !== sources.get(key)) again.add(key);
      }
    }
    for (const one of result.failed) if (!FINAL_ERRORS.has(one.code)) again.add(keyOf(one));
    this.retry(pick(again), attempt);
    hold(pick(result.failed.filter(({ code }) => FINAL_ERRORS.has(code)).map(keyOf)), REFUSED_HOLD_MS);
    try {
      if (result.sdp) await this.answer(result.sdp, epoch);
    } catch {
      if (epoch === this.recvEpoch) this.recvLost();
      return;
    }
    // A connection made again meanwhile asks for everything again itself: none of this is for it.
    if (this.closed || epoch !== this.recvEpoch) return;
    if (stale.length) this.closeLater(stale.map((track) => track.mid));
    // The SFU may give a pull the mid of one it closed: a slot still receiving fires no new `track` event.
    const slots = new Map(this.recvPc.getTransceivers().map((one) => [one.mid, one.receiver.track]));
    for (const track of kept) {
      const slot = slots.get(track.mid);
      if (slot) this.receive(slot, track.mid);
    }
    // Reported to the room: the video now received (unless let go of meanwhile), and the video that wasn't.
    const got = kept.flatMap((track) => {
      const peer = this.peers.get(track.userId);
      return track.kind !== "mic" && peer?.mids[track.kind] === track.mid
        ? [{ userId: track.userId, kind: track.kind, mid: track.mid, quality: peer.quality[track.kind] ?? ("low" as VideoQuality) }]
        : [];
    });
    const failed = [...result.failed, ...stale].filter(({ kind }) => kind !== "mic").map(({ userId, kind }) => ({ userId, kind }));
    if (got.length || failed.length) this.send({ op: "pulled", session: result.session, items: got, ...(failed.length ? { failed } : {}) });
  }

  /** The video we receive, as the room keeps count of it. */
  private receivedVideo() {
    return [...this.peers.values()].flatMap((peer) =>
      (["camera", "screen"] as const).flatMap((kind) => (peer.mids[kind] ? [{ userId: peer.id, kind, mid: peer.mids[kind]!, quality: peer.quality[kind] ?? ("low" as VideoQuality) }] : [])),
    );
  }

  /** Asks again, while they still publish it, are still here and it's still not received, until the tries run out. */
  private retry(items: Item[], attempt: number) {
    if (!items.length) return;
    // Out of tries: left alone a while (a new publish of theirs, or the stage making room, asks again sooner).
    if (attempt >= SUBSCRIBE_RETRIES) return hold(items, REFUSED_HOLD_MS);
    // Spread, so everyone who asked at the same moment doesn't ask again at the same moment.
    const delay = Math.min(SUBSCRIBE_RETRY_MAX_MS, SUBSCRIBE_RETRY_MS * SUBSCRIBE_RETRY_GROWTH ** attempt) * (0.7 + Math.random() * 0.6);
    // Held until then, so the stage looking again meanwhile doesn't ask sooner, nor from the first try.
    const until = hold(items, delay);
    setTimeout(() => {
      if (this.closed) return;
      // Still being negotiated (its answer is slow): this try waits for its turn, and keeps its count.
      const busy = items.filter(({ peer, kind }) => peer.heldUntil[kind] === until && peer.pending.has(kind));
      if (busy.length) this.retry(busy, attempt);
      const again = items.filter(
        ({ peer, kind }) =>
          peer.heldUntil[kind] === until &&
          this.peers.get(peer.id) === peer &&
          peer.published.has(kind) &&
          !peer.mids[kind] &&
          !peer.pending.has(kind) &&
          (kind === "mic" || this.wanted.some((video) => video.userId === peer.id && video.kind === kind)),
      );
      again.forEach(({ peer, kind }) => delete peer.heldUntil[kind]);
      if (again.length) this.subscribe(again, attempt + 1);
    }, delay);
  }

  /** Video refused or out of tries may be asked for again: room was made under the cap, or video came back. */
  private unhold() {
    for (const peer of this.peers.values()) {
      delete peer.heldUntil.camera;
      delete peer.heldUntil.screen;
    }
  }

  /** Our answer to the SFU's offer on the receiving connection, and the SFU's taking it: until then it takes nothing else. */
  private async answer(sdp: string, epoch: number) {
    const pc = this.recvPc;
    if (epoch !== this.recvEpoch || !this.recvSession) return;
    await pc.setRemoteDescription({ type: "offer", sdp: withOpusDtx(sdp) });
    await pc.setLocalDescription(await pc.createAnswer());
    if (epoch !== this.recvEpoch || !this.recvSession) return;
    await this.route("answer", { session: this.recvSession, sdp: pc.localDescription!.sdp });
  }

  /**
   * Received tracks let go of: the room stops counting them now, and the SFU
   * stops sending them in the receiving connection's next turn.
   */
  private letGo(items: { peer: PeerMedia; kind: MediaKind }[]) {
    const mids: string[] = [];
    const video: { userId: string; kind: MediaKind }[] = [];
    for (const { peer, kind } of items) {
      const mid = peer.mids[kind];
      if (!mid) continue;
      mids.push(mid);
      if (kind !== "mic") video.push({ userId: peer.id, kind });
      this.release(peer, kind);
    }
    if (video.length) this.send({ op: "unpull", items: video });
    this.closeLater(mids);
  }

  private closeLater(mids: string[]) {
    if (!mids.length) return;
    this.closing.push(...mids);
    if (this.closeQueued) return;
    this.closeQueued = true;
    this.recvTask(async (epoch) => {
      this.closeQueued = false;
      const closing = this.closing.splice(0);
      const session = this.recvSession;
      if (!session || !closing.length) return;
      for (let attempt = 1; ; attempt++) {
        try {
          await this.route("close", { session, mids: closing });
          return;
        } catch (error) {
          if (this.closed || epoch !== this.recvEpoch) return;
          // Left open, it keeps coming (and is billed) until the connection closes: which it now does.
          if (attempt >= CLOSE_TRIES || BROKEN_SESSION.has(codeOf(error))) return this.recvLost();
          await sleep(PUBLISH_RETRY_MS * (1 + Math.random()));
          if (this.closed || epoch !== this.recvEpoch) return;
        }
      }
    });
  }

  /**
   * The receiving connection broke, or its session can't be trusted: a new
   * one, and everything received asked for again on it once the hold is over.
   * What we send carries on.
   */
  private recvLost() {
    if (this.closed) return;
    const now = Date.now();
    this.recvHeldUntil = Math.max(now, this.recvHeldUntil + RECV_REBUILD_MS) + Math.random() * RECV_SPREAD_MS;
    this.recvEpoch++;
    const old = this.recvPc;
    this.recvPc = this.connect("recv");
    old.close();
    this.recvSession = null;
    this.recvChain = Promise.resolve();
    this.closing = [];
    this.closeQueued = false;
    this.layerChanges.clear();
    this.layersQueued = false;
    this.waiting = null;
    this.send({ op: "unpull" });
    for (const { peer, timer } of this.departed.values()) {
      clearTimeout(timer);
      for (const kind of Object.keys(peer.mids) as MediaKind[]) this.release(peer, kind);
    }
    this.departed.clear();
    for (const peer of this.peers.values()) {
      for (const kind of Object.keys(peer.mids) as MediaKind[]) this.release(peer, kind);
      peer.pending.clear();
      peer.connected = false;
    }
    const voices = [...this.peers.values()].filter((peer) => peer.published.has("mic") && this.wantsVoice(peer));
    if (voices.length) this.subscribe(voices.map((peer) => ({ peer, kind: "mic" as const })));
    this.reconcile();
    this.notify();
  }

  private receive(track: MediaStreamTrack, mid: string | null) {
    const owner = mid ? this.byMid.get(mid) : undefined;
    // Someone who just departed may come straight back: their track is kept with them.
    const peer = owner && (this.peers.get(owner.userId) ?? this.departed.get(owner.userId)?.peer);
    if (!owner || !peer || peer.mids[owner.kind] !== mid) return;
    peer.tracks[owner.kind] = track;
    peer.connected = true;
    this.rebuild(peer, owner.kind);
    this.notify();
  }

  private release(peer: PeerMedia, kind: MediaKind) {
    const mid = peer.mids[kind];
    if (mid) {
      this.byMid.delete(mid);
      this.layerChanges.delete(mid);
    }
    delete peer.mids[kind];
    delete peer.tracks[kind];
    if (kind !== "mic") {
      delete peer.quality[kind];
      delete peer.pulls[kind];
    }
    this.rebuild(peer, kind);
  }

  /**
   * A new stream object for the kind that changed, so its element picks it up.
   * Only that one: given a new stream, an audio element starts over, and a
   * voice cut out each time that person's video came or went.
   */
  private rebuild(peer: PeerMedia, kind: MediaKind) {
    const track = peer.tracks[kind] ?? null;
    const key = kind === "mic" ? "audio" : kind === "camera" ? "camera" : "screenStream";
    if ((peer[key]?.getTracks()[0] ?? null) !== track) peer[key] = track ? new MediaStream([track]) : null;
  }

  private notify() {
    this.fresh = false;
    this.changed();
  }

  private sendTask(task: () => Promise<void>) {
    this.sendChain = this.sendChain
      .then(() => (this.closed ? undefined : task()))
      .catch((error) => {
        if (!this.closed) console.warn("Meeting media step failed", error);
      });
  }

  /** Receiving-connection work, in turn; queued for a connection since replaced, it doesn't run. */
  private recvTask(task: (epoch: number) => Promise<void>) {
    const epoch = this.recvEpoch;
    this.recvChain = this.recvChain
      .then(() => (this.closed || epoch !== this.recvEpoch ? undefined : task(epoch)))
      .catch((error) => {
        if (!this.closed) console.warn("Meeting media step failed", error);
      });
  }

  /** A grant from the room: to open a session, or to receive these tracks. */
  private grant(pull?: { userId: string; kind: MediaKind; quality?: VideoQuality }[]): Promise<Grant> {
    const ref = this.nextRef++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.grants.delete(ref);
        reject(new RouteError(NO_REPLY));
      }, GRANT_TIMEOUT_MS);
      this.grants.set(ref, {
        resolve: (grant) => {
          clearTimeout(timer);
          resolve(grant);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.send({ op: "grant", ref, ...(pull ? { pull } : {}) });
    });
  }

  /** A request to the SFU through the realtime Worker's route (sfu-route.ts). */
  private async route<T = Record<string, never>>(op: RouteOp, body: Record<string, unknown>): Promise<T> {
    const base = this.routeBase();
    if (!base) throw new RouteError("offline");
    let response: Response;
    try {
      // As text, so the browser sends it without asking first (no preflight).
      response = await fetch(`${base}/sfu/${op}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS[op]),
      });
    } catch (error) {
      throw new RouteError((error as Error).name === "TimeoutError" ? "timeout" : "network");
    }
    const result = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new RouteError(result.error ?? `http_${response.status}`);
    return result;
  }
}

/** Marks these not to be asked for until `ms` from now; returns that time. */
function hold(items: { peer: PeerMedia; kind: MediaKind }[], ms: number): number {
  const until = Date.now() + ms;
  for (const { peer, kind } of items) peer.heldUntil[kind] = until;
  return until;
}
const keyOf = ({ userId, kind }: { userId: string; kind: MediaKind }) => `${userId}:${kind}`;
const itemKey = ({ peer, kind }: Item) => `${peer.id}:${kind}`;
const held = (peer: PeerMedia, kind: MediaKind) => (peer.heldUntil[kind] ?? 0) > Date.now();
const codeOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The layer a camera starts on: the middle one for a card that shows more than the smallest. */
function firstLayer(wanted: VideoQuality): VideoQuality {
  return wanted === "low" ? "low" : "medium";
}
