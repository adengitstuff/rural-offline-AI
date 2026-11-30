// The offline phone's side of a conversation, independent of how SMS is sent.
//
// A question goes to the first route (a relative's literal number, then the
// Aiyo relay). A relative who is paused, at their limit, or silent for too
// long is skipped. The relay never times out — it keeps trying on its own and
// says so with a "wait" frame. Answer parts are reassembled in any order.

import { Reassembler, encodeAsk, newCid, parseFrame, type Kind } from "./protocol";
import { samePhone, type SenderRoute } from "./routing";
import type { Prefer, Source } from "./ranker";
import type { Topic } from "./topics";

export type AskStatus =
  | { phase: "sending"; route: SenderRoute }
  | { phase: "waiting"; route: SenderRoute }
  | { phase: "hang-tight"; route: SenderRoute }
  | { phase: "receiving"; route: SenderRoute; got: number; of: number }
  | { phase: "answered"; route: SenderRoute; text: string; source?: Source; shortened?: boolean }
  | { phase: "failed"; reason: string };

export interface SenderDeps {
  /** Send one SMS (the platform may split it into parts). */
  send(to: string, body: string): Promise<void>;
  onStatus(cid: string, status: AskStatus): void;
  /** How long a relative gets before we move on. */
  relativeTimeoutMs?: number;
  /** How long to wait for the next part once an answer started arriving. */
  partTimeoutMs?: number;
}

export interface Question {
  text: string;
  kind: Kind;
  topic?: Topic;
  region?: string;
  /** "online" = willing to wait for a cloud answer. Default local. */
  prefer?: Prefer;
  /** "Limit texts" off: ask for a long answer (up to 5 texts). */
  long?: boolean;
}

interface Pending {
  cid: string;
  /** Where the answer came from, from any part that says so. */
  source?: Source;
  shortened?: boolean;
  body: string;
  routes: SenderRoute[];
  index: number;
  timer?: ReturnType<typeof setTimeout>;
  done: boolean;
}

export class SmsSender {
  private pending = new Map<string, Pending>();
  private parts = new Reassembler();

  constructor(private deps: SenderDeps) {}

  /** Starts a conversation and returns its id. */
  async ask(q: Question, routes: SenderRoute[], cid = newCid()): Promise<string> {
    const body = encodeAsk({ cid, kind: q.kind, topic: q.topic, region: q.region, prefer: q.prefer, long: q.long, text: q.text });
    this.pending.set(cid, { cid, body, routes, index: -1, done: false });
    await this.advance(cid);
    return cid;
  }

  /** Feed every incoming SMS here. Returns true when it belonged to Aiyo. */
  receive(from: string, raw: string): boolean {
    const f = parseFrame(raw);

    if (f.t === "plain") {
      // A relative may reply by hand, without the app's framing.
      const p = this.open().find((x) => x.index >= 0 && samePhone(x.routes[x.index]!.phone, from));
      if (!p) return false;
      this.finish(p, f.text);
      return true;
    }
    if (f.t === "q" || f.t === "f" || f.t === "c") return false;

    const p = this.pending.get(f.cid);
    if (!p || p.done) return true; // a late frame for a finished conversation
    const route = p.routes[p.index]!;

    if (f.t === "x") {
      if (f.code === "gone") {
        this.clear(p);
        p.done = true;
        this.emit(p, { phase: "failed", reason: f.note || "Nobody could answer in time. Try again later." });
      } else if (f.code === "paused" || f.code === "limit") void this.advance(p.cid);
      else if (f.code === "wait") {
        this.clear(p);
        this.emit(p, { phase: "hang-tight", route });
      } else this.emit(p, { phase: "waiting", route });
      return true;
    }

    // An answer part.
    this.clear(p);
    if (f.src) p.source = f.src;
    if (f.short) p.shortened = true;
    const full = this.parts.add(f);
    if (full !== null) this.finish(p, full);
    else {
      const prog = this.parts.progress(f.cid) ?? { got: 1, of: f.n };
      this.emit(p, { phase: "receiving", route, got: prog.got, of: prog.of });
      p.timer = setTimeout(() => this.emit(p, { phase: "receiving", route, got: prog.got, of: prog.of }), this.deps.partTimeoutMs ?? 120_000);
    }
    return true;
  }

  /** Give up on a conversation (e.g. the user cancelled). */
  cancel(cid: string) {
    const p = this.pending.get(cid);
    if (!p) return;
    this.clear(p);
    p.done = true;
  }

  private open() {
    return [...this.pending.values()].filter((p) => !p.done);
  }

  private async advance(cid: string) {
    const p = this.pending.get(cid);
    if (!p || p.done) return;
    this.clear(p);
    p.index++;
    const route = p.routes[p.index];
    if (!route) {
      p.done = true;
      this.emit(p, { phase: "failed", reason: p.routes.length ? "Nobody could answer right now. Try again later." : "Add a relay number in Settings first." });
      return;
    }
    this.emit(p, { phase: "sending", route });
    try {
      await this.deps.send(route.phone, p.body);
    } catch (e) {
      p.done = true;
      this.emit(p, { phase: "failed", reason: e instanceof Error ? e.message : "The text could not be sent." });
      return;
    }
    if (p.done || p.routes[p.index] !== route) return; // a reply raced the send
    this.emit(p, { phase: "waiting", route });
    if (route.kind === "relative") {
      p.timer = setTimeout(() => void this.advance(p.cid), this.deps.relativeTimeoutMs ?? 90_000);
    }
  }

  private finish(p: Pending, text: string) {
    this.clear(p);
    p.done = true;
    this.emit(p, { phase: "answered", route: p.routes[Math.max(0, p.index)]!, text, ...(p.source ? { source: p.source } : {}), ...(p.shortened ? { shortened: true } : {}) });
  }

  private clear(p: Pending) {
    if (p.timer) clearTimeout(p.timer);
    p.timer = undefined;
  }

  private emit(p: Pending, s: AskStatus) {
    this.deps.onStatus(p.cid, s);
  }
}
