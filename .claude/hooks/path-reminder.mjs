#!/usr/bin/env node
// PostToolUse hook on Write|Edit: after Claude edits a file under a boundary folder, it adds that
// folder's rule to Claude's context. It never blocks.
//
// Claude Code doesn't show Claude the stderr of a hook that exits 0, so the reminder is returned as
// JSON in hookSpecificOutput.additionalContext, which Claude does see.

const REMINDERS = [
  {
    path: "packages/shared/src/ipc.ts",
    rule: "Contract first: IPC_CHANNELS and ipcContract here, then the handler, then the api method and React Query hook (ipc-contract skill).",
  },
  {
    path: "apps/desktop/src/main/db/migrations.ts",
    rule: "Migrations are append-only: never edit a committed migration; add a new one at the end.",
  },
  {
    path: "apps/desktop/src/preload/",
    rule: "Keep the preload tiny: expose only invoke and onEvent, never ipcRenderer or Node APIs.",
  },
];

let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let filePath = "";
  try {
    filePath = JSON.parse(input).tool_input?.file_path ?? "";
  } catch {
    process.exit(0);
  }
  const rules = REMINDERS.filter(({ path }) => filePath.includes(path)).map(({ rule }) => rule);
  if (rules.length === 0) process.exit(0);
  const output = {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: `Reminder for ${filePath}: ${rules.join(" ")}`,
    },
  };
  process.stdout.write(JSON.stringify(output));
});
