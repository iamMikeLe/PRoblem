import { z } from "zod";
import { ChangeSetSchema, FileDiffSchema } from "../changes.ts";
import {
  PostPreviewSchema,
  PostReviewRequestSchema,
  PostReviewResultSchema,
  PrConversationSchema,
} from "../github.ts";
import { ReviewIdSchema } from "./ids.ts";
import { PROJECT_PATH_MAX } from "./projects.ts";

export const githubContract = {
  /** Files the review changes, compared with its merge base. */
  "changes:files": { input: z.strictObject({ id: ReviewIdSchema }), output: ChangeSetSchema },
  /** The diff of one changed file (`path` must be one of `changes:files`). */
  "changes:file": {
    input: z.strictObject({ id: ReviewIdSchema, path: z.string().min(1).max(PROJECT_PATH_MAX) }),
    output: FileDiffSchema,
  },
  /** The pull request's existing discussion (fetched from GitHub with `gh`). */
  "github:conversation": {
    input: z.strictObject({ id: ReviewIdSchema }),
    output: PrConversationSchema,
  },
  /** What posting would send: each finding's exact text and whether it goes on a line. */
  "github:preview": { input: z.strictObject({ id: ReviewIdSchema }), output: PostPreviewSchema },
  /** Posts a GitHub review. Only ever called from the preview dialog's button. */
  "github:post": { input: PostReviewRequestSchema, output: PostReviewResultSchema },
  /** Opens a github.com link in the browser (anything else is refused). */
  "github:open": { input: z.strictObject({ url: z.string().max(2048) }), output: z.null() },
} as const;
