import { z } from "zod";
import { FindingCountsSchema, FindingSchema, VerdictSchema } from "../domain.ts";
import { SearchRequestSchema, SearchResultsSchema } from "../search.ts";
import { SecurityScanSchema } from "../security.ts";
import { ReviewIdSchema } from "./ids.ts";

export const SetVerdictRequestSchema = z.strictObject({
  id: ReviewIdSchema,
  number: z.number().int().positive(),
  verdict: VerdictSchema,
});
export type SetVerdictRequest = z.infer<typeof SetVerdictRequestSchema>;

export const findingsContract = {
  /** Findings of a review, by number (withdrawn ones included). */
  "findings:list": {
    input: z.strictObject({ id: ReviewIdSchema }),
    output: z.array(FindingSchema),
  },
  /** Open findings and blockers of every open review, by review id (for the list pane). */
  "findings:counts": {
    input: z.undefined(),
    output: z.record(z.string(), FindingCountsSchema),
  },
  /** The user accepts, dismisses or reopens a finding. */
  "findings:setVerdict": { input: SetVerdictRequestSchema, output: FindingSchema },
  /** The latest security scan of a review; `null` until Claude has reported one. */
  "security:scan": {
    input: z.strictObject({ id: ReviewIdSchema }),
    output: SecurityScanSchema.nullable(),
  },
  /** Reviews, findings and changed files of open reviews that contain every word. */
  "search:query": { input: SearchRequestSchema, output: SearchResultsSchema },
} as const;
