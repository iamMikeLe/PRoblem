import type { ReactNode } from "react";

/** Where to take the user in a review: from search, or from an Activity row (`tab`). */
export type SearchTarget =
  | { kind: "review"; reviewId: string }
  | { kind: "finding"; reviewId: string; number: number }
  | { kind: "file"; reviewId: string; path: string }
  | { kind: "tab"; reviewId: string; tab: "conversation" | "changes" | "comments" };

export interface Option {
  key: string;
  group: "Reviews" | "Findings" | "Files";
  target: SearchTarget;
  /** What a screen reader announces for the option. */
  label: string;
  render: (terms: readonly string[]) => ReactNode;
}
