import {
  SECURITY_CATEGORY_ORDER,
  SecurityCategorySchema,
  SecurityCheckStatusSchema,
  SeveritySchema,
} from "@problem/shared";
import { z } from "zod";

/**
 * What Claude sends to the `report_findings` tool (ADR 0004). It is a raw zod shape because the
 * SDK's `tool()` takes one; `ReportSchema` is the same shape as an object.
 */
const NO_CONTROL = /^[^\p{Cc}]*$/u;
/** Findings per review, withdrawn ones included: bounds what a prompt-injected loop can store. */
export const MAX_FINDINGS_PER_REVIEW = 200;
const NumberSchema = z.number().int().positive().describe("The finding's number, e.g. 3 for #3.");
const fields = {
  severity: SeveritySchema.describe(
    "blocker: must be fixed before merging; major: should be fixed; minor: worth fixing; nit: optional polish.",
  ),
  security: SecurityCategorySchema.describe(
    "Only for a security problem: its category. Omit for any other finding.",
  ),
  // One line: titles are echoed into Claude's next prompt (verdictNote), so no line breaks.
  title: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(NO_CONTROL, "A title is one line without control characters.")
    .describe("One line, like a commit subject."),
  file: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .regex(NO_CONTROL, "A path has no control characters.")
    .describe("Path relative to the repository root, e.g. src/app.ts. Omit for the whole change."),
  line: z.number().int().positive().describe("Line in the head version of the file."),
  problem: z.string().trim().min(1).max(10_000).describe("What is wrong and why (markdown)."),
  suggestion: z.string().trim().max(10_000).describe("The concrete change you suggest (markdown)."),
  reproduction: z
    .string()
    .trim()
    .max(10_000)
    .describe(
      "Numbered steps to reproduce the problem (in the UI, on the command line, with a request or a test), then the expected and the actual result (markdown). Give them for every finding that can be shown by running something, even when it takes setup; omit only when nothing can show it, such as a pure style nit.",
    ),
};

const NewFindingSchema = z.object({
  ...fields,
  security: fields.security.optional(),
  file: fields.file.optional(),
  line: fields.line.optional(),
  reproduction: fields.reproduction.optional(),
});

export const ReportShape = {
  add: z
    .array(NewFindingSchema)
    .max(50)
    .optional()
    .describe("New findings. Numbers are assigned for you."),
  update: z
    .array(
      z.object({
        number: NumberSchema,
        severity: fields.severity.optional(),
        security: fields.security
          .nullable()
          .optional()
          .describe("New security category, or null when it is not a security problem."),
        title: fields.title.optional(),
        file: fields.file.nullable().optional().describe("New path, or null to clear it."),
        line: fields.line.nullable().optional(),
        problem: fields.problem.optional(),
        suggestion: fields.suggestion.optional(),
        reproduction: fields.reproduction.optional(),
      }),
    )
    .max(50)
    .optional()
    .describe("Changes to existing findings; only the fields you pass change."),
  withdraw: z
    .array(z.object({ number: NumberSchema, reason: z.string().trim().min(1).max(2000) }))
    .max(50)
    .optional()
    .describe("Findings that no longer apply (for example fixed by a new commit), with why."),
  securityScan: z
    .object({
      summary: z
        .string()
        .trim()
        .min(1)
        .max(10_000)
        .describe(
          "What you scanned (files, kinds of change) and the outcome, in a few sentences (markdown).",
        ),
      checks: z
        .array(
          z.object({
            category: SecurityCategorySchema,
            status: SecurityCheckStatusSchema.describe(
              "fail: you reported security findings in this category; pass: checked, nothing found; not-applicable: the change cannot affect it.",
            ),
            note: z
              .string()
              .trim()
              .min(1)
              .max(1000)
              .describe("One or two sentences: what you looked at for this category."),
          }),
        )
        .max(SECURITY_CATEGORY_ORDER.length)
        .describe("Exactly one entry per security category."),
    })
    .optional()
    .describe(
      "The security scan of the change. Send it after every review pass, also when nothing was found; it replaces the previous scan.",
    ),
};
export const ReportSchema = z.object(ReportShape);
export type Report = z.infer<typeof ReportSchema>;

export const REPORT_TOOL_DESCRIPTION = `Save your review findings in PRoblem, where the user accepts or dismisses them.
Call it whenever your findings change: add new ones, update existing ones by number, withdraw ones that no longer apply.
The app assigns numbers (#1, #2, ...) and returns them; refer to findings by these numbers afterwards.
Report each distinct problem once; do not re-add a finding that already has a number.`;
