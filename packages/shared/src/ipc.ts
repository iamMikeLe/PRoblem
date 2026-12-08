import type { z } from "zod";
import type { IpcChannel } from "./channels.ts";
import type { AppEvent } from "./events.ts";
import { appContract } from "./ipc/app.ts";
import { changesContract } from "./ipc/changes.ts";
import type { IpcResult } from "./ipc/errors.ts";
import { findingsContract } from "./ipc/findings.ts";
import { githubContract } from "./ipc/github.ts";
import { projectsContract } from "./ipc/projects.ts";
import { reviewsContract } from "./ipc/reviews.ts";
import { updatesContract } from "./ipc/updates.ts";

/**
 * The contract between the renderer and the Electron main process (ADR 0008).
 * Every channel declares a zod schema for its input and its output. Main validates every input,
 * the renderer validates every output, and both sides get their types from the same schemas.
 * The schemas and channels live per feature in `ipc/`; this file is their single entry point and
 * re-exports each public name explicitly (the `*Contract` fragments stay internal).
 */
export { type OpenInEditorRequest, OpenInEditorRequestSchema } from "./ipc/app.ts";
export {
  type AppError,
  type AppErrorCode,
  AppErrorCodeSchema,
  AppErrorSchema,
  type IpcResult,
} from "./ipc/errors.ts";
export { type SetVerdictRequest, SetVerdictRequestSchema } from "./ipc/findings.ts";
export {
  type CreateProjectRequest,
  CreateProjectRequestSchema,
  PROJECT_NAME_MAX,
  PROJECT_PATH_MAX,
  ProjectNameSchema,
  REVIEW_PROMPT_MAX,
  ReviewPromptSchema,
  type TrustPreview,
  TrustPreviewSchema,
  type UpdateProjectRequest,
  UpdateProjectRequestSchema,
} from "./ipc/projects.ts";
export {
  APPROVAL_MESSAGE_MAX,
  type CloseReviewResult,
  CloseReviewResultSchema,
  type CreateReviewRequest,
  CreateReviewRequestSchema,
  type DecideApprovalRequest,
  DecideApprovalRequestSchema,
  MESSAGE_MAX,
  REVIEW_SOURCE_MAX,
  type SendMessageRequest,
  SendMessageRequestSchema,
} from "./ipc/reviews.ts";

export const ipcContract = {
  ...projectsContract,
  ...reviewsContract,
  ...changesContract,
  ...githubContract,
  ...findingsContract,
  ...appContract,
  ...updatesContract,
} as const satisfies Record<IpcChannel, { input: z.ZodType; output: z.ZodType }>;
// Fails to compile if the contract has a channel that `IPC_CHANNELS` (the preload allowlist) lacks.
type ContractChannel = keyof typeof ipcContract;
const _sameChannels: [ContractChannel] extends [IpcChannel] ? true : never = true;
void _sameChannels;

/** What the renderer passes (before parsing, e.g. untrimmed strings). */
export type IpcInput<C extends IpcChannel> = z.input<(typeof ipcContract)[C]["input"]>;
/** What main's handler receives (after parsing). */
export type IpcParsedInput<C extends IpcChannel> = z.output<(typeof ipcContract)[C]["input"]>;
export type IpcOutput<C extends IpcChannel> = z.output<(typeof ipcContract)[C]["output"]>;

/**
 * The same contract, typed per channel. Indexing a mapped type with a generic channel keeps the
 * link between channel and schema, so generic code (`dispatch<C>`, `call<C>`) needs no casts.
 */
export type IpcSchemas = {
  [C in IpcChannel]: {
    input: z.ZodType<IpcParsedInput<C>, IpcInput<C>>;
    output: z.ZodType<IpcOutput<C>>;
  };
};
export const ipcSchemas: IpcSchemas = ipcContract;

/** The API the preload script exposes as `window.problem`. */
export interface ProblemBridge {
  invoke<C extends IpcChannel>(channel: C, input: IpcInput<C>): Promise<IpcResult<IpcOutput<C>>>;
  /** Subscribes to main-process events; returns the unsubscribe function. */
  onEvent(listener: (event: AppEvent) => void): () => void;
  /** `process.platform` of the main process, e.g. `darwin` (for the window chrome). */
  platform: string;
}
