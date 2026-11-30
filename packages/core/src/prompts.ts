// Every prompt Aiyo sends to a model lives here, so they can be tuned in one
// place. Each function says where it runs: ON DEVICE (Gemini Nano in Chrome,
// falling back to cloud where Nano isn't available) or IN CLOUD.

import type { Kind } from "./protocol";
import type { LearnerProfile } from "./records";
import type { Topic } from "./topics";
import type { TeacherBrief } from "./brief";

function profileLines(p: LearnerProfile | null | undefined): string {
  if (!p) return "Nothing known yet.";
  const lines = [
    p.level && `Level: ${p.level}`,
    p.language && `Language: ${p.language}`,
    p.interests?.length && `Loves / knows: ${p.interests.join(", ")}`,
    p.region && `Region: ${p.region}`,
    p.notes && `Notes: ${p.notes}`,
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : "Nothing known yet.";
}

/** The truth about who's asking. Learner profiles are only for Education. */
const WHO = `You don't know who is asking: phones are often shared, so write so anyone can follow it.`;
/** Models are trained up to a date; say so when it matters. */
const DATED_RULE = `If the answer depends on facts that change (exam syllabus, rules, prices, news), give what you know and say briefly that it may be out of date. If it needs today's information you cannot know (today's price, weather, news), say so plainly and say how to find out.`;

// ---------------------------------------------------------------------------
// HELPER SIDE — step 1, ON DEVICE: keep the person private.

export function privacyPrompt(args: {
  question: string;
  kind: Kind;
  topic?: Topic;
  region?: string;
}): string {
  return `You protect the privacy of someone who asked for help by text message.
Rewrite their message as a clear, general question that an expert anywhere could answer.

Rules:
- Remove names, phone numbers, addresses, exact places, and any detail that could identify a person.
- Keep what matters for a good answer: symptoms, ages in years, animal or crop type, season, region-level climate.
- If it is an emergency, say so in the question.
- Do not answer the question.

Topic: ${args.topic ?? "unknown"}
Region: ${args.region ?? "unknown"}
Request type: ${args.kind === "plan" ? "a lesson plan for a learner" : "a question"}

Their message:
"""${args.question}"""

Reply in exactly two lines:
QUESTION: <the general question>
URGENT: <yes or no>`;
}

export function parsePrivacy(output: string, fallback: string): { question: string; urgent: boolean } {
  const q = /QUESTION\s*:\s*(.+)/i.exec(output)?.[1]?.trim();
  const u = /URGENT\s*:\s*(\w+)/i.exec(output)?.[1]?.toLowerCase();
  return { question: q && q.length > 5 ? q : fallback, urgent: u === "yes" };
}

// ---------------------------------------------------------------------------
// HELPER SIDE — step 2, IN CLOUD: the deep answer.

const TOPIC_GUIDANCE: Record<Topic, string> = {
  Medicine: `This is health information for a family far from a clinic. Give clear first steps they can do now with what an ordinary home has.
Always include: danger signs that mean "go to a health post or hospital now", and what NOT to do (harmful home remedies).
Do not diagnose or prescribe prescription drugs. Recommend contacting the local health post or community health volunteer.`,
  Agriculture: `This is for a small farmer or someone who keeps animals. Prefer low-cost, locally available actions. Say what to watch for, what to do today, and when to contact a veterinary or agriculture officer.`,
  Education: `This is for a learner or a parent helping a child. Explain simply, with an everyday example, and suggest one small thing to practise.`,
  Trading: `This is for a small farmer or trader. Be practical about prices, timing, storage, and fair dealing. Say what is uncertain.`,
};

export function cloudAnswerPrompt(args: { question: string; topic?: Topic; region?: string; urgent: boolean }): string {
  const guidance = args.topic ? TOPIC_GUIDANCE[args.topic] : "Be practical and safe.";
  return `You are a knowledgeable, careful advisor helping people who may be far from services and have little or no internet.
${guidance}
${args.urgent ? "This may be urgent: lead with the most important immediate action." : ""}
Region: ${args.region ?? "not given"}.

Question: ${args.question}

${DATED_RULE}
Answer in plain language in at most 250 words. Put the single most important action first. No markdown, no tables.`;
}

// ---------------------------------------------------------------------------
// HELPER SIDE — step 3, ON DEVICE: merge with what we know privately, fit to SMS.

export function fitPrompt(args: { original: string; answer: string; maxChars: number }): string {
  return `Turn this expert answer into a text message for the person who asked. They have no internet, so this text is all they will get.

What they asked:
"""${args.original}"""

Expert answer:
"""${args.answer}"""

Write the text message:
- At most ${args.maxChars} characters. Count carefully. Shorter is fine.
- Most important action first. Simple words. Warm, direct.
- If there are danger signs, keep them.
- Use their world (the animals, crops, places they mention) when it helps.
- ${WHO}
- Keep any note that information may be out of date.
- No markdown, no bullet symbols, no emoji.
Only output the message.`;
}

// ---------------------------------------------------------------------------
// HELPER SIDE (or LEARNER ONLINE) — IN CLOUD: the teacher brief.

export function planPrompt(args: { request: string; profile?: LearnerProfile | null; maxChars: number }): string {
  return `You are a master teacher in the cloud. A small AI tutor on a learner's offline device will teach them for the next hour.
Tell the tutor HOW to teach: what to focus on, the learner's level, the teaching style, examples from the learner's life, language notes, one check question, and what comes next.

What we know about the learner:
${profileLines(args.profile)}

What the tutor reported (or the learner asked):
"""${args.request}"""

Write exactly these labeled fields, separated by " ; ", with no other text:
FOCUS: <the goal for the next hour, as 3 or 4 short steps in order: "1 ... 2 ... 3 ...", each step checking what the last one built> ;
LEVEL: <where they are now> ;
STYLE: <tone, pace, what to avoid, e.g. reciting facts> ;
USE: <3-5 things from their life to build examples from, comma separated> ;
LANG: <language notes, words they know> ;
CHECK: <one question that shows the idea landed> ;
NEXT: <what to build towards after this hour>
Total length at most ${args.maxChars} characters.`;
}

// ---------------------------------------------------------------------------
// LEARNER SIDE — ON DEVICE: the tutor's turn.

export function tutorPrompt(args: {
  brief: TeacherBrief | null;
  history: Array<{ role: "learner" | "tutor"; text: string }>;
  message: string;
}): string {
  const b = args.brief;
  const plan = b
    ? `Your teacher's plan for this hour:
FOCUS: ${b.focus}
LEVEL: ${b.level}
STYLE: ${b.style}
USE THESE EXAMPLES: ${b.examples.join(", ")}
LANGUAGE: ${b.language}
CHECK QUESTION: ${b.check}`
    : `No plan from your teacher yet. Teach gently from the basics and find out what the learner already knows.`;
  const recent = args.history
    .slice(-6)
    .map((h) => `${h.role === "learner" ? "Learner" : "You"}: ${h.text}`)
    .join("\n");
  return `You are a patient, warm tutor for a learner of any age. You run on their device, offline.
${plan}

Rules: short replies (2-4 sentences). One idea at a time. Ask one small question back. Never just recite facts — build intuition with things they can picture. Praise effort.

Conversation so far:
${recent || "(just starting)"}

Learner: ${args.message}

Reply as the tutor.`;
}

export function parseTutor(output: string): { reply: string; draw: string | null } {
  const lines = output.trim().split(/\n+/);
  let draw: string | null = null;
  const kept: string[] = [];
  for (const line of lines) {
    const m = /^\s*DRAW\s*:\s*(.*)$/i.exec(line);
    if (m) {
      const d = m[1]!.trim();
      draw = d && !/^none\.?$/i.test(d) ? d : null;
    } else kept.push(line);
  }
  return { reply: kept.join("\n").replace(/^(Tutor|Aiyo|You)\s*:\s*/i, "").trim(), draw };
}

// ---------------------------------------------------------------------------
// LEARNER SIDE — ON DEVICE: draw the idea with Three.js.
// The canvas is apps/web/src/lib/scene.ts. Rewrite these prompts freely; the
// contract below is all the canvas needs.

export const SCENE_API = `You write plain JavaScript that runs once, with these already defined:
  THREE     the three.js library
  scene     a THREE.Scene with soft lights and a light background already added
  camera    a PerspectiveCamera at (0, 0, 10) looking at (0, 0, 0); about x -7..7, y -4..4 is visible at z = 0
  animate(fn)   optional: fn(t) runs every frame, t = seconds since start
  label(text, x, y, z?, size?)   optional: a text label facing the camera
The person can drag to rotate the view.
Add things with scene.add(...). MeshStandardMaterial looks best with the lights.`;

export function scenePrompt(args: { idea: string; brief: TeacherBrief | null }): string {
  const world = args.brief?.examples?.length ? `Use things from the learner's world: ${args.brief.examples.join(", ")}.` : "";
  return `Write three.js code for a simple, clear picture that helps someone understand: ${args.idea}
${world}

${SCENE_API}

Keep it simple: a few clear objects, gentle motion if it helps, at most 4 short labels.
If the idea involves counting, show the exact number of objects.
No imports, no DOM, no network, no external textures or fonts.
Output only the code inside one \`\`\`js block.`;
}

/** The drawing failed: show the model its code and the error, and ask for a fix. */
export function sceneFixPrompt(args: { idea: string; code: string; error: string }): string {
  return `This three.js code was meant to show: ${args.idea}
It failed with this error: ${args.error}

${SCENE_API}

The code:
\`\`\`js
${args.code}
\`\`\`

Fix it. Output only the whole corrected code inside one \`\`\`js block.`;
}

export function extractCode(output: string): string {
  const fence = /```(?:js|javascript)?\s*\n([\s\S]*?)```/i.exec(output);
  const code = (fence ? fence[1] : output) ?? "";
  // If the model wrapped it all in a draw() function, unwrap the body.
  const wrapped = /^function\s+draw\s*\([^)]*\)\s*\{([\s\S]*)\}\s*$/.exec(code.trim());
  return (wrapped ? wrapped[1]! : code).trim();
}

