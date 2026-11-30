import { describe, expect, it } from "vitest";
import { encodeAsk, parseFrame, slotLength, type ReceiverProfile } from "../../core/src";
import { MemoryStore, Relay, anonymizer } from "../src";

const RELAY = "+15550100";
const SENDER = "+15555215554";

function setup(receivers: Array<Partial<ReceiverProfile> & { uid: string }>, start = Date.UTC(2026, 10, 29, 12)) {
  let now = start;
  const store = new MemoryStore();
  for (const r of receivers) {
    store.receivers.set(r.uid, { alias: r.uid, status: "ready", dailyLimit: 10, lastSeen: now, ...r });
  }
  const sent: Array<{ to: string; body: string }> = [];
  const relay = new Relay(
    store,
    { send: async (to, body) => void sent.push({ to, body }) },
    {
      relayNumber: RELAY,
      via: "tower",
      anonymize: anonymizer("test-secret-0123456789"),
      answerTimeoutMs: 120_000,
      now: () => now,
    },
  );
  return { store, relay, sent, tick: (ms: number) => (now += ms), now: () => now };
}

const ask = (text: string, topic: "Agriculture" | "Medicine" = "Agriculture") =>
  encodeAsk({ cid: "k3f9", kind: "ask", topic, region: "Gandaki", text });

