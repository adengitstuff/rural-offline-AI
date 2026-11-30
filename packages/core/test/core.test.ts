import { describe, expect, it } from "vitest";
import {
  Reassembler,
  answerBudget,
  canSpend,
  chunkText,
  dayKey,
  encodeAnswer,
  encodeAsk,
  encodeBrief,
  encodeControl,
  encodePlainAnswer,
  encodingOf,
  fitToBudget,
  formatAnonId,
  newCid,
  normalizePhone,
  parseBrief,
  parseFrame,
  parsePrivacy,
  parseTutor,
  extractCode,
  pickReceiver,
  rankReceivers,
  remainingTexts,
  samePhone,
  segmentInfo,
  senderRoutes,
  singleLimit,
  slotLength,
  spend,
  whyIneligible,
  type ReceiverProfile,
} from "../src";

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

describe("sms arithmetic", () => {
  it("detects GSM-7 vs UCS-2", () => {
    expect(encodingOf("My yak is not eating")).toBe("GSM-7");
    expect(encodingOf("मेरो याक")).toBe("UCS-2");
    expect(encodingOf("price 50€ [today]")).toBe("GSM-7");
  });

  it("counts extension characters as two slots", () => {
    expect(slotLength("a[b]")).toBe(6);
  });

  it("counts segments like a phone does", () => {
    expect(segmentInfo("x".repeat(160)).segments).toBe(1);
    expect(segmentInfo("x".repeat(161)).segments).toBe(2);
    expect(segmentInfo("x".repeat(306)).segments).toBe(2);
    expect(segmentInfo("x".repeat(307)).segments).toBe(3);
    expect(segmentInfo("न".repeat(70)).segments).toBe(1);
    expect(segmentInfo("न".repeat(71)).segments).toBe(2);
  });

  it("chunks at sentence and word boundaries within the limit", () => {
    const text = "Keep the yak warm. Give clean water often. Watch for bloating and call the vet if it gets worse.";
    const chunks = chunkText(text, 40);
    for (const c of chunks) expect(slotLength(c)).toBeLessThanOrEqual(40);
    expect(chunks.join(" ")).toBe(text);
  });

  it("fits text to a budget without cutting words", () => {
    const out = fitToBudget("one two three four five six seven", 15);
    expect(slotLength(out)).toBeLessThanOrEqual(15);
    expect(out.endsWith(" ")).toBe(false);
  });
});

describe("protocol", () => {
  it("round-trips an ask", () => {
    const raw = encodeAsk({ cid: "k3f9", kind: "ask", topic: "Agriculture", region: "Gandaki", text: "My yak | won't eat" });
    expect(raw.startsWith("S1|q|k3f9|ag|Gandaki|")).toBe(true);
    const f = parseFrame(raw);
    expect(f).toMatchObject({ t: "q", cid: "k3f9", kind: "ask", topic: "Agriculture", region: "Gandaki" });
    if (f.t === "q") expect(f.text).toBe("My yak / won't eat");
  });

  it("round-trips a plan request without topic or region", () => {
    const f = parseFrame(encodeAsk({ cid: "ab23", kind: "plan", text: "Struggles with carrying in addition" }));
    expect(f).toMatchObject({ t: "q", kind: "plan", topic: undefined, region: undefined });
  });

  it("marks a plan request with topic", () => {
    const raw = encodeAsk({ cid: "ab23", kind: "plan", topic: "Education", text: "x" });
    expect(raw).toContain("|ed+p|");
    expect(parseFrame(raw)).toMatchObject({ kind: "plan", topic: "Education" });
  });

  it("treats untagged texts as plain questions", () => {
    expect(parseFrame("my goat has a swollen belly")).toEqual({ t: "plain", text: "my goat has a swollen belly" });
  });

  it("splits answers so every part fits ONE sms and reassembles", () => {
    const answer =
      "Keep the yak calm and in shade. Give small amounts of clean water every hour. Do not force-feed. If its belly swells or it stops chewing cud for a day, call the veterinary officer quickly.";
    const parts = encodeAnswer("k3f9", answer, 3);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(segmentInfo(p).segments).toBe(1);
    for (const p of parts) expect(slotLength(p)).toBeLessThanOrEqual(singleLimit("GSM-7"));
    const r = new Reassembler();
    let full: string | null = null;
    // Deliver out of order, like real networks do.
    for (const p of [...parts].reverse()) {
      const f = parseFrame(p);
      if (f.t === "a") full = r.add(f) ?? full;
    }
    expect(full).toBe(answer);
  });

  it("fits Devanagari answers into 70-character texts", () => {
    const parts = encodeAnswer("k3f9", "याकलाई छायाँमा राख्नुहोस्। सफा पानी दिनुहोस्। पेट फुलेमा पशु चिकित्सकलाई बोलाउनुहोस्।", 3);
    for (const p of parts) expect(slotLength(p)).toBeLessThanOrEqual(70);
  });

  it("uses a single part when the answer is short", () => {
    expect(encodeAnswer("k3f9", "Yes, rest it today.", 3)).toEqual(["S1|a|k3f9|1/1|Yes, rest it today."]);
  });

  it("reports a sensible budget for 3 and 5 texts", () => {
    // Budgets always leave room for the source marker ("/cs").
    expect(answerBudget("hello", 3)).toBe((160 - slotLength("S1|a|xxxx|3/3/cs|")) * 3);
    expect(slotLength("S1|a|xxxx|3/3/cs|")).toBe(21);
    expect(answerBudget("नमस्ते", 5)).toBe((70 - "S1|a|xxxx|5/5/cs|".length) * 5);
  });

  it("encodes control frames", () => {
    expect(parseFrame(encodeControl("k3f9", "wait", "All helpers busy"))).toEqual({
      t: "x",
      cid: "k3f9",
      code: "wait",
      note: "All helpers busy",
    });
  });

  it("splits plain answers without headers", () => {
    const parts = encodePlainAnswer("a ".repeat(200), 3);
    expect(parts.length).toBeLessThanOrEqual(3);
    for (const p of parts) expect(p.startsWith("S1|")).toBe(false);
  });

  it("makes 4-character conversation ids", () => {
    expect(newCid()).toMatch(/^[a-z2-9]{4}$/);
  });
});

