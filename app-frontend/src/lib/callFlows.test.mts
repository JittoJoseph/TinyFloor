import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

// Real CallManagers, two or three of them, ringing and calling each other
// through a fake room, over fake peer connections that link once both sides
// have an offer and an answer. Browser-only modules (sounds, analytics, chat,
// noise removal) are stand-ins that record what they were asked.

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stubs: Record<string, string> = {
  "lib/sounds": `export const playing = new Set(); export const played = [];
    export function playSound(name) { played.push(name); }
    export function loopSound(name) { playing.add(name); }
    export function stopSound(name) { playing.delete(name); }`,
  "lib/ChatSocket": `export const chat = { askedToTalk() {} };`,
  "lib/pip": `export const pip = { container: null, subscribe() { return () => {}; } };`,
  "lib/noiseFilter": `export function prepareNoiseRemoval() {} export async function removeNoise() { return null; }`,
  "lib/usage": `export function begin() {} export function end() {} export function going() { return false; } export function note() {} export function peak() {}`,
  "lib/settle": `export function did() {}`,
  "lib/speaker": `export function isSpeakerMuted() { return false; } export function onSpeakerChange() { return () => {}; } export function setSpeakerMuted() {}`,
  "lib/prefs": `export function prefs() { return { noiseSuppression: false, echoCancellation: true, autoGain: true }; } export function onPrefsChange() { return () => {}; }`,
  "web-shared/lib/api": `export const api = { iceServers: async () => ({ iceServers: [{ urls: "turn:relay.test:3478?transport=udp" }], expiresAt: Date.now() + 3600_000 }) };`,
  "web-shared/lib/analytics": `export function track() {}`,
};
// Not in this version's @types/node yet.
type Hooked = { url?: string; format?: string; source?: string; shortCircuit?: boolean };
const { registerHooks, createRequire } = nodeModule as typeof nodeModule & {
  registerHooks(hooks: {
    resolve(specifier: string, context: { parentURL?: string }, next: (specifier: string, context: unknown) => Hooked): Hooked;
    load(url: string, context: unknown, next: (url: string, context: unknown) => Hooked): Hooked;
  }): void;
};
const ts = createRequire(import.meta.url)("typescript");
const stubOf = (url: string) => Object.keys(stubs).find((key) => url.includes(`/${key}.`) || url.endsWith(`/${key}`));

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("web-shared/")) return { url: `stub:${specifier}`, shortCircuit: true };
    if (specifier.startsWith("@/")) specifier = pathToFileURL(path.join(src, specifier.slice(2))).href;
    if ((specifier.startsWith(".") || specifier.startsWith("file:")) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const base = specifier.startsWith("file:") ? fileURLToPath(specifier) : path.resolve(path.dirname(fileURLToPath(context.parentURL!)), specifier);
      const found = [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).find(existsSync);
      if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    const stub = url.startsWith("stub:") ? url.slice(5) : stubOf(url);
    if (stub && stubs[stub]) return { format: "module", source: stubs[stub], shortCircuit: true };
    // The app's own modules, compiled in full: some use what Node's type stripping can't (parameter properties).
    if (url.startsWith("file:") && /\.tsx?$/.test(url) && !url.includes("node_modules")) {
      const source = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, verbatimModuleSyntax: true },
        fileName: fileURLToPath(url),
      }).outputText;
      return { format: "module", source, shortCircuit: true };
    }
    return next(url, context);
  },
});

// ---- a browser, as much of one as a call needs ----

let trackIds = 0;
class FakeTrack extends EventTarget {
  id = `t${++trackIds}`;
  enabled = true;
  muted = false;
  readyState: "live" | "ended" = "live";
  kind: "audio" | "video";
  constructor(kind: "audio" | "video") {
    super();
    this.kind = kind;
  }
  stop() {
    if (this.readyState === "ended") return;
    this.readyState = "ended";
    live.delete(this);
  }
  clone() {
    const copy = new FakeTrack(this.kind);
    live.add(copy);
    return copy;
  }
  getSettings() {
    return { deviceId: "mic", groupId: "g" };
  }
}
/** Every track opened and not stopped: what a call leaves running. */
const live = new Set<FakeTrack>();

