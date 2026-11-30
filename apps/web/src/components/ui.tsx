import { useEffect, type ReactNode } from "react";
import { segmentInfo, type InferenceSource } from "@core";
import { missingConfig } from "../lib/firebase";

// --- icons (inline, 20px grid, stroke = currentColor) -------------------------

const paths: Record<string, ReactNode> = {
  chip: (
    <>
      <rect x="6" y="6" width="8" height="8" rx="1.5" />
      <path d="M8 3v3M12 3v3M8 14v3M12 14v3M3 8h3M3 12h3M14 8h3M14 12h3" />
    </>
  ),
  cloud: <path d="M6 15h8.5a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 5.2 9.2 3 3 0 0 0 6 15Z" />,
  message: <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3h0A1.5 1.5 0 0 1 4 11.5Z" />,
  check: <path d="m5 10.5 3 3 7-7" />,
  gear: (
    <>
      <path d="M4 6.5h7M15 6.5h1M4 13.5h1M9 13.5h7" />
      <circle cx="13" cy="6.5" r="2" />
      <circle cx="7" cy="13.5" r="2" />
    </>
  ),
  shield: <path d="M10 3 4.5 5v4.5c0 3.5 2.4 6 5.5 7.5 3.1-1.5 5.5-4 5.5-7.5V5Z" />,
  arrow: <path d="M4 10h11M11 6l4 4-4 4" />,
  send: <path d="M4 10 16 4l-4 12-2.5-5Z" />,
  retry: <path d="M15 10a5 5 0 1 1-1.6-3.7M15 4v3h-3" />,
  close: <path d="m5 5 10 10M15 5 5 15" />,
  phone: <rect x="6" y="3" width="8" height="14" rx="2" />,
  family: (
    <>
      <circle cx="7" cy="7" r="2" />
      <circle cx="13.5" cy="8" r="1.6" />
      <path d="M3.5 15c.5-2.4 1.8-3.6 3.5-3.6s3 1.2 3.5 3.6M11 15c.4-1.8 1.3-2.8 2.5-2.8s2.1 1 2.5 2.8" />
    </>
  ),
  spark: <path d="M10 3v4M10 13v4M3 10h4M13 10h4M5.5 5.5l2 2M12.5 12.5l2 2M5.5 14.5l2-2M12.5 7.5l2-2" />,
  book: <path d="M4 4.5h4.5A1.5 1.5 0 0 1 10 6v10a1.5 1.5 0 0 0-1.5-1.5H4ZM16 4.5h-4.5A1.5 1.5 0 0 0 10 6v10a1.5 1.5 0 0 1 1.5-1.5H16Z" />,
  pause: <path d="M7.5 5v10M12.5 5v10" />,
  search: (
    <>
      <circle cx="9" cy="9" r="5" />
      <path d="m13 13 3.5 3.5" />
    </>
  ),
  sync: <path d="M4.5 9a5.5 5.5 0 0 1 9.7-3.1M15.5 11a5.5 5.5 0 0 1-9.7 3.1M14.5 3v3h-3M5.5 17v-3h3" />,
  bell: <path d="M6 13.5V9a4 4 0 1 1 8 0v4.5l1.5 1.5h-11ZM8.5 17h3" />,
  user: (
    <>
      <circle cx="10" cy="7" r="3" />
      <path d="M4.5 16.5c.8-3 2.9-4.5 5.5-4.5s4.7 1.5 5.5 4.5" />
    </>
  ),
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id="logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2f7fc4" />
          <stop offset="1" stopColor="#173f6b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#logo-g)" />
      <circle cx="45" cy="21" r="6" fill="#E8A13A" />
      <path d="M8 50 25 24l9 13 6-8 16 21Z" fill="#FBFAF7" />
    </svg>
  );
}

// --- where a step ran ---------------------------------------------------------

