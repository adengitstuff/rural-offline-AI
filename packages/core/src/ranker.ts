// The router: given one question and every helper the network can see right
// now, decide who answers it and HOW (on their device, or in the cloud).
//
// Firebase AI Logic's own idea — prefer the device, prefer the cloud — applied
// to a whole network of people's devices:
//
//   asker      chooses Local (fastest) or Online (willing to wait for the cloud)
//   network    this file: resolves that against who's available right now
//   node       runs it with AI Logic; its model may say "this is important"
//   reply      carries back where it really ran: d (device), c (cloud), u (unsure)
//
// Rules this file never breaks (each one is a test):
//   1. Important questions go to the cloud whenever any cloud helper exists.
//      If none does, a device answers immediately and the answer is "unsure".
//      Emergencies never wait.
//   2. "Online" waits up to ONLINE_PATIENCE_MS for a cloud helper, then falls
//      back to a device and says so.
//   3. No helper is offered work it can't do (capability, credits, texts).
//   4. A friends-only helper only hears from people who added them.
//   5. Order among capable helpers: friend → preference → long replies (when
//      asked for) → place → topic → freshness → capacity → id. Topics and
//      places only rank: nobody is excluded for them.
//   6. A long reply ("Limit texts" off) prefers helpers who send long replies;
//      if none can, it's answered short and marked shortened. Never > 5 texts.

import { remainingToday, servesRegion, STALE_AFTER_MS, type ReceiverProfile } from "./routing";
import type { Topic } from "./topics";

export type Prefer = "local" | "online";
export type RunAs = "device" | "cloud";
/** Where an answer really came from: device, cloud, or device-but-unsure. */
export type Source = "d" | "c" | "u";
export type Audience = "friends" | "open";

/** How long "Online" waits for a cloud helper before falling back to a device. */
export const ONLINE_PATIENCE_MS = 5 * 60_000;
/** Nobody at all after this long: the question expires and the asker is told. */
export const REQUEST_EXPIRY_MS = 10 * 60_000;

/** Reply sizes. "Limit texts" (the default) aims for 1 text and never passes 2. */
export const SHORT_AIM = 1;
export const SHORT_TEXTS = 2;
export const LONG_TEXTS = 5;

/** Max texts for a reply, given what was asked for and what the helper offers. */
export function replyTextsFor(kind: "ask" | "plan", long: boolean, helperCanLong: boolean): { max: number; shortened: boolean } {
  if (kind === "plan") return { max: LONG_TEXTS, shortened: false };
  if (long && helperCanLong) return { max: LONG_TEXTS, shortened: false };
  return { max: SHORT_TEXTS, shortened: long };
}

export interface FriendLink {
  name: string;
  status: "pending" | "accepted";
}

export interface RouteQuery {
  topic?: Topic;
  region?: string;
  prefer: Prefer;
  /** A node's model judged it important (health, life, injury, danger…). */
  important: boolean;
  /** This asker's friends, by helper uid. */
  friends?: Record<string, FriendLink>;
  /** How long the question has been waiting. */
  waitedMs: number;
  /** Helpers already tried for this question. */
  tried?: Set<string>;
  /** "Limit texts" is off: the asker wants a long answer (up to 5 texts). */
  long?: boolean;
  kind?: "ask" | "plan";
}

export type RouteOutcome =
  | "device" // a device will answer
  | "cloud" // the cloud will answer
  | "unsure" // important, but no cloud helper anywhere: a device answers, flagged
  | "wait-online" // wants the cloud, none yet, still within patience
  | "none"; // nobody can take it right now

export interface RoutePlan {
  outcome: RouteOutcome;
  pick?: { uid: string; runAs: RunAs; friend?: FriendLink; replyTexts: number; shortened: boolean };
  /** Other cloud-capable helpers available — tells a device node it may escalate. */
  cloudAvailable: number;
}

// --- what a helper can do ----------------------------------------------------

/** Helpers from before capabilities existed answer online, without a cap. */
const legacy = (r: ReceiverProfile) => r.device === undefined && r.cloudPerDay === undefined;

export function cloudLeft(r: ReceiverProfile, now: number): number {
  if (legacy(r)) return Infinity;
  // An allowance, not a daily rate: it runs out at 0 until the receiver adds more.
  const used = r.cloudUsage && r.cloudUsage.date === CLOUD_ALLOWANCE ? r.cloudUsage.count : 0;
  return Math.max(0, (r.cloudPerDay ?? 0) - used);
}

/** cloudUsage is kept under this key: one running total, never reset by date. */
export const CLOUD_ALLOWANCE = "all";

export const canCloud = (r: ReceiverProfile, now: number) => cloudLeft(r, now) > 0;
export const canDevice = (r: ReceiverProfile) => r.device === true;
/** Sends long replies: hasn't ticked "Limit texts" and has room for one today. */
export const canLong = (r: ReceiverProfile, now: number) => r.limitTexts !== true && remainingToday(r, now) >= LONG_TEXTS;