class FakeStream {
  private tracks: FakeTrack[];
  constructor(tracks: FakeTrack[] = []) {
    this.tracks = [...tracks];
  }
  getTracks() {
    return [...this.tracks];
  }
  getAudioTracks() {
    return this.tracks.filter((one) => one.kind === "audio");
  }
  getVideoTracks() {
    return this.tracks.filter((one) => one.kind === "video");
  }
  addTrack(one: FakeTrack) {
    if (!this.tracks.includes(one)) this.tracks.push(one);
  }
  removeTrack(one: FakeTrack) {
    this.tracks = this.tracks.filter((other) => other !== one);
  }
}

const pcs = new Set<FakePc>();
class FakePc {
  signalingState = "stable";
  connectionState = "new";
  localDescription: { type: string; sdp: string; toJSON(): unknown } | null = null;
  remoteDescription: unknown = null;
  onnegotiationneeded: (() => void) | null = null;
  onicecandidate: ((event: { candidate: unknown }) => void) | null = null;
  ontrack: ((event: { track: FakeTrack; transceiver: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  onsignalingstatechange: (() => void) | null = null;
  private transceivers: { mid?: string; direction: string; sender: { track: FakeTrack | null; replaceTrack(t: FakeTrack | null): Promise<void>; getParameters(): { encodings: object[] }; setParameters(): Promise<void> }; setCodecPreferences(): void }[] = [];
  private negotiating = false;
  constructor() {
    pcs.add(this);
  }
  addTransceiver() {
    const sender = {
      track: null as FakeTrack | null,
      async replaceTrack(next: FakeTrack | null) {
        sender.track = next;
      },
      getParameters: () => ({ encodings: [{}] }),
      setParameters: async () => {},
    };
    const transceiver = { mid: String(this.transceivers.length), direction: "sendrecv", sender, setCodecPreferences() {} };
    this.transceivers.push(transceiver);
    if (!this.negotiating) {
      this.negotiating = true;
      queueMicrotask(() => this.onnegotiationneeded?.());
    }
    return transceiver;
  }
  getTransceivers() {
    return this.transceivers;
  }
  async createOffer() {
    return { type: "offer" };
  }
  async createAnswer() {
    return { type: "answer" };
  }
  async setLocalDescription(description?: { type: string }) {
    if (this.connectionState === "closed") throw new Error("closed");
    if (description?.type === "rollback") {
      this.signalingState = "stable";
      return;
    }
    const type = this.signalingState === "have-remote-offer" ? "answer" : "offer";
    this.localDescription = { type, sdp: `v=0 ${type}\r\na=rtpmap:111 opus/48000/2\r\n`, toJSON: () => ({ type, sdp: this.localDescription!.sdp }) };
    this.signalingState = type === "offer" ? "have-local-offer" : "stable";
    this.onsignalingstatechange?.();
    this.maybeLink();
  }
  async setRemoteDescription(description: { type: string }) {
    if (this.connectionState === "closed") throw new Error("closed");
    if (description.type === "offer" && this.transceivers.length === 0) for (let i = 0; i < 3; i++) this.transceivers.push({ direction: "recvonly", sender: { track: null, replaceTrack: async () => {}, getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} }, setCodecPreferences() {} });
    this.remoteDescription = description;
    this.signalingState = description.type === "offer" ? "have-remote-offer" : "stable";
    this.onsignalingstatechange?.();
    this.maybeLink();
  }
  private maybeLink() {
    if (this.signalingState !== "stable" || !this.remoteDescription || this.connectionState === "connected") return;
    setTimeout(() => {
      if (this.connectionState === "closed") return;
      this.onicecandidate?.({ candidate: { type: "relay", toJSON: () => ({ candidate: "relay" }) } });
      this.connectionState = "connected";
      this.onconnectionstatechange?.();
      this.ontrack?.({ track: new FakeTrack("audio"), transceiver: this.transceivers[0] });
    }, 5);
  }
  async addIceCandidate() {}
  restartIce() {}
  setConfiguration() {}
  async getStats() {
    return new Map();
  }
  close() {
    this.connectionState = "closed";
    this.signalingState = "closed";
    pcs.delete(this);
  }
}

const g = globalThis as Record<string, unknown>;
g.RTCPeerConnection = FakePc;
g.MediaStream = FakeStream;
g.requestAnimationFrame = (run: () => void) => setTimeout(run, 16);
g.cancelAnimationFrame = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    mediaDevices: {
      async getUserMedia(constraints: { audio?: unknown; video?: unknown }) {
        await new Promise((resolve) => setTimeout(resolve, 2));
        const opened = new FakeTrack(constraints.video ? "video" : "audio");
        live.add(opened);
        return new FakeStream([opened]);
      },
      getSupportedConstraints: () => ({}),
      enumerateDevices: async () => [],
    },
  },
});

