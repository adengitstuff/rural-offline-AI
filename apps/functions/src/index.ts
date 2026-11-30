// Aiyo relay on Cloud Functions + Twilio — the production path for real phones.
//
//   sms            Twilio "A message comes in" webhook → routes the request
//   deliverReply   /replies/{rid} created → texts the answer back
//   sweepRequests  every minute → reassigns quiet helpers, retries waiting asks
//
// The routing logic is the same tested code the laptop tower runs
// (copied into ./shared by `npm run sync` before every build).

import { onRequest } from "firebase-functions/https";
import { onValueCreated } from "firebase-functions/database";
import { onSchedule } from "firebase-functions/scheduler";
import { defineSecret, defineString } from "firebase-functions/params";
import * as logger from "firebase-functions/logger";
import { initializeApp } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { getMessaging } from "firebase-admin/messaging";
import twilio from "twilio";
import { Relay, RtdbStore, anonymizer } from "./shared/relay/src";

initializeApp();

const TWILIO_ACCOUNT_SID = defineSecret("TWILIO_ACCOUNT_SID");
const TWILIO_AUTH_TOKEN = defineSecret("TWILIO_AUTH_TOKEN");
const ANON_SECRET = defineSecret("ANON_SECRET");
/** Your Twilio number in E.164, e.g. +14155550123. */
const TWILIO_NUMBER = defineString("TWILIO_NUMBER");
/**
 * The exact webhook URL you pasted into Twilio. Signature validation hashes
 * the URL, so it must match character for character. Leave empty to derive it
 * from the request (works for the default cloudfunctions.net URL).
 */
const SMS_WEBHOOK_URL = defineString("SMS_WEBHOOK_URL", { default: "" });

const secrets = [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, ANON_SECRET];

/** Web push to a receiver's phone. Silent no-op if they haven't turned it on. */
async function notify(uid: string, body: string, title = "Someone needs help") {
  const db = getDatabase();
  const token = (await db.ref(`private/push/${uid}`).get()).val() as string | null;
  if (!token) return;
  try {
    await getMessaging().send({ token, data: { title, body, url: "/#/help" }, webpush: { headers: { Urgency: "high", TTL: "600" } } });
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code.includes("registration-token-not-registered") || code.includes("invalid-argument")) await db.ref(`private/push/${uid}`).remove();
    logger.warn("Notification failed", { uid, code });
  }
}

function makeRelay() {
  const client = twilio(TWILIO_ACCOUNT_SID.value(), TWILIO_AUTH_TOKEN.value());
  return new Relay(
    new RtdbStore(getDatabase()),
    {
      async send(to, body) {
        // Twilio always sends from the Twilio number (it can't spoof a relative's).
        await client.messages.create({ to, from: TWILIO_NUMBER.value(), body });
      },
    },
    {
      relayNumber: TWILIO_NUMBER.value(),
      via: "twilio",
      anonymize: anonymizer(ANON_SECRET.value()),
      answerTimeoutMs: 3 * 60 * 1000,
      log: (msg, extra) => logger.info(msg, extra),
      onAssign: (req, uid) => notify(uid, req.kind === "plan" ? "A learner needs a lesson plan" : req.topic ? `A question about ${req.topic.toLowerCase()}` : "Someone has a question"),
      onFriend: (uid, name) => notify(uid, `${name} added you as a friend. Their questions come to you first.`, "New friend"),
    },
  );
}

export const sms = onRequest({ secrets }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).send("POST only");
    return;
  }
  const signature = req.get("x-twilio-signature") ?? "";
  const url = SMS_WEBHOOK_URL.value() || `https://${req.get("host")}${req.originalUrl}`;
  if (!twilio.validateRequest(TWILIO_AUTH_TOKEN.value(), signature, url, req.body ?? {})) {
    logger.warn("Rejected request with an invalid Twilio signature", { url });
    res.status(403).send("Invalid signature");
    return;
  }
  const { From, To, Body, MessageSid } = (req.body ?? {}) as Record<string, string>;
  try {
    // Routing only — fast, well inside Twilio's 15-second window. The AI work
    // happens on the helper's device; the answer is sent later by deliverReply.
    const out = await makeRelay().handleInbound({ from: From ?? "", to: To ?? "", body: Body ?? "", messageId: MessageSid });
    logger.info("inbound", out);
  } catch (e) {
    logger.error("inbound failed", e as Error);
  }
  res.type("text/xml").send("<Response></Response>");
});

export const deliverReply = onValueCreated({ ref: "/replies/{rid}", secrets }, async (event) => {
  const out = await makeRelay().deliverReply(event.params.rid);
  if (out) logger.info("delivered", { rid: event.params.rid, texts: out.texts });
});

export const sweepRequests = onSchedule({ schedule: "every 1 minutes", secrets }, async () => {
  const out = await makeRelay().sweep();
  if (out.assigned || out.reassigned) logger.info("sweep", out);
});
