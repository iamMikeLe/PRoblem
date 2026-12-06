import { z } from "zod";
import {
  PostPreviewSchema,
  PostReviewRequestSchema,
  PostReviewResultSchema,
  PrConversationSchema,
} from "../github.ts";
import { ReviewIdSchema } from "./ids.ts";

export const githubContract = {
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
