// Tower configuration, read from apps/tower/.env (see .env.example).

import { readFileSync } from "node:fs";
import { initializeApp, cert, type App } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`\n  Missing ${name} in apps/tower/.env — copy .env.example and fill it in.\n`);
    process.exit(1);
  }
  return v;
}

const serial = process.env.EMULATOR_SERIAL || "emulator-5554";
const port = /emulator-(\d+)/.exec(serial)?.[1] ?? "5554";

export const config = {
  databaseURL: need("FIREBASE_DATABASE_URL"),
  credentialsPath: need("GOOGLE_APPLICATION_CREDENTIALS"),
  anonSecret: need("ANON_SECRET"),
  relayNumber: process.env.RELAY_NUMBER || "+15550100",
  adb: process.env.ADB || "adb",
  serial,
  /** The emulator's own phone number: 1-555-521-<console port>. */
  emulatorNumber: process.env.EMULATOR_NUMBER || `+1555521${port}`,
  answerTimeoutMs: Number(process.env.ANSWER_TIMEOUT_SECONDS || 120) * 1000,
  sweepMs: Number(process.env.SWEEP_SECONDS || 10) * 1000,
};

let app: App | undefined;
export function admin() {
  if (!app) {
    const creds = JSON.parse(readFileSync(config.credentialsPath, "utf8"));
    app = initializeApp({ credential: cert(creds), databaseURL: config.databaseURL });
  }
  return { db: getDatabase(app) };
}
