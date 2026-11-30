// npm run setup — writes every local config file from one pasted Firebase config.
//
//   apps/web/.env.local   (web app: Firebase config + App Check debug mode)
//   apps/tower/.env       (laptop tower: database URL + a fresh ANON_SECRET)
//   .firebaserc           (project id for the deploy scripts)
//
// Existing files are kept unless you pass --force. Nothing here is committed.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const force = process.argv.includes("--force");
const p = (...x) => join(root, ...x);

const KEYS = {
  apiKey: "VITE_FIREBASE_API_KEY",
  authDomain: "VITE_FIREBASE_AUTH_DOMAIN",
  databaseURL: "VITE_FIREBASE_DATABASE_URL",
  projectId: "VITE_FIREBASE_PROJECT_ID",
  storageBucket: "VITE_FIREBASE_STORAGE_BUCKET",
  messagingSenderId: "VITE_FIREBASE_MESSAGING_SENDER_ID",
  appId: "VITE_FIREBASE_APP_ID",
};

/** Pulls key: "value" pairs out of the console's `const firebaseConfig = {...}` snippet. */
export function parseFirebaseConfig(text) {
  const out = {};
  for (const key of Object.keys(KEYS)) {
    const m = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`).exec(text);
    if (m) out[key] = m[1];
  }
  return out;
}

function setEnv(text, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^#?\\s*${key}=.*$`, "m");
  return re.test(text) ? text.replace(re, line) : `${text.trimEnd()}\n${line}\n`;
}

async function main() {
  console.log("\nSathi setup\n");
  console.log("Firebase console → Project settings → General → Your apps → (Web app) → SDK setup and configuration → Config.");
  console.log("Paste the whole firebaseConfig snippet below, then press Enter on an empty line:\n");

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const lines = [];
  for await (const line of rl) {
    if (!line.trim() && lines.length) break;
    lines.push(line);
  }
  rl.close();

  const cfg = parseFirebaseConfig(lines.join("\n"));
  const missing = ["apiKey", "authDomain", "projectId", "appId"].filter((k) => !cfg[k]);
  if (missing.length) {
    console.error(`\nCouldn't find ${missing.join(", ")} in what you pasted. Try again with the full snippet.\n`);
    process.exit(1);
  }
  if (!cfg.databaseURL) {
    cfg.databaseURL = `https://${cfg.projectId}-default-rtdb.firebaseio.com`;
    console.log(`\nNo databaseURL in the snippet (create the Realtime Database first). Assuming ${cfg.databaseURL}`);
    console.log("If your database is outside the US, copy its URL from the Realtime Database page into both env files.");
  }

  // Web app
  const webEnv = p("apps/web/.env.local");
  if (existsSync(webEnv) && !force) console.log("\n• apps/web/.env.local exists — kept (use --force to rewrite)");
  else {
    let t = readFileSync(p("apps/web/.env.example"), "utf8");
    for (const [k, env] of Object.entries(KEYS)) if (cfg[k]) t = setEnv(t, env, cfg[k]);
    writeFileSync(webEnv, t);
    console.log("\n• wrote apps/web/.env.local");
  }

  // Tower
  const towerEnv = p("apps/tower/.env");
  if (existsSync(towerEnv) && !force) console.log("• apps/tower/.env exists — kept");
  else {
    let t = readFileSync(p("apps/tower/.env.example"), "utf8");
    t = setEnv(t, "FIREBASE_DATABASE_URL", cfg.databaseURL);
    t = setEnv(t, "ANON_SECRET", randomBytes(16).toString("hex"));
    writeFileSync(towerEnv, t);
    console.log("• wrote apps/tower/.env (with a fresh ANON_SECRET)");
  }

  // Deploy target
  writeFileSync(p(".firebaserc"), JSON.stringify({ projects: { default: cfg.projectId } }, null, 2) + "\n");
  console.log(`• .firebaserc → ${cfg.projectId}`);

  const sa = p("apps/tower/service-account.json");
  console.log(`
Next:
  1. ${existsSync(sa) ? "✓ service account found" : "Save a service account key as apps/tower/service-account.json\n     (Project settings → Service accounts → Generate new private key)"}
  2. npm run firebase -- login        (once)
  3. npm run deploy:rules
  4. Optional notifications: put your Web Push key in apps/web/.env.local as VITE_FIREBASE_VAPID_KEY
  5. npm run tower                     (keep it running — it relays the texts)
  6. npm run web                       → open the printed URL, copy the App Check debug token
                                         from the browser console, register it in Firebase
                                         (App Check → Apps → ⋮ → Manage debug tokens), paste it
                                         as VITE_APPCHECK_DEBUG_TOKEN in apps/web/.env.local
Full guide: RUNBOOK.md
`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
