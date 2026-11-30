// The network-level hybrid flows: friends, importance escalation, Online's
// patience, and cloud answers counted against what each helper offered.

import { describe, expect, it } from "vitest";
import { ONLINE_PATIENCE_MS, REQUEST_EXPIRY_MS, encodeAsk, encodeCheck, parseNodes, encodeFriend, parseFrame, type ReceiverProfile } from "../../core/src";
import { MemoryStore, Relay, anonymizer } from "../src";

const RELAY = "+15550100";
const SENDER = "+15555215554";
const T0 = Date.UTC(2026, 10, 30, 12);

function setup(nodes: Array<Partial<ReceiverProfile> & { uid: string }>) {
  let now = T0;
  const store = new MemoryStore();
  const fresh = () => {
    for (const r of store.receivers.values()) if (!r.push) r.lastSeen = now;
  };
  for (const n of nodes) store.receivers.set(n.uid, { alias: n.uid, status: "ready", dailyLimit: 20, lastSeen: now, ...n });
  const sent: Array<{ to: string; body: string }> = [];
  const anonymize = anonymizer("test-secret-0123456789");
  const relay = new Relay(store, { send: async (to, body) => void sent.push({ to, body }) }, {
    relayNumber: RELAY,
    via: "tower",
    anonymize,
    answerTimeoutMs: 120_000,
    now: () => now,
  });
  const tick = (ms: number) => {
    now += ms;
    fresh();
  };
  return { store, relay, sent, tick, anon: () => anonymize(SENDER) };
}

const station = { device: true, cloudPerDay: 0 }; // Nano, no cloud answers offered
const iphone = { device: false, cloudPerDay: 10 }; // cloud only
const askText = (text: string, prefer?: "online") => encodeAsk({ cid: "k3f9", kind: "ask", prefer, text });

describe("friends", () => {
  it("a friend request by text links the asker to that helper, and the helper sees it on the next question", async () => {
    const { relay, store } = setup([{ uid: "stranger", ...iphone }, { uid: "maya", ...iphone, lastSeen: T0 - 5_000 }]);
    store.phoneIndex.set("15551230001", "maya");
    const f = await relay.handleInbound({ from: SENDER, to: RELAY, body: encodeFriend({ cid: "abcd", phone: "+15551230001", name: "Jiwan" }) });
    expect(f.outcome).toBe("friend-added");
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("Is it going to rain?") });
    const req = store.requests.get(res.requestId!)!;
    expect(req.to).toBe("maya"); // first in line, even though "stranger" is fresher
    expect(req.friend).toEqual({ name: "Jiwan", status: "pending" });
  });

  it("the receiver is told when someone adds them", async () => {
    const store = new MemoryStore();
    store.receivers.set("maya", { uid: "maya", alias: "maya", status: "ready", dailyLimit: 20, lastSeen: T0, ...iphone });
    store.phoneIndex.set("15551230001", "maya");
    const told: Array<[string, string]> = [];
    const relay = new Relay(store, { send: async () => {} }, { relayNumber: RELAY, via: "tower", anonymize: anonymizer("test-secret-0123456789"), now: () => T0, answerTimeoutMs: 120_000, onFriend: (uid, name) => void told.push([uid, name]) });
    await relay.handleInbound({ from: SENDER, to: RELAY, body: encodeFriend({ cid: "abcd", phone: "+15551230001", name: "Jiwan" }) });
    expect(told).toEqual([["maya", "Jiwan"]]);
  });

  it("topics rank receivers but never exclude them: a health question still finds someone", async () => {
    const { relay, store } = setup([{ uid: "farmer", ...iphone, topics: { Agriculture: true } }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: encodeAsk({ cid: "k3f9", kind: "ask", topic: "Medicine", text: "A snake bit my son" }) });
    expect(store.requests.get(res.requestId!)!.to).toBe("farmer");
  });

  it("an unknown number can't be added", async () => {
    const { relay } = setup([{ uid: "a", ...iphone }]);
    expect((await relay.handleInbound({ from: SENDER, to: RELAY, body: encodeFriend({ cid: "abcd", phone: "+15550000000", name: "J" }) })).outcome).toBe("friend-unknown");
  });

  it("accepting makes it an accepted friendship", async () => {
    const { relay, store, anon } = setup([{ uid: "maya", ...iphone }]);
    store.phoneIndex.set("15551230001", "maya");
    await relay.handleInbound({ from: SENDER, to: RELAY, body: encodeFriend({ cid: "abcd", phone: "+15551230001", name: "Jiwan" }) });
    store.accepted.add(`maya/${await anon()}`);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("hello") });
    expect(store.requests.get(res.requestId!)!.friend?.status).toBe("accepted");
  });
});

describe("importance", () => {
  it("a device node's model says 'too important for me': the next sweep hands it to a cloud helper", async () => {
    const { relay, store } = setup([{ uid: "station", ...station, lastSeen: T0 + 1 }, { uid: "iphone", ...iphone }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("A snake bit my son's leg") });
    let req = store.requests.get(res.requestId!)!;
    expect(req).toMatchObject({ to: "station", runAs: "device", cloudAvailable: 1 });
    await store.patchRequest(req.id, { status: "escalate", important: true }); // what the station's app does
    await relay.sweep();
    req = store.requests.get(req.id)!;
    expect(req).toMatchObject({ to: "iphone", runAs: "cloud", important: true, status: "assigned" });
  });

  it("if the cloud helper vanished meanwhile, it goes back to the device to answer, flagged unsure", async () => {
    const { relay, store } = setup([{ uid: "station", ...station }, { uid: "iphone", ...iphone }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("A snake bit my son's leg") });
    store.receivers.get("iphone")!.status = "paused";
    await store.patchRequest(res.requestId!, { status: "escalate", important: true });
    await relay.sweep();
    expect(store.requests.get(res.requestId!)).toMatchObject({ to: "station", runAs: "device", forceLocal: true, important: true });
  });

  it("the reply's source travels back in the texts", async () => {
    const { relay, store, sent } = setup([{ uid: "station", ...station }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("A snake bit my son's leg") });
    store.replies.set(res.requestId!, { text: "Keep him still and get to the clinic now.", kind: "ask", by: "station", createdAt: T0, source: "u" });
    await relay.deliverReply(res.requestId!);
    expect(parseFrame(sent.at(-1)!.body)).toMatchObject({ t: "a", src: "u" });
  });
});