function receiver(over: Partial<ReceiverProfile> = {}): ReceiverProfile {
  return {
    uid: over.uid ?? "u1",
    alias: "Helper",
    status: "ready",
    dailyLimit: 10,
    lastSeen: NOW - 1000,
    ...over,
  };
}

describe("routing", () => {
  it("skips paused, away, at-limit and off-topic helpers", () => {
    const req = { topic: "Medicine" as const };
    expect(whyIneligible(receiver({ status: "paused" }), req, NOW)).toBe("paused");
    expect(whyIneligible(receiver({ lastSeen: NOW - 60 * 60 * 1000 }), req, NOW)).toBe("away");
    expect(whyIneligible(receiver({ dailyLimit: 2, usage: { date: dayKey(NOW), count: 2 } }), req, NOW)).toBe("limit");
    expect(whyIneligible(receiver({ topics: { Agriculture: true } }), req, NOW)).toBe("topic");
    expect(whyIneligible(receiver({ topics: { Medicine: true } }), req, NOW)).toBeNull();
    expect(whyIneligible(receiver(), req, NOW)).toBeNull(); // no topics = generalist
  });

  it("resets the daily count on a new day", () => {
    const r = receiver({ dailyLimit: 1, usage: { date: "2020-01-01", count: 9 } });
    expect(whyIneligible(r, {}, NOW)).toBeNull();
  });

  it("prefers region, then topic specialist, then freshness", () => {
    const a = receiver({ uid: "a", topics: { Agriculture: true }, regions: ["Gandaki"] });
    const b = receiver({ uid: "b", topics: { Agriculture: true } });
    const c = receiver({ uid: "c" });
    expect(rankReceivers([c, b, a], { topic: "Agriculture", region: "gandaki" }, NOW).map((r) => r.uid)).toEqual(["a", "b", "c"]);
  });

  it("fails over to the next helper after one is tried", () => {
    const list = [receiver({ uid: "a" }), receiver({ uid: "b", lastSeen: NOW - 5000 })];
    expect(pickReceiver(list, {}, NOW)?.uid).toBe("a");
    expect(pickReceiver(list, {}, NOW, new Set(["a"]))?.uid).toBe("b");
    expect(pickReceiver(list, {}, NOW, new Set(["a", "b"]))).toBeNull();
  });

  it("orders sender routes: relatives first, then the relay, no duplicates", () => {
    const routes = senderRoutes(
      [
        { name: "Ama", phone: "+977 984-1234567" },
        { name: "Dup", phone: "+9779841234567" },
      ],
      "+1 555 0100",
    );
    expect(routes).toEqual([
      { label: "Ama", phone: "+9779841234567", kind: "relative" },
      { label: "Aiyo network", phone: "+15550100", kind: "relay" },
    ]);
  });

  it("normalizes and compares phone numbers", () => {
    expect(normalizePhone(" (555) 521-5554 ")).toBe("5555215554");
    expect(samePhone("+15555215554", "5555215554")).toBe(true);
    expect(samePhone("+15555215554", "+15555215556")).toBe(false);
  });
});

