import { z } from "zod";
import { UpdateInfoSchema, UpdateStateSchema } from "../updates.ts";

export const updatesContract = {
  /** The running version and the state of the self-update. */
  "updates:get": { input: z.undefined(), output: UpdateInfoSchema },
  /** Looks for a newer version now; answers with the state after the check. */
  "updates:check": { input: z.undefined(), output: UpdateStateSchema },
  /** Quits and installs the downloaded update. Fails when none is downloaded. */
  "updates:install": { input: z.undefined(), output: z.null() },
} as const;
