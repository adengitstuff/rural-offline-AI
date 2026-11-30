// Text-message arithmetic.
//
// A single SMS holds 160 characters when every character is in the GSM-7
// alphabet, or 70 characters otherwise (UCS-2 — e.g. Devanagari, Chinese,
// emoji). Longer messages are split into parts of 153 / 67 characters.
// GSM-7 "extension" characters ( ^ { } [ ] ~ \ | € ) take two slots.

const GSM7_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ\u001bÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXTENDED = "^{}\\[~]|€\f";

const basicSet = new Set(Array.from(GSM7_BASIC));
const extSet = new Set(Array.from(GSM7_EXTENDED));

export type SmsEncoding = "GSM-7" | "UCS-2";

export function encodingOf(text: string): SmsEncoding {
  for (const ch of text) {
    if (!basicSet.has(ch) && !extSet.has(ch)) return "UCS-2";
  }
  return "GSM-7";
}

/** Number of character slots the text occupies in its encoding. */
export function slotLength(text: string): number {
  if (encodingOf(text) === "UCS-2") {
    // UCS-2 counts UTF-16 code units (surrogate pairs take two).
    return text.length;
  }
  let n = 0;
  for (const ch of text) n += extSet.has(ch) ? 2 : 1;
  return n;
}

export function singleLimit(enc: SmsEncoding): number {
  return enc === "GSM-7" ? 160 : 70;
}

export function multipartLimit(enc: SmsEncoding): number {
  return enc === "GSM-7" ? 153 : 67;
}

export interface SegmentInfo {
  encoding: SmsEncoding;
  slots: number;
  segments: number;
  /** Slots left in the last segment before another one is needed. */
  remaining: number;
}

export function segmentInfo(text: string): SegmentInfo {
  const encoding = encodingOf(text);
  const slots = slotLength(text);
  const single = singleLimit(encoding);
  if (slots <= single) {
    return { encoding, slots, segments: slots === 0 ? 0 : 1, remaining: single - slots };
  }
  const per = multipartLimit(encoding);
  const segments = Math.ceil(slots / per);
  return { encoding, slots, segments, remaining: segments * per - slots };
}

/** Replace characters that cannot travel safely through every gateway. */
export function sanitizeForSms(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/ /g, " ")
    .replace(/\s*\n+\s*/g, " / ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/**
 * Split text into chunks that each fit `maxSlots`, preferring to break at
 * sentence ends, then at spaces. Never splits a surrogate pair.
 */
export function chunkText(text: string, maxSlots: number): string[] {
  if (maxSlots <= 0) throw new Error("maxSlots must be positive");
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > 0) {
    if (slotLength(rest) <= maxSlots) {
      chunks.push(rest);
      break;
    }
    // Largest prefix (by code points) that fits.
    const chars = Array.from(rest);
    let lo = 0;
    let fit = 0;
    let acc = "";
    for (lo = 0; lo < chars.length; lo++) {
      const next = acc + chars[lo];
      if (slotLength(next) > maxSlots) break;
      acc = next;
      fit = lo + 1;
    }
    let cut = acc;
    const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "), cut.lastIndexOf("। "));
    const space = cut.lastIndexOf(" ");
    if (sentence > cut.length * 0.5) cut = cut.slice(0, sentence + 1);
    else if (space > cut.length * 0.5) cut = cut.slice(0, space);
    if (cut.trim().length === 0) cut = chars.slice(0, Math.max(fit, 1)).join("");
    chunks.push(cut.trim());
    rest = rest.slice(cut.length).trim();
  }
  return chunks;
}

/**
 * Trim text so it fits a slot budget, ending on a sentence where possible.
 * Used as a last-resort guard after the model was asked to be short.
 */
export function fitToBudget(text: string, maxSlots: number): string {
  const clean = text.trim();
  if (slotLength(clean) <= maxSlots) return clean;
  const [first] = chunkText(clean, maxSlots);
  return first ?? "";
}
