import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ChatClient, officeId } from "./chat-client";
import {
  CloseCode,
  GENERAL_CHANNEL,
  LOBBY_CHANNELS,
  LOBBY_CHAT,
  dmChannelId,
  signTicket,
  type ChatClientMessage,
  type ChatServerMessage,
} from "shared-protocol";

let sequence = 0;

describe("office chat", () => {
  it("opens with #general before anything has been written", async () => {
    const client = await ChatClient.open(officeId(), { id: "u1", name: "Ada" });
    const ready = await client.next("chat_ready");
    expect(ready.me).toBe("u1");
    expect(ready.channels).toEqual([expect.objectContaining({ id: GENERAL_CHANNEL, kind: "channel", unread: 0 })]);
  });

  it("carries a message to everyone else in the office", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "  morning  " });

    const mine = await ada.next("chat_new");
    const theirs = await bo.next("chat_new");
    expect(mine.message).toMatchObject({ body: "morning", author: "ada", authorName: "Ada", channel: GENERAL_CHANNEL });
    expect(theirs.message.seq).toBe(mine.message.seq);
  });

  it("posts a message sent twice with the same id once, and hands the sender back the one posted", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "once", nonce: "nonce-once-1234" });
    const first = await ada.next("chat_new");
    await bo.next("chat_new");
    expect(first.message.nonce).toBe("nonce-once-1234");

    // The connection dropped before Ada heard back, so her app sends it again.
    ada.messages.length = 0;
    bo.messages.length = 0;
    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "once", nonce: "nonce-once-1234" });
    const again = await ada.next("chat_new");
    expect(again.message.seq).toBe(first.message.seq);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(bo.messages.filter((message) => message.t === "chat_new")).toHaveLength(0);

    ada.messages.length = 0;
    ada.send({ t: "chat_history", channel: GENERAL_CHANNEL });
    const page = await ada.next("chat_page");
    expect(page.messages.filter((message) => message.body === "once")).toHaveLength(1);
  });

  it("names the message that couldn't be sent", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    // Someone else's direct messages are nowhere she can post.
    ada.send({ t: "chat_send", channel: dmChannelId("bo", "cy"), body: "hello?", nonce: "nonce-nowhere-1" });
    expect(await ada.next("chat_error")).toEqual({ t: "chat_error", code: "no_such_channel", nonce: "nonce-nowhere-1" });
  });

  it("counts what you have not read, and stops counting once you have", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "one" });
    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "two" });
    await ada.next("chat_new");
    const second = await ada.next("chat_new");

    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    const ready = await bo.next("chat_ready");
    expect(ready.channels[0]).toMatchObject({ unread: 2, lastBody: "two", lastBy: "Ada" });

    bo.send({ t: "chat_read", channel: GENERAL_CHANNEL, seq: second.message.seq });
    const again = await ChatClient.open(office, { id: "bo", name: "Bo" });
    expect((await again.next("chat_ready")).channels[0].unread).toBe(0);
  });

  it("keeps a direct message to its two people", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    const cy = await ChatClient.open(office, { id: "cy", name: "Cy" });
    await Promise.all([ada.next("chat_ready"), bo.next("chat_ready"), cy.next("chat_ready")]);

    const channel = dmChannelId("ada", "bo");
    ada.send({ t: "chat_send", channel, body: "just you" });

    expect((await bo.next("chat_new")).message.body).toBe("just you");
    // Cy is in the same office but not in this conversation.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(cy.messages.some((message) => message.t === "chat_new")).toBe(false);

    // And it shows up in Bo's sidebar next time, named after Ada.
    const later = await ChatClient.open(office, { id: "bo", name: "Bo" });
    const ready = await later.next("chat_ready");
    expect(ready.channels).toContainEqual(expect.objectContaining({ id: channel, kind: "dm", name: "Ada", unread: 1 }));
  });

  it("puts an ask to talk in the two people's direct messages, as a card that stays and can't be edited", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    const cy = await ChatClient.open(office, { id: "cy", name: "Cy" });
    await Promise.all([ada.next("chat_ready"), bo.next("chat_ready"), cy.next("chat_ready")]);

    ada.send({ t: "chat_talk", userId: "bo" });
    const card = (await bo.next("chat_new")).message;
    expect(card).toMatchObject({ channel: dmChannelId("ada", "bo"), author: "ada", body: "", talk: true });
    expect((await ada.next("chat_new")).message.talk).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(cy.messages.some((message) => message.t === "chat_new")).toBe(false);

    // Not words: it can't be edited into some.
    ada.send({ t: "chat_edit", seq: card.seq, body: "sneaky" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(bo.messages.some((message) => message.t === "chat_edited")).toBe(false);

    // And it's still there, in the history, for Bo to talk back from.
    const later = await ChatClient.open(office, { id: "bo", name: "Bo" });
    await later.next("chat_ready");
    later.send({ t: "chat_history", channel: card.channel });
    const page = await later.next("chat_page");
    expect(page.messages).toContainEqual(expect.objectContaining({ seq: card.seq, talk: true }));
  });

  it("refuses a direct message between two other people", async () => {
    const office = officeId();
    const cy = await ChatClient.open(office, { id: "cy", name: "Cy" });
    await cy.next("chat_ready");
    cy.send({ t: "chat_send", channel: dmChannelId("ada", "bo"), body: "nosey" });
    expect((await cy.next("chat_error")).code).toBe("no_such_channel");
  });

  it("makes a channel when someone names it, and tells everyone", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    await Promise.all([ada.next("chat_ready"), bo.next("chat_ready")]);

    ada.send({ t: "chat_channel", name: "  Design Review!  " });
    expect((await bo.next("chat_channel")).channel).toMatchObject({ id: "design-review", kind: "channel" });

    ada.send({ t: "chat_channel", name: "design review" });
    expect((await ada.next("chat_error")).code).toBe("exists");
  });

  it("pages back through history, newest page first", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    for (let index = 0; index < 60; index++) ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: `m${index}` });
    for (let index = 0; index < 60; index++) await ada.next("chat_new");

    ada.send({ t: "chat_history", channel: GENERAL_CHANNEL });
    const page = await ada.next("chat_page");
    expect(page.messages).toHaveLength(50);
    expect(page.more).toBe(true);
    expect(page.messages.at(-1)!.body).toBe("m59");

    ada.send({ t: "chat_history", channel: GENERAL_CHANNEL, before: page.messages[0].seq });
    const older = await ada.next("chat_page");
    expect(older.messages).toHaveLength(10);
    expect(older.more).toBe(false);
    expect(older.messages[0].body).toBe("m0");
  });

  it("adds and removes a reaction", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    await Promise.all([ada.next("chat_ready"), bo.next("chat_ready")]);
    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "ship it" });
    const posted = await ada.next("chat_new");

    bo.send({ t: "chat_react", seq: posted.message.seq, emoji: "👍", on: true });
    expect(await ada.next("chat_reacted")).toMatchObject({ emoji: "👍", by: "bo", on: true });

    bo.send({ t: "chat_react", seq: posted.message.seq, emoji: "👍", on: false });
    expect(await ada.next("chat_reacted")).toMatchObject({ on: false });

    ada.send({ t: "chat_history", channel: GENERAL_CHANNEL });
    expect((await ada.next("chat_page")).messages.at(-1)!.reactions).toBeUndefined();
  });

  it("drops an empty message and one that is only spaces", async () => {
    const office = officeId();
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "   " });
    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "real" });
    expect((await ada.next("chat_new")).message.body).toBe("real");
  });
});