export function SourceBadge({ source, compact }: { source: InferenceSource | "SKIPPED" | "TEXT"; compact?: boolean }) {
  const map = {
    ON_DEVICE: { cls: "badge device", icon: "chip", label: "On device" },
    IN_CLOUD: { cls: "badge cloud", icon: "cloud", label: "Cloud" },
    TEXT: { cls: "badge text", icon: "message", label: "By text" },
    SKIPPED: { cls: "badge muted", icon: "check", label: "Not needed" },
  } as const;
  const b = map[source];
  return (
    <span className={b.cls} title={b.label}>
      <Icon name={b.icon} size={14} />
      {!compact && b.label}
    </span>
  );
}

// --- SMS meter ----------------------------------------------------------------

export function SmsMeter({ text, texts }: { text: string; texts?: number }) {
  const info = segmentInfo(text);
  const n = texts ?? info.segments;
  return (
    <span className="meter" title={`${info.encoding} · ${info.slots} slots`}>
      <Icon name="message" size={14} />
      {n} {n === 1 ? "text" : "texts"} · {text.length} chars{info.encoding === "UCS-2" ? " · Unicode" : ""}
    </span>
  );
}

// --- controls -----------------------------------------------------------------

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`toggle ${checked ? "on" : ""}`} onClick={() => onChange(!checked)}>
      <span className="knob" />
    </button>
  );
}

export function Chip({ active, onClick, children }: { active?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`chip ${active ? "active" : ""}`} aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string; disabled?: boolean }>; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, min, max, step = 1, onChange, unit }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; unit?: string }) {
  return (
    <div className="stepper">
      <button type="button" aria-label="Less" onClick={() => onChange(Math.max(min, value - step))} disabled={value <= min}>
        −
      </button>
      <span>
        {value}
        {unit}
      </span>
      <button type="button" aria-label="More" onClick={() => onChange(Math.min(max, value + step))} disabled={value >= max}>
        +
      </button>
    </div>
  );
}

/** ● Online / ○ Offline — a fact about the device (see lib/sender useReach). */
export function ConnectionDot({ online, onClick }: { online: boolean; onClick?: () => void }) {
  return (
    <button type="button" className={`conn ${online ? "on" : "off"}`} onClick={onClick} aria-label={online ? "Online" : "Offline"}>
      <span className="conn-dot" />
      {online ? "Online" : "Offline"}
    </button>
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden />;
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

// --- first-run help -----------------------------------------------------------

export function SetupNotice() {
  const missing = missingConfig();
  return (
    <div className="card setup">
      <h2>Connect Firebase to start</h2>
      <p>
        This page needs your Firebase web config. Copy <code>apps/web/.env.example</code> to <code>apps/web/.env.local</code>, fill in the values from{" "}
        <em>Firebase console → Project settings → Your apps → Web app</em>, then restart <code>npm run web</code>.
      </p>
      <p className="muted">Missing: {missing.map((m) => <code key={m}>{m}</code>).reduce<ReactNode[]>((a, c, i) => (i ? [...a, " ", c] : [c]), [])}</p>
    </div>
  );
}

export function ErrorNote({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="error-note" role="alert">
      <span>{error}</span>
      {onRetry && (
        <button className="btn ghost small" onClick={onRetry}>
          <Icon name="retry" size={14} /> Retry
        </button>
      )}
    </div>
  );
}

/** Human-friendly message for errors that come back from Firebase. */
export function explain(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/permission[_ ]denied/i.test(msg)) return "Firebase said no (permission denied). Deploy the database rules: npm run deploy:rules.";
  if (/app-check|appcheck|AppCheck/i.test(msg)) return "App Check blocked the request. Register the debug token shown in the console (Firebase console → App Check → Manage debug tokens).";
  if (/admin-restricted-operation|operation-not-allowed/i.test(msg)) return "Turn on Anonymous sign-in: Firebase console → Authentication → Sign-in method → Anonymous.";
  if (/api-not-enabled|Firebase AI Logic|firebasevertexai|generativelanguage/i.test(msg)) return "Turn on Firebase AI Logic: Firebase console → AI Logic → Get started (Gemini Developer API).";
  return msg;
}
