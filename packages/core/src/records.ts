// Shapes stored in the Realtime Database. Phone numbers never appear here:
// they live only under /routes (server-only) and /private (write-only).

import type { Kind } from "./protocol";
import type { FriendLink, Prefer, RunAs, Source } from "./ranker";
import type { Topic } from "./topics";

export type Channel = "sms" | "web";
export type Via = "tower" | "twilio" | "web";

export type RequestStatus =
  | "waiting"
  | "assigned"
  | "answering"
  /** The helper's model judged it important and handed it back for the cloud. */
  | "escalate"
  | "answered"
  | "delivered"
  /** Nobody could take it in time; the asker was told. */
  | "expired"; // reply texted back (or shown on the web)

export interface RequestRecord {
  id: string;
  /** Anonymous learner id, e.g. "dyXK5". Never a phone number. */
  from: string;
  /** Web requests only: Firebase Auth uid of the requester. */
  owner?: string;
  channel: Channel;
  via: Via;
  kind: Kind;
  topic?: Topic;
  region?: string;
  text: string;
  /** Sender app conversation id (SMS frames), or "" for plain texts. */
  cid: string;
  /** True when the sender used a phone without the app. */
  plain: boolean;
  status: RequestStatus;
  /** Helper uid currently responsible. */
  to: string | null;
  /** Set when the text went to a relative's number directly. */
  direct?: boolean;
  /** The asker's choice: fastest answer, or wait for the cloud. Default local. */
  prefer?: Prefer;
  /** A helper's model judged it important: it must reach the cloud if it can. */
  important?: boolean;
  /** How the router told the current helper to run it. */
  runAs?: RunAs;
  /** Other cloud helpers available when it was assigned (escalation hint). */
  cloudAvailable?: number;
  /** No cloud helper exists: answer on the device and flag it unsure. */
  forceLocal?: boolean;
  /** The asker added this helper as a friend (their name is shown). */
  friend?: FriendLink;
  /** "Limit texts" was off: the asker wants a long answer. */
  long?: boolean;
  /** Max texts for the reply, set by the router (2 short, 5 long). */
  replyTexts?: number;
  /** A long answer was asked for, but this helper only sends short ones. */
  shortened?: boolean;
  attempts?: Record<string, true>;
  createdAt: number;
  assignedAt?: number;
  updatedAt: number;
  textsSent?: number;
}

export type InferenceSource = "ON_DEVICE" | "IN_CLOUD";

export interface PipelineStep {
  /** local = answered entirely on the helper's device ("Local only"). */
  name: "importance" | "privacy" | "cloud" | "fit" | "local";
  source: InferenceSource | "SKIPPED";
  ms: number;
  output: string;
}

export interface ReplyRecord {
  text: string;
  kind: Kind;
  by: string;
  createdAt: number;
  steps?: PipelineStep[];
  /** Where the answer really came from: d device, c cloud, u device-but-unsure. */
  source?: Source;
}

/** What a helper's device may know about a learner — keyed by anonymous id. */
export interface LearnerProfile {
  level?: string;
  language?: string;
  interests?: string[];
  region?: string;
  notes?: string;
  updatedAt?: number;
}

/** Server-only: how to get a reply back to the person who asked. */
export interface RouteRecord {
  phone: string;
  via: Via;
  /** The number the sender texted (relay or a relative's number). */
  to: string;
}

/** A text on Aiyo's virtual network (a browser standing in for a phone). */
export interface NetText {
  uid?: string;
  from: string;
  to: string;
  body: string;
  at: number;
}

/** Virtual numbers start with +999 — no real country uses it. */
export const VIRTUAL_PREFIX = "+999";
export const isVirtualNumber = (phone: string) => phone.replace(/[^\d+]/g, "").startsWith(VIRTUAL_PREFIX);
