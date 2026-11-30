// Who answers a request. Pure functions so the relay, the web app and the
// tests all agree on the same rules.

import type { Topic } from "./topics";

export interface ReceiverProfile {
  uid: string;
  alias: string;
  status: "ready" | "paused";
  /** Topics this helper is happy to answer. Empty means "anything". */
  topics?: Partial<Record<Topic, boolean>>;
  /** Regions this helper knows well (optional). */
  regions?: string[];
  /** Max requests per day this helper accepts. */
  dailyLimit: number;
  usage?: { date: string; count: number };
  /** Epoch ms of the helper app's last heartbeat. */
  lastSeen: number;
  /** Notifications are on: reachable even when the app isn't open. */
  push?: boolean;
  /** "friends": only people who added me. Default "open". */
  audience?: "friends" | "open";
  /** This device can run an on-device model (Gemini Nano). */
  device?: boolean;
  /** Online AI: how many cloud answers I'll allow in total ("runs out at 0"). 0 = off. */
  cloudPerDay?: number;
  cloudUsage?: { date: string; count: number };
  /** "Limit texts": only short replies (≤2 texts). Default off: long replies OK. */
  limitTexts?: boolean;
}

export interface RoutableRequest {
  topic?: Topic;
  region?: string;
}

/** Helpers whose app has not checked in recently are treated as away. */
export const STALE_AFTER_MS = 10 * 60 * 1000;

export function dayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function usedToday(r: ReceiverProfile, now: number): number {
  return r.usage && r.usage.date === dayKey(now) ? r.usage.count : 0;
}

export function remainingToday(r: ReceiverProfile, now: number): number {
  return Math.max(0, (r.dailyLimit ?? 0) - usedToday(r, now));
}

export function servesTopic(r: ReceiverProfile, topic?: Topic): boolean {
  if (!topic) return true;
  const chosen = Object.entries(r.topics ?? {}).filter(([, on]) => on);
  if (chosen.length === 0) return true;
  return Boolean(r.topics?.[topic]);
}

export function servesRegion(r: ReceiverProfile, region?: string): boolean {
  if (!region || !r.regions || r.regions.length === 0) return false;
  const want = region.trim().toLowerCase();
  return r.regions.some((x) => x.trim().toLowerCase() === want);
}

export type Ineligible = "paused" | "away" | "limit" | "topic" | "tried";

export function whyIneligible(
  r: ReceiverProfile,
  req: RoutableRequest,
  now: number,
  tried: ReadonlySet<string> = new Set(),
  opts: { ignoreTopic?: boolean } = {},
): Ineligible | null {
  if (tried.has(r.uid)) return "tried";
  if (r.status !== "ready") return "paused";
  if (!r.push && now - (r.lastSeen ?? 0) > STALE_AFTER_MS) return "away";
  if (remainingToday(r, now) <= 0) return "limit";
  if (!opts.ignoreTopic && !servesTopic(r, req.topic)) return "topic";
  return null;
}

/**
 * Order eligible helpers: region match first, then a topic specialist over a
 * generalist, then whoever checked in most recently, then most spare capacity.
 */
export function rankReceivers(
  receivers: ReceiverProfile[],
  req: RoutableRequest,
  now: number,
  tried: ReadonlySet<string> = new Set(),
): ReceiverProfile[] {
  const score = (r: ReceiverProfile) => {
    let s = 0;
    if (servesRegion(r, req.region)) s += 1000;
    if (req.topic && r.topics?.[req.topic]) s += 100;
    s += Math.max(0, 60 - (now - r.lastSeen) / 10_000); // fresher heartbeat
    s += Math.min(20, remainingToday(r, now));
    return s;
  };
  return receivers
    .filter((r) => whyIneligible(r, req, now, tried) === null)
    .sort((a, b) => score(b) - score(a));
}

export function pickReceiver(
  receivers: ReceiverProfile[],
  req: RoutableRequest,
  now: number,
  tried: ReadonlySet<string> = new Set(),
): ReceiverProfile | null {
  return rankReceivers(receivers, req, now, tried)[0] ?? null;
}

// ---------------------------------------------------------------------------
// Sender-side failover: relatives first (literal numbers), then the relay.

export interface Relative {
  name: string;
  phone: string;
}

export interface SenderRoute {
  label: string;
  phone: string;
  kind: "relative" | "relay";
}

export function senderRoutes(relatives: Relative[], relayNumber: string): SenderRoute[] {
  const seen = new Set<string>();
  const out: SenderRoute[] = [];
  for (const r of relatives) {
    const phone = normalizePhone(r.phone);
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    out.push({ label: r.name || phone, phone, kind: "relative" });
  }
  const relay = normalizePhone(relayNumber);
  if (relay && !seen.has(relay)) out.push({ label: "Aiyo network", phone: relay, kind: "relay" });
  return out;
}

/** Digits with an optional leading "+". */
export function normalizePhone(p: string): string {
  const trimmed = (p ?? "").trim();
  const plus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  return digits ? (plus ? "+" : "") + digits : "";
}

/** Compare numbers loosely (ignore "+", spaces, and a leading country code mismatch of up to 3 digits). */
export function samePhone(a: string, b: string): boolean {
  const x = normalizePhone(a).replace("+", "");
  const y = normalizePhone(b).replace("+", "");
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 7 && long.endsWith(short) && long.length - short.length <= 3;
}
