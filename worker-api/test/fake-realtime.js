// Stands in for tinyfloor-realtime in tests: answers the admin RPC and records calls.
import { WorkerEntrypoint } from "cloudflare:workers";

const calls = [];
const people = {};
/** What agents are answered, by the kind of call. */
const agentAnswers = {};
/** Each office's layout as its room would keep it. */
const layouts = {};

export class RealtimeAdmin extends WorkerEntrypoint {
  async presenceCounts(roomIds) {
    return Object.fromEntries(roomIds.map((id) => [id, people[id] ?? 0]));
  }
  async officePresence(officeIds) {
    return Object.fromEntries(
      officeIds.map((id) => [
        id,
        Array.from({ length: people[id] ?? 0 }, (_, index) => ({ id: `here-${index}`, name: `Here ${index}`, character: "Bob", status: "available" })),
      ]),
    );
  }
  async lobbyPeople() {
    return { here: people.lobby ?? 0, faces: [] };
  }
  async closeRoom(roomId) {
    calls.push(["closeRoom", roomId]);
  }
  async forgetOffice(officeId) {
    calls.push(["forgetOffice", officeId]);
  }
  async revokeGuestLink(roomId, linkId) {
    calls.push(["revokeGuestLink", roomId, linkId]);
  }
  async removeMember(officeId, userId) {
    calls.push(["removeMember", officeId, userId]);
  }
  async lobbyChat(channel, before) {
    calls.push(["lobbyChat", channel, before]);
    return { channels: [{ id: "general", messages: 1, lastAt: 1 }], channel: "general", messages: [], more: false };
  }
  async moderateLobbyChat(seq, change) {
    calls.push(["moderateLobbyChat", seq, change]);
    return seq !== 404;
  }
  async setMeetingAllowance(officeId, hours) {
    calls.push(["setMeetingAllowance", officeId, hours]);
  }
  async officeCreated(event) {
    calls.push(["officeCreated", event.office, event.owner]);
  }
  async seatWaitChanged(officeId, joined) {
    calls.push(joined ? ["seatWaitChanged", officeId, joined.id] : ["seatWaitChanged", officeId]);
  }
  async helpChanged(place) {
    calls.push(["helpChanged", place.officeId ?? place.visitor]);
  }
  async helpMessage(event) {
    calls.push(["helpMessage", event.place, event.name, event.body, event.first]);
  }
  async officeLayout(officeId) {
    const kept = layouts[officeId];
    return { layout: kept?.layout ?? null, version: kept?.version ?? 0, desks: [] };
  }
  async publishOfficeLayout(officeId, layout, floor, base) {
    const version = layouts[officeId]?.version ?? 0;
    if (base !== version) return { ok: false, version };
    layouts[officeId] = { layout, floor, version: version + 1 };
    calls.push(["publishOfficeLayout", officeId, version + 1]);
    return { ok: true, version: version + 1 };
  }
  async officeFloor(officeId) {
    const kept = layouts[officeId];
    return kept ? { version: kept.version, floor: kept.floor } : null;
  }
  // An agent's calls: answered with what the test set for that kind, else plainly.
  async agent(identity, call) {
    calls.push(["agent", identity.id, call]);
    return agentAnswers[call.t] ?? { ok: true, desk: true };
  }
  // Test helpers.
  async answerAgent(kind, answer) {
    agentAnswers[kind] = answer;
  }
  async setPeople(roomId, count) {
    people[roomId] = count;
  }
  async calls() {
    return calls;
  }
}

export default {
  fetch() {
    return new Response("fake realtime");
  },
};
