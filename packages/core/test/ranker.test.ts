import { describe, expect, it } from "vitest";
import {
  ONLINE_PATIENCE_MS,
  decideOnNode,
  encodeAnswer,
  encodeAsk,
  encodeFriend,
  parseFrame,
  parseImportance,
  route,
  type ReceiverProfile,
  type RouteQuery,
} from "../src";

const NOW = Date.UTC(2026, 10, 30, 12);
const node = (uid: string, extra: Partial<ReceiverProfile> = {}): ReceiverProfile => ({
  uid,
  alias: uid,
  status: "ready",
  dailyLimit: 20,
  lastSeen: NOW - 1000,
  device: false,
  cloudPerDay: 0,
  ...extra,
});
// A school station: Gemini Nano + some cloud answers. An iPhone: cloud only.
const station = (uid = "station", extra: Partial<ReceiverProfile> = {}) => node(uid, { device: true, cloudPerDay: 5, ...extra });
const deviceOnly = (uid = "laptop", extra: Partial<ReceiverProfile> = {}) => node(uid, { device: true, cloudPerDay: 0, ...extra });
const cloudOnly = (uid = "iphone", extra: Partial<ReceiverProfile> = {}) => node(uid, { device: false, cloudPerDay: 10, ...extra });
const q = (extra: Partial<RouteQuery> = {}): RouteQuery => ({ prefer: "local", important: false, waitedMs: 0, ...extra });

describe("router: the asker's preference", () => {
  it("Local goes to a device when one exists", () => {
    const p = route([cloudOnly(), deviceOnly()], q(), NOW);
    expect(p).toMatchObject({ outcome: "device", pick: { uid: "laptop", runAs: "device" }, cloudAvailable: 1 });
  });
  it("Local still gets an answer from the cloud when no device can take it", () => {
    expect(route([cloudOnly()], q(), NOW)).toMatchObject({ outcome: "cloud", pick: { uid: "iphone", runAs: "cloud" } });
  });
  it("a node with both runs Local on its device", () => {
    expect(route([station()], q(), NOW).pick).toMatchObject({ uid: "station", runAs: "device" });
  });
  it("Online goes to the cloud", () => {
    expect(route([deviceOnly(), cloudOnly()], q({ prefer: "online" }), NOW)).toMatchObject({ outcome: "cloud", pick: { uid: "iphone" } });
  });
  it("Online waits for a cloud helper, then falls back to a device", () => {
    expect(route([deviceOnly()], q({ prefer: "online", waitedMs: 60_000 }), NOW).outcome).toBe("wait-online");
    expect(route([deviceOnly()], q({ prefer: "online", waitedMs: ONLINE_PATIENCE_MS }), NOW)).toMatchObject({ outcome: "device", pick: { uid: "laptop" } });
  });
});

describe("router: importance comes first", () => {
  it("important goes to the cloud even when the asker chose Local", () => {
    expect(route([deviceOnly(), cloudOnly()], q({ important: true }), NOW)).toMatchObject({ outcome: "cloud", pick: { uid: "iphone", runAs: "cloud" } });
  });
  it("important never waits: no cloud anywhere means a device answers, flagged unsure", () => {
    expect(route([deviceOnly()], q({ important: true, prefer: "online" }), NOW)).toMatchObject({ outcome: "unsure", pick: { uid: "laptop", runAs: "device" } });
  });
  it("a station with cloud answers left takes important questions in the cloud", () => {
    expect(route([station()], q({ important: true }), NOW).pick).toMatchObject({ uid: "station", runAs: "cloud" });
  });
  it("a station that used up its cloud answers counts as device-only", () => {
    const tired = station("station", { cloudUsage: { date: "all", count: 5 } });
    expect(route([tired], q({ important: true }), NOW)).toMatchObject({ outcome: "unsure", pick: { runAs: "device" } });
  });
});

describe("router: who can take it", () => {
  it("skips paused, away, out-of-texts and already-tried helpers", () => {
    const list = [
      cloudOnly("paused", { status: "paused" }),
      cloudOnly("away", { lastSeen: NOW - 60 * 60_000 }),
      cloudOnly("spent", { usage: { date: "2026-11-30", count: 20 } }),
      cloudOnly("tried"),
      cloudOnly("ok"),
    ];
    expect(route(list, q({ tried: new Set(["tried"]) }), NOW).pick?.uid).toBe("ok");
  });
  it("a helper with notifications on is reachable while the app is closed", () => {
    expect(route([cloudOnly("pocket", { lastSeen: 0, push: true })], q(), NOW).pick?.uid).toBe("pocket");
  });
  it("a helper with neither a device model nor cloud answers can't take anything", () => {
    expect(route([node("nothing")], q(), NOW).outcome).toBe("none");
  });
  it("friends-only helpers only hear from people who added them", () => {
    const mine = cloudOnly("maya", { audience: "friends" });
    expect(route([mine], q(), NOW).outcome).toBe("none");
    expect(route([mine], q({ friends: { maya: { name: "Jiwan", status: "pending" } } }), NOW).pick?.uid).toBe("maya");
  });
});