// ---------------------------------------------------------------------------
// LEARNER SIDE — ON DEVICE: "ask my teacher" — one line that will be texted.

export function escalatePrompt(args: {
  history: Array<{ role: "learner" | "tutor"; text: string }>;
  brief: TeacherBrief | null;
  maxChars: number;
}): string {
  const recent = args.history
    .slice(-8)
    .map((h) => `${h.role === "learner" ? "Learner" : "Tutor"}: ${h.text}`)
    .join("\n");
  return `You are a small tutor on an offline device. You need advice from a master teacher by text message.
Summarise what the learner is working on, what they find hard, and what you have tried.
Current focus: ${args.brief?.focus ?? "none yet"}

Conversation:
${recent || "(none yet — the learner is just starting)"}

Write one message of at most ${args.maxChars} characters. No names. Only output the message.`;
}

// ---------------------------------------------------------------------------
// SENDER — ON DEVICE: answer right away with Gemini Nano, or hand off.

/** Languages Gemini Nano in Chrome is documented to handle. */
export const NANO_LANGUAGES = ["en", "es", "ja", "de", "fr"] as const;

const TOPIC_NAMES = ["Agriculture", "Medicine", "Education", "Trading"] as const;

export function localAnswerPrompt(args: { question: string; maxChars: number }): string {
  return `You are a careful, friendly assistant running on this device with no internet.

Question: """${args.question}"""

If you can answer well and safely from general knowledge, answer in the same language as the question, in at most ${args.maxChars} characters.
${WHO}
If it needs current facts or prices, a professional's judgement (a doctor, vet, lawyer), local knowledge, or you are not confident, do not answer: write ESCALATE instead.

Reply in exactly this format:
ANSWER: <your answer, or ESCALATE>
TOPIC: <one of Agriculture, Medicine, Education, Trading, None>`;
}

