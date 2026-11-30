// What people can ask about, and where helpers can say they serve.

export const TOPICS = ["Agriculture", "Medicine", "Education", "Trading"] as const;
export type Topic = (typeof TOPICS)[number];

/** Two-letter codes keep text messages short. */
export const TOPIC_CODE: Record<Topic, string> = {
  Agriculture: "ag",
  Medicine: "md",
  Education: "ed",
  Trading: "tr",
};

export const TOPIC_FROM_CODE: Record<string, Topic> = Object.fromEntries(
  Object.entries(TOPIC_CODE).map(([t, c]) => [c, t as Topic]),
);

export const TOPIC_HINT: Record<Topic, string> = {
  Agriculture: "Crops, animals, soil, weather",
  Medicine: "Health, first aid, danger signs",
  Education: "Lessons, homework, exams",
  Trading: "Prices, selling, money",
};
