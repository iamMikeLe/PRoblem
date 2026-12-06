import { z } from "zod";
import { UpdateCheckSchema } from "../changes.ts";
import {
  ApprovalDecisionSchema,
  ClaudeCatalogSchema,
  PendingApprovalSchema,
  StoredEntrySchema,
} from "../conversation.ts";
import { ReviewSchema } from "../domain.ts";
import { ProjectIdSchema, ReviewIdSchema } from "./ids.ts";
import { ReviewPromptSchema } from "./projects.ts";

export const REVIEW_SOURCE_MAX = 2048;

export const CreateReviewRequestSchema = z.strictObject({
  projectId: ProjectIdSchema,
  /** A branch name, or a GitHub pull request URL. */
  source: z
    .string()
    .trim()
    .min(1, "Enter a branch name or a pull request URL.")
    .max(REVIEW_SOURCE_MAX),
  /** Base branch; omitted = the PR's base, or the remote's default branch. */
  base: z.string().trim().min(1).max(REVIEW_SOURCE_MAX).optional(),
  /** `true`: a separate worktree. `false`: check out in the project folder (in-place). */
  isolated: z.boolean(),
  prompt: ReviewPromptSchema,
});
export type CreateReviewRequest = z.infer<typeof CreateReviewRequestSchema>;

export const CloseReviewResultSchema = z.object({
  /** What happened to the project checkout of an in-place review, for the user. */
  note: z.string().nullable(),
});
export type CloseReviewResult = z.infer<typeof CloseReviewResultSchema>;

export const MESSAGE_MAX = 20_000;

export const SendMessageRequestSchema = z.strictObject({
  id: ReviewIdSchema,
  text: z
    .string()
    .trim()
    .min(1, "Write a message first.")
    .max(MESSAGE_MAX, `A message is limited to ${MESSAGE_MAX} characters.`),
  /** Model for this and later turns; `null` = Claude Code's default. */
  model: z.string().trim().min(1).max(200).nullable(),
});
export type SendMessageRequest = z.infer<typeof SendMessageRequestSchema>;

export const APPROVAL_MESSAGE_MAX = 2000;

export const DecideApprovalRequestSchema = z.strictObject({
  reviewId: ReviewIdSchema,
  id: z.string().min(1),
  decision: ApprovalDecisionSchema,
  /** Optional reason sent to Claude with a denial. */
  message: z.string().trim().max(APPROVAL_MESSAGE_MAX).optional(),
});
export type DecideApprovalRequest = z.infer<typeof DecideApprovalRequestSchema>;

export const reviewsContract = {
  /** Open reviews of all projects, newest first. */
  "reviews:list": { input: z.undefined(), output: z.array(ReviewSchema) },
  "reviews:create": { input: CreateReviewRequestSchema, output: ReviewSchema },
  "reviews:close": {
    input: z.strictObject({ id: ReviewIdSchema }),
    output: CloseReviewResultSchema,
  },
  /** The stored conversation of a review, oldest first. */
  "reviews:events": {
    input: z.strictObject({ id: ReviewIdSchema }),
    output: z.array(StoredEntrySchema),
  },
  /** Queues a turn; progress arrives as events. Fails with `review_busy` while a turn runs. */
  "reviews:send": { input: SendMessageRequestSchema, output: z.null() },
  /** Stops the running or queued turn of a review (no-op when idle). */
  "reviews:stop": { input: z.strictObject({ id: ReviewIdSchema }), output: z.null() },
  /** Turns fix mode on or off; applies from the next tool call. */
  "reviews:setFixMode": {
    input: z.strictObject({ id: ReviewIdSchema, fixMode: z.boolean() }),
    output: ReviewSchema,
  },
  /** Fetches the review's branch or pull request and compares its head with the review's. */
  "reviews:checkUpdate": {
    input: z.strictObject({ id: ReviewIdSchema }),
    output: UpdateCheckSchema,
  },
  /**
   * Moves the review to the latest head (fails with `review_busy` while Claude works, and with
   * `local_changes` when the review's folder has uncommitted edits). Claude is told on the next
   * message.
   */
  "reviews:refresh": { input: z.strictObject({ id: ReviewIdSchema }), output: ReviewSchema },
  /** Tool calls of all reviews that wait for the user. */
  "approvals:list": { input: z.undefined(), output: z.array(PendingApprovalSchema) },
  /** Answers an approval card. Fails with `approval_not_found` once it was answered or expired. */
  "approvals:decide": { input: DecideApprovalRequestSchema, output: z.null() },
  /** Models and slash commands for the composer (known after the first turn of any review). */
  "claude:catalog": { input: z.undefined(), output: ClaudeCatalogSchema },
} as const;
