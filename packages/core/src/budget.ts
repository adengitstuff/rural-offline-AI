// Spending limits: texts (they cost money or come out of a bundle) and online
// answers (they cost the person or the service money). Counted per hour or
// per day in the device's own clock.

import { dayKey } from "./routing";

export type Period = "hour" | "day";

export interface BudgetState {
  /** The hour ("2026-11-29T20") or day ("2026-11-29") this count belongs to. */
  date: string;
  used: number;
}

export function periodKey(now: number, period: Period = "day"): string {
  if (period === "day") return dayKey(now);
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`;
}

export function freshBudget(now: number, period: Period = "day"): BudgetState {
  return { date: periodKey(now, period), used: 0 };
}

export function currentBudget(state: BudgetState | undefined, now: number, period: Period = "day"): BudgetState {
  return state && state.date === periodKey(now, period) ? state : freshBudget(now, period);
}

export function remainingTexts(state: BudgetState | undefined, limit: number, now: number, period: Period = "day"): number {
  return Math.max(0, limit - currentBudget(state, now, period).used);
}

export function canSpend(state: BudgetState | undefined, limit: number, n: number, now: number, period: Period = "day"): boolean {
  return remainingTexts(state, limit, now, period) >= n;
}

export function spend(state: BudgetState | undefined, n: number, now: number, period: Period = "day"): BudgetState {
  const cur = currentBudget(state, now, period);
  return { date: cur.date, used: cur.used + n };
}

/** Minutes until the current hour's limit resets. */
export function minutesToNextHour(now: number): number {
  const d = new Date(now);
  return 60 - d.getMinutes();
}
