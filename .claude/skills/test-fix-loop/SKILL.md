---
name: test-fix-loop
description: Run a failing test selection, hand the failures to the implementer agent to fix production code, and repeat until green or the iteration limit. Use for "run these tests until they pass" or "fix the failing e2e tests".
---

# Test fix loop

Run a test selection, fix production code until it passes, and stop at a limit. **This skill never
changes test files.**

## Input

- `pattern` (required) - the test name or file pattern to run.
- `maxIterations` (optional, default 3).

## Steps

1. **Run** the selection once with a machine-readable reporter:

   ```bash
   # Vitest suites:
   pnpm --filter @problem/desktop exec vitest run <pattern> --reporter=json > "$TMPDIR/test-results.json"
   # End-to-end (builds first):
   pnpm --filter @problem/desktop exec electron-vite build && pnpm --filter @problem/desktop exec playwright test <pattern> --reporter=json > "$TMPDIR/test-results.json"
   ```

   If the run failed before any test ran (the app didn't start, the config is broken), show the raw
   output and stop. That isn't something the loop can fix.
2. **Parse** the results. If nothing failed, say so and stop. Otherwise collect, per failure: the test
   name, file, error message, error location and any screenshot path.
3. **Fix**: start the `implementer` agent with the failures and this instruction: "Fix production code
   only. Do not change test files. Report each file you changed and why."
4. **Repeat** from step 1 with the same pattern. Never widen the pattern between rounds.
5. **Stop** when green, or after `maxIterations`. At the limit, list what still fails and say it needs a
   human look. Don't retry automatically.

## Rules

- If the implementer changed a test file, revert that change and run the round again with an explicit
  "don't touch <file>".
- No git operations. Committing is the human's call.
- When green, report the rounds it took and every file changed, and suggest running `/review`.