describe("budget", () => {
  it("tracks a daily text budget", () => {
    let b = spend(undefined, 2, NOW);
    expect(remainingTexts(b, 5, NOW)).toBe(3);
    expect(canSpend(b, 5, 3, NOW)).toBe(true);
    b = spend(b, 3, NOW);
    expect(canSpend(b, 5, 1, NOW)).toBe(false);
    expect(remainingTexts(b, 5, NOW + 24 * 3600 * 1000)).toBe(5);
  });
});

describe("teacher brief", () => {
  it("round-trips through the compact text form", () => {
    const brief = {
      focus: "Simple addition, building the intuition for multiplication",
      level: "Counts to 100, adds single digits on fingers",
      style: "Friendly, slow, never recite facts",
      examples: ["yaks", "mountains", "crops"],
      language: "Newari at home, school in Nepali",
      check: "If 3 yaks each carry 2 baskets, how many baskets?",
      next: "Groups of equal size",
    };
    expect(parseBrief(encodeBrief(brief))).toEqual(brief);
  });

  it("parses model output with newlines and odd spacing", () => {
    const b = parseBrief("FOCUS:  place value\nLEVEL : grade 3\nUSE: coins, rice sacks\nCHECK: what is 10 tens?");
    expect(b.focus).toBe("place value");
    expect(b.level).toBe("grade 3");
    expect(b.examples).toEqual(["coins", "rice sacks"]);
  });
});

describe("prompt helpers", () => {
  it("parses the privacy step", () => {
    expect(parsePrivacy("QUESTION: A yak in winter stopped eating. What should the owner do?\nURGENT: no", "x")).toEqual({
      question: "A yak in winter stopped eating. What should the owner do?",
      urgent: false,
    });
    expect(parsePrivacy("garbage", "fallback").question).toBe("fallback");
  });

  it("parses tutor replies with a draw line", () => {
    expect(parseTutor("Great try! Let's count the yaks.\nDRAW: three yaks in a row")).toEqual({
      reply: "Great try! Let's count the yaks.",
      draw: "three yaks in a row",
    });
    expect(parseTutor("Well done.\nDRAW: none").draw).toBeNull();
  });

  it("extracts code from fences and unwraps a draw function", () => {
    expect(extractCode("Here:\n```js\nctx.circle(0,0,1,ctx.palette.sun);\n```")).toBe("ctx.circle(0,0,1,ctx.palette.sun);");
    expect(extractCode("```javascript\nfunction draw(THREE, scene, ctx) {\n  ctx.label('hi', 0, 0);\n}\n```")).toBe("ctx.label('hi', 0, 0);");
  });

  it("formats anonymous ids", () => {
    expect(formatAnonId(new Uint8Array([0, 1, 2, 3, 4]))).toHaveLength(5);
  });
});

import { isVirtualNumber, parseLocal, periodKey } from "../src";

describe("sender helpers", () => {
  it("reads Nano's answer, topic, and hand-offs", () => {
    expect(parseLocal("ANSWER: Water it in the evening.\nTOPIC: agriculture")).toEqual({ answer: "Water it in the evening.", topic: "Agriculture" });
    expect(parseLocal("ANSWER: ESCALATE\nTOPIC: Medicine")).toEqual({ answer: null, topic: "Medicine" });
    expect(parseLocal("Just some text")).toEqual({ answer: "Just some text" });
  });
  it("counts per hour", () => {
    const t = new Date(2026, 10, 29, 20, 59).getTime();
    expect(periodKey(t, "hour")).toBe("2026-11-29T20");
    expect(periodKey(t + 60_000, "hour")).toBe("2026-11-29T21");
  });
  it("knows virtual numbers", () => {
    expect(isVirtualNumber("+99912345678")).toBe(true);
    expect(isVirtualNumber("+15550100")).toBe(false);
  });
  it("keeps helpers with notifications reachable while their app is closed", () => {
    const base = { uid: "a", alias: "A", status: "ready" as const, dailyLimit: 10, lastSeen: 0 };
    expect(whyIneligible(base, {}, 60 * 60 * 1000)).toBe("away");
    expect(whyIneligible({ ...base, push: true }, {}, 60 * 60 * 1000)).toBe(null);
  });
});

