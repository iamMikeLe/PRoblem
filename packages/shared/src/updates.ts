import { z } from "zod";

/** Where the app's self-update stands. `downloaded` is the only state that can be installed; `installing` follows the click. */
export const UpdateStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle") }),
  z.object({ status: z.literal("checking") }),
  z.object({ status: z.literal("available"), version: z.string() }),
  z.object({ status: z.literal("downloaded"), version: z.string() }),
  /** The restart was asked for; the app quits soon. Nothing else may start meanwhile. */
  z.object({
    status: z.literal("installing"),
    version: z.string(),
    /** The app has not quit after a minute; new turns stay refused. */
    slow: z.boolean().optional(),
  }),
  z.object({ status: z.literal("error"), message: z.string() }),
]);
export type UpdateState = z.infer<typeof UpdateStateSchema>;

export const UpdateInfoSchema = z.object({
  /** The running version. */
  version: z.string(),
  /** False in development builds and end-to-end tests: they never look for updates. */
  enabled: z.boolean(),
  state: UpdateStateSchema,
});
export type UpdateInfo = z.infer<typeof UpdateInfoSchema>;
