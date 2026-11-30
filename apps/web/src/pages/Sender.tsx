// The app for the person asking: Ask (a search bar) and, on devices that run
// Gemini Nano, Education. Whether the device is online is shown as a fact;
// for demos it can be switched to behave as if offline.

import { Suspense, lazy, useEffect, useState } from "react";
import { BRAND, normalizePhone } from "@core";
import { ConnectionDot, Icon, Sheet, Stepper, Toggle } from "../components/ui";
import { deviceStatus, type DeviceStatus } from "../lib/ai";
import { addFriend, settings, textLog, useReach } from "../lib/sender";
import { useStore } from "../lib/store";
import { AskTab } from "./AskTab";

// Three.js only loads for Education, so Ask stays light on a phone.
const EducationTab = lazy(() => import("./EducationTab").then((m) => ({ default: m.EducationTab })));

export function Sender() {
  const [tab, setTab] = useState<"ask" | "education">("ask");
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [sheet, setSheet] = useState<null | "connection" | "settings" | "texts">(null);
  const reach = useReach();
  useEffect(() => {
    deviceStatus().then(setDevice);
  }, []);
  const hasNano = device === "available" || device === "downloadable" || device === "downloading";

  return (
    <div className={`shell ${tab === "education" ? "shell-edu" : ""}`}>
      <header className="shell-bar">
        <span className="shell-brand">{tab === "education" ? "Education" : ""}</span>
        <div className="row">
          <ConnectionDot online={reach.online} onClick={() => setSheet("connection")} />
          <button className="icon-btn" onClick={() => setSheet("settings")} aria-label="Settings">
            <Icon name="gear" />
          </button>
        </div>
      </header>

      <main className="shell-main">
        {tab === "ask" ? (
          <AskTab device={device} />
        ) : (
          <Suspense fallback={null}>
            <EducationTab device={device} onDeviceChange={setDevice} />
          </Suspense>
        )}
      </main>

      {hasNano && (
        <nav className="tabbar" aria-label="Sections">
          <button className={tab === "ask" ? "on" : ""} onClick={() => setTab("ask")}>
            <Icon name="search" size={16} /> Ask
          </button>
          <button className={tab === "education" ? "on" : ""} onClick={() => setTab("education")}>
            <Icon name="book" size={16} /> Education
          </button>
        </nav>
      )}

      <ConnectionSheet open={sheet === "connection"} onClose={() => setSheet(null)} />
      <SettingsSheet open={sheet === "settings"} onClose={() => setSheet(null)} onTexts={() => setSheet("texts")} />
      <TextsSheet open={sheet === "texts"} onClose={() => setSheet("settings")} />
    </div>
  );
}

function ConnectionSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useStore(settings);
  const reach = useReach();
  const actually = reach.online || reach.simulated;
  return (
    <Sheet open={open} onClose={onClose} title={reach.online ? "You're online" : "You're offline"}>
      <p className="muted">
        {reach.online
          ? "Questions are answered on this device first. When it needs more, it can ask Gemini online."
          : reach.texts
            ? "Questions are answered on this device first. When it needs more, it texts a receiver who is online."
            : "Questions are answered on this device only. Turn on texts to reach a receiver."}
      </p>
      {actually && (
        <div className="setting-row">
          <div>
            <strong>Simulate offline</strong>
            <p className="muted small">For demos: behave exactly as if the internet dropped.</p>
          </div>
          <Toggle checked={s.simulateOffline} label="Simulate offline" onChange={(v) => settings.set((x) => ({ ...x, simulateOffline: v }))} />
        </div>
      )}
      {!reach.online && (
        <div className="setting-row">
          <div>
            <strong>Use texts</strong>
            <p className="muted small">{reach.textsLeft} of {s.textsPerHour} texts left this hour</p>
          </div>
          <Toggle checked={s.useTexts} label="Use texts" onChange={(v) => settings.set((x) => ({ ...x, useTexts: v }))} />
        </div>
      )}
    </Sheet>
  );
}

