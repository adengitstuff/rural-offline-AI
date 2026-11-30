// Pretend the emulator texted a question — handy for testing the helper app
// before the Android build works.
//
//   npm run ask -- "My goat stopped eating since yesterday"
//   npm run ask -- --topic md "A snake bit my son's ankle"
//   npm run ask -- --plan "My daughter (9) counts on fingers and gets lost carrying in addition"

import { encodeAsk, newCid, TOPIC_FROM_CODE, type Topic } from "../../../packages/core/src";
import { Relay, RtdbStore, anonymizer } from "../../../packages/relay/src";
import { admin, config } from "./config";

const args = process.argv.slice(2);
let topic: Topic | undefined = "Agriculture";
let plan = false;
let region: string | undefined;
const words: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === "--topic") topic = TOPIC_FROM_CODE[args[++i] ?? ""];
  else if (a === "--plan") {
    plan = true;
    topic = "Education";
  } else if (a === "--region") region = args[++i];
  else words.push(a);
}
const text = words.join(" ").trim() || "My goat stopped eating since yesterday and its nose is dry. What should I do?";

const { db } = admin();
const relay = new Relay(
  new RtdbStore(db),
  { send: async (to, body) => console.log(`  ⇢ (would text ${to}) ${body}`) },
  { relayNumber: config.relayNumber, via: "tower", anonymize: anonymizer(config.anonSecret), answerTimeoutMs: config.answerTimeoutMs },
);

const body = encodeAsk({ cid: newCid(), kind: plan ? "plan" : "ask", topic, region, text });
console.log(`\n  ⇠ ${body}`);
const res = await relay.handleInbound({ from: config.emulatorNumber, to: config.relayNumber, body });
console.log(`  → ${res.outcome}${res.requestId ? ` (${res.requestId})` : ""}\n`);
console.log("  Keep `npm run tower` running so the reply gets texted back.\n");
process.exit(0);