const { CallManager } = await import("./CallManager.ts");
const { SfuMeeting } = await import("./SfuMeeting.ts");
const sounds = (await import("./sounds.ts")) as unknown as { playing: Set<string> };

// ---- a room that carries calls between whoever is on the floor ----

type Manager = InstanceType<typeof CallManager>;
interface Person {
  id: string;
  name: string;
  calls: Manager;
}

function floor(...ids: string[]) {
  const people = new Map<string, Person>();
  for (const id of ids) {
    const calls = new CallManager();
    const person = { id, name: id.toUpperCase(), calls };
    people.set(id, person);
    const socket = {
      send(message: { t: string; kind?: string; to?: string; data?: unknown }) {
        if (message.t !== "call" || !message.to) return;
        const to = people.get(message.to);
        if (!to) return;
        // The room delivers in order, a moment later.
        setTimeout(() => to.calls.handleCall({ t: "call", kind: message.kind, from: id, fromName: person.name, data: message.data } as never), 1);
      },
    };
    calls.attach(socket as never);
    calls.welcomed(id);
  }
  return people;
}

const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

function state(person: Person) {
  const snap = person.calls.getSnapshot();
  return { incoming: snap.incoming?.id ?? null, outgoing: snap.outgoing?.id ?? null, peers: snap.peers.map((peer) => `${peer.id}:${peer.connected ? "on" : "connecting"}`) };
}

/** What must hold for everyone once things settle. */
function sound(people: Map<string, Person>, label: string) {
  for (const person of people.values()) {
    const snap = person.calls.getSnapshot();
    assert.ok(snap.peers.length <= 1, `${label}: ${person.id} is on a call with ${snap.peers.length}`);
    const peer = snap.peers[0];
    if (peer?.connected) {
      const other = people.get(peer.id)!.calls.getSnapshot();
      assert.equal(other.peers[0]?.id, person.id, `${label}: ${person.id} is on a call with ${peer.id}, who isn't on one with them`);
    }
    if (peer) assert.ok(!snap.incoming && !snap.outgoing, `${label}: ${person.id} rings while on a call`);
  }
  const ringing = [...people.values()].some((person) => {
    const snap = person.calls.getSnapshot();
    return snap.incoming || snap.outgoing;
  });
  // The fake sound module is shared, so this is "someone rings" against "the ring plays".
  if (!ringing) assert.ok(!sounds.playing.has("ring"), `${label}: the ring plays with nothing ringing`);
  const calling = [...people.values()].some((person) => {
    const snap = person.calls.getSnapshot();
    return snap.incoming || snap.outgoing || snap.peers.length;
  });
  if (!calling) {
    assert.equal(live.size, 0, `${label}: ${live.size} microphone or camera tracks left running with no call`);
    assert.equal(pcs.size, 0, `${label}: ${pcs.size} connections left open with no call`);
  }
}