/** Could this helper take a question from this asker at all right now? */
export function available(r: ReceiverProfile, q: RouteQuery, now: number): boolean {
  if (q.tried?.has(r.uid)) return false;
  if (r.status !== "ready") return false;
  if (!r.push && now - (r.lastSeen ?? 0) > STALE_AFTER_MS) return false;
  if (remainingToday(r, now) <= 0) return false;
  // Topics are what a receiver helps with "the most": they rank, never exclude.
  if ((r.audience ?? "open") === "friends" && !q.friends?.[r.uid]) return false;
  return canDevice(r) || canCloud(r, now);
}

/** For "Check": how many receivers could take a question now, and how many online. */
export function networkCounts(receivers: ReceiverProfile[], now: number): { available: number; online: number } {
  const ready = receivers.filter((r) => available(r, { prefer: "local", important: false, waitedMs: 0 }, now) || ((r.audience ?? "open") === "friends" && r.status === "ready"));
  return { available: ready.length, online: ready.filter((r) => canCloud(r, now)).length };
}

// --- ordering ------------------------------------------------------------------

function compare(q: RouteQuery, now: number, preferDevice: boolean) {
  const friendRank = (r: ReceiverProfile) => {
    const f = q.friends?.[r.uid];
    return f ? (f.status === "accepted" ? 2 : 1) : 0;
  };
  const keys = (r: ReceiverProfile): number[] => [
    friendRank(r),
    preferDevice && canDevice(r) ? 1 : 0,
    q.long && canLong(r, now) ? 1 : 0,
    q.region && servesRegion(r, q.region) && (r.regions?.length ?? 0) > 0 ? 1 : 0,
    q.topic && r.topics?.[q.topic] ? 1 : 0,
    r.lastSeen ?? 0,
    remainingToday(r, now),
  ];
  return (a: ReceiverProfile, b: ReceiverProfile) => {
    const ka = keys(a);
    const kb = keys(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i]! - ka[i]!;
    return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
  };
}

// --- the decision ----------------------------------------------------------------

export function route(receivers: ReceiverProfile[], q: RouteQuery, now: number): RoutePlan {
  const pool = receivers.filter((r) => available(r, q, now));
  const cloudPool = pool.filter((r) => canCloud(r, now));
  const devicePool = pool.filter(canDevice);

  const plan = (r: ReceiverProfile, runAs: RunAs, outcome: RouteOutcome): RoutePlan => {
    const size = replyTextsFor(q.kind ?? "ask", q.long === true, canLong(r, now));
    return {
      outcome,
      pick: { uid: r.uid, runAs, replyTexts: size.max, shortened: size.shortened, ...(q.friends?.[r.uid] ? { friend: q.friends[r.uid] } : {}) },
      cloudAvailable: cloudPool.filter((x) => x.uid !== r.uid).length,
    };
  };
  const best = (list: ReceiverProfile[], preferDevice: boolean) => [...list].sort(compare(q, now, preferDevice))[0];

  if (q.important) {
    const c = best(cloudPool, false);
    if (c) return plan(c, "cloud", "cloud");
    const d = best(devicePool, true);
    if (d) return plan(d, "device", "unsure");
    return { outcome: "none", cloudAvailable: 0 };
  }

  if (q.prefer === "online") {
    const c = best(cloudPool, false);
    if (c) return plan(c, "cloud", "cloud");
    if (q.waitedMs < ONLINE_PATIENCE_MS) return { outcome: "wait-online", cloudAvailable: 0 };
    const d = best(devicePool, true);
    if (d) return plan(d, "device", "device");
    return { outcome: "none", cloudAvailable: 0 };
  }

  // Local: fastest answer from whoever can take it, devices preferred.
  const r = best(pool, true);
  if (!r) return { outcome: "none", cloudAvailable: 0 };
  return canDevice(r) ? plan(r, "device", "device") : plan(r, "cloud", "cloud");
}

// --- on the helper's device ----------------------------------------------------------

export type NodeAction = "device" | "cloud" | "unsure" | "escalate";

/**
 * What a helper's device does with a question the router handed it.
 * `important` is its own model's judgement, made before answering anything.
 */
export function decideOnNode(a: {
  runAs: RunAs;
  important: boolean;
  /** The router already knows no cloud helper exists: answer, flagged unsure. */
  forceLocal?: boolean;
  /** This helper itself can go online right now. */
  canCloudHere: boolean;
  /** Other cloud helpers the router could hand it to. */
  cloudAvailable: number;
}): NodeAction {
  if (a.runAs === "cloud") return "cloud";
  if (!a.important) return "device";
  if (a.forceLocal) return "unsure";
  if (a.canCloudHere) return "cloud";
  if (a.cloudAvailable > 0) return "escalate";
  return "unsure";
}

export const SOURCE_OF: Record<Exclude<NodeAction, "escalate">, Source> = { device: "d", cloud: "c", unsure: "u" };
