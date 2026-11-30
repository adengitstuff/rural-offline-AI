// Ask: a search bar. Gemini Nano answers on the device first. When it can't
// (or the person wants more), the question goes online — or, with no internet,
// to a receiver by text.

import { useEffect, useRef, useState } from "react";
import {
  BRAND,
  NANO_LANGUAGES,
  cloudAnswerPrompt,
  localAnswerPrompt,
  newCid,
  parseLocal,
  type AskStatus,
  type Topic,
} from "@core";
import { Icon, Segmented, Spinner, explain } from "../components/ui";
import { cloud, detectLanguage, device, generate, type DeviceStatus } from "../lib/ai";
import { askByText, checkNetwork, checking, network, settings, spendOnline, useReach, type Reach } from "../lib/sender";
import { timeAgo } from "../lib/local";
import { persisted, useStore } from "../lib/store";

type Via = "device" | "online" | "receiver";

interface Answer {
  text: string;
  via: Via;
  from?: string;
  texts?: number;
  /** From a receiver: where it really ran (d device, c cloud, u unsure). */
  source?: "d" | "c" | "u";
  /** A long answer was asked for, but it had to be short. */
  shortened?: boolean;
}

interface Turn {
  id: string;
  question: string;
  topic?: Topic;
  answers: Answer[];
  /** What's happening right now, if anything. */
  pending?: { kind: "device" | "online" | "text"; status?: AskStatus; note?: string };
  error?: string;
  at: number;
}

const turnsStore = persisted<Turn[]>("sender:turns", []);