function leave(people: Map<string, Person>) {
  for (const person of people.values()) person.calls.detach();
}

test("a call rings, is answered, connects on both ends, and hangs up cleanly", async () => {
  const people = floor("a", "b");
  const a = people.get("a")!;
  const b = people.get("b")!;
  a.calls.invite("b", "B", "floor");
  await settle();
  assert.deepEqual(state(a), { incoming: null, outgoing: "b", peers: [] });
  assert.deepEqual(state(b), { incoming: "a", outgoing: null, peers: [] });
  assert.ok(sounds.playing.has("ring"));

  await b.calls.accept();
  await settle();
  assert.deepEqual(state(a).peers, ["b:on"]);
  assert.deepEqual(state(b).peers, ["a:on"]);
  assert.ok(!sounds.playing.has("ring"), "the ring stops once answered");
  sound(people, "connected");

  a.calls.hangUp();
  await settle();
  assert.deepEqual(state(a).peers, []);
  assert.deepEqual(state(b).peers, []);
  sound(people, "hung up");
  leave(people);
});

test("turned down, the caller is told and nothing is left open", async () => {
  const people = floor("a", "b");
  people.get("a")!.calls.invite("b", "B", "floor");
  await settle();
  people.get("b")!.calls.decline();
  await settle();
  assert.equal(people.get("a")!.calls.getSnapshot().outcome?.kind, "declined");
  sound(people, "declined");
  leave(people);
});

test("called off while it rings, the other end is told it was missed", async () => {
  const people = floor("a", "b");
  people.get("a")!.calls.invite("b", "B", "floor");
  await settle();
  people.get("a")!.calls.cancel();
  await settle();
  assert.equal(people.get("b")!.calls.getSnapshot().outcome?.kind, "missed");
  sound(people, "cancelled");
  leave(people);
});

test("calling someone already on a call is told they're busy", async () => {
  const people = floor("a", "b", "c");
  people.get("a")!.calls.invite("b", "B", "floor");
  await settle();
  await people.get("b")!.calls.accept();
  await settle();
  people.get("c")!.calls.invite("b", "B", "floor");
  await settle();
  assert.equal(people.get("c")!.calls.getSnapshot().outcome?.kind, "busy");
  assert.deepEqual(state(people.get("b")!).peers, ["a:on"]);
  sound(people, "busy");
  leave(people);
});

test("two people calling each other at once end up on one call", async () => {
  const people = floor("a", "b");
  people.get("a")!.calls.invite("b", "B", "floor");
  people.get("b")!.calls.invite("a", "A", "floor");
  await settle(200);
  assert.deepEqual(state(people.get("a")!).peers, ["b:on"]);
  assert.deepEqual(state(people.get("b")!).peers, ["a:on"]);
  sound(people, "crossed");
  leave(people);
});

test("someone ringing who leaves the floor stops ringing", async () => {
  const people = floor("a", "b");
  people.get("a")!.calls.invite("b", "B", "floor");
  await settle();
  people.get("b")!.calls.leftFloor("a");
  people.get("a")!.calls.leftFloor("b");
  await settle();
  sound(people, "left while ringing");
  leave(people);
});

test("someone whose connection drops mid-call is waited for, and the call goes on when they're back", async () => {
  const people = floor("a", "b");
  people.get("a")!.calls.invite("b", "B", "floor");
  await settle();
  await people.get("b")!.calls.accept();
  await settle();
  people.get("a")!.calls.leftFloor("b");
  await settle();
  assert.deepEqual(state(people.get("a")!).peers, ["b:on"], "a dropped connection doesn't end the call at once");
  people.get("a")!.calls.backOnFloor("b");
  await settle();
  assert.deepEqual(state(people.get("a")!).peers, ["b:on"]);
  sound(people, "back");
  // Hung up while waiting for them: the wait goes with the call.
  people.get("a")!.calls.leftFloor("b");
  people.get("a")!.calls.hangUp();
  await settle();
  sound(people, "hung up while waiting");
  leave(people);
});

