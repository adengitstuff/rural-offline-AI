// Anonymous learner ids. The relay turns a phone number into a short id with a
// keyed hash (HMAC-SHA256) — helpers only ever see the id. This module only
// formats bytes so it stays free of Node/browser crypto differences.

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Format the first bytes of a digest as a 5-character id like "dyXK5". */
export function formatAnonId(digest: Uint8Array, length = 5): string {
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[digest[i]! % ALPHABET.length];
  return out;
}

export function randomAnonId(random: () => number = Math.random, length = 5): string {
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return out;
}
