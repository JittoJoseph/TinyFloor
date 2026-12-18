import { SUBSCRIBE_BATCH, type MediaFlags, type MediaKind, type SfuClientMessage, type SfuServerMessage, type VideoKind, type VideoQuality } from "shared-protocol/messages";
import { simulcastEncodings } from "./media";
import { withOpusDtx } from "./sdp";
import { SHARPNESS, VideoStrain } from "./videoStrain";

export interface MeetingPeer {
  id: string;
  name: string;
  /** Everyone's voice is received: audio is cheap, and a muted mic sends nothing. */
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

interface PeerMedia extends MeetingPeer {
  /** What they publish, as the room announces it. */
  published: Set<MediaKind>;
  /** Our receiving transceivers for their tracks. */
  mids: Partial<Record<MediaKind, string>>;
  tracks: Partial<Record<MediaKind, MediaStreamTrack>>;
  quality: Partial<Record<VideoKind, VideoQuality>>;
  pending: Set<MediaKind>;
  /** Whether the room has said what they have on (`media`); until then their voice is asked for anyway. */
  flagsKnown: boolean;
}

type Item = { peer: PeerMedia; kind: MediaKind; quality?: VideoQuality };
type Waiter = { op: "published" | "offer"; ref: number; resolve: (message: SfuServerMessage) => void; reject: (error: Error) => void };

/** Past the room's worst case: two requests to the SFU, each waiting its turn there (sfu.ts TURN_WAIT_MS). */
const RESPONSE_TIMEOUT_MS = 20_000;
/** A publish the room was too busy to send (sfu_busy) is tried again after this, and as much again at random. */
const BUSY_RETRY_MS = 1_000;
const BUSY_TRIES = 3;
const NO_REPLY = "no_reply";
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
const FINAL_ERRORS = new Set(["video_paused", "too_much_video", "no_tracks", "bad_request"]);
/** The SFU's word for a session that no longer takes requests: a new connection is made instead (`lost`). */
const BROKEN_SESSION = new Set(["invalid_session_description", "session_error"]);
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
 * A camera starts on its smallest layer, which a browser sends from the first
 * moment, and steps up once pictures are coming in. Asked for the sharpest
 * straight away, it showed nothing while the sender's browser held that layer
 * back (until it knows there's bandwidth), sometimes for 20 s: the SFU didn't
 * fall back. Stepped up and no new picture after STEP_UP_GRACE_MS, it goes
 * back down for STEP_UP_BACKOFF_MS.
 */
const LAYER_CHECK_MS = 1000;
const STEP_UP_GRACE_MS = 3000;
const STEP_UP_BACKOFF_MS = 15_000;
interface ReceivedStats {
  id: string;
  frozenS: number;
  lost: number;
  received: number;
}

export type MeetingLink = "connecting" | "connected" | "reconnecting";

/**
 * Receiving connections are numbered for the whole tab, not per meeting: the
 * room remembers the highest number on this socket and ignores anything
 * lower, so a new meeting starting again at 1 would never be heard.
 */
let lastRecvGen = 0;

/**
 * A meeting's media through Cloudflare's SFU, brokered by the room. One peer
 * connection sends our mic, our camera in three layers and a shared screen;
 * another receives the others (`split`, a room that takes one apart; an older
 * room gets one connection for both). What the SFU forwards is the bill, so
 * everyone's voice is received but only the video the stage shows (`want`),
 * each at the layer its card needs; no video is sent while we're alone; and
 * our voice is sent only while there is something to hear (withOpusDtx).
 *
 * Negotiation steps run one at a time. The receiving connection broken is
 * made again by itself (recvLost): what we send carries on, where with one
 * connection the twenty others had to ask for our voice and camera again, all
 * at once, which put the next load on an SFU already struggling. The sending
 * one lost for good is said so (`lost`), and the meeting is joined again.
 */
export class SfuMeeting {
  private readonly sendPc: RTCPeerConnection;
  /** The sending one too, with a room that takes no receiving one apart. */
  private recvPc: RTCPeerConnection;
  /** The receiving connection's number, a new one each time it's made again; 0 with one connection for both. */
  private gen = 0;
  /** Asking for tracks waits until then, after the receiving connection was made again. */
  private recvHeldUntil = 0;
  private readonly peers = new Map<string, PeerMedia>();
  private readonly byMid = new Map<string, { userId: string; kind: MediaKind }>();
  private list: MeetingPeer[] = [];
  private fresh = true;
  private mic?: RTCRtpTransceiver;
  private camera?: RTCRtpTransceiver;
  private screen?: RTCRtpTransceiver;
  private screenTrack: MediaStreamTrack | null = null;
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
  private chain: Promise<unknown> = Promise.resolve();
  /** One answer at a time: one can go ahead of the queue (handle). */
  private answering: Promise<unknown> = Promise.resolve();
  private waiter: Waiter | null = null;
  private nextRef = 1;
  /** Whether the room sends refs back: a room deployed before them doesn't. */
  private roomRefs = false;
  /** The last quality asked for each received video (by mid), to go back to if the room refuses it. */
  private asked = new Map<string, { ref: number; before: VideoQuality }>();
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
    private readonly lost: () => void = () => {},
    split = false,
  ) {
    this.sendPc = this.connect(split ? "send" : "both");
    this.recvPc = split ? this.connect("recv") : this.sendPc;
    if (split) this.gen = ++lastRecvGen;
    this.layerTimer = setInterval(() => void this.checkLayers(), LAYER_CHECK_MS);
  }

  private connect(role: "send" | "recv" | "both"): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, bundlePolicy: "max-bundle" });
    const receives = role !== "send";
    const current = () => (role === "recv" ? this.recvPc : this.sendPc) === pc;
    let lostTimer: ReturnType<typeof setTimeout> | undefined;
    if (receives) pc.ontrack = ({ track, transceiver }) => current() && this.receive(track, transceiver.mid);
    // Layers turned off mid-negotiation can come back on when it completes.
    if (role !== "recv") pc.onsignalingstatechange = () => pc.signalingState === "stable" && this.applyLayers();
    pc.onconnectionstatechange = () => {
      if (this.closed || !current()) return;
      const state = pc.connectionState;
      const connected = state === "connected";
      if (connected && role !== "recv") this.wasConnected = true;
      if (receives) this.peers.forEach((peer) => (peer.connected = connected && peer.published.size > 0));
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

  /**
   * Opens our mic and camera slots, and with them the connection to the SFU:
   * called while getting ready to join, or on joining before the microphone
   * has opened, so the connection is made meanwhile. Called again, it only
   * fills them.
   */
  publishLocal(local: MediaStream | null, flags: MediaFlags, announce = true) {
    this.local = local;
    this.flags = flags;
    if (!this.mic) {
      this.mic = this.sendPc.addTransceiver("audio", { direction: "sendonly" });
      this.camera = this.sendPc.addTransceiver("video", { direction: "sendonly", sendEncodings: simulcastEncodings("camera") });
      this.publish([
        { transceiver: this.mic, kind: "mic" },
        { transceiver: this.camera, kind: "camera" },
      ]);
    }
    this.fillSlots();
    if (announce) this.send({ op: "media", ...flags });
  }

  addMembers(members: readonly { id: string; name?: string }[]) {
    const fresh = members.filter((member) => !this.peers.has(member.id));
    if (!fresh.length) return;
    for (const { id, name = "Someone" } of fresh) this.peers.set(id, {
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
      tracks: {},
      quality: {},
      pending: new Set(),
      flagsKnown: false,
    });
    this.fillSlots();
    this.notify();
  }

  removeMember(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    const mids = Object.values(peer.mids).filter(Boolean) as string[];
    if (mids.length) this.send({ op: "unsubscribe", mids, ...this.recvTag() });
    mids.forEach((mid) => this.forgetMid(mid));
    this.peers.delete(id);
    this.fillSlots();
    this.notify();
  }

  handle(message: SfuServerMessage) {
    if (this.closed) return;
    if ("ref" in message && message.ref !== undefined) this.roomRefs = true;
    // About a receiving connection since made again.
    if ((message.op === "offer" || message.op === "error") && message.recv !== undefined && message.recv !== this.gen) return;
    switch (message.op) {
      case "published":
      case "offer":
        // The SFU renegotiating by itself (a layer change). While a subscription waits for its offer, the room holds
        // that offer until this one is answered: queued behind it, each would wait for the other.
        if (message.op === "offer" && message.renegotiate) {
          if (!message.sdp) break;
          const answer = this.answerFor(message.sdp);
          if (this.waiter?.op === "offer") void answer().catch((error) => console.warn("Meeting media step failed", error));
          else this.enqueue(answer);
          break;
        }
        if (this.waiter?.op === message.op && this.mine(message.ref)) this.settle(message);
        // A room without refs renegotiating on its own.
        else if (message.op === "offer" && message.ref === undefined && message.sdp) this.enqueue(this.answerFor(message.sdp));
        break;
      case "error":
        if (BROKEN_SESSION.has(message.code)) {
          if (message.recv) this.recvLost();
          else this.lost();
        }
        if (this.waiter && this.mine(message.ref)) this.settle(message);
        else if (message.ref !== undefined) this.refused(message.ref);
        break;
      case "tracks": {
        const peer = this.peers.get(message.userId);
        if (!peer) return;
        message.kinds.forEach((kind) => peer.published.add(kind));
        // Voices always; video only when the stage asks for it.
        if (message.kinds.includes("mic") && this.wantsVoice(peer)) this.subscribe([{ peer, kind: "mic" }]);
        this.reconcile();
        this.notify();
        break;
      }
      case "untracks": {
        const peer = this.peers.get(message.userId);
        if (!peer) return;
        const mids: string[] = [];
        message.kinds.forEach((kind) => {
          peer.published.delete(kind);
          const mid = peer.mids[kind];
          if (mid) mids.push(mid);
          this.release(peer, kind);
        });
        if (mids.length) this.send({ op: "unsubscribe", mids, ...this.recvTag() });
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
        // Muted until now, their voice wasn't asked for: a muted microphone sends nothing, and the SFU
        // can't find a track with nothing in it, so each listener asked twenty times in vain.
        if (unmuted && peer.published.has("mic") && this.wantsVoice(peer)) this.subscribe([{ peer, kind: "mic" }]);
        this.notify();
        break;
      }
      case "gone":
        this.removeMember(message.userId);
        break;
      case "layers":
        this.cameraLayers = message.rids;
        this.applyLayers();
        break;
    }
  }

  /** Their voice, not yet received or asked for, and not muted as far as we know. */
  private wantsVoice(peer: PeerMedia): boolean {
    return !peer.mids.mic && !peer.pending.has("mic") && (!peer.flagsKnown || peer.mic);
  }

  /** Whether a reply is to the request awaited. From a room without refs, any reply of its kind is. */
  private mine(ref: number | undefined): boolean {
    return ref === undefined ? !this.roomRefs : ref === this.waiter?.ref;
  }

  private settle(message: SfuServerMessage) {
    const waiter = this.waiter!;
    this.waiter = null;
    if (message.op === "error") waiter.reject(new Error(message.code));
    else waiter.resolve(message);
  }

  /** A quality change the room refused: back to what it had, so the next look asks again. */
  private refused(ref: number) {
    for (const [mid, asked] of this.asked) {
      if (asked.ref !== ref) continue;
      this.asked.delete(mid);
      const owner = this.byMid.get(mid);
      const peer = owner && this.peers.get(owner.userId);
      if (peer && owner.kind !== "mic") peer.quality[owner.kind] = asked.before;
      return;
    }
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

  updateLocal(local: MediaStream | null, flags: MediaFlags) {
    this.local = local;
    this.flags = flags;
    this.fillSlots();
    this.send({ op: "media", ...flags });
  }

  /**
   * The mic's slot carries our voice while it's on, alone too: a voice started
   * while the connection was renegotiated for someone joining was never found
   * by the SFU, and they didn't hear us. Camera and screen are sent only to
   * company, and not while video is paused. An empty slot sends nothing at
   * all, where a muted track would still send silence.
   */
  private fillSlots() {
    if (!this.mic || !this.camera) return;
    const video = !this.alone && !this.videoPaused;
    const voice = this.flags.mic ? (this.local?.getAudioTracks()[0] ?? null) : null;
    const face = video && this.flags.camera ? (this.local?.getVideoTracks()[0] ?? null) : null;
    const screen = video ? this.screenTrack : null;
    if (this.mic.sender.track !== voice) void this.mic.sender.replaceTrack(voice).catch(() => {});
    if (this.camera.sender.track !== face) void this.camera.sender.replaceTrack(face).catch(() => {});
    if (this.screen && this.screen.sender.track !== screen) void this.screen.sender.replaceTrack(screen).catch(() => {});
  }

  setScreen(stream: MediaStream | null) {
    const track = stream?.getVideoTracks()[0] ?? null;
    this.screenTrack = track;
    if (track && !this.screen) {
      this.screen = this.sendPc.addTransceiver("video", { direction: "sendonly", sendEncodings: simulcastEncodings("screen") });
      this.fillSlots();
      this.publish([{ transceiver: this.screen, kind: "screen" }]);
    } else if (!track && this.screen) {
      void this.screen.sender.replaceTrack(null).catch(() => {});
      this.screen = undefined;
      // In the queue, so it can't overtake a publish of the share still waiting there.
      this.enqueue(async () => this.send({ op: "unpublish", kinds: ["screen"] }));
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
    this.fillSlots();
    this.reconcile();
  }

  private reconcile() {
    if (this.closed) return;
    const wanted = new Map((this.videoPaused ? [] : this.wanted).map((video) => [`${video.userId}:${video.kind}`, video]));

    const drop: string[] = [];
    for (const peer of this.peers.values()) {
      for (const kind of ["camera", "screen"] as const) {
        const mid = peer.mids[kind];
        if (!mid || wanted.has(`${peer.id}:${kind}`)) continue;
        drop.push(mid);
        this.release(peer, kind);
      }
    }
    if (drop.length) this.send({ op: "unsubscribe", mids: drop, ...this.recvTag() });

    const add: Item[] = [];
    const now = Date.now();
    for (const video of wanted.values()) {
      const peer = this.peers.get(video.userId);
      if (!peer || !peer.published.has(video.kind)) continue;
      const mid = peer.mids[video.kind];
      if (!mid) {
        if (!peer.pending.has(video.kind)) add.push({ peer, kind: video.kind, quality: video.kind === "camera" ? "low" : video.quality });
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
    const ref = this.nextRef++;
    this.asked.set(mid, { ref, before: peer.quality[kind] ?? "low" });
    peer.quality[kind] = quality;
    this.send({ op: "quality", ref, userId: peer.id, kind, mid, quality, ...this.recvTag() });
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

  close() {
    this.closed = true;
    clearInterval(this.layerTimer);
    this.waiter?.reject(new Error("closed"));
    this.waiter = null;
    this.sendPc.close();
    this.recvPc.close();
    this.peers.clear();
    this.fresh = false;
  }

  private publish(slots: { transceiver: RTCRtpTransceiver; kind: MediaKind }[], attempt = 0) {
    this.enqueue(async () => {
      // A share stopped before its turn came isn't published.
      const live = slots.filter(({ transceiver, kind }) => kind !== "screen" || transceiver === this.screen);
      if (!live.length) return;
      const pc = this.sendPc;
      try {
        await pc.setLocalDescription(await pc.createOffer());
        const { ref, reply } = this.wait("published");
        this.send({ op: "publish", ref, sdp: pc.localDescription!.sdp, tracks: live.map(({ transceiver, kind }) => ({ mid: transceiver.mid!, kind })) });
        const answer = await reply;
        if (answer.op !== "published") return;
        await pc.setRemoteDescription({ type: "answer", sdp: withOpusDtx(answer.sdp) });
        // Something the SFU didn't take would never reach anyone: a new connection is made.
        if (answer.failed?.length) this.lost();
      } catch (error) {
        // Never sent to the SFU: the offer is taken back and sent again in a moment.
        if ((error as Error).message === "sfu_busy" && attempt + 1 < BUSY_TRIES && !this.closed && pc === this.sendPc) {
          await pc.setLocalDescription({ type: "rollback" }).catch(() => {});
          setTimeout(() => !this.closed && this.publish(slots, attempt + 1), BUSY_RETRY_MS * (1 + Math.random()));
          return;
        }
        // The first publish failed: the connection stays "new", which no state change reports, so it's said
        // here. A later one whose answer never came: whether the SFU took the offer is unknown, so that
        // connection can't go on either.
        const unknown = (error as Error).message === "sfu_timeout" || (error as Error).message === NO_REPLY;
        if (!this.closed && (!pc.remoteDescription || unknown)) this.lost();
        throw error;
      }
    });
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
    this.enqueue(async () => {
      // Held after the receiving connection was made again, and joined meanwhile by the rest asked for.
      const hold = this.recvHeldUntil - Date.now();
      if (hold > 0) await new Promise((resolve) => setTimeout(resolve, hold));
      if (this.waiting === items) this.waiting = null;
      const clear = () => items.forEach(({ peer, kind }) => peer.pending.delete(kind));
      // Someone who left and came back meanwhile is a new peer, asked for on their own.
      const still = items.filter(({ peer, kind }) => this.peers.get(peer.id) === peer && peer.published.has(kind));
      if (this.closed || !still.length) return clear();
      const gen = this.gen;
      const { ref, reply } = this.wait("offer");
      this.send({
        op: "subscribe",
        ref,
        ...this.recvTag(),
        tracks: still.map(({ peer, kind, quality }) => ({
          userId: peer.id,
          kind,
          ...(kind === "mic" ? {} : { quality: (peer.quality[kind as VideoKind] = quality ?? "low") }),
        })),
      });
      let offer: SfuServerMessage;
      try {
        offer = await reply;
      } catch (error) {
        if (!FINAL_ERRORS.has((error as Error).message)) this.retry(still, attempt);
        throw error;
      } finally {
        clear();
      }
      // For a receiving connection made again meanwhile: what was asked for is asked again on the new one.
      if (offer.op !== "offer" || gen !== this.gen) return;
      const failed = (offer.failed ?? []).filter(({ code }) => !FINAL_ERRORS.has(code));
      if (failed.length) this.retry(still.filter(({ peer, kind }) => failed.some((one) => one.userId === peer.id && one.kind === kind)), attempt);
      const stale: string[] = [];
      for (const { userId, kind, mid } of offer.tracks) {
        if (!mid) continue;
        const peer = this.peers.get(userId);
        if (peer && still.some((item) => item.peer === peer && item.kind === kind)) {
          this.byMid.set(mid, { userId, kind });
          peer.mids[kind] = mid;
        } else stale.push(mid);
      }
      if (offer.sdp) await this.answerFor(offer.sdp)();
      if (stale.length) this.send({ op: "unsubscribe", mids: stale, ...this.recvTag() });
      // The stage may have moved on meanwhile.
      this.reconcile();
    });
  }

  /** Asks again, while they still publish it, are still here and it's still not received, until the tries run out. */
  private retry(items: Item[], attempt: number) {
    if (attempt >= SUBSCRIBE_RETRIES) return;
    setTimeout(() => {
      if (this.closed) return;
      const again = items.filter(
        ({ peer, kind }) =>
          this.peers.get(peer.id) === peer &&
          peer.published.has(kind) &&
          !peer.mids[kind] &&
          !peer.pending.has(kind) &&
          (kind === "mic" ? !peer.flagsKnown || peer.mic : this.wanted.some((video) => video.userId === peer.id && video.kind === kind)),
      );
      if (again.length) this.subscribe(again, attempt + 1);
      // Spread, so everyone who asked at the same moment doesn't ask again at the same moment.
    }, Math.min(SUBSCRIBE_RETRY_MAX_MS, SUBSCRIBE_RETRY_MS * SUBSCRIBE_RETRY_GROWTH ** attempt) * (0.7 + Math.random() * 0.6));
  }

  /**
   * Answers an offer on the receiving connection it came for, taken now: run
   * later from the queue, after that connection was made again, it does nothing.
   */
  private answerFor(sdp: string): () => Promise<void> {
    const pc = this.recvPc;
    const tag = this.recvTag();
    return () => this.answer(sdp, pc, tag);
  }

  private answer(sdp: string, pc: RTCPeerConnection, tag: { recv?: number }): Promise<void> {
    const run = this.answering.then(async () => {
      if (pc !== this.recvPc || this.closed) return;
      await pc.setRemoteDescription({ type: "offer", sdp: withOpusDtx(sdp) });
      await pc.setLocalDescription(await pc.createAnswer());
      this.send({ op: "answer", sdp: pc.localDescription!.sdp, ...tag });
    });
    this.answering = run.catch(() => {});
    return run;
  }

  private recvTag(): { recv?: number } {
    return this.gen ? { recv: this.gen } : {};
  }

  /**
   * The receiving connection broke, or the room found its session can't be
   * trusted: a new one, and everything received asked for again on it once the
   * hold is over. With one connection for both, the whole of it goes (`lost`).
   */
  private recvLost() {
    if (this.closed) return;
    if (!this.gen) return this.lost();
    const now = Date.now();
    this.recvHeldUntil = Math.max(now, this.recvHeldUntil + RECV_REBUILD_MS) + Math.random() * RECV_SPREAD_MS;
    this.gen = ++lastRecvGen;
    const old = this.recvPc;
    this.recvPc = this.connect("recv");
    old.close();
    if (this.waiter?.op === "offer") {
      const waiter = this.waiter;
      this.waiter = null;
      waiter.reject(new Error("session_error"));
    }
    for (const peer of this.peers.values()) {
      for (const kind of Object.keys(peer.mids) as MediaKind[]) this.release(peer, kind);
      peer.connected = false;
    }
    const voices = [...this.peers.values()].filter((peer) => peer.published.has("mic") && this.wantsVoice(peer));
    if (voices.length) this.subscribe(voices.map((peer) => ({ peer, kind: "mic" as const })));
    this.reconcile();
    this.notify();
  }

  private receive(track: MediaStreamTrack, mid: string | null) {
    const owner = mid ? this.byMid.get(mid) : undefined;
    const peer = owner && this.peers.get(owner.userId);
    if (!owner || !peer) return;
    peer.tracks[owner.kind] = track;
    peer.connected = true;
    this.rebuild(peer, owner.kind);
    this.notify();
  }

  private release(peer: PeerMedia, kind: MediaKind) {
    const mid = peer.mids[kind];
    if (mid) this.forgetMid(mid);
    delete peer.mids[kind];
    delete peer.tracks[kind];
    if (kind !== "mic") delete peer.quality[kind];
    this.rebuild(peer, kind);
  }

  private forgetMid(mid: string) {
    this.byMid.delete(mid);
    this.asked.delete(mid);
  }

  /**
   * A new stream object for the kind that changed, so its element picks it up.
   * Only that one: given a new stream, an audio element starts over, and a
   * voice cut out each time that person's video came or went.
   */
  private rebuild(peer: PeerMedia, kind: MediaKind) {
    const track = peer.tracks[kind] ?? null;
    const stream = track ? new MediaStream([track]) : null;
    if (kind === "mic") peer.audio = peer.audio?.getTracks()[0] === track ? peer.audio : stream;
    else if (kind === "camera") peer.camera = peer.camera?.getTracks()[0] === track ? peer.camera : stream;
    else peer.screenStream = peer.screenStream?.getTracks()[0] === track ? peer.screenStream : stream;
  }

  private notify() {
    this.fresh = false;
    this.changed();
  }

  private enqueue(task: () => Promise<void>) {
    this.chain = this.chain
      .then(() => (this.closed ? undefined : task()))
      .catch((error) => {
        if (!this.closed) console.warn("Meeting media step failed", error);
      });
  }

  private wait(op: Waiter["op"]): { ref: number; reply: Promise<SfuServerMessage> } {
    const ref = this.nextRef++;
    const reply = new Promise<SfuServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter?.ref === ref) this.waiter = null;
        reject(new Error(NO_REPLY));
      }, RESPONSE_TIMEOUT_MS);
      this.waiter = {
        op,
        ref,
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
    return { ref, reply };
  }
}
