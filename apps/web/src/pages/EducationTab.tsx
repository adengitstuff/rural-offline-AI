// Education: a tutor that runs on this device (Gemini Nano) and draws what it
// explains. Nothing goes to the big model until the learner taps "Sync with
// teacher" — online it asks the cloud directly, offline it texts a receiver.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  answerBudget,
  briefIsUsable,
  escalatePrompt,
  extractCode,
  parseBrief,
  parseTutor,
  planPrompt,
  sceneFixPrompt,
  scenePrompt,
  tutorPrompt,
  type LearnerProfile,
  type TeacherBrief,
} from "@core";
import { ErrorNote, Icon, Segmented, Spinner, explain } from "../components/ui";
import { cloud, deviceStatus, device as nano, generate, prepareDevice, type DeviceStatus } from "../lib/ai";
import { timeAgo } from "../lib/local";
import { saveLearner } from "../lib/network";
import { askByText, learner, spendOnline, textLog, useReach } from "../lib/sender";
import { SceneRunner } from "../lib/scene";
import { persisted, useStore } from "../lib/store";

interface Msg {
  role: "learner" | "tutor" | "note";
  text: string;
}
interface Plan {
  brief: TeacherBrief;
  via: "online" | "text";
  from?: string;
  texts?: number;
  cid?: string;
  at: number;
}

const msgsStore = persisted<Msg[]>("edu:msgs", []);
const planStore = persisted<Plan | null>("edu:plan", null);
const SUMMARY_CHARS = 280;

