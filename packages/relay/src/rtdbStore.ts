// Realtime Database implementation of the relay store (Admin SDK — bypasses
// security rules, so this only ever runs on the tower laptop or in Functions).

import type { Database } from "firebase-admin/database";
import type { ReceiverProfile, ReplyRecord, RequestRecord, RouteRecord, Via } from "../../core/src";
import type { RelayStore } from "./relay";

export const PATHS = {
  receivers: "receivers",
  phoneIndex: "private/phoneIndex",
  requests: "requests",
  routes: "routes",
  replies: "replies",
  inbound: "private/inbound",
  profiles: "profiles",
  /** Asker → helper friend links (relay-only: they hold the asker's name). */
  friends: "private/friends",
  /** Helper-written: accepted/<helperUid>/<askerAnon> = true. */
  accepted: "accepted",
} as const;

export function phoneKey(phone: string): string {
  return phone.replace(/\D/g, "");
}

export class RtdbStore implements RelayStore {
  constructor(private db: Database) {}

  async listReceivers(): Promise<ReceiverProfile[]> {
    const snap = await this.db.ref(PATHS.receivers).get();
    const val = (snap.val() ?? {}) as Record<string, Omit<ReceiverProfile, "uid">>;
    return Object.entries(val).map(([uid, r]) => ({ ...r, uid, regions: toArray(r.regions) }));
  }

  async receiverByPhone(phone: string): Promise<string | null> {
    const key = phoneKey(phone);
    if (!key) return null;
    const exact = await this.db.ref(`${PATHS.phoneIndex}/${key}`).get();
    if (exact.exists()) return exact.val() as string;
    // Loose match (e.g. texted without the country code).
    const all = (await this.db.ref(PATHS.phoneIndex).get()).val() as Record<string, string> | null;
    for (const [k, uid] of Object.entries(all ?? {})) {
      const [short, long] = k.length < key.length ? [k, key] : [key, k];
      if (short.length >= 7 && long.endsWith(short) && long.length - short.length <= 3) return uid;
    }
    return null;
  }

  newRequestId(): string {
    return this.db.ref(PATHS.requests).push().key!;
  }

  async putRequest(r: RequestRecord) {
    await this.db.ref(`${PATHS.requests}/${r.id}`).set(stripUndefined(r));
  }

  async patchRequest(id: string, patch: Partial<RequestRecord>) {
    await this.db.ref(`${PATHS.requests}/${id}`).update(stripUndefined(patch));
  }

  async getRequest(id: string) {
    const snap = await this.db.ref(`${PATHS.requests}/${id}`).get();
    return snap.exists() ? (snap.val() as RequestRecord) : null;
  }

  async requestsByStatus(status: RequestRecord["status"], via: Via) {
    const snap = await this.db.ref(PATHS.requests).orderByChild("status").equalTo(status).get();
    const val = (snap.val() ?? {}) as Record<string, RequestRecord>;
    return Object.values(val).filter((r) => r.via === via);
  }

  async putRoute(id: string, route: RouteRecord) {
    await this.db.ref(`${PATHS.routes}/${id}`).set(route);
  }

  async getRoute(id: string) {
    const snap = await this.db.ref(`${PATHS.routes}/${id}`).get();
    return snap.exists() ? (snap.val() as RouteRecord) : null;
  }

  async getReply(id: string) {
    const snap = await this.db.ref(`${PATHS.replies}/${id}`).get();
    return snap.exists() ? (snap.val() as ReplyRecord) : null;
  }

  async addFriend(askerAnon: string, helperUid: string, name: string) {
    await this.db.ref(`${PATHS.friends}/${askerAnon}/${helperUid}`).set({ name, at: Date.now() });
  }

  async friendsOf(askerAnon: string) {
    const links = ((await this.db.ref(`${PATHS.friends}/${askerAnon}`).get()).val() ?? {}) as Record<string, { name: string }>;
    const out: Record<string, { name: string; status: "pending" | "accepted" }> = {};
    await Promise.all(
      Object.entries(links).map(async ([uid, f]) => {
        const ok = (await this.db.ref(`${PATHS.accepted}/${uid}/${askerAnon}`).get()).val() === true;
        out[uid] = { name: f.name, status: ok ? "accepted" : "pending" };
      }),
    );
    return out;
  }

  async countUsage(uid: string, date: string, kind: "texts" | "cloud" = "texts", n = 1) {
    const field = kind === "cloud" ? "cloudUsage" : "usage";
    await this.db.ref(`${PATHS.receivers}/${uid}/${field}`).transaction((cur: { date: string; count: number } | null) => {
      if (!cur || cur.date !== date) return { date, count: n };
      return { date, count: cur.count + n };
    });
  }

  async claimInbound(messageId: string) {
    const ref = this.db.ref(`${PATHS.inbound}/${messageId.replace(/[.#$\[\]/]/g, "_")}`);
    const res = await ref.transaction((cur) => (cur ? undefined : Date.now()));
    return res.committed;
  }
}

function toArray(v: unknown): string[] | undefined {
  if (!v) return undefined;
  if (Array.isArray(v)) return v.filter(Boolean) as string[];
  if (typeof v === "object") return Object.values(v as Record<string, string>);
  return undefined;
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