test("leaving the floor while a meeting invitation rings takes it away", async () => {
  const people = floor("a");
  const a = people.get("a")!;
  a.calls.handleMeeting({ t: "meeting_invited", from: "b", fromName: "B", meeting: "m-12345678", name: null });
  assert.equal(a.calls.getSnapshot().invite?.meeting, "m-12345678");
  assert.ok(sounds.playing.has("ring"));
  a.calls.detach();
  assert.equal(a.calls.getSnapshot().invite, null);
  assert.ok(!sounds.playing.has("ring"), "the invitation's ring stops");
  await settle();
  assert.equal(pcs.size, 0, "the connection made ready for it goes");
});

test("many people calling, answering, turning down and hanging up at random keep a sound state", async () => {
  const ids = ["a", "b", "c", "d"];
  const people = floor(...ids);
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
  for (let step = 0; step < 300; step++) {
    const person = people.get(pick(ids))!;
    const snap = person.calls.getSnapshot();
    const other = pick(ids.filter((id) => id !== person.id));
    const roll = random();
    if (snap.incoming && roll < 0.5) await person.calls.accept();
    else if (snap.incoming && roll < 0.7) person.calls.decline();
    else if (snap.outgoing && roll < 0.3) person.calls.cancel();
    else if (snap.peers.length && roll < 0.25) person.calls.hangUp();
    else if (roll < 0.05) {
      // A dropped connection: gone from the floor for the others, back a moment later.
      for (const them of people.values()) if (them !== person) them.calls.leftFloor(person.id);
      await settle(5);
      for (const them of people.values()) if (them !== person) them.calls.backOnFloor(person.id);
    } else person.calls.invite(other, other.toUpperCase(), "floor");
    await settle(random() < 0.5 ? 1 : 15);
    if (step % 25 === 24) {
      await settle(120);
      sound(people, `step ${step}`);
    }
  }
  for (const person of people.values()) person.calls.hangUp();
  await settle(150);
  sound(people, "all hung up");
  leave(people);
});

// ---- a meeting's connections to the SFU, against a room played by hand ----

function meetingClient(split: boolean) {
  const sent: Record<string, unknown>[] = [];
  let lost = 0;
  const before = new Set(pcs);
  const sfu = new SfuMeeting((message) => sent.push(message as Record<string, unknown>), () => {}, [], () => lost++, split);
  const [sendPc, recvPc] = [...pcs].filter((pc) => !before.has(pc));
  return { sfu, sent, sendPc, recvPc, lost: () => lost };
}

async function sentOp(sent: Record<string, unknown>[], op: string, after = 0, timeout = 2500) {
  const start = Date.now();
  for (;;) {
    const found = sent.slice(after).find((message) => message.op === op);
    if (found) return found;
    if (Date.now() - start > timeout) assert.fail(`nothing sent with op ${op}`);
    await settle(10);
  }
}

