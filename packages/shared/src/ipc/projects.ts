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
  /** Opens the native folder picker; `null` when the user cancels. */
  "dialog:pickFolder": { input: z.undefined(), output: z.string().nullable() },
} as const;
