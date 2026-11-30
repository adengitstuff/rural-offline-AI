// Seed demo data. No learner profiles: we never know who is holding a phone.
//
//   npm run seed -- --helpers    add two demo receivers (one paused, one away)
//                                so failover is visible in the video
//   npm run seed -- --reset      wipe requests/replies/routes first
//   npm run seed -- --clear-profiles   remove any learner profiles seeded before

import { PATHS } from "../../../packages/relay/src";
import { admin } from "./config";

const { db } = admin();

if (process.argv.includes("--reset")) {
  await Promise.all(
    [PATHS.requests, PATHS.replies, PATHS.routes, PATHS.inbound].map((p) => db.ref(p).remove()),
  );
  console.log("  cleared requests, replies, routes");
}

if (process.argv.includes("--clear-profiles")) {
  await db.ref(PATHS.profiles).remove();
  console.log("  cleared learner profiles");
}

if (process.argv.includes("--helpers")) {
  const now = Date.now();
  await db.ref(`${PATHS.receivers}/demo-teacher`).set({
    alias: "Maria (teacher)",
    status: "paused",
    topics: { Education: true },
    dailyLimit: 15,
    lastSeen: now,
  });
  await db.ref(`${PATHS.receivers}/demo-vet`).set({
    alias: "Dr. Okafor (vet)",
    status: "ready",
    topics: { Agriculture: true },
    dailyLimit: 20,
    lastSeen: now - 60 * 60 * 1000, // away — the relay will skip them
  });
  // Maria is also "family": add +15551230001 as a relative in the app and
  // the relay answers "paused" for her at once, so the app moves on.
  await db.ref(`${PATHS.phoneIndex}/15551230001`).set("demo-teacher");
  console.log("  demo helpers: Maria (paused, family number +15551230001), Dr. Okafor (away)");
}

console.log("  done\n");
process.exit(0);