test("a broken receiving connection is made again by itself, and what we send carries on", async (t) => {
  const { sfu, sent, sendPc, recvPc, lost } = meetingClient(true);
  t.after(() => sfu.close());
  assert.ok(recvPc && recvPc !== sendPc, "receives on a connection of its own");
  sfu.publishLocal(null, { mic: true, camera: false, screen: false });
  const publish = await sentOp(sent, "publish");
  sfu.handle({ op: "published", ref: publish.ref as number, sdp: "v=0 answer" });
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"] });
  const first = await sentOp(sent, "subscribe");
  const gen = first.recv as number;
  assert.ok(gen > 0);

  // The room found that session broken.
  const mark = sent.length;
  sfu.handle({ op: "error", code: "session_error", ref: first.ref as number, recv: gen });
  assert.equal(recvPc.connectionState, "closed");
  assert.notEqual(sendPc.connectionState, "closed");
  assert.equal(lost(), 0, "the meeting isn't joined again");
  // Word about the old one changes nothing more.
  sfu.handle({ op: "error", code: "invalid_session_description", recv: gen });
  const again = await sentOp(sent, "subscribe", mark);
  assert.equal(again.recv, gen + 1);
  assert.deepEqual(again.tracks, [{ userId: "ava", kind: "mic" }]);
  assert.equal(sent.slice(mark).filter((message) => message.op === "publish").length, 0, "nothing is published again");
  assert.equal(lost(), 0);

  // The next meeting on the same socket numbers its connection past this one's, which the room still remembers.
  const next = meetingClient(true);
  t.after(() => next.sfu.close());
  next.sfu.addMembers([{ id: "ava", name: "Ava" }]);
  next.sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"] });
  assert.equal((await sentOp(next.sent, "subscribe")).recv, gen + 2);
});

test("with a room that takes no receiving connection apart, one connection does both, and broken it all goes", async (t) => {
  const { sfu, sent, sendPc, recvPc, lost } = meetingClient(false);
  t.after(() => sfu.close());
  assert.equal(recvPc, undefined, "one connection");
  sfu.publishLocal(null, { mic: true, camera: false, screen: false });
  const publish = await sentOp(sent, "publish");
  sfu.handle({ op: "published", ref: publish.ref as number, sdp: "v=0 answer" });
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"] });
  const subscribe = await sentOp(sent, "subscribe");
  assert.equal("recv" in subscribe, false);
  sfu.handle({ op: "error", code: "session_error", ref: subscribe.ref as number });
  assert.equal(lost(), 1);
  assert.ok(sendPc);
});

test("a muted voice isn't asked for until it's turned on, and one already heard stays through a mute", async (t) => {
  const { sfu, sent } = meetingClient(true);
  t.after(() => sfu.close());
  sfu.publishLocal(null, { mic: true, camera: false, screen: false });
  const publish = await sentOp(sent, "publish");
  sfu.handle({ op: "published", ref: publish.ref as number, sdp: "v=0 answer" });
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "media", userId: "ava", mic: false, camera: false, screen: false });
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"] });
  await settle(400);
  assert.equal(sent.filter((message) => message.op === "subscribe").length, 0, "nothing asked for while muted");

  sfu.handle({ op: "media", userId: "ava", mic: true, camera: false, screen: false });
  const subscribe = await sentOp(sent, "subscribe");
  assert.deepEqual(subscribe.tracks, [{ userId: "ava", kind: "mic" }]);
  sfu.handle({ op: "offer", ref: subscribe.ref as number, recv: subscribe.recv as number, sdp: "v=0 offer", tracks: [{ userId: "ava", kind: "mic", mid: "0" }] });
  const mark = sent.length;
  sfu.handle({ op: "media", userId: "ava", mic: false, camera: false, screen: false });
  await settle(200);
  assert.equal(sent.slice(mark).filter((message) => message.op === "unsubscribe").length, 0, "kept through the mute");
});

test("a publish the room was too busy to send is sent again, on the same connection", async (t) => {
  const { sfu, sent, sendPc, lost } = meetingClient(true);
  t.after(() => sfu.close());
  sfu.publishLocal(null, { mic: true, camera: false, screen: false });
  const first = await sentOp(sent, "publish");
  const mark = sent.length;
  sfu.handle({ op: "error", code: "sfu_busy", ref: first.ref as number });
  const again = await sentOp(sent, "publish", mark, 4000);
  assert.notEqual(again.ref, first.ref);
  assert.equal(lost(), 0, "the meeting isn't joined again");
  sfu.handle({ op: "published", ref: again.ref as number, sdp: "v=0 answer" });
  await settle(20);
  assert.equal(sendPc.signalingState, "stable");
  assert.equal(lost(), 0);
});
