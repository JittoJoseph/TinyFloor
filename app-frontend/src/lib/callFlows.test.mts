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
  private transceivers: { mid?: string; direction: string; receiver: { track: FakeTrack | null }; sender: { track: FakeTrack | null; replaceTrack(t: FakeTrack | null): Promise<void>; getParameters(): { encodings: object[] }; setParameters(): Promise<void> }; setCodecPreferences(): void }[] = [];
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
    const transceiver = { mid: String(this.transceivers.length), direction: "sendrecv", receiver: { track: null }, sender, setCodecPreferences() {} };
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
    if (description.type === "offer" && this.transceivers.length === 0) for (let i = 0; i < 3; i++) this.transceivers.push({ direction: "recvonly", receiver: { track: null }, sender: { track: null, replaceTrack: async () => {}, getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} }, setCodecPreferences() {} });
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

async function sentOp(sent: Record<string, unknown>[], op: string, after = 0, timeout = 2500) {
  const start = Date.now();
  for (;;) {
    const found = sent.slice(after).find((message) => message.op === op);
    if (found) return found;
    if (Date.now() - start > timeout) assert.fail(`nothing sent with op ${op}`);
    await settle(10);
  }
}

// ---- a meeting's SFU requests, through the route, with a room that grants and a route played by hand ----

type RouteCall = { op: string; body: Record<string, unknown> };
let routeCalls: RouteCall[] = [];
/** How the route answers; the default takes everything. */
let routeAnswer: (call: RouteCall) => Promise<unknown> | unknown = () => undefined;
let pulledMids = 0;
g.fetch = async (url: string, init: { body: string; signal?: AbortSignal }) => {
  const call = { op: url.split("/sfu/")[1], body: JSON.parse(init.body) as Record<string, unknown> };
  routeCalls.push(call);
  await settle(2);
  const answered = await routeAnswer(call);
  if (answered instanceof Response) return answered;
  if (answered !== undefined) return Response.json(answered);
  if (call.op === "publish") return Response.json({ session: call.body.session ?? "send-1", sdp: "v=0 answer" });
  if (call.op === "pull") {
    // The fake room's grant is the list itself.
    const pull = JSON.parse(call.body.grant as string) as { userId: string; kind: string }[];
    return Response.json({
      session: call.body.session ?? "recv-1",
      sdp: "v=0 offer",
      tracks: pull.map(({ userId, kind }) => ({ userId, kind, mid: String(100 + pulledMids++), pull: `pull-${userId}-${kind}` })),
      failed: [],
    });
  }
  return Response.json({});
};

function routeClient() {
  routeCalls = [];
  routeAnswer = () => undefined;
  const sent: Record<string, unknown>[] = [];
  let lost = 0;
  let granting = true;
  const before = new Set(pcs);
  const sfu: InstanceType<typeof SfuMeeting> = new SfuMeeting(
    (message) => {
      sent.push(message as Record<string, unknown>);
      // The room grants whatever is asked, from each person's first session.
      if (message.op === "grant" && granting) {
        const pull = (message.pull ?? []).map(({ userId, kind }) => ({ userId, kind, s: `${userId}-1` }));
        setTimeout(() => sfu.handle({ op: "grant", ref: message.ref, grant: JSON.stringify(pull), pull }), 1);
      }
    },
    () => {},
    [],
    () => lost++,
    () => "https://realtime.test",
  );
  const [sendPc, recvPc] = [...pcs].filter((pc) => !before.has(pc));
  return { sfu, sent, sendPc, recvPc, lost: () => lost, stopGranting: () => (granting = false) };
}

async function routed(op: string, after = 0, timeout = 2500) {
  const start = Date.now();
  for (;;) {
    const found = routeCalls.slice(after).find((call) => call.op === op);
    if (found) return found;
    if (Date.now() - start > timeout) assert.fail(`nothing sent to the route's ${op}`);
    await settle(10);
  }
}

