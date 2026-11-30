// The teacher brief: what the big model in the cloud tells the small model on
// the learner's device about HOW to teach for the next hour. It travels as
// labeled lines so it survives being split into several texts.

export interface TeacherBrief {
  /** What to work on for the next hour. */
  focus: string;
  /** Where the learner is right now. */
  level: string;
  /** How to teach: tone, pace, what to avoid. */
  style: string;
  /** Things from the learner's own life to build examples from. */
  examples: string[];
  /** Language notes (home language, words to use). */
  language: string;
  /** One question that shows the idea has landed. */
  check: string;
  /** Where this is heading next. */
  next: string;
}

const FIELDS: Array<[keyof TeacherBrief, string]> = [
  ["focus", "FOCUS"],
  ["level", "LEVEL"],
  ["style", "STYLE"],
  ["examples", "USE"],
  ["language", "LANG"],
  ["check", "CHECK"],
  ["next", "NEXT"],
];

export function emptyBrief(): TeacherBrief {
  return { focus: "", level: "", style: "", examples: [], language: "", check: "", next: "" };
}

/** "FOCUS: ... ; LEVEL: ... ; USE: yaks, mountains ; ..." — compact for SMS. */
export function encodeBrief(b: TeacherBrief): string {
  return FIELDS.map(([k, label]) => {
    const v = k === "examples" ? b.examples.join(", ") : (b[k] as string);
    return v ? `${label}: ${v.replace(/;/g, ",").trim()}` : "";
  })
    .filter(Boolean)
    .join(" ; ");
}

/** Tolerant parser: accepts "LABEL: value" separated by ";" or newlines. */
export function parseBrief(text: string): TeacherBrief {
  const b = emptyBrief();
  const labels = FIELDS.map(([, l]) => l).join("|");
  const re = new RegExp(`\\b(${labels})\\s*[:：]\\s*`, "gi");
  const hits: Array<{ label: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) hits.push({ label: m[1]!.toUpperCase(), start: m.index, end: re.lastIndex });
  hits.forEach((h, i) => {
    const raw = text.slice(h.end, i + 1 < hits.length ? hits[i + 1]!.start : undefined);
    const value = raw.replace(/^[\s;/]+|[\s;/]+$/g, "").trim();
    const key = FIELDS.find(([, l]) => l === h.label)?.[0];
    if (!key) return;
    if (key === "examples") b.examples = value.split(/[,、]/).map((x) => x.trim()).filter(Boolean);
    else (b[key] as string) = value;
  });
  if (!hits.length) b.focus = text.trim();
  return b;
}

export function briefIsUsable(b: TeacherBrief): boolean {
  return b.focus.length > 0;
}
