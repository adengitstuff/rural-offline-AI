// The receiver app (made for an iPhone home screen; works in any browser).
// Questions arrive as cards and are answered by this device — online with the
// cloud model, or entirely on the device ("Local only"). Numbers never arrive.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BRAND,
  CLOUD_ALLOWANCE,
  REPLY_TEXTS,
  TOPICS,
  cloudLeft as cloudLeftOf,
  encodePlainAnswer,
  textsFor,
  usedToday,
  type PipelineStep,
  type ReplyRecord,
  type RequestRecord,
  type Source,
  type Topic,
} from "@core";
import { HelperForm, type HelperFields } from "../components/HelperForm";
import { ErrorNote, Icon, Segmented, Sheet, SourceBadge, Spinner, Stepper, Toggle, explain } from "../components/ui";
import { deviceStatus, type DeviceStatus } from "../lib/ai";
import { load, save, timeAgo } from "../lib/local";
import {
  acceptFriend,
  claimPhone,
  getProfile,
  heartbeat,
  patchReceiver,
  patchRequest,
  releasePhone,
  saveReceiver,
  uid,
  watchInbox,
  watchMyReceiver,
  watchReply,
  writeReply,
  type ReceiverDoc,
} from "../lib/network";
import { runPipeline, type StepUpdate } from "../lib/pipeline";
import { disablePush, enablePush, pushState, type PushState } from "../lib/push";

interface Run {
  steps: PipelineStep[];
  running: StepUpdate["running"];
  draft?: string;
  source?: Source;
  important?: boolean;
  /** Too important for this device: handed back for an online receiver. */
  escalated?: boolean;
  error?: string;
}

