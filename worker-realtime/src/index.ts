import { LOBBY_CHAT, LOBBY_ROOM, verifyTicket } from "shared-protocol";
import { ROOM_HEADER, SPAWN_HEADER, TICKET_HEADER, WHERE_HEADER, writeTicket } from "./headers";
import { Room } from "./room";
import { Chat } from "./chat";
import { Board } from "./board";
import { Agent } from "./agent";
import { placeInLobby } from "./lobby";
import { RealtimeAdmin } from "./admin";
import { routeSfu, SFU_PATH } from "./sfu-route";

export { Room, Chat, Board, Agent, RealtimeAdmin };

/** `/lobby` for the public lobby, `/rooms/:room` for an office floor. */
const ROOM_PATH = /^\/(?:rooms\/([a-z0-9-]{1,64})|lobby)$/;
/** `/offices/:id/chat` for an office's own chat, `/lobby/chat` for the lobby's one chat. */
const CHAT_PATH = /^\/(?:offices\/([a-z0-9-]{1,64})|lobby)\/chat$/;
/** `/boards/:room/:doc` for one of a room's whiteboards (shared-protocol board.ts); its ticket comes from the room. */
const BOARD_PATH = /^\/boards\/([a-z0-9-]{1,64})\/([\w.-]{1,140})$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ service: "tinyfloor-realtime", ok: true });
    }

    const sfu = url.pathname.match(SFU_PATH);
    if (sfu) return routeSfu(request, env, sfu[1]);

    const board = url.pathname.match(BOARD_PATH);
    const chat = board ? null : url.pathname.match(CHAT_PATH);
    const match = board || chat ? null : url.pathname.match(ROOM_PATH);
    if (!board && !chat && !match) return new Response("Not found", { status: 404 });
    // Every copy of the lobby shares one chat, so its name is fixed.
    const chatName = chat ? (chat[1] ?? LOBBY_CHAT) : null;
    const room = board ? `board:${board[1]}:${board[2]}` : chatName ? `chat:${chatName}` : (match![1] ?? LOBBY_ROOM);

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 });
    }

    const origin = request.headers.get("Origin");
    if (!origin || !env.SITE_ORIGINS.split(",").includes(origin)) {
      return new Response("Forbidden", { status: 403 });
    }

    const ticket = await verifyTicket(url.searchParams.get("ticket"), env.TICKET_SECRET);
    if (!ticket || ticket.room !== room) {
      return new Response("Unauthorized", { status: 401 });
    }

    if (board) {
      const headers = new Headers(request.headers);
      headers.set(ROOM_HEADER, room);
      headers.set(TICKET_HEADER, writeTicket(ticket));
      return env.BOARD.getByName(room).fetch(new Request(request.url, { headers }));
    }

    if (chatName) {
      const headers = new Headers(request.headers);
      headers.set(TICKET_HEADER, writeTicket(ticket));
      return env.CHAT.getByName(chatName).fetch(new Request(request.url, { headers }));
    }

    // Lobby tickets name the lobby; the first copy with space takes them.
    const target = room === LOBBY_ROOM ? await placeInLobby(env) : room;

    // The room trusts these headers, so anything a client sent under the same
    // names is overwritten here, where the ticket has just been checked.
    const headers = new Headers(request.headers);
    headers.set(ROOM_HEADER, target);
    headers.set(TICKET_HEADER, writeTicket(ticket));
    headers.set(
      SPAWN_HEADER,
      `${url.searchParams.get("x") ?? ""},${url.searchParams.get("y") ?? ""},${url.searchParams.get("arrive") === "1" ? 1 : 0}`,
    );
    const cf = request.cf as { city?: string; region?: string; country?: string } | undefined;
    headers.set(WHERE_HEADER, encodeURIComponent(JSON.stringify({ city: cf?.city, region: cf?.region, country: cf?.country })));

    return env.ROOM.getByName(target).fetch(new Request(request.url, { headers }));
  },
} satisfies ExportedHandler<Env>;