export function AskTab({ device: status }: { device: DeviceStatus | null }) {
  const turns = useStore(turnsStore);
  const reach = useReach();
  const s = useStore(settings);
  const [q, setQ] = useState("");
  const reachRef = useRef(reach);
  reachRef.current = reach;
  const inputRef = useRef<HTMLInputElement>(null);

  // A reload can't resume a conversation in flight; say so instead of spinning.
  useEffect(() => {
    turnsStore.set((ts) => ts.map((t) => (t.pending ? { ...t, pending: undefined, error: t.answers.length ? undefined : "Interrupted. Ask again." } : t)));
  }, []);

  const update = (id: string, f: (t: Turn) => Turn) => turnsStore.set((ts) => ts.map((t) => (t.id === id ? f(t) : t)));
  const addAnswer = (id: string, a: Answer) => update(id, (t) => ({ ...t, answers: [...t.answers, a], pending: undefined, error: undefined }));
  const fail = (id: string, error: string) => update(id, (t) => ({ ...t, pending: undefined, error }));

  /** Beyond this device: online if there's internet, otherwise by text. */
  async function reachOut(id: string, question: string, topic: Topic | undefined, r: Reach) {
    if (r.online) {
      const blocked = spendOnline();
      if (blocked) return fail(id, blocked);
      update(id, (t) => ({ ...t, pending: { kind: "online" } }));
      try {
        const g = await generate(cloud(), cloudAnswerPrompt({ question, topic, urgent: false }));
        addAnswer(id, { text: g.text.trim(), via: "online" });
      } catch (e) {
        fail(id, explain(e));
      }
      return;
    }
    if (!r.texts) return fail(id, "You're offline and texting is off. Turn on texts to ask a receiver.");
    update(id, (t) => ({ ...t, pending: { kind: "text" } }));
    let parts = 0;
    try {
      await askByText({ text: question, kind: "ask", topic }, (st) => {
        if (st.phase === "receiving") parts = st.of;
        if (st.phase === "answered")
          addAnswer(id, { text: st.text, via: "receiver", texts: Math.max(parts, 1), ...(st.source ? { source: st.source } : {}), ...(st.shortened ? { shortened: true } : {}) });
        else if (st.phase === "failed") fail(id, st.reason);
        else update(id, (t) => ({ ...t, pending: { kind: "text", status: st } }));
      });
    } catch (e) {
      fail(id, explain(e));
    }
  }

  async function ask(question: string) {
    const id = newCid();
    turnsStore.set((ts) => [{ id, question, answers: [], at: Date.now() }, ...ts].slice(0, 25));
    let topic: Topic | undefined;
    let note: string | undefined;

    if (status === "available") {
      const lang = await detectLanguage(question);
      if (lang && !(NANO_LANGUAGES as readonly string[]).includes(lang)) note = "Written in a language this device doesn't know well.";
      else {
        update(id, (t) => ({ ...t, pending: { kind: "device" } }));
        try {
          const g = await generate(device(), localAnswerPrompt({ question, maxChars: 700 }), "ON_DEVICE");
          const r = parseLocal(g.text);
          topic = r.topic;
          if (r.answer) {
            update(id, (t) => ({ ...t, topic }));
            return addAnswer(id, { text: r.answer, via: "device" });
          }
          note = "This needs more than this device can answer.";
        } catch {
          note = "This device couldn't answer.";
        }
      }
    }
    update(id, (t) => ({ ...t, topic, pending: { kind: reachRef.current.online ? "online" : "text", note } }));
    await reachOut(id, question, topic, reachRef.current);
  }

  const submit = () => {
    const text = q.trim();
    if (!text) return;
    setQ("");
    inputRef.current?.blur();
    void ask(text);
  };

  const home = turns.length === 0;

  const [latest, ...earlier] = turns;
  return (
    <div className={`ask ${home ? "ask-home" : ""}`}>
      <h1 className={`wordmark ${home ? "" : "small"}`}>{BRAND.name}</h1>
      <form
        className="searchbar"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Icon name="search" />
        <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask anything" aria-label="Ask anything" enterKeyHint="search" autoFocus={home} />
        <button type="submit" className="ask-btn" disabled={!q.trim()}>
          Ask AI
        </button>
      </form>

      {reach.texts ? (
        <div className="request">
          <div className="request-row">
            <span className="request-label">Request</span>
            <Segmented
              value={s.prefer}
              onChange={(v) => settings.set((x) => ({ ...x, prefer: v }))}
              options={[
                { value: "local", label: "On-device AI" },
                { value: "online", label: "Online AI" },
              ]}
            />
            <label className="check" title="Off: 1 text per reply. On: up to 5 texts for requests that need it.">
              <input type="checkbox" checked={!s.limitTexts} onChange={(e) => settings.set((x) => ({ ...x, limitTexts: !e.target.checked }))} />
              Longer replies
            </label>
          </div>
          <p className="reach-line">
            {s.prefer === "online"
              ? "Your request will wait up to 5 minutes for a large AI model online."
              : "Your request will try an on-device AI first, for the fastest answer."}{" "}
            Important questions always go online if anyone can. · {reach.textsLeft} texts left this hour
          </p>
          <NetworkLine />
        </div>
      ) : (
        <p className="reach-line">
          {reach.online
            ? status === "available"
              ? "Answers on this device first, online when needed"
              : `Answers online · ${reach.onlineLeft} left this hour`
            : status === "available"
              ? "Answers on this device only · texting is off"
              : "Offline · turn on texts in settings to reach a receiver"}
        </p>
      )}

      {latest && (
        <div className="results">
          <TurnCard turn={latest} reach={reach} textsOn={s.useTexts} onMore={() => void reachOut(latest.id, latest.question, latest.topic, reach)} onRetry={() => void ask(latest.question)} />
        </div>
      )}

      {earlier.length > 0 && (
        <section className="earlier">
          <h3 className="group-title">Earlier</h3>
          {earlier.map((t) => (
            <TurnCard key={t.id} turn={t} reach={reach} textsOn={s.useTexts} onMore={() => void reachOut(t.id, t.question, t.topic, reach)} onRetry={() => void ask(t.question)} />
          ))}
          <button className="link-btn center" onClick={() => turnsStore.set([])}>
            Clear history
          </button>
        </section>
      )}
      <p className="disclaimer">{BRAND.name} isn't a licensed medical professional. Seek qualified help for medical emergencies.</p>
    </div>
  );
}

