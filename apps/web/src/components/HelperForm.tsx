import { useState } from "react";
import { TOPICS, TOPIC_HINT, type Topic } from "@core";
import { Chip, Icon } from "./ui";

export interface HelperFields {
  alias: string;
  dailyLimit: number;
  topics: Topic[];
  regions: string[];
  phone: string;
}

export function HelperForm({
  initial,
  submitLabel,
  onSubmit,
  busy,
}: {
  initial: HelperFields;
  submitLabel: string;
  onSubmit: (f: HelperFields) => void;
  busy?: boolean;
}) {
  const [f, setF] = useState<HelperFields>(initial);
  const [custom, setCustom] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const set = <K extends keyof HelperFields>(k: K, v: HelperFields[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggleTopic = (t: Topic) => set("topics", f.topics.includes(t) ? f.topics.filter((x) => x !== t) : [...f.topics, t]);
  const toggleRegion = (r: string) => set("regions", f.regions.includes(r) ? f.regions.filter((x) => x !== r) : [...f.regions, r]);
  const addCustom = () => {
    const r = custom.trim();
    if (r && !f.regions.includes(r)) set("regions", [...f.regions, r]);
    setCustom("");
  };

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const digits = f.phone.replace(/\D/g, "");
        if (digits && digits.length < 7) return setPhoneError("Enter the full number with its country code, like +1 555 123 4567.");
        setPhoneError(null);
        if (f.alias.trim()) onSubmit({ ...f, alias: f.alias.trim(), phone: f.phone.trim() });
      }}
    >
      <label className="field">
        <span className="label">Your name on the network</span>
        <input value={f.alias} onChange={(e) => set("alias", e.target.value)} placeholder="e.g. Sam" maxLength={40} required autoComplete="nickname" />
        <span className="hint">Your name is private unless someone has added you as a friend.</span>
      </label>

      <div className="field">
        <span className="label">
          Texts you can send a day <strong className="value">{f.dailyLimit}</strong>
        </span>
        <input type="range" min={5} max={100} step={5} value={f.dailyLimit} onChange={(e) => set("dailyLimit", Number(e.target.value))} />
        <span className="hint">An answer is 1–5 texts.</span>
      </div>

      <fieldset className="field">
        <legend className="label">What do you want to help with the most?</legend>
        <div className="topic-grid">
          {TOPICS.map((t) => (
            <label key={t} className={`topic-card ${f.topics.includes(t) ? "on" : ""}`}>
              <input type="checkbox" checked={f.topics.includes(t)} onChange={() => toggleTopic(t)} />
              <span className="topic-name">{t}</span>
              <span className="topic-hint">{TOPIC_HINT[t]}</span>
            </label>
          ))}
        </div>
        <span className="hint">Leave all unticked to help with anything.</span>
      </fieldset>

      <fieldset className="field">
        <legend className="label">
          Regions you know <span className="optional">optional</span>
        </legend>
        {f.regions.length > 0 && (
          <div className="chips">
            {f.regions.map((r) => (
              <Chip key={r} active onClick={() => toggleRegion(r)}>
                {r} ×
              </Chip>
            ))}
          </div>
        )}
        <div className="inline-add">
          <input value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addCustom())} placeholder="Add a place" />
          <button type="button" className="btn ghost small" onClick={addCustom} disabled={!custom.trim()}>
            Add
          </button>
        </div>
        <span className="hint">A city, province or country. You'll be first in line for people from there.</span>
      </fieldset>

      <label className="field">
        <span className="label">
          <Icon name="user" size={16} /> Your phone number <span className="optional">optional</span>
        </span>
        <input type="tel" inputMode="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+1 555 123 4567" autoComplete="tel" />
        {phoneError ? <span className="hint warn">{phoneError}</span> : <span className="hint">Only there so friends can find you. It's never shown to anyone.</span>}
      </label>

      <button className="btn primary wide" type="submit" disabled={busy || !f.alias.trim()}>
        {submitLabel}
      </button>
    </form>
  );
}
