import { z } from "zod";
import { ChangeFiltersSchema } from "../changes.ts";
import { ProjectSchema } from "../domain.ts";
import { ProjectIdSchema } from "./ids.ts";

export const PROJECT_NAME_MAX = 120;
export const REVIEW_PROMPT_MAX = 20_000;
export const PROJECT_PATH_MAX = 4096;

export const ProjectNameSchema = z.string().trim().min(1).max(PROJECT_NAME_MAX);
export const ReviewPromptSchema = z
  .string()
  .trim()
  .min(1, "The prompt cannot be empty.")
  .max(REVIEW_PROMPT_MAX, `The prompt is limited to ${REVIEW_PROMPT_MAX} characters.`);

export const CreateProjectRequestSchema = z.strictObject({
  /** Absolute path (a leading `~` is expanded) to a folder inside a git work tree. */
  path: z.string().trim().min(1).max(PROJECT_PATH_MAX),
  name: ProjectNameSchema.optional(),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

export const UpdateProjectRequestSchema = z
  .strictObject({
    name: ProjectNameSchema.optional(),
    reviewPrompt: ReviewPromptSchema.optional(),
    changeFilters: ChangeFiltersSchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.reviewPrompt !== undefined ||
      value.changeFilters !== undefined,
    { message: "Nothing to update" },
  );
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequestSchema>;

/** The git dirs of a project folder (real paths). */
const GitDirsSchema = z.strictObject({ gitDir: z.string(), commonDir: z.string() });

/** What "Trust this project's git again" would record, read-only. */
export const TrustPreviewSchema = z.strictObject({
  /** What PRoblem recorded when the project was added or last trusted; `null` if nothing yet. */
  recorded: GitDirsSchema.nullable(),
  /** What the folder leads to now; `null` when it cannot be trusted (see `problem`). */
  found: GitDirsSchema.nullable(),
  /** Why trusting is not possible right now (a review runs there, the folder looks wrong). */
  problem: z.string().nullable(),
  /** Why PRoblem paused git in the project, and when; `null` when it is not paused. */
  pause: z
    .strictObject({ reason: z.string().max(2000).nullable(), at: z.string().nullable() })
    .nullable(),
});
export type TrustPreview = z.infer<typeof TrustPreviewSchema>;

export const projectsContract = {
  "projects:list": { input: z.undefined(), output: z.array(ProjectSchema) },
  "projects:create": { input: CreateProjectRequestSchema, output: ProjectSchema },
  "projects:update": {
    input: z.strictObject({ id: ProjectIdSchema, patch: UpdateProjectRequestSchema }),
    output: ProjectSchema,
  },
  "projects:remove": { input: z.strictObject({ id: ProjectIdSchema }), output: z.null() },
  /** Local and remote branch names of a project, for autocomplete. */
  "projects:branches": {
    input: z.strictObject({ id: ProjectIdSchema }),
    output: z.array(z.string()),
  },
  /**
   * The user checked the folder's `.git` and trusts it again: re-reads the git dirs, then the main
   * process asks for a native confirmation (the renderer cannot answer it), and only on "trust"
   * records them and lifts the quarantine. Cancelling fails with `trust_cancelled`; the pause stays.
   * Refused while an in-place review is open or another confirmation is pending.
   */
  "projects:trustGit": {
    input: z.strictObject({ projectId: ProjectIdSchema }),
    output: ProjectSchema,
  },
  /** The git dirs "Trust this project's git again" would record, and the ones recorded now. */
  "projects:trustPreview": {
    input: z.strictObject({ projectId: ProjectIdSchema }),
    output: TrustPreviewSchema,
  },
  /** Opens the native folder picker; `null` when the user cancels. */
  "dialog:pickFolder": { input: z.undefined(), output: z.string().nullable() },
} as const;