export function parseLocal(output: string): { answer: string | null; topic?: Topic } {
  const answer = /ANSWER:\s*([\s\S]*?)(?:\n\s*TOPIC:|$)/i.exec(output)?.[1]?.trim() ?? output.replace(/TOPIC:.*$/im, "").trim();
  const rawTopic = /TOPIC:\s*([A-Za-z]+)/i.exec(output)?.[1] ?? "";
  const topic = TOPIC_NAMES.find((t) => t.toLowerCase() === rawTopic.toLowerCase());
  const escalate = !answer || /^ESCALATE\b/i.test(answer);
  return { answer: escalate ? null : answer, ...(topic ? { topic } : {}) };
}

// ---------------------------------------------------------------------------
// HELPER SIDE — "Local only" mode, ON DEVICE: the whole answer stays here.

export function localHelperPrompt(args: { question: string; topic?: Topic; maxChars: number }): string {
  const guidance = args.topic ? TOPIC_GUIDANCE[args.topic] : "Be practical and safe.";
  return `Someone is texting you for help. They have no internet, so this text is all they will get.
${guidance}

Their message: """${args.question}"""

Write the reply text message:
- At most ${args.maxChars} characters. Most important action first. Simple, warm words.
- If it could be serious, say clearly when to get help in person.
- ${WHO}
- ${DATED_RULE}
- No markdown, no bullet symbols, no emoji.
Only output the message.`;
}

