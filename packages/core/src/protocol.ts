// The Aiyo wire format. Every message is a normal text message, so it works
// on any phone network with no data. App-to-app messages start with "S1|" so
// the Aiyo app can quietly pick out its own texts.
//
//   Ask (sender → relay)          S1|q|<cid>|<topic>[+p][+o]|<region>|<text>
//                                 (+p lesson plan, +o wait for online, +x long answer)
//   Friend (sender → relay)       S1|f|<cid>|<their number>|<my name>
//   Check (sender → relay)        S1|c|<cid>   → reply S1|x|<cid>|nodes|<available>/<online>
//   Answer part (relay → sender)  S1|a|<cid>|<i>/<n>[/<d|c|u>[s]]|<chunk>
//                                 (device, cloud or unsure; s = had to be short)
//   Control (relay → sender)      S1|x|<cid>|<code>|<note>
//
// <cid> is a 4-character conversation id the sender's app picks, so replies
// can be matched to the right question. Texts from phones without the app
// ("plain" texts) are accepted too and answered in plain language.

import type { Prefer, Source } from "./ranker";
import { chunkText, encodingOf, sanitizeForSms, singleLimit, slotLength } from "./sms";
import { TOPIC_CODE, TOPIC_FROM_CODE, type Topic } from "./topics";

export const TAG = "S1";

export type Kind = "ask" | "plan";

export type ControlCode =
  | "wait" // no helper free yet, the relay will keep trying
  | "paused" // this helper is paused, try the next one
  | "limit" // this helper reached today's limit
  | "ack" // received, a helper is working on it
  | "gone" // nobody could answer in time; the question expired
  | "nodes"; // reply to a check: note is "<available>/<online>"

export interface AskFrame {
  t: "q";
  cid: string;
  kind: Kind;
  topic?: Topic;
  region?: string;
  /** "online" = willing to wait for a cloud answer. Default local. */
  prefer?: Prefer;
  /** "Limit texts" off: please answer at length (up to 5 texts). */
  long?: boolean;
  text: string;
}

/** "Add this number as my friend; tell them my name." Sent to the central number. */
export interface FriendFrame {
  t: "f";
  cid: string;
  phone: string;
  name: string;
}

export interface AnswerPart {
  t: "a";
  cid: string;
  i: number;
  n: number;
  /** Where the answer came from: d device, c cloud, u device-but-unsure. */
  src?: Source;
  /** A long answer was asked for, but it had to be short. */
  short?: boolean;
  body: string;
}

export interface ControlFrame {
  t: "x";
  cid: string;
  code: ControlCode;
  note?: string;
}

export interface PlainText {
  t: "plain";
  text: string;
}

/** "How many receivers are out there right now?" Sent to the central number. */
export interface CheckFrame {
  t: "c";
  cid: string;
}

export type Frame = AskFrame | FriendFrame | CheckFrame | AnswerPart | ControlFrame | PlainText;

const CID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function newCid(random: () => number = Math.random): string {
  let s = "";
  for (let i = 0; i < 4; i++) s += CID_ALPHABET[Math.floor(random() * CID_ALPHABET.length)];
  return s;
}

function clean(field: string | undefined, max: number): string {
  return sanitizeForSms(field ?? "").replace(/\|/g, "/").slice(0, max);
}

/**
 * Topic field: a topic code ("ag") or "-", then flags: "+p" when the sender
 * wants a lesson plan, "+o" when they'd rather wait for an online answer.
 */
export function encodeAsk(frame: Omit<AskFrame, "t">): string {
  const topic = frame.topic ? TOPIC_CODE[frame.topic] : "-";
  const flags = (frame.kind === "plan" ? "+p" : "") + (frame.prefer === "online" ? "+o" : "") + (frame.long ? "+x" : "");
  const region = clean(frame.region, 24) || "-";
  return `${TAG}|q|${frame.cid}|${topic}${flags}|${region}|${clean(frame.text, 600)}`;
}

export function encodeCheck(cid: string): string {
  return `${TAG}|c|${cid}`;
}

/** Reads a "nodes" reply: "3/1" → 3 available, 1 online. */
export function parseNodes(note: string | undefined): { available: number; online: number } | null {
  const m = /^(\d+)\/(\d+)/.exec(note ?? "");
  return m ? { available: Number(m[1]), online: Number(m[2]) } : null;
}

export function encodeFriend(frame: Omit<FriendFrame, "t">): string {
  return `${TAG}|f|${frame.cid}|${frame.phone.replace(/[^\d+]/g, "")}|${clean(frame.name, 40)}`;
}

export function encodeControl(cid: string, code: ControlCode, note = ""): string {
  return `${TAG}|x|${cid}|${code}|${clean(note, 100)}`;
}

/** Header for an answer part, e.g. "S1|a|k3f9|1/3/c|" (source optional). */
function answerHeader(cid: string, i: number, n: number, src?: Source, short?: boolean): string {
  return `${TAG}|a|${cid}|${i}/${n}${src ? `/${src}${short ? "s" : ""}` : ""}|`;
}

/**
 * Body slots available per part when an answer is split into `parts`
 * single-SMS messages (each message must fit one SMS on its own so that
 * old phones and the emulator console deliver it intact).
 */
