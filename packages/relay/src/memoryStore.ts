// In-memory store for tests (and for trying the relay with no Firebase at all).

import type { ReceiverProfile, ReplyRecord, RequestRecord, RouteRecord, Via } from "../../core/src";
import type { RelayStore } from "./relay";

export class MemoryStore implements RelayStore {
  receivers = new Map<string, ReceiverProfile>();
  phoneIndex = new Map<string, string>();
  requests = new Map<string, RequestRecord>();
  routes = new Map<string, RouteRecord>();
  replies = new Map<string, ReplyRecord>();
  seen = new Set<string>();
  private seq = 0;

  async listReceivers() {
    return [...this.receivers.values()].map((r) => ({ ...r }));
  }
  async receiverByPhone(phone: string) {
    const digits = phone.replace(/\D/g, "");
    for (const [p, uid] of this.phoneIndex) if (p.replace(/\D/g, "").endsWith(digits.slice(-9))) return uid;
    return null;
  }
  newRequestId() {
    return `r${++this.seq}`;
  }
  async putRequest(r: RequestRecord) {
    this.requests.set(r.id, { ...r });
  }
  async patchRequest(id: string, patch: Partial<RequestRecord>) {
    const cur = this.requests.get(id);
    if (cur) this.requests.set(id, { ...cur, ...patch });
  }
  async getRequest(id: string) {
    const r = this.requests.get(id);
    return r ? { ...r } : null;
  }
  async requestsByStatus(status: RequestRecord["status"], via: Via) {
    return [...this.requests.values()].filter((r) => r.status === status && r.via === via).map((r) => ({ ...r }));
  }
  async putRoute(id: string, route: RouteRecord) {
    this.routes.set(id, route);
  }
  async getRoute(id: string) {
    return this.routes.get(id) ?? null;
  }
  async getReply(id: string) {
    return this.replies.get(id) ?? null;
  }
  friends = new Map<string, Record<string, { name: string }>>();
  accepted = new Set<string>(); // `${helperUid}/${askerAnon}`

  async countUsage(uid: string, date: string, kind: "texts" | "cloud" = "texts", n = 1) {
    const r = this.receivers.get(uid);
    if (!r) return;
    const field = kind === "cloud" ? "cloudUsage" : "usage";
    const cur = r[field];
    const count = cur?.date === date ? cur.count + n : n;
    this.receivers.set(uid, { ...r, [field]: { date, count } });
  }
  async addFriend(askerAnon: string, helperUid: string, name: string) {
    this.friends.set(askerAnon, { ...(this.friends.get(askerAnon) ?? {}), [helperUid]: { name } });
  }
  async friendsOf(askerAnon: string) {
    const out: Record<string, { name: string; status: "pending" | "accepted" }> = {};
    for (const [uid, f] of Object.entries(this.friends.get(askerAnon) ?? {}))
      out[uid] = { name: f.name, status: this.accepted.has(`${uid}/${askerAnon}`) ? "accepted" : "pending" };
    return out;
  }
  async claimInbound(messageId: string) {
    if (this.seen.has(messageId)) return false;
    this.seen.add(messageId);
    return true;
  }
}