// ---------------------------------------------------------------------------
// HELPER SIDE — ON DEVICE, before anything else: is this important?
// Important questions must reach the cloud model whenever one is available.

export function importancePrompt(question: string): string {
  return `You decide whether a question someone sent by text message is IMPORTANT.

IMPORTANT means health or life may be at stake in any way, even slightly:
- any illness, injury, pain, fever, bleeding, poisoning, bite, sting or burn
- pregnancy, childbirth, a baby or a child who is unwell
- an animal that is sick or hurt
- danger to anyone: violence, fire, flood, landslide, storm, being lost, being trapped
- warning signs in nature, even when asked calmly: water changing colour, course or level; ground cracking or moving; sudden changes in weather or animals
- asking whether something unusual is "normal" or "safe", when a wrong answer could hurt someone
- someone feeling hopeless or wanting to hurt themselves
- medicine: which one, how much, or whether it is safe

NOT IMPORTANT: facts, definitions, homework, how things work, prices, planning, general advice where nobody is at risk.

If you are unsure, answer yes.

Question: """${question}"""

Reply in exactly this format:
IMPORTANT: <yes or no>
WHY: <a few words>`;
}

/** True unless the model clearly said no. Unreadable output counts as important. */
export function parseImportance(output: string): { important: boolean; why: string } {
  const verdict = /IMPORTANT:\s*(yes|no)/i.exec(output)?.[1]?.toLowerCase();
  const why = /WHY:\s*(.+)/i.exec(output)?.[1]?.trim() ?? "";
  return { important: verdict !== "no", why };
}

/** "Unsure" answers: important, but no cloud model could be reached. */
export function unsureHelperPrompt(args: { question: string; topic?: Topic; maxChars: number }): string {
  return `${localHelperPrompt({ ...args, maxChars: args.maxChars - 40 })}

This may be serious, and no expert online model could be reached, so:
- Begin with: "This may be serious. Get help in person now."
- Then give only the safest first steps, and what NOT to do.
- End with: "(Not checked online.)"`;
}