test("published through the route with a grant, and told to the room once it's connected", async (t) => {
  const { sfu, sent, sendPc, lost } = routeClient();
  t.after(() => sfu.close());
  sfu.publishLocal(null, { mic: true, camera: false, screen: false });
  const grant = await sentOp(sent, "grant");
  assert.equal("pull" in grant, false, "a grant only to open a session");
  const publish = await routed("publish");
  assert.equal(typeof publish.body.grant, "string");
  assert.deepEqual(publish.body.tracks, [
    { mid: "0", kind: "mic" },
    { mid: "1", kind: "camera" },
  ]);
  const tracks = await sentOp(sent, "tracks");
  assert.equal(sendPc.connectionState, "connected", "told only once it's connected");
  assert.deepEqual(tracks, { op: "tracks", session: "send-1", kinds: ["mic", "camera"] });

  // A shared screen goes on the same session, and is told as well.
  const mark = routeCalls.length;
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.setScreen(new FakeStream([new FakeTrack("video")]) as never);
  assert.equal((await routed("publish", mark)).body.session, "send-1");
  await settle(30);
  assert.deepEqual(sent.filter((message) => message.op === "tracks").at(-1)?.kinds, ["mic", "camera", "screen"]);
  sfu.setScreen(null);
  assert.deepEqual((await routed("close", mark)).body, { session: "send-1", mids: ["2"] });
  assert.deepEqual(sent.filter((message) => message.op === "tracks").at(-1)?.kinds, ["mic", "camera"]);
  assert.equal(lost(), 0);
});

test("voices and video are asked of the room, pulled through the route, answered, and the video reported", async (t) => {
  const { sfu, sent, recvPc } = routeClient();
  t.after(() => sfu.close());
  sfu.addMembers([
    { id: "ava", name: "Ava" },
    { id: "ben", name: "Ben" },
  ]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic", "camera"], s: "ava-1" });
  sfu.handle({ op: "tracks", userId: "ben", kinds: ["mic"], s: "ben-1" });
  sfu.want([{ userId: "ava", kind: "camera", quality: "medium" }]);
  const grant = await sentOp(sent, "grant");
  assert.deepEqual(grant.pull, [
    { userId: "ava", kind: "mic" },
    { userId: "ben", kind: "mic" },
    { userId: "ava", kind: "camera", quality: "medium" },
  ], "asked together, a camera for a card bigger than the smallest on its middle layer first");
  const pull = await routed("pull");
  assert.equal("session" in pull.body, false, "the first pull opens the receiving session");
  const answer = await routed("answer");
  assert.equal(answer.body.session, "recv-1");
  assert.equal(recvPc.signalingState, "stable");
  const pulled = await sentOp(sent, "pulled");
  assert.equal(pulled.session, "recv-1");
  assert.deepEqual((pulled.items as { userId: string; kind: string }[]).map(({ userId, kind }) => `${userId}:${kind}`), ["ava:camera"], "only video is counted");

  // Off the stage: the room stops counting it, and the route closes it.
  const mark = routeCalls.length;
  sfu.want([]);
  assert.deepEqual((await sentOp(sent, "unpull")).items, [{ userId: "ava", kind: "camera" }]);
  const close = await routed("close", mark);
  assert.equal(close.body.session, "recv-1");
});

test("a pull given the mid of a slot that is still receiving shows its video, with no new track event", async (t) => {
  const { sfu, recvPc } = routeClient();
  t.after(() => sfu.close());
  // A slot left from a closed video, still receiving: the browser fires no `track` event when the SFU gives its mid again.
  const reused = new FakeTrack("video");
  (recvPc as unknown as { ontrack: null }).ontrack = null;
  (recvPc as unknown as { transceivers: object[] }).transceivers.push({ mid: "7", direction: "recvonly", receiver: { track: reused }, sender: { track: null } });
  routeAnswer = (call) =>
    call.op === "pull" ? { session: "recv-1", sdp: "v=0 offer", tracks: [{ userId: "ava", kind: "camera", mid: "7", pull: "p" }], failed: [] } : undefined;
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["camera"], s: "ava-1" });
  sfu.want([{ userId: "ava", kind: "camera", quality: "low" }]);
  await routed("answer");
  await settle(20);
  const ava = sfu.peerList.find((peer) => peer.id === "ava");
  assert.equal(ava?.camera?.getTracks()[0], reused);
});

