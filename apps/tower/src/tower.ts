// The tower: runs the Aiyo relay on your laptop. It plays the phone network.
//
//   • Browsers on the virtual text network write to /net/out; the tower relays
//     each text and writes replies to /net/in/<uid>. No phone needed.
//   • If an Android emulator is running, its real outgoing SMS are read from
//     logcat and replies are injected with `adb emu sms send`.
//   • Helpers with notifications on get a push when a question is theirs.
//
//   npm run tower              virtual network + emulator if one is running
//   npm run tower -- --no-adb  virtual network only

import { getMessaging } from "firebase-admin/messaging";
import { isVirtualNumber, type NetText } from "../../../packages/core/src";
import { PATHS, Relay, RtdbStore, anonymizer } from "../../../packages/relay/src";
import { checkEmulator, injectSms, watchOutgoing } from "./adb";
import { admin, config } from "./config";

const c = { dim: "\x1b[2m", green: "\x1b[32m", cyan: "\x1b[36m", yellow: "\x1b[33m", red: "\x1b[31m", off: "\x1b[0m" };
const stamp = () => new Date().toLocaleTimeString();
const digits = (p: string) => p.replace(/\D/g, "");

async function main() {
  const { db } = admin();
  const anon = anonymizer(config.anonSecret);
  let emulator = false;

  // Virtual numbers → the browser (uid) that claimed them.
  const owners = new Map<string, string>();
  const ownerOf = async (phone: string): Promise<string | null> => {
    const key = digits(phone);
    if (owners.has(key)) return owners.get(key)!;
    const uid = (await db.ref(`private/numbers/${key}`).get()).val() as string | null;
    if (uid) owners.set(key, uid);
    return uid;
  };

  const relay = new Relay(
    new RtdbStore(db),
    {
      async send(to, body, from) {
        const sender = from || config.relayNumber;
        if (isVirtualNumber(to)) {
          const uid = await ownerOf(to);
          if (!uid) return console.log(`${c.red}${stamp()}  no browser owns ${to}; dropped${c.off}`);
          const text: NetText = { from: sender, to, body, at: Date.now() };
          await db.ref(`net/in/${uid}`).push(text);
          return console.log(`${c.cyan}${stamp()}  ⇢ text to ${to}${c.off} ${c.dim}${body}${c.off}`);
        }
        if (!emulator) return console.log(`${c.cyan}${stamp()}  ⇢ (no emulator) text to ${to}${c.off}\n    ${body}`);
        await injectSms(config.adb, config.serial, sender, body);
        console.log(`${c.cyan}${stamp()}  ⇢ text to emulator${c.off} ${c.dim}${body}${c.off}`);
      },
    },
    {
      relayNumber: config.relayNumber,
      via: "tower",
      anonymize: anon,
      answerTimeoutMs: config.answerTimeoutMs,
      log: (msg, extra) => console.log(`${c.dim}${stamp()}  ${msg} ${JSON.stringify(extra ?? {})}${c.off}`),
      onAssign: (req, uid) => notify(uid, req.kind === "plan" ? "A learner needs a lesson plan" : req.topic ? `A question about ${req.topic.toLowerCase()}` : "Someone has a question"),
      onFriend: (uid, name) => notify(uid, `${name} added you as a friend. Their questions come to you first.`, "New friend"),
    },
  );

  /** Web push to a helper's phone. Silent no-op if they haven't turned it on. */
  async function notify(uid: string, body: string, title = "Someone needs help") {
    const token = (await db.ref(`private/push/${uid}`).get()).val() as string | null;
    if (!token) return;
    try {
      await getMessaging().send({
        token,
        data: { title, body, url: "/#/help" },
        webpush: { headers: { Urgency: "high", TTL: "600" } },
      });
      console.log(`${c.green}${stamp()}  🔔 notified ${uid}${c.off}`);
    } catch (e) {
      const code = (e as { code?: string }).code ?? "";
      if (code.includes("registration-token-not-registered") || code.includes("invalid-argument")) await db.ref(`private/push/${uid}`).remove();
      console.log(`${c.red}${stamp()}  notification to ${uid} failed: ${code || e}${c.off}`);
    }
  }

  console.log(`\n  ${c.green}Aiyo tower${c.off}  relay number ${config.relayNumber}`);

  // 1. The virtual text network (browsers).
  db.ref("net/out").on("child_added", async (snap) => {
    const t = snap.val() as NetText & { uid: string };
    try {
      if ((await ownerOf(t.from)) !== t.uid) {
        console.log(`${c.red}${stamp()}  ignored a text claiming to be from ${t.from}${c.off}`);
        return;
      }
      console.log(`${c.yellow}${stamp()}  ⇠ text from ${t.from} to ${t.to}${c.off} ${c.dim}${t.body}${c.off}`);
      // The learner's own profile, filed under their anonymous id for helpers.
      const learner = (await db.ref(`learners/${t.uid}`).get()).val();
      if (learner) await db.ref(`${PATHS.profiles}/${await anon(t.from)}`).set({ ...learner, updatedAt: Date.now() });
      const res = await relay.handleInbound({ from: t.from, to: t.to, body: t.body, messageId: `net-${snap.key}` });
      console.log(`             → ${res.outcome}${res.requestId ? ` (${res.requestId})` : ""}`);
    } catch (e) {
      console.error(`${c.red}inbound failed:${c.off}`, e);
    } finally {
      await snap.ref.remove().catch(() => {});
    }
  });
  console.log(`  ${c.green}✓${c.off} virtual text network (browsers)`);

  // 2. The Android emulator, if there is one.
  if (!process.argv.includes("--no-adb")) {
    const problem = await checkEmulator(config.adb, config.serial);
    if (problem) console.log(`  ${c.dim}– no emulator (${problem.split("\n")[0]}); browsers only${c.off}`);
    else {
      emulator = true;
      console.log(`  ${c.green}✓${c.off} emulator ${config.serial} (${config.emulatorNumber})`);
      watchOutgoing(config.adb, config.serial, async (sms) => {
        console.log(`${c.yellow}${stamp()}  ⇠ SMS from emulator to ${sms.to}${c.off} ${c.dim}${sms.body}${c.off}`);
        try {
          const res = await relay.handleInbound({
            from: config.emulatorNumber,
            to: sms.to,
            body: sms.body,
            messageId: `tower-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          });
          console.log(`             → ${res.outcome}${res.requestId ? ` (${res.requestId})` : ""}`);
        } catch (e) {
          console.error(`${c.red}inbound failed:${c.off}`, e);
        }
      });
    }
  }

  // 3. Deliver replies as soon as a helper writes them.
  db.ref("replies").on("child_added", async (snap) => {
    try {
      const out = await relay.deliverReply(snap.key!);
      if (out && out.texts) console.log(`${c.green}${stamp()}  ✓ reply ${snap.key} sent as ${out.texts} text(s)${c.off}`);
    } catch (e) {
      console.error(`${c.red}delivery failed for ${snap.key}:${c.off}`, e);
    }
  });

  // 4. Keep things moving: reassign quiet helpers, retry waiting questions.
  setInterval(async () => {
    try {
      const { reassigned, assigned } = await relay.sweep();
      if (reassigned || assigned) console.log(`${c.dim}${stamp()}  sweep: ${assigned} assigned, ${reassigned} moved on${c.off}`);
    } catch (e) {
      console.error("sweep failed:", e);
    }
  }, config.sweepMs);

  console.log(`\n  Listening.\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