function SettingsSheet({ open, onClose, onTexts }: { open: boolean; onClose: () => void; onTexts: () => void }) {
  const s = useStore(settings);
  const log = useStore(textLog);
  const reach = useReach();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const set = (patch: Partial<typeof s>) => settings.set((x) => ({ ...x, ...patch }));
  const [adding, setAdding] = useState<string | null>(null);
  const add = async () => {
    const p = normalizePhone(phone);
    if (p.replace("+", "").length < 5) return;
    setAdding("Sending a friend request by text…");
    try {
      await addFriend(name.trim() || p, p);
      setName("");
      setPhone("");
      setAdding("Sent. They'll see it with your next question.");
    } catch (e) {
      setAdding(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Settings">
      <section className="group">
        <h3 className="group-title">When online</h3>
        <div className="setting-row">
          <div>
            <strong>Online answers per hour</strong>
            <p className="muted small">{reach.onlineLeft} left this hour</p>
          </div>
          <Stepper value={s.onlinePerHour} min={1} max={100} onChange={(v) => set({ onlinePerHour: v })} />
        </div>
      </section>

      <section className="group">
        <h3 className="group-title">When offline</h3>
        <div className="setting-row">
          <div>
            <strong>Use texts</strong>
            <p className="muted small">Ask a receiver by text message when this device can't answer.</p>
          </div>
          <Toggle checked={s.useTexts} label="Use texts" onChange={(v) => set({ useTexts: v })} />
        </div>
        <div className="setting-row">
          <div>
            <strong>Texts per hour</strong>
            <p className="muted small">{reach.textsLeft} left this hour</p>
          </div>
          <Stepper value={s.textsPerHour} min={1} max={60} onChange={(v) => set({ textsPerHour: v })} />
        </div>
      </section>

      <section className="group">
        <h3 className="group-title">Friends</h3>
        <p className="muted small">Friends who help on {BRAND.name} get your questions first, and see your name.</p>
        <label className="field">
          <span className="label small-label">Your name, for friends</span>
          <input value={s.myName} onChange={(e) => set({ myName: e.target.value })} placeholder="e.g. Jiwan" />
        </label>
        {s.relatives.map((r, i) => (
          <div key={r.phone} className="setting-row">
            <div>
              <strong>{r.name}</strong>
              <p className="muted small">{r.phone}</p>
            </div>
            <button className="icon-btn" aria-label={`Remove ${r.name}`} onClick={() => set({ relatives: s.relatives.filter((_, j) => j !== i) })}>
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
        <div className="inline-add">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" inputMode="tel" />
          <button className="btn ghost small" onClick={() => void add()} disabled={!phone.trim()}>
            Add
          </button>
        </div>
        {adding && <p className="muted small">{adding}</p>}
      </section>

      <section className="group">
        <h3 className="group-title">Texting</h3>
        <label className="field">
          <span className="label small-label">Receiver network number</span>
          <input value={s.relayNumber} onChange={(e) => set({ relayNumber: e.target.value })} inputMode="tel" />
        </label>
        <label className="field">
          <span className="label small-label">
            Your region <span className="optional">optional</span>
          </span>
          <input value={s.region} onChange={(e) => set({ region: e.target.value })} placeholder="City, province or country" />
        </label>
        <button className="row-link" onClick={onTexts}>
          Texts sent and received <span className="muted">{log.length}</span> <Icon name="arrow" size={14} />
        </button>
      </section>

      <a className="row-link" href="#/help">
        Become a receiver <Icon name="arrow" size={14} />
      </a>
      <p className="muted small center">{BRAND.name}</p>
    </Sheet>
  );
}

function TextsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const log = useStore(textLog);
  return (
    <Sheet open={open} onClose={onClose} title="Texts">
      <p className="muted small">The exact text messages this device sent and received. In a browser they travel over the {BRAND.name} text network; on a phone, as SMS.</p>
      {log.length === 0 ? (
        <p className="muted center">No texts yet.</p>
      ) : (
        <ol className="text-log">
          {[...log].reverse().map((t, i) => (
            <li key={i} className={`text-item ${t.dir}`}>
              <span className="text-dir">
                {t.dir === "out" ? "To" : "From"} {t.number}
              </span>
              <code className="text-body">{t.body}</code>
              <span className="muted small">{new Date(t.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </li>
          ))}
        </ol>
      )}
      {log.length > 0 && (
        <button className="link-btn" onClick={() => textLog.set([])}>
          Clear
        </button>
      )}
    </Sheet>
  );
}