test("a camera for a small card starts on its smallest layer", async (t) => {
  const { sfu, sent } = routeClient();
  t.after(() => sfu.close());
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["camera"], s: "ava-1" });
  sfu.want([{ userId: "ava", kind: "camera", quality: "low" }]);
  const grant = await sentOp(sent, "grant");
  assert.deepEqual(grant.pull, [{ userId: "ava", kind: "camera", quality: "low" }]);
});

test("a camera started on its middle layer that shows no picture goes down to its smallest", async (t) => {
  const { sfu, recvPc } = routeClient();
  t.after(() => sfu.close());
  (recvPc as unknown as { ontrack: null }).ontrack = null;
  // A slot whose receiver decodes nothing at all.
  (recvPc as unknown as { transceivers: object[] }).transceivers.push({
    mid: "7",
    direction: "recvonly",
    receiver: { track: new FakeTrack("video"), getStats: async () => new Map() },
    sender: { track: null },
  });
  routeAnswer = (call) =>
    call.op === "pull" ? { session: "recv-1", sdp: "v=0 offer", tracks: [{ userId: "ava", kind: "camera", mid: "7", pull: "p" }], failed: [] } : undefined;
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["camera"], s: "ava-1" });
  sfu.want([{ userId: "ava", kind: "camera", quality: "high" }]);
  await routed("answer");
  const mark = routeCalls.length;
  const layer = await routed("layer", mark, 9000);
  assert.deepEqual(layer.body.changes, [{ pull: "p", quality: "low" }]);
});

test("a pull whose answer never came makes a new receiving connection, and sending carries on", async (t) => {
  const { sfu, sent, sendPc, recvPc, lost } = routeClient();
  t.after(() => sfu.close());
  sfu.publishLocal(null, { mic: true, camera: false, screen: false });
  await sentOp(sent, "tracks");
  let timeouts = 1;
  routeAnswer = (call) => {
    if (call.op === "pull" && timeouts-- > 0) throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  };
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"], s: "ava-1" });
  await routed("pull");
  await settle(40);
  assert.equal(recvPc.connectionState, "closed");
  assert.notEqual(sendPc.connectionState, "closed");
  assert.ok(sent.some((message) => message.op === "unpull" && !("items" in message)), "the room lets go of all of it");
  const mark = routeCalls.length;
  const again = await routed("pull", mark, 8000);
  assert.equal("session" in again.body, false, "on a new session");
  assert.equal(lost(), 0, "the meeting isn't joined again");
});

test("a publisher on a new session: what was received of the old one goes, and is asked for again", async (t) => {
  const { sfu, sent } = routeClient();
  t.after(() => sfu.close());
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"], s: "ava-1" });
  await routed("answer");
  const mark = routeCalls.length;
  const marked = sent.length;
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"], s: "ava-2" });
  const close = await routed("close", mark);
  assert.equal(close.body.session, "recv-1");
  assert.equal((close.body.mids as string[]).length, 1, "the old voice is closed");
  const grant = await sentOp(sent, "grant", marked);
  assert.deepEqual(grant.pull, [{ userId: "ava", kind: "mic" }]);
});

test("after the room connection comes back, the meeting carries on, and the room is told again what we have", async (t) => {
  const { sfu, sent, sendPc, recvPc } = routeClient();
  t.after(() => sfu.close());
  sfu.publishLocal(null, { mic: true, camera: true, screen: false });
  await sentOp(sent, "tracks");
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic", "camera"], s: "ava-1" });
  sfu.want([{ userId: "ava", kind: "camera", quality: "low" }]);
  await sentOp(sent, "pulled");
  const mark = sent.length;
  sfu.resume([{ id: "ava", name: "Ava" }, { id: "cal", name: "Cal" }]);
  assert.deepEqual(sent.slice(mark).map((message) => message.op), ["media", "tracks", "pulled"]);
  assert.deepEqual(sent[mark + 1], { op: "tracks", session: "send-1", kinds: ["mic", "camera"] });
  assert.equal((sent[mark + 2].items as unknown[]).length, 1);
  assert.equal(sfu.size, 2, "whoever came back in the meantime is taken in");
  assert.notEqual(sendPc.connectionState, "closed");
  assert.notEqual(recvPc.connectionState, "closed");
  sfu.keepOnly(new Set(["cal"]));
  assert.equal(sfu.size, 1);
});

