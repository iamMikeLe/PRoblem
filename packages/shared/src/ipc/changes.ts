import { z } from "zod";
import { ChangeSetSchema, FileDiffSchema } from "../changes.ts";
import { ReviewIdSchema } from "./ids.ts";
import { PROJECT_PATH_MAX } from "./projects.ts";

export const changesContract = {
  /** Files the review changes, compared with its merge base. */
  "changes:files": { input: z.strictObject({ id: ReviewIdSchema }), output: ChangeSetSchema },
  /** The diff of one changed file (`path` must be one of `changes:files`). */
  "changes:file": {
    input: z.strictObject({ id: ReviewIdSchema, path: z.string().min(1).max(PROJECT_PATH_MAX) }),
    output: FileDiffSchema,
  },
} as const;
