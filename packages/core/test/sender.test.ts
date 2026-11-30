import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SmsSender, encodeAnswer, encodeControl, senderRoutes, type AskStatus } from "../src";

const RELAY = "+15550100";
const DIDI = "+9779800000001";

function setup(relatives = [{ name: "Didi", phone: DIDI }]) {
  const sent: Array<{ to: string; body: string }> = [];
  const statuses: AskStatus[] = [];
  const sender = new SmsSender({
    send: async (to, body) => void sent.push({ to, body }),
    onStatus: (_cid, s) => statuses.push(s),
    relativeTimeoutMs: 1000,
  });
  const routes = senderRoutes(relatives, RELAY);
  const last = () => statuses[statuses.length - 1]!;
  return { sender, sent, statuses, routes, last };
}

describe("sender", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks the relative first, then the relay after a timeout", async () => {
    const { sender, sent, routes, last } = setup();
    await sender.ask({ text: "My yak won't eat", kind: "ask", topic: "Agriculture" }, routes, "k3f9");
    expect(sent[0]!.to).toBe(DIDI);
    expect(sent[0]!.body).toBe("S1|q|k3f9|ag|-|My yak won't eat");
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent[1]!.to).toBe(RELAY);
    expect(last()).toMatchObject({ phase: "waiting", route: { kind: "relay" } });
  });

  it("moves on at once when a relative is paused", async () => {
    const { sender, sent, routes } = setup();
    await sender.ask({ text: "help", kind: "ask" }, routes, "abcd");
    sender.receive(DIDI, encodeControl("abcd", "paused"));
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((s) => s.to)).toEqual([DIDI, RELAY]);
  });

  it("hangs tight on 'wait' from the relay and never times it out", async () => {
    const { sender, sent, routes, last } = setup([]);
    await sender.ask({ text: "help", kind: "ask" }, routes, "abcd");
    sender.receive(RELAY, encodeControl("abcd", "wait", "No helper free yet"));
    expect(last().phase).toBe("hang-tight");
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(sent).toHaveLength(1);
  });

  it("reassembles answer parts that arrive out of order", async () => {
    const { sender, routes, last, statuses } = setup([]);
    await sender.ask({ text: "help", kind: "ask" }, routes, "abcd");
    const answer = "Give clean water and soft hay. Check the left side of the belly for swelling. If it will not eat by tomorrow, call the vet technician. Do not pour oil in its mouth.";
    const parts = encodeAnswer("abcd", answer, 3);
    expect(parts.length).toBe(2);
    sender.receive(RELAY, parts[1]!);
    expect(statuses.some((s) => s.phase === "receiving" && s.got === 1 && s.of === 2)).toBe(true);
    sender.receive(RELAY, parts[0]!);
    expect(last()).toMatchObject({ phase: "answered", text: answer });
  });

  it("accepts a hand-typed reply from the relative being asked", async () => {
    const { sender, routes, last } = setup();
    await sender.ask({ text: "help", kind: "ask" }, routes, "abcd");
    expect(sender.receive("009779800000001", "Give her warm water and call me tonight")).toBe(true);
    expect(last()).toMatchObject({ phase: "answered", route: { label: "Didi" } });
  });

  it("ignores ordinary texts from other people", async () => {
    const { sender, routes } = setup();
    await sender.ask({ text: "help", kind: "ask" }, routes, "abcd");
    expect(sender.receive("+15551234567", "Your balance is low")).toBe(false);
  });

  it("fails clearly with no routes", async () => {
    const { sender, last } = setup([]);
    await sender.ask({ text: "help", kind: "ask" }, [], "abcd");
    expect(last()).toMatchObject({ phase: "failed" });
  });

  it("passes on 'had to be short' and gives up cleanly on 'gone'", async () => {
    const { sender, routes, last } = setup([]);
    await sender.ask({ text: "help", kind: "ask", long: true }, routes, "abcd");
    sender.receive(RELAY, encodeAnswer("abcd", "Short answer.", 2, "c", true)[0]!);
    expect(last()).toMatchObject({ phase: "answered", source: "c", shortened: true });
    await sender.ask({ text: "again", kind: "ask" }, routes, "efgh");
    sender.receive(RELAY, encodeControl("efgh", "gone", "Nobody could answer in time."));
    expect(last()).toMatchObject({ phase: "failed", reason: "Nobody could answer in time." });
  });
});
