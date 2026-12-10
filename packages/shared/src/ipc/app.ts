import { z } from "zod";
import { ActivityItemSchema, MarkActivityReadRequestSchema } from "../activity.ts";
import { AppSettingsSchema, UpdateSettingsRequestSchema } from "../settings.ts";
import { ReviewIdSchema } from "./ids.ts";
import { PROJECT_PATH_MAX } from "./projects.ts";

export const OpenInEditorRequestSchema = z.strictObject({
  /** The review whose folder the file is in. */
  id: ReviewIdSchema,
  /** Relative to the review's folder. */
  file: z.string().min(1).max(PROJECT_PATH_MAX),
  line: z.number().int().positive().nullable(),
});
export type OpenInEditorRequest = z.infer<typeof OpenInEditorRequestSchema>;

export const appContract = {
  /** A crash in the window (error boundary, uncaught error), written to the app's log. */
  "app:reportError": {
    input: z.strictObject({
      message: z.string().max(2_000),
      stack: z.string().max(20_000).nullable(),
      componentStack: z.string().max(20_000).nullable(),
    }),
    output: z.null(),
  },
  "settings:get": { input: z.undefined(), output: AppSettingsSchema },
  "settings:update": { input: UpdateSettingsRequestSchema, output: AppSettingsSchema },
  /** Opens a file of a review in the user's editor (the command from the settings). */
  "editor:open": { input: OpenInEditorRequestSchema, output: z.null() },
  /** The Activity feed of open reviews, newest first. */
  "activity:list": { input: z.undefined(), output: z.array(ActivityItemSchema) },
  /** Marks Activity rows as read. */
  "activity:markRead": { input: MarkActivityReadRequestSchema, output: z.null() },
} as const;
