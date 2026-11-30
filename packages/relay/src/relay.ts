// The relay: the only place that ever sees a phone number.
//
// Inbound text  → anonymous request → best available receiver.
// Receiver reply  → split into texts  → back to the number that asked.
// Every minute  → reassign requests whose receiver went quiet, retry waiting ones.
//
// Storage and texting are injected, so the same logic runs in the laptop
// "tower" (Android emulator demo) and in Cloud Functions (Twilio).

import {
  REPLY_TEXTS,
  encodeAnswer,
  encodeControl,
  encodePlainAnswer,
  parseFrame,
  route,
  REQUEST_EXPIRY_MS,
  networkCounts,
  CLOUD_ALLOWANCE,
  samePhone,
  dayKey,
  type FriendLink,
  type RoutePlan,
  type ReceiverProfile,
  type ReplyRecord,
  type RequestRecord,
  type RouteRecord,
  type Via,
} from "../../core/src";

export interface RelayStore {
  listReceivers(): Promise<ReceiverProfile[]>;
  /** uid of the receiver who registered this number (relatives), if any. */
  receiverByPhone(phone: string): Promise<string | null>;
  newRequestId(): string;
  putRequest(r: RequestRecord): Promise<void>;
  patchRequest(id: string, patch: Partial<RequestRecord>): Promise<void>;
  getRequest(id: string): Promise<RequestRecord | null>;
  /** Requests in a given status for this transport. */
  requestsByStatus(status: RequestRecord["status"], via: Via): Promise<RequestRecord[]>;
  putRoute(id: string, route: RouteRecord): Promise<void>;
  getRoute(id: string): Promise<RouteRecord | null>;
  getReply(id: string): Promise<ReplyRecord | null>;
  /** Atomically add one to a receiver's count for today (texts, or cloud answers). */
  countUsage(uid: string, date: string, kind?: "texts" | "cloud", n?: number): Promise<void>;
  /** An asker added a receiver as a friend (pending until the receiver accepts). */
  addFriend(askerAnon: string, helperUid: string, name: string): Promise<void>;
  /** This asker's friends, by receiver uid, with accepted/pending status. */
  friendsOf(askerAnon: string): Promise<Record<string, FriendLink>>;
  /** Idempotency: returns false if this inbound message id was already handled. */
  claimInbound(messageId: string): Promise<boolean>;
}

export interface Texter {
  /**
   * Send one text. `from` is the number the person originally texted (the
   * relay number or a relative's number); transports that can choose a sender
   * id (the emulator tower) use it so replies thread with the question.
   */
  send(to: string, body: string, from?: string): Promise<void>;
}

export interface RelayConfig {
  /** The shared relay number (Twilio number, or the number the emulator texts). */
  relayNumber: string;
  via: Via;
  /** Turns a phone number into an anonymous id (HMAC). */
  anonymize(phone: string): Promise<string> | string;
  /** Called whenever a request is handed to a receiver (e.g. to notify them). */
  onAssign?(req: RequestRecord, uid: string): Promise<void> | void;
  /** Called when someone adds a receiver as a friend (e.g. to notify them). */
  onFriend?(uid: string, name: string): Promise<void> | void;
  /** How long a receiver has to answer before the request moves on. */
  answerTimeoutMs: number;
  now?: () => number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export interface InboundText {
  from: string;
  to: string;
  body: string;
  /** Provider message id (Twilio MessageSid, or a hash) for idempotency. */
  messageId?: string;
}

export class Relay {
  constructor(
    private store: RelayStore,
    private texter: Texter,
    private cfg: RelayConfig,
  ) {}

  private now() {
    return this.cfg.now ? this.cfg.now() : Date.now();
  }

  private log(msg: string, extra?: Record<string, unknown>) {
    this.cfg.log?.(msg, extra);
  }