test("a muted voice is received up front, so unmuting asks for nothing and is heard at once", async (t) => {
  const { sfu, sent } = routeClient();
  t.after(() => sfu.close());
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "media", userId: "ava", mic: false, camera: false, screen: false });
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic"], s: "ava-1" });
  assert.deepEqual((await sentOp(sent, "grant")).pull, [{ userId: "ava", kind: "mic" }]);
  await routed("answer");
  await settle(50);
  const grants = sent.filter((message) => message.op === "grant").length;
  sfu.handle({ op: "media", userId: "ava", mic: true, camera: false, screen: false });
  await settle(100);
  assert.equal(sent.filter((message) => message.op === "grant").length, grants);
});

test("someone whose room connection dropped is kept a moment, and back on the same session, nothing is asked for again", async (t) => {
  const { sfu, sent } = routeClient();
  t.after(() => sfu.close());
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic", "camera"], s: "ava-1" });
  sfu.want([{ userId: "ava", kind: "camera", quality: "low" }]);
  await sentOp(sent, "pulled");
  const calls = routeCalls.length;
  const mark = sent.length;
  sfu.removeMember("ava");
  assert.equal(sfu.size, 0);
  await settle(50);
  assert.equal(routeCalls.length, calls, "nothing closed yet");
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic", "camera"], s: "ava-1" });
  await settle(100);
  assert.equal(routeCalls.length, calls, "nothing pulled or closed again");
  const pulled = sent.slice(mark).find((message) => message.op === "pulled");
  assert.deepEqual((pulled?.items as { kind: string }[]).map(({ kind }) => kind), ["camera"], "the room counts their video again");
  assert.equal(sent.slice(mark).filter((message) => message.op === "grant").length, 0);
});

test("video the room refuses isn't asked for over and over", async (t) => {
  const { sfu, sent, stopGranting } = routeClient();
  t.after(() => sfu.close());
  stopGranting();
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "media", userId: "ava", mic: false, camera: true, screen: false });
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["camera"], s: "ava-1" });
  sfu.want([{ userId: "ava", kind: "camera", quality: "low" }]);
  const grant = await sentOp(sent, "grant");
  sfu.handle({ op: "error", code: "too_much_video", ref: grant.ref as number });
  for (let i = 0; i < 5; i++) {
    await settle(60);
    sfu.want([{ userId: "ava", kind: "camera", quality: "low" }]);
  }
  assert.equal(sent.filter((message) => message.op === "grant").length, 1, "asked once");
  // Published anew: worth asking again.
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["camera"], s: "ava-1" });
  await settle(30);
  assert.equal(sent.filter((message) => message.op === "grant").length, 2);
});

test("a layer change whose outcome is unknown makes a new receiving connection", async (t) => {
  const { sfu, sent, recvPc, lost } = routeClient();
  t.after(() => sfu.close());
  sfu.addMembers([{ id: "ava", name: "Ava" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["mic", "camera"], s: "ava-1" });
  sfu.want([{ userId: "ava", kind: "screen", quality: "high" }]);
  sfu.handle({ op: "tracks", userId: "ava", kinds: ["screen"], s: "ava-1" });
  await sentOp(sent, "pulled");
  routeAnswer = (call) => {
    if (call.op === "layer") throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  };
  sfu.want([{ userId: "ava", kind: "screen", quality: "low" }]);
  await routed("layer");
  await settle(40);
  assert.equal(recvPc.connectionState, "closed");
  assert.equal(lost(), 0);
});
