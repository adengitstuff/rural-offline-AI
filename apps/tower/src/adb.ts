// Talking to the Android emulator.
//
// OUT: the Aiyo app writes every text it sends to the Android log as
//        OUT<TAB><to><TAB><base64 body>
//      under the tag "SathiSms". We read that log — the text itself really was
//      handed to Android's SMS stack, but the emulator's pretend network has
//      nowhere to deliver it, so the tower plays the cell tower.
// IN:  `adb emu sms send <from> <text>` makes the emulator receive a real
//      incoming SMS, which the app's SMS receiver picks up.

import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface OutgoingSms {
  to: string;
  body: string;
}

export function parseLogLine(line: string): OutgoingSms | null {
  const m = /OUT\t([^\t]+)\t([A-Za-z0-9+/=]+)\s*$/.exec(line);
  if (!m) return null;
  try {
    return { to: m[1]!.trim(), body: Buffer.from(m[2]!, "base64").toString("utf8") };
  } catch {
    return null;
  }
}

export async function checkEmulator(adb: string, serial: string): Promise<string | null> {
  try {
    const { stdout } = await run(adb, ["devices"]);
    if (!stdout.includes(serial)) return `Emulator ${serial} not found in "adb devices". Is it running?`;
    return null;
  } catch (e) {
    return `Could not run "${adb}". Install Android platform-tools or set ADB in .env. (${(e as Error).message})`;
  }
}

export function watchOutgoing(adb: string, serial: string, onSms: (sms: OutgoingSms) => void) {
  // Clear old log lines so we only see new texts.
  execFile(adb, ["-s", serial, "logcat", "-c"], () => {
    const child = spawn(adb, ["-s", serial, "logcat", "-v", "raw", "-s", "SathiSms:I"], { stdio: ["ignore", "pipe", "pipe"] });
    const rl = createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      const sms = parseLogLine(line);
      if (sms) onSms(sms);
    });
    child.on("exit", (code) => {
      console.error(`logcat exited (${code}). Restarting in 2s…`);
      setTimeout(() => watchOutgoing(adb, serial, onSms), 2000);
    });
  });
}

/** Deliver a text to the emulator as if it arrived from `from`. */
export async function injectSms(adb: string, serial: string, from: string, body: string) {
  // The console command is a single line.
  const line = body.replace(/[\r\n]+/g, " ");
  // Digits only: the emulator console's number parser is strict, and the app
  // matches numbers loosely (and frames by conversation id) anyway.
  await run(adb, ["-s", serial, "emu", "sms", "send", from.replace(/\D/g, ""), line]);
}