  /** Handle one incoming text. Fast: no AI here, only routing. */
  async handleInbound(msg: InboundText): Promise<{ requestId?: string; outcome: string }> {
    if (msg.messageId && !(await this.store.claimInbound(msg.messageId))) {
      return { outcome: "duplicate" };
    }
    const frame = parseFrame(msg.body);
    if (frame.t === "a" || frame.t === "x") return { outcome: "ignored-control" };
    if (frame.t === "c") {
      // "How many receivers are out there?" Answered straight away, one text.
      const counts = networkCounts(await this.store.listReceivers(), this.now());
      await this.texter.send(msg.from, encodeControl(frame.cid, "nodes", `${counts.available}/${counts.online} available/online`), msg.to);
      return { outcome: "checked" };
    }
    if (frame.t === "f") {
      // "Add this number as my friend." Only works if they're a receiver; the
      // receiver sees the request on this person's next question and can accept.
      const helperUid = await this.store.receiverByPhone(frame.phone);
      if (!helperUid) {
        this.log("friend number not found (no receiver has claimed it)");
        return { outcome: "friend-unknown" };
      }
      const name = frame.name || "A friend";
      await this.store.addFriend(await this.cfg.anonymize(msg.from), helperUid, name);
      this.log("friend", { receiver: helperUid });
      try {
        await this.cfg.onFriend?.(helperUid, name);
      } catch (e) {
        this.log("onFriend failed", { error: String(e) });
      }
      return { outcome: "friend-added" };
    }

    const now = this.now();
    const plain = frame.t === "plain";
    const text = plain ? frame.text : frame.text;
    if (!text.trim()) return { outcome: "empty" };

    // A text to someone's own number only reaches us if they're a receiver.
    // Anything else is a person-to-person text the relay never sees.
    const toRelay = samePhone(msg.to, this.cfg.relayNumber);
    const relativeUid = toRelay ? null : await this.store.receiverByPhone(msg.to);
    if (!toRelay && !relativeUid) return { outcome: "ignored" };

    const id = this.store.newRequestId();
    const from = await this.cfg.anonymize(msg.from);
    const req: RequestRecord = {
      id,
      from,
      channel: "sms",
      via: this.cfg.via,
      kind: plain ? "ask" : frame.kind,
      topic: plain ? undefined : frame.topic,
      region: plain ? undefined : frame.region,
      prefer: plain ? "local" : (frame.prefer ?? "local"),
      long: plain ? false : frame.long === true,
      text,
      cid: plain ? "" : frame.cid,
      plain,
      status: "waiting",
      to: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.putRequest(clean(req));
    await this.store.putRoute(id, { phone: msg.from, via: this.cfg.via, to: msg.to });
    this.log("inbound", { id, from, kind: req.kind, topic: req.topic, plain });

    // Texted a relative who is a receiver? Deliver straight to them.
    if (relativeUid) {
      const receiver = (await this.store.listReceivers()).find((r) => r.uid === relativeUid);
      if (receiver && receiver.status === "paused") {
        await this.sendControl(req, "paused", "This receiver is paused");
        await this.store.patchRequest(id, { status: "delivered", updatedAt: now });
        return { requestId: id, outcome: "relative-paused" };
      }
      await this.assign(req, relativeUid, true);
      return { requestId: id, outcome: "relative" };
    }

    const plan = await this.tryAssign(req);
    if (!plan.pick) {
      await this.sendControl(
        req,
        "wait",
        plan.outcome === "wait-online" ? "Looking for an online receiver. This can take up to 5 minutes." : "No receiver free yet. Hang tight, we keep trying.",
      );
      return { requestId: id, outcome: plan.outcome === "wait-online" ? "waiting-online" : "waiting" };
    }
    return { requestId: id, outcome: plan.outcome === "unsure" ? "assigned-unsure" : "assigned" };
  }

  /** Deliver a receiver's reply as texts. Call when /replies/{id} appears. */
  async deliverReply(id: string): Promise<{ texts: number } | null> {
    const [req, route, reply] = await Promise.all([
      this.store.getRequest(id),
      this.store.getRoute(id),
      this.store.getReply(id),
    ]);
    if (!req || !route || !reply) return null;
    if (req.status === "delivered") return { texts: req.textsSent ?? 0 };
    if (route.via !== this.cfg.via) return null; // another transport owns it

    const max = req.replyTexts ?? REPLY_TEXTS[req.kind];
    const texts = req.plain ? encodePlainAnswer(reply.text, max) : encodeAnswer(req.cid, reply.text, max, reply.source, req.shortened);
    // Answers come "from" whichever number the person texted, so their phone
    // threads it with the question.
    for (const body of texts) await this.texter.send(route.phone, body, route.to);
    const now = this.now();
    await this.store.patchRequest(id, { status: "delivered", textsSent: texts.length, updatedAt: now });
    if (req.to) {
      await this.store.countUsage(req.to, dayKey(now), "texts", texts.length);
      if (reply.source === "c") await this.store.countUsage(req.to, CLOUD_ALLOWANCE, "cloud");
    }
    this.log("delivered", { id, texts: texts.length });
    return { texts: texts.length };
  }

  /** Reassign stalled requests, re-route escalations, retry waiting ones. Safe to run often. */
  async sweep(): Promise<{ reassigned: number; assigned: number }> {
    const now = this.now();
    let reassigned = 0;
    let assigned = 0;
    const receivers = await this.store.listReceivers();
    const inHand = [
      ...(await this.store.requestsByStatus("assigned", this.cfg.via)),
      ...(await this.store.requestsByStatus("answering", this.cfg.via)),
    ];
    for (const req of inHand) {
      const receiver = receivers.find((r) => r.uid === req.to);
      // A receiver that started answering gets longer (its phone may be slow),
      // but a closed tab must not strand the request forever.
      const late =
        req.status === "answering"
          ? now - req.updatedAt > this.cfg.answerTimeoutMs * 3
          : now - (req.assignedAt ?? req.updatedAt) > this.cfg.answerTimeoutMs;
      const paused = req.status === "assigned" && receiver?.status === "paused";
      if (!late && !paused) continue;
      if (req.direct) await this.store.patchRequest(req.id, { direct: false });
      if ((await this.tryAssign({ ...req, direct: false }, receivers)).pick) reassigned++;
      else await this.store.patchRequest(req.id, { status: "waiting", to: null, updatedAt: now });
    }

    // A receiver's model said "too important for me": find a cloud receiver. If
    // none exists any more, give it back to them to answer, flagged unsure.
    for (const req of await this.store.requestsByStatus("escalate", this.cfg.via)) {
      const important = { ...req, important: true };
      const plan = await this.tryAssign(important, receivers, { assign: false });
      if (plan.pick && plan.pick.runAs === "cloud") {
        await this.assign(important, plan.pick.uid, false, plan);
        reassigned++;
      } else if (req.to) {
        await this.assign(important, req.to, false, { outcome: "unsure", pick: { uid: req.to, runAs: "device", replyTexts: req.replyTexts ?? REPLY_TEXTS[req.kind], shortened: req.shortened ?? false }, cloudAvailable: 0 }, true);
      } else if (plan.pick) {
        await this.assign(important, plan.pick.uid, false, plan, true);
      } else {
        await this.store.patchRequest(req.id, { status: "waiting", important: true, to: null, updatedAt: now });
      }
    }

    // Waiting questions: someone may be free now, or "Online" ran out of
    // patience. Past the expiry, give up and say so.
    for (const req of await this.store.requestsByStatus("waiting", this.cfg.via)) {
      if (now - req.createdAt > REQUEST_EXPIRY_MS) {
        await this.store.patchRequest(req.id, { status: "expired", updatedAt: now });
        await this.sendControl(req, "gone", "Nobody could answer in time. Try again later.");
        continue;
      }
      if ((await this.tryAssign(req, receivers)).pick) assigned++;
    }
    return { reassigned, assigned };
  }

  /** Ask the router, and assign if it found someone. */
  private async tryAssign(req: RequestRecord, receivers?: ReceiverProfile[], opts: { assign?: boolean } = {}): Promise<RoutePlan> {
    const list = receivers ?? (await this.store.listReceivers());
    const now = this.now();
    const plan = route(
      list,
      {
        topic: req.topic,
        region: req.region,
        prefer: req.prefer ?? "local",
        important: req.important === true,
        friends: await this.store.friendsOf(req.from),
        waitedMs: now - req.createdAt,
        long: req.long === true,
        kind: req.kind,
        tried: new Set(Object.keys(req.attempts ?? {})),
      },
      now,
    );
    if (plan.pick && opts.assign !== false) await this.assign(req, plan.pick.uid, false, plan, plan.outcome === "unsure");
    return plan;
  }

  private async assign(req: RequestRecord, uid: string, direct: boolean, plan?: RoutePlan, forceLocal = false) {
    const now = this.now();
    const attempts = { ...(req.attempts ?? {}), [uid]: true as const };
    const friend = plan?.pick?.friend ?? (await this.store.friendsOf(req.from))[uid];
    const patch: Partial<RequestRecord> = {
      to: uid,
      status: "assigned",
      direct,
      attempts,
      runAs: plan?.pick?.runAs ?? "cloud",
      replyTexts: plan?.pick?.replyTexts ?? REPLY_TEXTS[req.kind],
      shortened: plan?.pick?.shortened ?? false,
      cloudAvailable: plan?.cloudAvailable ?? 0,
      forceLocal,
      important: req.important === true,
      assignedAt: now,
      updatedAt: now,
      ...(friend ? { friend } : {}),
    };
    await this.store.patchRequest(req.id, patch);
    Object.assign(req, patch);
    this.log("assigned", { id: req.id, to: uid, runAs: patch.runAs, important: patch.important, forceLocal, direct });
    try {
      await this.cfg.onAssign?.({ ...req, status: "assigned" }, uid);
    } catch (e) {
      this.log("onAssign failed", { id: req.id, error: String(e) });
    }
  }

  private async sendControl(req: RequestRecord, code: "wait" | "paused" | "gone", note: string) {
    const route = await this.store.getRoute(req.id);
    if (!route) return;
    const body = req.plain ? note : encodeControl(req.cid, code, note);
    await this.texter.send(route.phone, body, route.to);
  }
}

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