describe("Online is patience", () => {
  it("waits for a cloud helper, then falls back to a device after the window", async () => {
    const { relay, store, sent, tick } = setup([{ uid: "station", ...station }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("Explain photosynthesis", "online") });
    expect(res.outcome).toBe("waiting-online");
    expect(parseFrame(sent[0]!.body)).toMatchObject({ t: "x", code: "wait" });
    tick(2 * 60_000);
    await relay.sweep();
    expect(store.requests.get(res.requestId!)!.status).toBe("waiting");
    tick(ONLINE_PATIENCE_MS);
    await relay.sweep();
    expect(store.requests.get(res.requestId!)).toMatchObject({ status: "assigned", to: "station", runAs: "device" });
  });

  it("is picked up the moment a cloud helper appears", async () => {
    const { relay, store, tick } = setup([{ uid: "station", ...station }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("Explain photosynthesis", "online") });
    store.receivers.set("iphone", { uid: "iphone", alias: "iphone", status: "ready", dailyLimit: 20, lastSeen: T0, ...iphone });
    tick(10_000);
    await relay.sweep();
    expect(store.requests.get(res.requestId!)).toMatchObject({ to: "iphone", runAs: "cloud" });
  });
});

describe("what each helper offered", () => {
  it("cloud answers count against the helper's daily offer; device answers don't", async () => {
    const { relay, store } = setup([{ uid: "iphone", device: false, cloudPerDay: 1 }]);
    const one = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("one") });
    store.replies.set(one.requestId!, { text: "a", kind: "ask", by: "iphone", createdAt: T0, source: "c" });
    await relay.deliverReply(one.requestId!);
    expect(store.receivers.get("iphone")!.cloudUsage?.count).toBe(1);
    const two = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("two") });
    expect(two.outcome).toBe("waiting"); // its one cloud answer for today is used
  });
});

describe("Limit texts", () => {
  const nodes = [
    { uid: "short", device: false, cloudPerDay: 10, limitTexts: true, lastSeen: T0 + 5 },
    { uid: "long", device: false, cloudPerDay: 10, lastSeen: T0 },
  ];
  const ask = (long: boolean) => encodeAsk({ cid: "k3f9", kind: "ask", long, text: "My goat has been sick for 4 days" });

  it("by default asks for short answers: at most 2 texts", async () => {
    const { relay, store } = setup(nodes);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask(false) });
    expect(store.requests.get(res.requestId!)).toMatchObject({ to: "short", replyTexts: 2, shortened: false });
  });

  it("unticked, prefers a helper who sends long replies, up to 5 texts", async () => {
    const { relay, store, sent } = setup(nodes);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask(true) });
    expect(store.requests.get(res.requestId!)).toMatchObject({ to: "long", replyTexts: 5, long: true });
    store.replies.set(res.requestId!, { text: "Long answer. ".repeat(60), kind: "ask", by: "long", createdAt: T0, source: "c" });
    await relay.deliverReply(res.requestId!);
    expect(sent.length).toBe(5);
  });

  it("falls back to a short answer, marked, when no helper sends long ones", async () => {
    const { relay, store, sent } = setup([nodes[0]!]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask(true) });
    expect(store.requests.get(res.requestId!)).toMatchObject({ to: "short", replyTexts: 2, shortened: true });
    store.replies.set(res.requestId!, { text: "Long answer. ".repeat(60), kind: "ask", by: "short", createdAt: T0, source: "c" });
    await relay.deliverReply(res.requestId!);
    expect(sent.length).toBe(2);
    expect(parseFrame(sent[0]!.body)).toMatchObject({ t: "a", src: "c", short: true });
  });
});

describe("expiry", () => {
  it("a question nobody can take expires after 10 minutes, and the asker is told", async () => {
    const { relay, store, sent, tick } = setup([{ uid: "away", device: false, cloudPerDay: 5, status: "paused" }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: askText("hello") });
    tick(REQUEST_EXPIRY_MS + 1);
    await relay.sweep();
    expect(store.requests.get(res.requestId!)!.status).toBe("expired");
    expect(parseFrame(sent.at(-1)!.body)).toMatchObject({ t: "x", code: "gone" });
  });
});

describe("network check", () => {
  it("answers 'how many receivers are out there' with one text", async () => {
    const { relay, sent } = setup([{ uid: "a", device: true, cloudPerDay: 0 }, { uid: "b", device: false, cloudPerDay: 3 }, { uid: "c", device: false, cloudPerDay: 3, status: "paused" }]);
    expect((await relay.handleInbound({ from: SENDER, to: RELAY, body: encodeCheck("abcd") })).outcome).toBe("checked");
    const f = parseFrame(sent[0]!.body);
    expect(f).toMatchObject({ t: "x", cid: "abcd", code: "nodes" });
    expect(parseNodes(f.t === "x" ? f.note : "")).toEqual({ available: 2, online: 1 });
    expect(sent[0]!.to).toBe(SENDER);
  });
});
