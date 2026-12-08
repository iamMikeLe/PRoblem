---
name: review-rules
description: The project's code review rules. Checks a diff rule by rule and ends with REVIEW_RESULT CLEAN or ISSUES_FOUND. Used by the task-reviewer agent; also use when asked to "review my changes".
---

# Review rules

Check every rule against the changed code only. Report real violations in the diff, with file and
line. No general advice.

## Architecture

- **`arch.contract-first`** - A new or changed IPC channel is in `IPC_CHANNELS` and `ipcContract`
  (`packages/shared/src/ipc.ts`), then the handler, then the `api` method and React Query hook. Main
  and renderer import the shared zod schemas; nothing redefines a type for the same data.
- **`arch.electron-imports`** - Only `index.ts`, `window.ts` and `ipc/register.ts` in
  `apps/desktop/src/main` import `electron`. Services are Electron-free and take their dependencies as
  arguments.
- **`arch.dispatcher`** - Every IPC handler is reached only through the dispatcher (input validated,
  sender checked).
- **`arch.validate-input`** - External data (IPC input, events, SDK messages, `git`/`gh` output) is
  validated with zod before use. Casting it into shape is a violation.
- **`arch.app-failure`** - Expected failures throw `AppFailure(code, message)` with a code from
  `AppErrorCodeSchema`.
- **`arch.exec-args`** - Child processes use `execFile`/`spawn` with an argument array, never a shell
  string.
- **`arch.migrations`** - Migrations are append-only: no committed migration is edited, a new one is
  added at the end. Multi-statement writes use a transaction.
- **`arch.sandbox`** - The renderer stays sandboxed (`contextIsolation`, `sandbox`, no
  `nodeIntegration`, strict CSP). The preload exposes only `invoke` and `onEvent`, never `ipcRenderer`
  or Node APIs; no `webPreferences` are weakened.
- **`arch.read-only-claude`** - Claude is read-only by default when reviewing; only the app's
  permission gate may allow more.
- **`arch.no-unclicked-posts`** - Nothing is written to GitHub or Bitbucket without an explicit user
  click for that review.
- **`arch.erasable-ts`** - Only erasable TypeScript (no enums, namespaces, parameter properties);
  relative imports end in `.ts`.
- **`ui.tokens`** - UI uses Fluent UI v9 components and `tokens` only; no hard-coded colors.

## Code quality

- **`code.no-suppressions`** - No new type-checker or linter suppression without a one-line reason.
- **`code.file-size`** - No changed source file is over 300 lines (test files are exempt) unless its first line has a
  `large-file: <reason>` comment and the PR repeats the reason. A reason that doesn't hold up (the file
  has separable responsibilities) is a violation.
- **`code.full-names`** - New names are spelled out. Common terms (`id`, `url`) and short-lived
  locals (`e`, `i`) are fine.
- **`code.no-dumping-ground`** - No new `utils` / `helpers` file unless it groups related helpers used
  in two or more places.
- **`code.no-dead-code`** - No commented-out code, unused exports or leftover debug logging.
- **`code.scope`** - Nothing beyond the issue: no extra features, options or unrelated refactors.

## Tests

- **`test.new-code-tested`** - New source files with logic have a test in the mirrored `test/` folder
  covering the main path and one edge or failure case. Barrel files and type-only files are exempt.
- **`test.behaviour`** - Tests go through the public interface, not implementation details.
- **`test.existing-not-broken`** - The change doesn't quietly invalidate existing tests (a removed test
  id, a renamed label an assertion checks, a schema a fixture no longer fits).
- **`test.not-weakened`** - No test is deleted, skipped or loosened to make it pass.

## TypeScript

- **`ts.no-any`** - No `any`. Use `unknown`, a generic or a real type.
- **`ts.no-casts`** - No `as` casts. `as unknown as X` in production code is always a violation.
  Allowed: `as const`; a narrowing the compiler can't follow, with a one-line comment; a partial mock
  cast in a test file. `@ts-ignore` and `@ts-expect-error` need a one-line reason.
- **`ts.no-non-null`** - No non-null assertions (`!`).
- **`ts.unchecked-index`** - With `noUncheckedIndexedAccess`, an indexed read is used only after a
  guard.
- **`ts.named-exports`** - No default exports, except config files.

## React

- **`react.no-needless-memo`** - No `useMemo` / `useCallback` around cheap values.
- **`react.presentational`** - Presentational components don't call the IPC client directly; data comes
  through the feature's React Query hooks or store.
- **`react.review-state`** - State that must survive switching reviews isn't kept in component-local
  state.
- **`react.test-queries`** - Component tests query by role, label or text, not by class names or
  test ids when a role would do.

## Accessibility

- **`a11y.names`** - Icon-only buttons have accessible names; inputs are labelled.
- **`a11y.keyboard`** - Everything clickable works with the keyboard, with a visible focus state.

## Output

One line per rule, in the order above:

- `[PASS] rule-id`
- `[FAIL] rule-id - path/to/file:42 what is wrong and what to do instead`
- `[SKIP] rule-id - reason` (only when the diff has no code this rule applies to)

Every rule gets a line. Then exactly one final line:

- `REVIEW_RESULT: CLEAN` when there is no `[FAIL]`
- `REVIEW_RESULT: ISSUES_FOUND` otherwise
