# PRoblem

Electron desktop app for running many Claude Code reviews of branches and pull requests at once,
across several repositories. Teams-style dark UI. Single user, local machine.

Read `docs/ARCHITECTURE.md` for the design and `docs/ROADMAP.md` for what is built and what is next.

## Commands

```sh
pnpm install          # once (downloads the Electron binary)
pnpm dev              # Electron window with hot reload (electron-vite)
pnpm verify           # lint + typecheck + test + build (run before saying "done")
pnpm test             # all Vitest suites (main: node, renderer: jsdom)
pnpm --filter @problem/desktop exec vitest run test/main/ipc/dispatcher.test.ts   # one file
pnpm package          # build a distributable with electron-builder (apps/desktop/dist)
pnpm format           # Biome format + safe fixes
```

## Layout

- `packages/shared`: zod schemas = the contract: domain, IPC channels (`ipc.ts`), events.
  `channels.ts` is zod-free so the preload can import it.
- `apps/desktop/src/main`: Electron main process. `ipc/` (dispatcher, handlers, sender trust,
  registration), `projects/` (`service.ts` + `repository.ts`), `db/` (`node:sqlite` + migrations),
  `git/`. Only `index.ts`, `window.ts` and `ipc/register.ts` may import `electron`.
- `apps/desktop/src/preload`: the `window.problem` bridge (`invoke`, `onEvent`). Keep it tiny.
- `apps/desktop/src/renderer/src`: React 19 + Fluent UI v9 (`teamsDarkTheme`). `app/` = shell,
  `features/<feature>/` = UI, queries and store, `lib/api.ts` = typed IPC client.
- Tests: `apps/desktop/test/main` mirrors `src/main`, `apps/desktop/test/renderer` mirrors the UI.

## Conventions

- Contract first: add the channel to `IPC_CHANNELS` and `ipcContract`, then the handler, then the
  `api` method and React Query hook (see the `ipc-contract` skill).
- Services are Electron-free and take their dependencies as arguments, so they test in plain Node.
- Expected failures throw `AppFailure(code, message)` with a code from `AppErrorCodeSchema`.
- Strict TypeScript: no `any`, no non-null `!`, no unchecked `as` at boundaries. Validate external
  data (IPC input, events, SDK messages, `git`/`gh` output) with zod.
- UI: Fluent components and `tokens` only, no hard-coded colors (see the `fluent-teams-ui` skill).
- Child processes: `execFile`/`spawn` with an argument array, never a shell string.
- Migrations are append-only. Never edit one that has been committed.
- New behavior ships with its test. Conventional Commits: `feat(desktop): ...`, `fix(shared): ...`.

## Hard rules

- Renderer stays sandboxed: `contextIsolation`, `sandbox`, no `nodeIntegration`, strict CSP.
  Never expose `ipcRenderer` or Node APIs through the preload.
- Every IPC handler is reached only through the dispatcher (input validated, sender checked).
- Claude is read-only by default when reviewing; only the app's permission gate may allow more.
- Nothing is written to GitHub/Bitbucket without an explicit user click for that review.

## Workflow

Use the `ship-feature` skill for any roadmap item (`/phase <n>` starts a phase). Plans come from
the `architect` agent; reviews from `code-reviewer`, `security-auditor`, `ui-reviewer` (`/review`).
Record real trade-offs as ADRs (`/adr <title>`). Done means `pnpm verify` passes, the feature was
seen working in the Electron window, and the roadmap item is ticked.

Which flow to use:

- **A roadmap phase, worked here:** `/phase <n>` with `ship-feature`, as above.
- **One GitHub issue:** `/work-on <issue>` creates a worktree from `develop`, gets a plan from the
  `architect` agent when the change is structural, builds with the `implementer`, reviews with the
  `task-reviewer` and `review-rules` (at most 3 rounds), and stops for my reply before the plan and
  before any commit, push or PR.
- **A phase delivered in parallel:** `/backlog docs/ROADMAP.md Phase <n>` turns the items into issues,
  `/plan-waves` groups them into conflict-free waves, and `/deliver` runs one `wave-implementer` per
  issue, reviewed by the `wave-reviewer` (plus `security-auditor` and `ui-reviewer` where the paths
  call for them), at most 2 rounds. Wave-implementers commit, push their own task branch and open
  draft PRs without asking; comments on issues and PRs follow `/deliver`.

Rules for every flow:

- One task, one branch in its own worktree, one PR against `develop`. Merging is always mine.
- Read the closest existing example of what you're adding before writing it, and match its shape.
- Ask about blocking questions instead of guessing. Only an explicit approval starts the work.
- Report real results. Never say a check passed unless you ran it and saw it pass.
- In parallel work, implementers don't tick `docs/ROADMAP.md` or pick ADR numbers: the coordinator
  ticks the roadmap after a wave is merged, and ADR numbers come from the wave plan.
- Running the app: `pnpm dev` keeps its data in `PROBLEM_HOME`, default `~/.problem` (my real
  database and worktrees). Agents start it only with `PROBLEM_HOME` set to a new temporary folder,
  only when their task needs it, and stop every process they started before reporting. Never stop a
  process you didn't start.

## Branches and commits

- Never commit or push to `main` or `develop`. All work goes through PRs against `develop`; `develop`
  is merged into `main` for a release.
- Branch, commit and PR title formats: `.claude/templates/git/` (Conventional Commits with a scope,
  squash-merged; issues are linked with `Closes #<number>` in the PR body).
- Never force-push, never skip hooks, never amend a pushed commit.

## Tests

- Tests mirror `src/`: `apps/desktop/test/main` for the main process, `apps/desktop/test/renderer` for
  the UI, `packages/shared/test` for schemas and pure functions. Files are named `<name>.test.ts(x)`.
- New logic gets a test for the main path and at least one edge or failure case, through the public
  interface.
- Layers:
  - unit: schemas and pure functions;
  - service: main-process services in plain Node, against an in-memory SQLite database
    (`openDatabase(":memory:")`) and temporary git repositories (`gitFixture.ts`), never real data;
  - renderer: components with Testing Library in jsdom via `renderApp()`, with the fake main process
    from `stubBridge()`;
  - end-to-end: Playwright's Electron support with a fake Claude (`pnpm e2e`), a small smoke suite
    extended as its own task, not in every PR.
- jsdom doesn't apply CSS, so purely visual states (hover, focus styling, theme colours) are checked by
  eye in the running app, not asserted in component tests.
- No snapshots, no tests of internal calls, no coverage targets. Never weaken, skip or delete a test
  to make it pass.

## Size

- The smallest change that fully solves the issue. No refactors outside it; list them as follow-ups.
- Aim for files around 100-150 lines. No source file over 300 lines: split it by responsibility. If
  there's a good reason to keep it whole, put a `// large-file: <reason>` comment on its first line
  and repeat the reason in the PR. A hook blocks commits and PRs that change a file over the limit
  without one. Test files (`*.test.ts(x)` and everything under `test/` or `e2e/`) are exempt: they
  can pass 300 lines, though splitting a long one by the behaviour it covers still helps.