describe("lobby chat", () => {
  it("has the same fixed channels for everyone, and guests post under their name", async () => {
    const guest = await ChatClient.open(LOBBY_CHAT, { id: `guest-${sequence++}`, name: "Mara" }, "guest");
    const ready = await guest.next("chat_ready");
    expect(ready.channels.map((one) => one.id)).toEqual([...LOBBY_CHANNELS]);

    const other = await ChatClient.open(LOBBY_CHAT, { id: `guest-${sequence++}`, name: "Tomas" }, "guest");
    await other.next("chat_ready");
    const text = `hello lobby ${sequence++}`;
    guest.send({ t: "chat_send", channel: "feedback", body: text });
    const seen = await other.next("chat_new");
    expect(seen.message).toMatchObject({ channel: "feedback", authorName: "Mara", body: text });
  });

  it("slows down a script posting to the lobby, sooner than in an office", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-flood-${sequence++}`, name: "Ada" }, "guest");
    await ada.next("chat_ready");
    for (let i = 0; i < 16; i++) ada.send({ t: "chat_send", channel: "general", body: `line ${i}`, nonce: `flood-nonce-${i}` });
    expect(await ada.next("chat_error")).toMatchObject({ code: "slow_down", nonce: "flood-nonce-15" });
  });

  it("closes a socket that floods the chat with anything", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-spam-${sequence++}`, name: "Ada" }, "guest");
    await ada.next("chat_ready");
    const closed = new Promise<number>((resolve) => ada.socket.addEventListener("close", (event) => resolve(event.code)));
    // Anything counts, even what the chat ignores.
    for (let i = 0; i < 301; i++) ada.socket.send(JSON.stringify({ t: "nothing" }));
    expect(await closed).toBe(CloseCode.TooManyMessages);
  }, 15_000);

  it("keeps what an office adds for offices: no channels, no files, no other channel names", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-ada-${sequence++}`, name: "Ada" });
    await ada.next("chat_ready");

    ada.send({ t: "chat_channel", name: "random" });
    expect((await ada.next("chat_error")).code).toBe("offices_only");
    ada.messages.length = 0;

    ada.send({ t: "chat_send", channel: "general", body: "", files: [{ key: "att/lobby/abcdefgh.png", name: "x.png", size: 1, type: "image/png" }] });
    expect((await ada.next("chat_error")).code).toBe("offices_only");
    ada.messages.length = 0;

    ada.send({ t: "chat_send", channel: "random", body: "nope" });
    expect((await ada.next("chat_error")).code).toBe("no_such_channel");
  });

  it("passes direct messages between two people without storing them, and says when the other isn't there", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-dm-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(LOBBY_CHAT, { id: `lobby-dm-bo-${sequence++}`, name: "Bo" }, "guest");
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    const channel = dmChannelId(ada.userId, bo.userId);
    ada.send({ t: "chat_dm", userId: bo.userId });
    expect((await ada.next("chat_channel")).channel).toMatchObject({ id: channel, kind: "dm", name: "Bo" });

    ada.send({ t: "chat_send", channel, body: "just between us" });
    const got = await bo.next("chat_new");
    expect(got.message).toMatchObject({ channel, body: "just between us", passing: true });
    expect(got.message.seq).toBeLessThan(0);

    await runInDurableObject(env.CHAT.getByName(LOBBY_CHAT), async (_chat, state) => {
      const stored = state.storage.sql.exec("SELECT 1 FROM messages WHERE channel = ?", channel).toArray();
      expect(stored).toHaveLength(0);
    });

    // Someone outside the conversation can't post into it.
    const cy = await ChatClient.open(LOBBY_CHAT, { id: `lobby-dm-cy-${sequence++}`, name: "Cy" });
    await cy.next("chat_ready");
    cy.send({ t: "chat_send", channel, body: "hi" });
    expect((await cy.next("chat_error")).code).toBe("no_such_channel");

    // Bo leaves: everyone hears, and Ada's next message has nowhere to go.
    bo.socket.close(1000, "left");
    expect((await ada.next("chat_gone")).userId).toBe(bo.userId);
    ada.send({ t: "chat_send", channel, body: "still there?" });
    expect((await ada.next("chat_error")).code).toBe("not_here");
  });

  it("shows everyone in the lobby who is writing a direct message, never its words", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-typing-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(LOBBY_CHAT, { id: `lobby-typing-bo-${sequence++}`, name: "Bo" });
    const cy = await ChatClient.open(LOBBY_CHAT, { id: `lobby-typing-cy-${sequence++}`, name: "Cy" });
    await Promise.all([ada.next("chat_ready"), bo.next("chat_ready"), cy.next("chat_ready")]);
    const channel = dmChannelId(ada.userId, bo.userId);
    ada.send({ t: "chat_dm", userId: bo.userId });
    await ada.next("chat_channel");

    ada.send({ t: "chat_typing", channel, on: true });
    expect(await bo.next("chat_typing")).toMatchObject({ channel, userId: ada.userId, on: true });
    expect(await cy.next("chat_typing")).toMatchObject({ channel, userId: ada.userId, on: true });

    ada.send({ t: "chat_send", channel, body: "just between us" });
    await bo.next("chat_new");
    expect(cy.messages.some((one) => one.t === "chat_new")).toBe(false);
  });

  it("lets people edit and unsend what they said in the lobby, and only that", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-edit-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(LOBBY_CHAT, { id: `lobby-edit-bo-${sequence++}`, name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    ada.send({ t: "chat_send", channel: "general", body: "helo" });
    const { seq } = (await ada.next("chat_new")).message;
    await bo.next("chat_new");

    // Not Bo's to change.
    bo.send({ t: "chat_edit", seq, body: "hijacked" });
    bo.send({ t: "chat_delete", seq });

    ada.send({ t: "chat_edit", seq, body: "hello" });
    const edited = await bo.next("chat_edited");
    expect(edited).toMatchObject({ seq, channel: "general", body: "hello" });

    ada.send({ t: "chat_history", channel: "general" });
    const page = await ada.next("chat_page");
    expect(page.messages.find((one) => one.seq === seq)).toMatchObject({ body: "hello", edited: edited.edited });

    ada.send({ t: "chat_delete", seq });
    expect(await bo.next("chat_deleted")).toMatchObject({ seq, channel: "general", by: ada.userId });
    await runInDurableObject(env.CHAT.getByName(LOBBY_CHAT), async (_chat, state) => {
      expect(state.storage.sql.exec("SELECT 1 FROM messages WHERE seq = ?", seq).toArray()).toHaveLength(0);
    });
  });

  it("lets people edit and unsend in an office too, in channels and direct messages", async () => {
    const office = `office-edit-${sequence++}`;
    const ada = await ChatClient.open(office, { id: `edit-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(office, { id: `edit-bo-${sequence++}`, name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "first" });
    const { seq } = (await ada.next("chat_new")).message;
    ada.send({ t: "chat_edit", seq, body: "second" });
    expect(await bo.next("chat_edited")).toMatchObject({ seq, body: "second", by: ada.userId });
    ada.send({ t: "chat_history", channel: GENERAL_CHANNEL });
    expect((await ada.next("chat_page")).messages.find((one) => one.seq === seq)?.body).toBe("second");

    const dm = dmChannelId(ada.userId, bo.userId);
    bo.send({ t: "chat_send", channel: dm, body: "psst" });
    const secret = (await bo.next("chat_new")).message.seq;
    await ada.next("chat_new");
    bo.send({ t: "chat_delete", seq: secret });
    expect(await ada.next("chat_deleted")).toMatchObject({ seq: secret, channel: dm, by: bo.userId });
  });

  it("carries a reply with the message it answers, as that message is now", async () => {
    const office = `office-reply-${sequence++}`;
    const ada = await ChatClient.open(office, { id: `reply-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(office, { id: `reply-bo-${sequence++}`, name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    ada.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "lunch at one?" });
    const asked = (await ada.next("chat_new")).message.seq;
    await bo.next("chat_new");
    bo.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "works for me", replyTo: asked });
    const answer = (await ada.next("chat_new")).message;
    expect(answer.reply).toEqual({ seq: asked, author: ada.userId, authorName: "Ada", body: "lunch at one?" });

    // Edited, the reply shows what it says now; deleted, only that it's gone.
    ada.send({ t: "chat_edit", seq: asked, body: "lunch at half one?" });
    await bo.next("chat_edited");
    bo.send({ t: "chat_history", channel: GENERAL_CHANNEL });
    expect((await bo.next("chat_page")).messages.find((one) => one.seq === answer.seq)?.reply?.body).toBe("lunch at half one?");
    ada.send({ t: "chat_delete", seq: asked });
    await bo.next("chat_deleted");
    bo.send({ t: "chat_history", channel: GENERAL_CHANNEL });
    expect((await bo.next("chat_page")).messages.find((one) => one.seq === answer.seq)?.reply).toEqual({ seq: asked, gone: true });
  });

  it("answers the plain-text heartbeat", async () => {
    const office = `office-ping-${sequence++}`;
    const ada = await ChatClient.open(office, { id: `ping-ada-${sequence++}`, name: "Ada" });
    await ada.next("chat_ready");
    const pong = new Promise<string>((resolve) => {
      ada.socket.addEventListener("message", (event) => {
        if (event.data === "pong") resolve(event.data);
      });
    });
    ada.socket.send("ping");
    await expect(pong).resolves.toBe("pong");
  });

  it("tells the others in a conversation that someone is typing, and that they stopped", async () => {
    const office = `office-typing-${sequence++}`;
    const ada = await ChatClient.open(office, { id: `typing-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(office, { id: `typing-bo-${sequence++}`, name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    ada.send({ t: "chat_typing", channel: GENERAL_CHANNEL, on: true });
    ada.send({ t: "chat_typing", channel: GENERAL_CHANNEL, on: true });
    expect(await bo.next("chat_typing")).toEqual({ t: "chat_typing", channel: GENERAL_CHANNEL, userId: ada.userId, name: "Ada", on: true });
    // The second "on", straight after, isn't passed on; the "off" always is.
    ada.send({ t: "chat_typing", channel: GENERAL_CHANNEL, on: false });
    expect(await bo.next("chat_typing")).toMatchObject({ userId: ada.userId, on: false });
    expect(ada.messages.some((one) => one.t === "chat_typing")).toBe(false);
  });

  it("answers nothing from another conversation", async () => {
    const office = `office-reply-${sequence++}`;
    const ada = await ChatClient.open(office, { id: `reply-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(office, { id: `reply-bo-${sequence++}`, name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");

    const dm = dmChannelId(ada.userId, bo.userId);
    ada.send({ t: "chat_send", channel: dm, body: "between us" });
    const secret = (await ada.next("chat_new")).message.seq;
    await bo.next("chat_new");
    bo.send({ t: "chat_send", channel: GENERAL_CHANNEL, body: "to everyone", replyTo: secret });
    expect((await bo.next("chat_new")).message.reply).toBeUndefined();
  });

  it("passes changes to a lobby direct message between its two people, marked with who made them", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-dmedit-ada-${sequence++}`, name: "Ada" });
    const bo = await ChatClient.open(LOBBY_CHAT, { id: `lobby-dmedit-bo-${sequence++}`, name: "Bo" });
    const cy = await ChatClient.open(LOBBY_CHAT, { id: `lobby-dmedit-cy-${sequence++}`, name: "Cy" });
    await Promise.all([ada.next("chat_ready"), bo.next("chat_ready"), cy.next("chat_ready")]);
    const channel = dmChannelId(ada.userId, bo.userId);

    ada.send({ t: "chat_send", channel, body: "helo" });
    const { seq } = (await bo.next("chat_new")).message;
    ada.send({ t: "chat_edit", seq, body: "hello", channel });
    expect(await bo.next("chat_edited")).toMatchObject({ seq, channel, body: "hello", by: ada.userId });
    ada.send({ t: "chat_delete", seq, channel });
    expect(await bo.next("chat_deleted")).toMatchObject({ seq, channel, by: ada.userId });

    // Someone outside the pair can't reach into it.
    cy.send({ t: "chat_delete", seq, channel });
    await expect(bo.next("chat_deleted", 300)).rejects.toThrow();
  });

  it("lets TinyFloor's admin read the lobby's channels, and change or take down what's there", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-mod-ada-${sequence++}`, name: "Ada" });
    await ada.next("chat_ready");
    ada.send({ t: "chat_send", channel: "feedback", body: "something rude" });
    const { seq } = (await ada.next("chat_new")).message;

    const stub = env.CHAT.getByName(LOBBY_CHAT);
    const page = await stub.moderationPage("feedback");
    expect(page.channel).toBe("feedback");
    expect(page.channels.map((one) => one.id)).toEqual([...LOBBY_CHANNELS]);
    expect(page.messages.at(-1)).toMatchObject({ seq, body: "something rude" });

    expect(await stub.moderate(seq, { body: "[removed by a moderator]" })).toBe(true);
    expect(await ada.next("chat_edited")).toMatchObject({ seq, body: "[removed by a moderator]", by: "moderator" });
    expect(await stub.moderate(seq, { remove: true })).toBe(true);
    expect(await ada.next("chat_deleted")).toMatchObject({ seq, by: "moderator" });
    expect(await stub.moderate(seq, { remove: true })).toBe(false);
  });

  it("forgets messages older than a week, once a day", async () => {
    const ada = await ChatClient.open(LOBBY_CHAT, { id: `lobby-old-${sequence++}`, name: "Ada" });
    await ada.next("chat_ready");
    ada.send({ t: "chat_send", channel: "feedback", body: "fresh one" });
    await ada.next("chat_new");

    const stub = env.CHAT.getByName(LOBBY_CHAT);
    await runInDurableObject(stub, async (_chat, state) => {
      const old = Date.now() - 8 * 24 * 60 * 60 * 1000;
      state.storage.sql.exec(
        "INSERT INTO messages (channel, author, author_name, body, at) VALUES ('feedback', 'x', 'X', 'stale', ?)",
        old,
      );
      expect(await state.storage.getAlarm()).not.toBeNull();
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await runInDurableObject(stub, async (_chat, state) => {
      const bodies = state.storage.sql.exec<{ body: string }>("SELECT body FROM messages WHERE channel = 'feedback'").toArray();
      expect(bodies.map((row) => row.body)).toContain("fresh one");
      expect(bodies.map((row) => row.body)).not.toContain("stale");
      expect(await state.storage.getAlarm()).not.toBeNull();
    });
  });
});