export function Help() {
  const [me, setMe] = useState<string | null>(null);
  const [doc, setDoc] = useState<ReceiverDoc | null | undefined>(undefined);
  const [inbox, setInbox] = useState<RequestRecord[]>([]);
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [autoSend, setAutoSend] = useState(() => load("help:autoSend", true));
  const [phone, setPhone] = useState(() => load("help:phone", ""));
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<PushState>("unavailable");
  const inflight = useRef(new Set<string>());
  const failed = useRef(new Set<string>());

  useEffect(() => {
    uid().then(setMe, (e) => setError(explain(e)));
    deviceStatus().then(setDevice);
  }, []);
  useEffect(() => (me ? watchMyReceiver(me, setDoc) : undefined), [me]);
  useEffect(() => (me && doc ? watchInbox(me, setInbox) : undefined), [me, Boolean(doc)]);
  useEffect(() => setPush(pushState(Boolean(doc?.push))), [doc?.push]);

  const receiving = doc?.status === "ready";
  useEffect(() => (me && receiving ? heartbeat(me) : undefined), [me, receiving]);

  // What this receiver can do, advertised to the router.
  const hasDevice = device === "available";
  useEffect(() => {
    if (me && doc && device && doc.device !== hasDevice) void patchReceiver(me, { device: hasDevice });
  }, [me, doc, device, hasDevice]);
  const cloudLeft = doc && me ? Math.min(999, cloudLeftOf({ ...doc, uid: me, cloudPerDay: doc.cloudPerDay ?? 0, device: hasDevice }, Date.now())) : 0;

  // Online AI is an allowance that counts down: the stepper shows what's left.
  const cloudUsed = doc?.cloudUsage?.date === CLOUD_ALLOWANCE ? doc.cloudUsage.count : 0;
  const ranOut = cloudLeft === 0 && cloudUsed > 0;

  const setRun = (id: string, patch: Partial<Run>) => setRuns((r) => ({ ...r, [id]: { steps: [], running: null, ...r[id], ...patch } }));

  const send = useCallback(
    async (req: RequestRecord, text: string, steps: PipelineStep[], source?: Source) => {
      if (!me) return;
      await writeReply(req.id, { text, kind: req.kind, by: me, createdAt: Date.now(), steps, ...(source ? { source } : {}) });
      await patchRequest(req.id, { status: "answered" });
      setRun(req.id, { draft: undefined });
    },
    [me],
  );

  const answer = useCallback(
    async (req: RequestRecord) => {
      if (inflight.current.has(req.id)) return;
      inflight.current.add(req.id);
      failed.current.delete(req.id);
      setRun(req.id, { error: undefined, steps: [], running: req.runAs === "cloud" ? "privacy" : "importance", escalated: false });
      try {
        await patchRequest(req.id, { status: "answering" });
        const profile = await getProfile(req.from).catch(() => null);
        const out = await runPipeline(req, profile, (u) => setRun(req.id, u), { hasDevice, cloudLeft });
        if (out.kind === "escalate") {
          // "Too important for me": the router hands it to an online receiver.
          await patchRequest(req.id, { status: "escalate", important: true });
          setRun(req.id, { running: null, escalated: true, important: true, steps: out.steps });
          return;
        }
        setRun(req.id, { source: out.source, important: out.important });
        if (autoSend) await send(req, out.text, out.steps, out.source);
        else setRun(req.id, { draft: out.text });
      } catch (e) {
        failed.current.add(req.id);
        setRun(req.id, { error: explain(e), running: null });
        await patchRequest(req.id, { status: "assigned" }).catch(() => {});
      } finally {
        inflight.current.delete(req.id);
      }
    },
    [autoSend, send, hasDevice, cloudLeft],
  );

  useEffect(() => {
    if (!receiving) return;
    for (const req of inbox)
      if (req.status === "assigned" && req.to === me && !inflight.current.has(req.id) && !failed.current.has(req.id)) void answer(req);
  }, [inbox, receiving, me, answer]);

  const saveFields = async (f: HelperFields) => {
    if (!me) return;
    setBusy(true);
    setError(null);
    try {
      await saveReceiver(me, {
        ...(doc ?? {}),
        alias: f.alias,
        dailyLimit: f.dailyLimit,
        topics: Object.fromEntries(f.topics.map((t) => [t, true])) as Partial<Record<Topic, boolean>>,
        regions: f.regions,
        status: doc?.status ?? "ready",
        lastSeen: Date.now(),
      });
      if (phone && phone !== f.phone) await releasePhone(phone).catch(() => {});
      if (f.phone) await claimPhone(me, f.phone);
      setPhone(f.phone);
      save("help:phone", f.phone);
      setSettingsOpen(false);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };

  const togglePush = async () => {
    if (!me) return;
    setError(null);
    try {
      if (push === "on") await disablePush(me);
      else await enablePush(me);
    } catch (e) {
      setError(explain(e));
    }
  };

  const used = doc && me ? usedToday({ ...doc, uid: me }, Date.now()) : 0;
  const ordered = useMemo(() => {
    const open = inbox.filter((r) => r.status === "assigned" || r.status === "answering" || runs[r.id]?.draft);
    return [...open, ...inbox.filter((r) => !open.includes(r))].slice(0, 40);
  }, [inbox, runs]);

  if (error && doc === undefined) return <div className="page narrow"><ErrorNote error={error} /></div>;
  if (doc === undefined)
    return (
      <div className="page narrow center">
        <Spinner /> <span className="muted">Connecting…</span>
      </div>
    );

  if (doc === null)
    return (
      <div className="page narrow">
        <header className="page-head">
          <p className="eyebrow">{BRAND.name} · Receiver</p>
          <h1>Answer questions from people without internet.</h1>
          <p className="lede">Questions reach you as cards. Your phone answers them, and the reply goes back as ordinary text messages. You never see anyone's number.</p>
        </header>
        {error && <ErrorNote error={error} />}
        <div className="card">
          <HelperForm initial={{ alias: "", dailyLimit: 20, topics: [], regions: [], phone: "" }} submitLabel="Start receiving" onSubmit={saveFields} busy={busy} />
        </div>
      </div>
    );

  const topicList = TOPICS.filter((t) => doc.topics?.[t]);

  return (
    <div className="page narrow help">
      <header className="help-head">
        <div>
          <p className="eyebrow">{BRAND.name} · Receiver</p>
          <h1>{doc.alias}</h1>
        </div>
        <button className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Settings">
          <Icon name="gear" />
        </button>
      </header>

      <section className="control">
        <div className="control-row">
          <div className="row">
            <span className={`pulse ${receiving ? "live" : ""}`} aria-hidden />
            <div>
              <strong>{receiving ? "Receiving" : "Not receiving"}</strong>
              <p className="muted small">
                {used} of {doc.dailyLimit} texts today · {topicList.length ? topicList.join(", ") : "Any topic"}
              </p>
            </div>
          </div>
          <Toggle checked={receiving} label="Receiving" onChange={(on) => me && patchReceiver(me, { status: on ? "ready" : "paused", lastSeen: Date.now() })} />
        </div>
        <div className="control-row">
          <div>
            <strong>Who can ask me</strong>
            <p className="muted small">{(doc.audience ?? "open") === "friends" ? "Only people who added me as a friend." : "Anyone. Friends always come first."}</p>
          </div>
          <Segmented
            value={doc.audience ?? "open"}
            onChange={(v) => me && patchReceiver(me, { audience: v })}
            options={[
              { value: "friends", label: "Friends" },
              { value: "open", label: "Open" },
            ]}
          />
        </div>
        <div className="control-row">
          <div>
            <strong>Online AI</strong>
            <p className="muted small">
              {ranOut
                ? "You've used all your Online AI requests. Important questions go to other receivers. Increase to offer more."
                : cloudLeft > 0
                  ? "The number of Online AI requests you have left. Stops at 0. You're billed for each one; increase to offer more."
                  : "Off: answers stay on this device. Add requests to answer with Gemini online. You're billed for each one."}
            </p>
            {ranOut && <p className="out-warn">0 Online AI requests left</p>}
          </div>
          <Stepper value={cloudLeft} min={0} max={500} onChange={(v) => me && patchReceiver(me, { cloudPerDay: cloudUsed + v })} />
        </div>
        <div className="control-row">
          <div>
            <strong>Longer replies</strong>
            <p className="muted small">Off: each AI reply is 1 text message. On: up to 5 texts for requests that need it.</p>
          </div>
          <Toggle checked={doc.limitTexts !== true} label="Longer replies" onChange={(v) => me && patchReceiver(me, { limitTexts: !v })} />
        </div>
        <p className="control-foot muted small">
          <Icon name="chip" size={14} />
          {hasDevice ? "On-device AI: Gemini Nano on this device." : "On-device AI: not on this device."}
          {!hasDevice && cloudLeft === 0 && <strong className="warn"> Add Online AI requests, or you can't answer anything.</strong>}
        </p>
      </section>

      <PushLine state={push} onToggle={togglePush} />
      {error && <ErrorNote error={error} />}

      <section className="inbox">
        {ordered.length === 0 ? (
          <div className="empty">
            <div className="empty-art" aria-hidden>
              <Icon name="message" size={28} />
            </div>
            <h3>{receiving ? "No questions yet" : "You're not receiving"}</h3>
            <p className="muted">{receiving ? "When someone asks, it shows up here and is answered right away." : "Turn on Receiving to get questions."}</p>
          </div>
        ) : (
          ordered.map((req) => (
            <QuestionCard
              key={req.id}
              req={req}
              run={runs[req.id]}
              me={me}
              onRetry={() => answer({ ...req, status: "assigned" })}
              onSend={(text) => send(req, text, runs[req.id]?.steps ?? []).catch((e) => setRun(req.id, { error: explain(e) }))}
            />
          ))
        )}
      </section>

      <Sheet open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Settings">
        <div className="setting-row">
          <div>
            <strong>Send answers automatically</strong>
            <p className="muted small">Off: read and edit each answer before it's texted.</p>
          </div>
          <Toggle
            checked={autoSend}
            label="Send answers automatically"
            onChange={(v) => {
              setAutoSend(v);
              save("help:autoSend", v);
            }}
          />
        </div>
        <HelperForm initial={{ alias: doc.alias, dailyLimit: doc.dailyLimit, topics: topicList, regions: doc.regions ?? [], phone }} submitLabel="Save" onSubmit={saveFields} busy={busy} />
        <a className="row-link" href="#/">
          Ask a question yourself <Icon name="arrow" size={14} />
        </a>
      </Sheet>
    </div>
  );
}

function PushLine({ state, onToggle }: { state: PushState; onToggle: () => void }) {
  if (state === "on")
    return (
      <p className="push-line on">
        <Icon name="bell" size={14} /> Notifications on — you can put your phone away.
        <button className="link-btn" onClick={onToggle}>
          Turn off
        </button>
      </p>
    );
  if (state === "off")
    return (
      <button className="push-line cta" onClick={onToggle}>
        <Icon name="bell" size={16} />
        <span>
          <strong>Turn on notifications</strong>
          <small>Get a tap when someone needs you, instead of keeping this open.</small>
        </span>
      </button>
    );
  if (state === "needs-install")
    return (
      <p className="push-line">
        <Icon name="bell" size={14} /> For notifications, add this to your Home Screen: Share → Add to Home Screen.
      </p>
    );
  if (state === "blocked")
    return (
      <p className="push-line">
        <Icon name="bell" size={14} /> Notifications are blocked in this browser's settings. Keep this open to receive.
      </p>
    );
  return (
    <p className="push-line">
      <Icon name="bell" size={14} /> Keep this open to receive questions.
    </p>
  );
}

const WORKING: Record<NonNullable<StepUpdate["running"]>, string> = {
  importance: "Checking whether it's important…",
  privacy: "Removing personal details…",
  cloud: "Asking Gemini…",
  fit: "Fitting it to a few texts…",
  local: "Writing the answer on this device…",
};
const STEP_TITLE: Record<PipelineStep["name"], string> = {
  importance: "Importance checked",
  privacy: "Personal details removed",
  cloud: "Answer written",
  fit: "Fitted to texts",
  local: "Answered on this device",
};

const SOURCE_LABEL: Record<Source, string> = { d: "Answered on this device", c: "Answered with Gemini online", u: "Unsure: no online receiver could be reached" };

function QuestionCard({ req, run, me, onRetry, onSend }: { req: RequestRecord; run?: Run; me: string | null; onRetry: () => void; onSend: (text: string) => void }) {
  const [reply, setReply] = useState<ReplyRecord | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const done = req.status === "answered" || req.status === "delivered";
  useEffect(() => (done ? watchReply(req.id, setReply) : undefined), [req.id, done]);

  const steps = run?.steps.length ? run.steps : (reply?.steps ?? []);
  const finalText = run?.draft ?? reply?.text ?? steps.find((s) => s.name === "fit" || s.name === "local")?.output;
  const max = req.replyTexts ?? REPLY_TEXTS[req.kind];
  const source = run?.source ?? reply?.source;
  const important = run?.important ?? req.important;
  const texts = finalText ? (req.plain ? encodePlainAnswer(finalText, max).length : textsFor(finalText, max)) : 0;
  const running = run?.running ?? (req.status === "answering" ? "privacy" : null);

  return (
    <article className={`qcard ${running ? "working" : ""}`}>
      <header className="qcard-head">
        <span className={`topic-tag t-${(req.topic ?? "general").toLowerCase()}`}>{req.kind === "plan" ? "Lesson plan" : (req.topic ?? "Question")}</span>
        {req.friend && <span className="via family">Friend · {req.friend.name}</span>}
        {important && <span className="topic-tag t-medicine">Important</span>}
        {max > 2 && req.kind === "ask" && <span className="via">Long answer</span>}
        {req.region && <span className="via">From: {req.region}</span>}
        <span className="muted small qcard-time">{timeAgo(req.createdAt)}</span>
      </header>

      {req.friend?.status === "pending" && !accepted && me && (
        <div className="friend-ask">
          <span>
            <strong>{req.friend.name}</strong> added you as a friend.
          </span>
          <button
            className="btn primary small"
            onClick={() => {
              setAccepted(true);
              void acceptFriend(me, req.from).catch(() => setAccepted(false));
            }}
          >
            Accept
          </button>
        </div>
      )}

      <p className="question">{req.text}</p>

      {run?.escalated && (
        <p className="working-line">
          <Icon name="cloud" size={14} /> Too important for this device{run.steps[0]?.name === "importance" && run.steps[0].output.includes(":") ? ` (${run.steps[0].output.split(":").slice(1).join(":").trim()})` : ""}. Handed to a receiver who can answer online.
        </p>
      )}

      {running && (
        <p className="working-line">
          <Spinner /> {WORKING[running]}
        </p>
      )}
      {run?.error && <ErrorNote error={run.error} onRetry={onRetry} />}

      {finalText && !running && (
        <div className="reply">
          {edit !== null ? <textarea className="reply-edit" value={edit} onChange={(e) => setEdit(e.target.value)} rows={5} /> : <p className="bubble out">{finalText}</p>}
          <footer className="reply-foot">
            {run?.draft && !done ? (
              <div className="row">
                {edit === null && (
                  <button className="btn ghost small" onClick={() => setEdit(finalText)}>
                    Edit
                  </button>
                )}
                <button
                  className="btn primary small"
                  onClick={() => {
                    onSend(edit ?? finalText);
                    setEdit(null);
                  }}
                >
                  <Icon name="send" size={14} /> Send
                </button>
              </div>
            ) : (
              <Delivery req={req} texts={texts} />
            )}
          </footer>
          {source && <p className={`source-line s-${source}`}>{SOURCE_LABEL[source]}</p>}
          {steps.length > 0 && (
            <details className="how">
              <summary>How this was answered</summary>
              <ol className="how-steps">
                {steps.map((s) => (
                  <li key={s.name}>
                    <div className="row">
                      <strong>{STEP_TITLE[s.name]}</strong>
                      <SourceBadge source={s.source} />
                      {s.ms > 0 && <span className="muted small">{(s.ms / 1000).toFixed(1)}s</span>}
                    </div>
                    {s.name === "privacy" && <p className="muted small">What the cloud saw: “{s.output}”</p>}
                    {s.name === "importance" && <p className="muted small">{s.output}</p>}
                  </li>
                ))}
              </ol>
              <p className="muted small">
                Anonymous id #{req.from} · {req.channel === "sms" ? (req.plain ? "plain text message" : "text message") : "web"}
              </p>
            </details>
          )}
        </div>
      )}
    </article>
  );
}

function Delivery({ req, texts }: { req: RequestRecord; texts: number }) {
  if (req.status === "delivered")
    return (
      <span className="delivered">
        <Icon name="check" size={14} /> Texted back · {req.textsSent ?? texts} {(req.textsSent ?? texts) === 1 ? "text" : "texts"}
      </span>
    );
  if (req.status === "answered")
    return (
      <span className="muted small row">
        <Spinner /> Sending {texts} {texts === 1 ? "text" : "texts"}…
      </span>
    );
  return null;
}
