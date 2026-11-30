import type { AskStatus, Kind, Relative, Topic } from "./core";

export interface Settings {
  relayNumber: string;
  relatives: Relative[];
  textsPerHour: number;
  region: string;
  relativeWaitSeconds: number;
  prefer: "local" | "online";
  /** Ticked: short answers (aim 1 text, max 2). Unticked: up to 5. */
  limitTexts: boolean;
  /** Shared with friends you add. */
  myName: string;
}

export const DEFAULT_SETTINGS: Settings = {
  // The tower script's default relay number (apps/tower/.env RELAY_NUMBER).
  relayNumber: "+15550100",
  relatives: [],
  textsPerHour: 10,
  region: "",
  relativeWaitSeconds: 90,
  prefer: "local",
  limitTexts: true,
  myName: "",
};

export interface Turn {
  cid: string;
  question: string;
  topic?: Topic;
  kind: Kind;
  status: AskStatus | null;
  at: number;
}

export interface LogEntry {
  id: string;
  dir: "out" | "in";
  number: string;
  body: string;
  at: number;
}