export function bodySlotsPerPart(text: string, parts: number, cid = "xxxx"): number {
  const enc = encodingOf(text);
  return singleLimit(enc) - headerSlots(cid, parts, enc);
}

/** "|" is a GSM-7 extension character (2 slots), so count the header properly. */
function headerSlots(cid: string, n: number, enc: ReturnType<typeof encodingOf>): number {
  // Always size for a source marker, so budgets hold whether or not one is sent.
  const h = answerHeader(cid, n, n, "c", true);
  return enc === "UCS-2" ? h.length : slotLength(h);
}

/** Total body budget for an answer that may use up to `maxParts` texts. */
export function answerBudget(sample: string, maxParts: number): number {
  return bodySlotsPerPart(sample, maxParts) * maxParts;
}

/** Split an answer into framed parts, each fitting one SMS. */
export function encodeAnswer(cid: string, text: string, maxParts: number, src?: Source, short?: boolean): string[] {
  const body = sanitizeForSms(text);
  // Pick the smallest n that fits (header width depends on n).
  for (let n = 1; n <= maxParts; n++) {
    const enc = encodingOf(body);
    const per = singleLimit(enc) - headerSlots(cid, n, enc);
    const chunks = chunkText(body, per);
    if (chunks.length <= n) {
      const total = chunks.length;
      return chunks.map((c, idx) => answerHeader(cid, idx + 1, total, src, short) + c);
    }
  }
  // Too long: keep the first maxParts chunks (callers should fit to budget first).
  const enc = encodingOf(body);
  const per = singleLimit(enc) - headerSlots(cid, maxParts, enc);
  return chunkText(body, per)
    .slice(0, maxParts)
    .map((c, idx) => answerHeader(cid, idx + 1, maxParts, src, short) + c);
}

/** Plain-language reply for phones without the app (no headers). */
export function encodePlainAnswer(text: string, maxParts: number): string[] {
  const body = sanitizeForSms(text);
  const per = singleLimit(encodingOf(body));
  return chunkText(body, per).slice(0, maxParts);
}

export function parseFrame(raw: string): Frame {
  const text = raw.trim();
  if (!text.startsWith(`${TAG}|`)) return { t: "plain", text };
  const parts = text.split("|");
  const type = parts[1];
  const cid = parts[2] ?? "";
  if (type === "q" && parts.length >= 6) {
    const [code = "-", ...flags] = (parts[3] ?? "-").split("+");
    const region = parts[4] === "-" ? undefined : parts[4];
    return {
      t: "q",
      cid,
      kind: flags.includes("p") ? "plan" : "ask",
      topic: TOPIC_FROM_CODE[code],
      region,
      ...(flags.includes("o") ? { prefer: "online" as const } : {}),
      ...(flags.includes("x") ? { long: true } : {}),
      text: parts.slice(5).join("|"),
    };
  }
  if (type === "a" && parts.length >= 5) {
    const [is, ns, src] = (parts[3] ?? "").split("/");
    const i = parseInt(is ?? "", 10);
    const n = parseInt(ns ?? "", 10);
    if (Number.isFinite(i) && Number.isFinite(n)) {
      const c = src?.[0];
      const source = c === "d" || c === "c" || c === "u" ? c : undefined;
      const short = src?.[1] === "s";
      return { t: "a", cid, i, n, ...(source ? { src: source } : {}), ...(short ? { short } : {}), body: parts.slice(4).join("|") };
    }
  }
  if (type === "c") return { t: "c", cid };
  if (type === "f" && parts.length >= 5) {
    return { t: "f", cid, phone: parts[3] ?? "", name: parts.slice(4).join("|") };
  }
  if (type === "x" && parts.length >= 4) {
    return { t: "x", cid, code: parts[3] as ControlCode, note: parts.slice(4).join("|") || undefined };
  }
  return { t: "plain", text };
}

/** Collects answer parts and reports a full answer once every part arrived. */
export class Reassembler {
  private buffers = new Map<string, { n: number; parts: Map<number, string> }>();

  /** Returns the full answer when complete, otherwise null. */
  add(part: AnswerPart): string | null {
    let buf = this.buffers.get(part.cid);
    if (!buf || buf.n !== part.n) {
      buf = { n: part.n, parts: new Map() };
      this.buffers.set(part.cid, buf);
    }
    buf.parts.set(part.i, part.body);
    if (buf.parts.size < buf.n) return null;
    const out: string[] = [];
    for (let i = 1; i <= buf.n; i++) out.push(buf.parts.get(i) ?? "");
    this.buffers.delete(part.cid);
    return out.join(" ").replace(/\s+/g, " ").trim();
  }

  progress(cid: string): { got: number; of: number } | null {
    const buf = this.buffers.get(cid);
    return buf ? { got: buf.parts.size, of: buf.n } : null;
  }
}

/** How many texts a reply will cost, for budgets and the on-screen counter. */
export function textsFor(text: string, maxParts: number, cid = "xxxx"): number {
  return encodeAnswer(cid, text, maxParts).length;
}

/** Characters left for a reply body, using the reply's own encoding. */
export function bodyBudgetFor(text: string, maxParts: number): number {
  return bodySlotsPerPart(text, maxParts) * maxParts;
}