/** "Checked 14 min ago: 3 available, 1 online · Check" — the offline view of the network. */
function NetworkLine() {
  const n = useStore(network);
  const busy = useStore(checking);
  const [err, setErr] = useState<string | null>(null);
  return (
    <p className="network-line">
      <span>{n ? `Checked ${timeAgo(n.at)}: ${n.available} available, ${n.online} online` : "Network not checked yet"}</span>
      <button
        className="link-btn"
        disabled={busy}
        onClick={() => {
          setErr(null);
          checkNetwork().catch((e) => setErr(e instanceof Error ? e.message : String(e)));
        }}
      >
        {busy ? "Checking…" : "Check"}
      </button>
      {err && <span className="muted">{err}</span>}
    </p>
  );
}

function TurnCard({ turn, reach, textsOn, onMore, onRetry }: { turn: Turn; reach: Reach; textsOn: boolean; onMore: () => void; onRetry: () => void }) {
  const last = turn.answers[turn.answers.length - 1];
  const canGoFurther = !turn.pending && last?.via === "device" && (reach.online || (reach.texts && textsOn));
  return (
    <article className="result">
      <h2 className="result-q">{turn.question}</h2>
      {turn.answers.map((a, i) => (
        <div key={i} className="result-a">
          <p>{a.text}</p>
          <p className="result-src">
            <Icon name={a.via === "device" ? "chip" : a.via === "online" ? "cloud" : "message"} size={14} />
            {a.via === "device"
              ? "Answered on this device"
              : a.via === "online"
                ? "Answered online"
                : `From a receiver by text${a.source === "d" ? ", on their device" : a.source === "c" ? ", with Gemini online" : ""}${a.texts ? ` · ${a.texts} ${a.texts === 1 ? "text" : "texts"}` : ""}`}
          </p>
          {a.source === "u" && <p className="result-note unsure">Unsure: no online receiver could be reached, so this wasn't checked online. If it's serious, get help in person.</p>}
          {a.shortened && <p className="result-note">A shorter answer: no receiver could send a long one right now.</p>}
        </div>
      ))}
      {turn.pending && <Pending p={turn.pending} />}
      {turn.error && (
        <div className="error-note" role="alert">
          <span>{turn.error}</span>
          {!turn.answers.length && (
            <button className="btn ghost small" onClick={onRetry}>
              <Icon name="retry" size={14} /> Retry
            </button>
          )}
        </div>
      )}
      {canGoFurther && (
        <button className="btn ghost small further" onClick={onMore}>
          {reach.online ? (
            <>
              <Icon name="cloud" size={14} /> Ask online · {reach.onlineLeft} left this hour
            </>
          ) : (
            <>
              <Icon name="message" size={14} /> Ask a receiver by text · {reach.textsLeft} left
            </>
          )}
        </button>
      )}
    </article>
  );
}

function Pending({ p }: { p: NonNullable<Turn["pending"]> }) {
  const st = p.status;
  const line =
    p.kind === "device"
      ? "Thinking on this device…"
      : p.kind === "online"
        ? "Asking online…"
        : !st || st.phase === "sending"
          ? "Sending a text…"
          : st.phase === "hang-tight"
            ? "No receiver free yet. Hang tight, we keep trying."
            : st.phase === "receiving"
              ? `Receiving answer ${st.got}/${st.of}…`
              : "Retrieving information from a receiver…";
  const who = st && "route" in st ? (st.route.kind === "relay" ? "Receiver network" : st.route.label) : null;
  return (
    <div className="pending" role="status">
      {p.note && <p className="muted small">{p.note}</p>}
      <p className="row">
        <Spinner /> {line}
      </p>
      {who && p.kind === "text" && <p className="muted small">Texting: {who}</p>}
      {st?.phase === "receiving" && (
        <span className="dots">
          {Array.from({ length: st.of }, (_, i) => (
            <span key={i} className={i < st.got ? "on" : ""} />
          ))}
        </span>
      )}
    </div>
  );
}