export function EducationTab({ device, onDeviceChange }: { device: DeviceStatus | null; onDeviceChange: (d: DeviceStatus) => void }) {
  const [view, setView] = useState<"lesson" | "plan">("lesson");
  const msgs = useStore(msgsStore);
  const plan = useStore(planStore);
  const reach = useReach();
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sync, setSync] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [scene, setScene] = useState<{ status: "idle" | "drawing" | "ok" | "error"; idea?: string; code?: string; note?: string; error?: string }>({ status: "idle" });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const runner = useRef<SceneRunner | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs, thinking]);

  useEffect(() => {
    if (view !== "lesson" || !canvasRef.current) return;
    const r = new SceneRunner(canvasRef.current);
    r.onError = (error) => setScene((s) => ({ ...s, status: "error", error }));
    runner.current = r;
    if (scene.status === "ok" && scene.code && !r.run(scene.code).ok) r.idle();
    else if (scene.status !== "ok") r.idle();
    return () => {
      r.dispose();
      runner.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const push = (m: Msg) => msgsStore.set((x) => [...x.slice(-60), m]);
  const history = () => msgsStore.get().filter((m) => m.role !== "note").map((m) => ({ role: m.role as "learner" | "tutor", text: m.text }));

  // Draw with Nano. If its code fails: show it the error and ask for a fix;
  // if that fails too, start over once with a fresh drawing.
  const drawId = useRef(0);
  const draw = useCallback(async (idea: string, brief: TeacherBrief | null) => {
    const id = ++drawId.current;
    const current = () => id === drawId.current;
    let last = "";
    const attempt = async (prompt: string, note: string): Promise<string | null> => {
      if (!current()) return null;
      setScene({ status: "drawing", idea, note });
      try {
        const g = await generate(nano(), prompt, "ON_DEVICE");
        if (!current()) return null;
        const code = extractCode(g.text);
        const res = runner.current?.run(code) ?? { ok: false as const, error: "The canvas isn't ready." };
        if (res.ok) {
          setScene({ status: "ok", idea, code });
          return null;
        }
        last = code;
        return res.error;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    };
    const first = await attempt(scenePrompt({ idea, brief }), "Drawing…");
    if (!first || !current()) return;
    const fixed = await attempt(sceneFixPrompt({ idea, code: last, error: first }), "Fixing the drawing…");
    if (!fixed || !current()) return;
    const fresh = await attempt(scenePrompt({ idea, brief }), "Starting the drawing over…");
    if (fresh && current()) setScene({ status: "error", idea, error: fresh });
  }, []);

  const tutor = useCallback(
    async (message: string, opts: { hidden?: boolean; brief?: TeacherBrief | null } = {}) => {
      const brief = opts.brief !== undefined ? opts.brief : (planStore.get()?.brief ?? null);
      const h = history();
      if (!opts.hidden) push({ role: "learner", text: message });
      setThinking(true);
      setError(null);
      try {
        const g = await generate(nano(), tutorPrompt({ brief, history: h, message }), "ON_DEVICE");
        const { reply, draw: idea } = parseTutor(g.text);
        push({ role: "tutor", text: reply || "…" });
        if (idea) void draw(idea, brief);
      } catch (e) {
        setError(explain(e));
      } finally {
        setThinking(false);
      }
    },
    [draw],
  );

  const gotPlan = (text: string, meta: Omit<Plan, "brief" | "at">) => {
    const brief = parseBrief(text);
    if (!briefIsUsable(brief)) return setError("The plan came back in a shape I couldn't read. Try syncing again.");
    planStore.set({ brief, ...meta, at: Date.now() });
    push({ role: "note", text: `Teacher's plan: ${brief.focus}` });
    void tutor("Your teacher just sent a new plan. Greet the learner warmly and begin its first small step.", { hidden: true, brief });
  };

  const syncWithTeacher = async () => {
    if (sync) return;
    setError(null);
    setSync("Writing a note to the teacher…");
    try {
      const summary = (await generate(nano(), escalatePrompt({ history: history(), brief: planStore.get()?.brief ?? null, maxChars: SUMMARY_CHARS }), "ON_DEVICE")).text
        .trim()
        .slice(0, SUMMARY_CHARS);
      const p: LearnerProfile = learner.get();

      if (reach.online) {
        const blocked = spendOnline();
        if (blocked) throw new Error(blocked);
        setSync("Syncing online…");
        const g = await generate(cloud(), planPrompt({ request: summary, profile: { level: p.level, interests: p.interests, language: p.language }, maxChars: answerBudget(summary, 5) }));
        setSync(null);
        return gotPlan(g.text, { via: "online" });
      }

      setSync("Sending a text…");
      await saveLearner(p).catch(() => {}); // helps the receiver's device fit the plan; harmless if unreachable
      let parts = 0;
      const cid = await askByText({ text: summary, kind: "plan", topic: "Education", prefer: "online" }, (st) => {
        if (st.phase === "receiving") {
          parts = st.of;
          setSync(`Syncing by text · ${st.got}/${st.of}`);
        } else if (st.phase === "hang-tight") setSync("No receiver free yet. Hang tight, we keep trying.");
        else if (st.phase === "waiting") setSync("Retrieving information from a receiver…");
        else if (st.phase === "answered") {
          setSync(null);
          gotPlan(st.text, { via: "text", from: st.route.kind === "relative" ? st.route.label : undefined, texts: Math.max(1, parts), cid });
        } else if (st.phase === "failed") {
          setSync(null);
          setError(st.reason);
        }
      });
    } catch (e) {
      setSync(null);
      setError(explain(e));
    }
  };

  const download = async () => {
    setProgress(0);
    try {
      await prepareDevice((p) => setProgress(Math.max(0, Math.min(1, p > 1 ? p / 100 : p))));
      onDeviceChange(await deviceStatus());
    } catch (e) {
      setError(explain(e));
    } finally {
      setProgress(null);
    }
  };

  if (device !== "available")
    return (
      <div className="edu-setup">
        <div className="card center-card">
          <Icon name="chip" size={28} />
          <h2>Lessons run on this device</h2>
          <p className="muted">Download Gemini Nano once. After that, lessons work with no internet at all.</p>
          {progress !== null || device === "downloading" ? (
            <div className="progress wide">
              <span style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
          ) : (
            <button className="btn primary" onClick={download}>
              Download
            </button>
          )}
          {error && <ErrorNote error={error} />}
        </div>
      </div>
    );

  const canSync = reach.online || reach.texts;
  const syncHint = reach.online ? `online · ${reach.onlineLeft} left this hour` : reach.texts ? `by text · ${reach.textsLeft} texts left` : "go online or turn on texts";

  return (
    <div className="edu">
      <div className="edu-top">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: "lesson", label: "Lesson" },
            { value: "plan", label: "Teacher's plan" },
          ]}
        />
        <button className="sync" onClick={syncWithTeacher} disabled={!canSync || Boolean(sync)} title={syncHint}>
          {sync ? <Spinner /> : <Icon name="sync" size={16} />}
          <span>
            Sync with teacher
            <small>{sync ?? syncHint}</small>
          </span>
        </button>
      </div>

      {view === "lesson" ? (
        <section className="lesson">
          <div className="stage">
            <canvas ref={canvasRef} className="stage-canvas" />
            {scene.status === "drawing" && (
              <div className="stage-overlay">
                <Spinner /> {scene.note ?? "Drawing…"}
              </div>
            )}
            {scene.status === "error" && (
              <div className="stage-overlay error">
                <span title={scene.error}>Something errored while drawing.</span>
                <button className="btn small" onClick={() => scene.idea && draw(scene.idea, plan?.brief ?? null)} disabled={!scene.idea}>
                  <Icon name="retry" size={14} /> Retry
                </button>
              </div>
            )}
          </div>

          <div className="chat">
            {msgs.length === 0 && !thinking && (
              <div className="chat-empty">
                <p className="muted">What do you want to learn?</p>
                <div className="chips">
                  {["How many tens make a hundred?", "Why is the sky blue?", "Teach me fractions with pizza"].map((s) => (
                    <button key={s} className="chip" onClick={() => tutor(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) =>
              m.role === "note" ? (
                <button key={i} className="chat-note" onClick={() => setView("plan")}>
                  <Icon name="book" size={14} /> {m.text}
                </button>
              ) : (
                <div key={i} className={`msg ${m.role}`}>
                  <p className="bubble">{m.text}</p>
                </div>
              ),
            )}
            {thinking && (
              <div className="msg tutor">
                <p className="bubble typing">
                  <span />
                  <span />
                  <span />
                </p>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {error && <ErrorNote error={error} />}

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              const t = input.trim();
              if (!t || thinking) return;
              setInput("");
              void tutor(t);
            }}
          >
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask your tutor" aria-label="Message" />
            <button className="btn primary" type="submit" disabled={!input.trim() || thinking} aria-label="Send">
              <Icon name="send" size={16} />
            </button>
          </form>
        </section>
      ) : (
        <PlanView plan={plan} error={error} onNewLesson={() => (msgsStore.set([]), setScene({ status: "idle" }), setView("lesson"))} />
      )}
    </div>
  );
}

function PlanView({ plan, error, onNewLesson }: { plan: Plan | null; error: string | null; onNewLesson: () => void }) {
  const log = useStore(textLog);
  const p = useStore(learner);
  const texts = plan?.cid ? log.filter((t) => t.body.includes(`|${plan.cid}|`)) : [];
  const set = (patch: Partial<LearnerProfile>) => learner.set((x) => ({ ...x, ...patch }));

  return (
    <section className="plan">
      {error && <ErrorNote error={error} />}
      {plan ? (
        <div className="card brief">
          <p className="eyebrow">
            {plan.via === "online" ? "From the teacher, online" : `From the teacher, by text${plan.texts ? ` · ${plan.texts} texts` : ""}`} · {timeAgo(plan.at)}
          </p>
          <h2 className="brief-focus">{plan.brief.focus}</h2>
          {plan.brief.examples.length > 0 && (
            <div className="chips">
              {plan.brief.examples.map((e) => (
                <span key={e} className="chip static">
                  {e}
                </span>
              ))}
            </div>
          )}
          <dl className="brief-grid">
            {(
              [
                ["Level", plan.brief.level],
                ["Style", plan.brief.style],
                ["Language", plan.brief.language],
                ["Check question", plan.brief.check],
                ["Next", plan.brief.next],
              ] as const
            )
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </dl>
          {texts.length > 0 && (
            <details className="arrived">
              <summary>How it arrived · {texts.length} texts</summary>
              <ol className="text-log">
                {texts.map((t, i) => (
                  <li key={i} className={`text-item ${t.dir}`}>
                    <span className="text-dir">{t.dir === "out" ? "Sent" : "Received"}</span>
                    <code className="text-body">{t.body}</code>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      ) : (
        <div className="card center-card">
          <Icon name="sync" size={26} />
          <h2>No plan yet</h2>
          <p className="muted">The tutor teaches from the basics. Tap “Sync with teacher” when you want a plan made for this learner.</p>
        </div>
      )}

      <div className="card">
        <h3>
          <Icon name="user" size={16} /> About the learner
        </h3>
        <p className="muted small">Helps the teacher fit the plan. No name or number is shared.</p>
        <div className="form compact">
          <label className="field">
            <span className="label small-label">Level</span>
            <input value={p.level ?? ""} onChange={(e) => set({ level: e.target.value })} />
          </label>
          <label className="field">
            <span className="label small-label">Languages</span>
            <input value={p.language ?? ""} onChange={(e) => set({ language: e.target.value })} />
          </label>
          <label className="field wide-field">
            <span className="label small-label">Loves and knows</span>
            <input value={(p.interests ?? []).join(", ")} onChange={(e) => set({ interests: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} />
          </label>
        </div>
      </div>
      <button className="link-btn center" onClick={onNewLesson}>
        Start a new lesson
      </button>
    </section>
  );
}
