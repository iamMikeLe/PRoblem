export type ReviewTab = "conversation" | "findings" | "security" | "changes" | "comments";
/** In shortcut order (1, 2, ...); Security came last, so the older shortcuts keep their keys. */
export const TABS: readonly ReviewTab[] = [
  "conversation",
  "findings",
  "changes",
  "comments",
  "security",
];
export const isReviewTab = (value: unknown): value is ReviewTab =>
  typeof value === "string" && (TABS as readonly string[]).includes(value);