describe("relay", () => {
  it("routes an app text to a matching helper without exposing the number", async () => {
    const { relay, store, sent } = setup([{ uid: "vet", topics: { Agriculture: true } }, { uid: "doc", topics: { Medicine: true } }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("My yak won't eat"), messageId: "m1" });
    expect(res.outcome).toBe("assigned");
    const req = store.requests.get(res.requestId!)!;
    expect(req.to).toBe("vet");
    expect(req.from).toMatch(/^[A-Za-z0-9]{5}$/);
    expect(JSON.stringify(req)).not.toContain("5555215554");
    expect(store.routes.get(req.id)?.phone).toBe(SENDER);
    expect(sent).toEqual([]);
  });

  it("gives the same anonymous id to the same number", async () => {
    const { relay, store } = setup([{ uid: "a" }]);
    const one = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("one") });
    const two = await relay.handleInbound({ from: "1 (555) 521-5554", to: RELAY, body: ask("two") });
    expect(store.requests.get(one.requestId!)!.from).toBe(store.requests.get(two.requestId!)!.from);
  });

  it("ignores duplicate deliveries of the same message", async () => {
    const { relay } = setup([{ uid: "a" }]);
    await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("x"), messageId: "dup" });
    expect((await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("x"), messageId: "dup" })).outcome).toBe("duplicate");
  });

  it("tells the sender to hang tight when nobody is free, then assigns on sweep", async () => {
    const { relay, store, sent } = setup([{ uid: "a", status: "paused" }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("help") });
    expect(res.outcome).toBe("waiting");
    expect(parseFrame(sent[0]!.body)).toMatchObject({ t: "x", code: "wait", cid: "k3f9" });
    store.receivers.get("a")!.status = "ready";
    expect((await relay.sweep()).assigned).toBe(1);
    expect(store.requests.get(res.requestId!)!.to).toBe("a");
  });

  it("delivers a reply as framed texts that each fit one SMS, and counts usage", async () => {
    const { relay, store, sent } = setup([{ uid: "a" }]);
    const { requestId } = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("My yak won't eat") });
    store.replies.set(requestId!, {
      text: "Keep your yak in shade and give clean water often. Offer soft hay. If the belly swells or it stops chewing cud for a day, call the vet officer.",
      kind: "ask",
      by: "a",
      createdAt: 0,
    });
    const out = await relay.deliverReply(requestId!);
    expect(out!.texts).toBeGreaterThan(0);
    for (const s of sent) {
      expect(s.to).toBe(SENDER);
      expect(slotLength(s.body)).toBeLessThanOrEqual(160);
      expect(parseFrame(s.body).t).toBe("a");
    }
    expect(store.requests.get(requestId!)!.status).toBe("delivered");
    expect(store.receivers.get("a")!.usage!.count).toBe(out!.texts); // counts texts, not replies
    // Delivering again is a no-op.
    const before = sent.length;
    await relay.deliverReply(requestId!);
    expect(sent.length).toBe(before);
  });

  it("answers plain texts (no app) in plain language", async () => {
    const { relay, store, sent } = setup([{ uid: "a" }]);
    const { requestId } = await relay.handleInbound({ from: SENDER, to: RELAY, body: "my goat has a swollen belly" });
    store.replies.set(requestId!, { text: "Walk the goat slowly and call the vet.", kind: "ask", by: "a", createdAt: 0 });
    await relay.deliverReply(requestId!);
    expect(sent[0]!.body).toBe("Walk the goat slowly and call the vet.");
  });

  it("delivers straight to a relative who texted number belongs to", async () => {
    const { relay, store } = setup([{ uid: "ama", topics: { Medicine: true } }, { uid: "vet", topics: { Agriculture: true } }]);
    store.phoneIndex.set("9779841234567", "ama");
    const res = await relay.handleInbound({ from: SENDER, to: "+9779841234567", body: ask("crop question") });
    expect(res.outcome).toBe("relative");
    expect(store.requests.get(res.requestId!)!.to).toBe("ama"); // relatives ignore topic filters
  });

  it("replies 'paused' when a relative paused, so the app moves on", async () => {
    const { relay, store, sent } = setup([{ uid: "ama", status: "paused" }]);
    store.phoneIndex.set("9779841234567", "ama");
    const res = await relay.handleInbound({ from: SENDER, to: "+9779841234567", body: ask("x") });
    expect(res.outcome).toBe("relative-paused");
    expect(parseFrame(sent[0]!.body)).toMatchObject({ t: "x", code: "paused" });
  });

  it("moves a request to the next helper when the first goes quiet", async () => {
    const { relay, store, tick } = setup([{ uid: "a" }, { uid: "b" }]);
    const { requestId } = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("x") });
    const first = store.requests.get(requestId!)!.to!;
    tick(121_000);
    for (const r of store.receivers.values()) r.lastSeen += 121_000;
    expect((await relay.sweep()).reassigned).toBe(1);
    const second = store.requests.get(requestId!)!.to!;
    expect(second).not.toBe(first);
    expect(Object.keys(store.requests.get(requestId!)!.attempts!)).toHaveLength(2);
  });

  it("reassigns immediately when the assigned helper pauses", async () => {
    const { relay, store } = setup([{ uid: "a" }, { uid: "b", lastSeen: Date.UTC(2026, 10, 29, 11, 59) }]);
    const { requestId } = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("x") });
    expect(store.requests.get(requestId!)!.to).toBe("a");
    store.receivers.get("a")!.status = "paused";
    await relay.sweep();
    expect(store.requests.get(requestId!)!.to).toBe("b");
  });

  it("rescues a request whose helper closed the tab mid-answer", async () => {
    const { relay, store, tick } = setup([{ uid: "a" }, { uid: "b" }]);
    const res = await relay.handleInbound({ from: SENDER, to: RELAY, body: ask("help") });
    const first = store.requests.get(res.requestId!)!.to!;
    await store.patchRequest(res.requestId!, { status: "answering", updatedAt: Date.UTC(2026, 10, 29, 12) });
    tick(200_000); // past the normal timeout, but answering gets 3x
    for (const uid of ["a", "b"]) store.receivers.get(uid)!.lastSeen = Date.UTC(2026, 10, 29, 12) + 200_000;
    expect((await relay.sweep()).reassigned).toBe(0);
    tick(200_000);
    for (const uid of ["a", "b"]) store.receivers.get(uid)!.lastSeen = Date.UTC(2026, 10, 29, 12) + 400_000;
    expect((await relay.sweep()).reassigned).toBe(1);
    const req = store.requests.get(res.requestId!)!;
    expect(req.status).toBe("assigned");
    expect(req.to).not.toBe(first);
  });

  it("ignores texts to a personal number that isn't a helper", async () => {
    const { relay, store } = setup([{ uid: "a" }]);
    const res = await relay.handleInbound({ from: SENDER, to: "+15559990000", body: ask("help") });
    expect(res.outcome).toBe("ignored");
    expect(store.requests.size).toBe(0);
  });

  it("rejects a short anonymization secret", () => {
    expect(() => anonymizer("short")).toThrow();
  });
});