describe("router: order among capable helpers", () => {
  it("a friend beats a stranger, even against the device preference", () => {
    const p = route([deviceOnly("stranger"), cloudOnly("maya")], q({ friends: { maya: { name: "Jiwan", status: "accepted" } } }), NOW);
    expect(p.pick).toMatchObject({ uid: "maya", runAs: "cloud", friend: { name: "Jiwan", status: "accepted" } });
  });
  it("an accepted friend beats a pending one", () => {
    const friends = { a: { name: "J", status: "pending" as const }, b: { name: "J", status: "accepted" as const } };
    expect(route([cloudOnly("a"), cloudOnly("b")], q({ friends }), NOW).pick?.uid).toBe("b");
  });
  it("a friend who can't go online never gets an important question if anyone else can", () => {
    const p = route([deviceOnly("maya"), cloudOnly("stranger")], q({ important: true, friends: { maya: { name: "J", status: "accepted" } } }), NOW);
    expect(p.pick?.uid).toBe("stranger");
  });
  it("then place, then topic, then freshness", () => {
    const home = cloudOnly("home", { regions: ["Gandaki"], lastSeen: NOW - 50_000 });
    const vet = cloudOnly("vet", { topics: { Agriculture: true }, lastSeen: NOW - 40_000 });
    const fresh = cloudOnly("fresh", { lastSeen: NOW });
    expect(route([fresh, vet, home], q({ region: "Gandaki", topic: "Agriculture" }), NOW).pick?.uid).toBe("home");
    expect(route([fresh, vet], q({ topic: "Agriculture" }), NOW).pick?.uid).toBe("vet");
    expect(route([fresh, cloudOnly("stale", { lastSeen: NOW - 9_000 })], q(), NOW).pick?.uid).toBe("fresh");
  });
  it("is deterministic: ties break by id", () => {
    const a = cloudOnly("a", { lastSeen: NOW });
    const b = cloudOnly("b", { lastSeen: NOW });
    expect(route([b, a], q(), NOW).pick?.uid).toBe("a");
    expect(route([a, b], q(), NOW).pick?.uid).toBe("a");
  });
  it("tells the picked node how many other cloud helpers exist", () => {
    expect(route([deviceOnly(), cloudOnly("x"), cloudOnly("y")], q(), NOW).cloudAvailable).toBe(2);
  });
});

describe("on the helper's device", () => {
  const base = { runAs: "device" as const, important: false, canCloudHere: false, cloudAvailable: 0 };
  it("answers ordinary questions on the device", () => expect(decideOnNode(base)).toBe("device"));
  it("always runs cloud assignments in the cloud", () => expect(decideOnNode({ ...base, runAs: "cloud" })).toBe("cloud"));
  it("takes an important question to the cloud itself when it can", () => expect(decideOnNode({ ...base, important: true, canCloudHere: true })).toBe("cloud"));
  it("hands an important question back when another cloud helper exists", () => expect(decideOnNode({ ...base, important: true, cloudAvailable: 2 })).toBe("escalate"));
  it("answers anyway, flagged unsure, when no cloud exists", () => expect(decideOnNode({ ...base, important: true })).toBe("unsure"));
  it("never re-escalates once the router said there's no cloud", () =>
    expect(decideOnNode({ ...base, important: true, cloudAvailable: 3, forceLocal: true })).toBe("unsure"));
});

describe("text format additions", () => {
  it("carries Online in the ask, alongside a lesson plan", () => {
    expect(encodeAsk({ cid: "k3f9", kind: "ask", prefer: "online", text: "hi" })).toBe("S1|q|k3f9|-+o|-|hi");
    expect(parseFrame("S1|q|k3f9|ed+p+o|-|hi")).toMatchObject({ kind: "plan", topic: "Education", prefer: "online" });
    expect(parseFrame("S1|q|k3f9|ag|-|hi")).not.toHaveProperty("prefer");
  });
  it("carries where the answer came from", () => {
    const parts = encodeAnswer("k3f9", "Keep still and get to the clinic now.", 3, "u");
    expect(parts[0]).toMatch(/^S1\|a\|k3f9\|1\/1\/u\|/);
    expect(parseFrame(parts[0]!)).toMatchObject({ t: "a", src: "u", i: 1, n: 1 });
    expect(parseFrame("S1|a|k3f9|1/2|old format")).not.toHaveProperty("src");
  });
  it("encodes a friend request", () => {
    const f = encodeFriend({ cid: "abcd", phone: "+1 (555) 123-0001", name: "Jiwan" });
    expect(f).toBe("S1|f|abcd|+15551230001|Jiwan");
    expect(parseFrame(f)).toEqual({ t: "f", cid: "abcd", phone: "+15551230001", name: "Jiwan" });
  });
});

describe("importance check", () => {
  it("reads the model's verdict, and treats anything unreadable as important", () => {
    expect(parseImportance("IMPORTANT: no\nWHY: a math fact")).toEqual({ important: false, why: "a math fact" });
    expect(parseImportance("IMPORTANT: Yes\nWHY: snake bite")).toEqual({ important: true, why: "snake bite" });
    expect(parseImportance("I think maybe")).toMatchObject({ important: true });
  });
});
