---
description: Turn a task list into GitHub issues with acceptance criteria, tests and estimates, then add cleanup issues and a bug triage. Stops for approval before creating anything.
argument-hint: <where the tasks are, e.g. docs/ROADMAP.md Phase 12 or a short description>
---

# /backlog

Tasks: $ARGUMENTS

Read the task source, `CLAUDE.md` and the code. Don't change any files.

## Part 1 - The tasks

1. Draft one issue per task. Don't create anything yet.
   - Title: `<ID>: <short title>`. Use the IDs the source gives; otherwise assign short ones.
   - Body: Goal (one or two sentences), Acceptance criteria (a testable checklist), Tests (the few
     tests the task needs, each marked with its layer from `CLAUDE.md` (unit, service, renderer, end-to-end); "none" for pure styling),
     Files likely touched, Depends on (IDs or "none"), Estimate (minutes of AI-assisted work
     including my review).
   - Depends on follows the ordering rules in `.claude/commands/plan-waves.md`: an API or
     endpoint comes before the client feature that uses it, and a shared component comes before the
     issues that use or style it.
   - One label each, from the repo's existing labels if it has them, otherwise: bug, feature, chore,
     plus area labels that fit the project (for example styling, server, docs).
2. Write them the way a product team writes its backlog.
3. Where the task text and the code disagree, add an "Open question" line to that issue and list it.
4. Show one table: ID, title, label, depends on, estimate, files, then the total. Wait for `create`.
5. On `create`: create missing labels and the issues, then list ID -> issue number.

## Part 2 - Cleanup and bugs

Look for problems no issue covers: failing checks (type check, lint, format), broken examples or stories, missing CI or test
tooling, wrong behaviour, visual defects.

1. **Cleanup**: only for what is actually missing or failing today; on a healthy repo, skip this
   step. Each one is a small issue, one PR that changes no app behaviour, with an ID that says what
   it does: `CHORE-` plus one or two words in capitals. With two or more, put them under a parent
   issue `CHORE: Clean up tooling and CI`. Candidates:
   - `CHORE-CHECK` Green check, if the check command is missing or fails (type check, lint, format): make it
     run and pass, fixing the existing errors with the smallest change.
   - `CHORE-CI` CI, if no workflow runs the check: one job named `check` on every PR (drafts included) and on
     pushes to `develop`, with read-only permissions.
   - `CHORE-TESTS` Test tooling, if the Tests lines need tools or dependencies the repo doesn't have: all of them,
     plus every dependency later issues need, so the lockfile changes in one PR. Tests use temporary
     data, never real files.
   - Others only if something doesn't fit these, named the same way (for example `CHORE-DEPS`).
2. **Bug triage**: show a table of candidates (what the user sees today, files, which issue touches
   the same code, recommendation):
   - keep: a bug a user would notice in code no other issue rewrites. It becomes FIX-n;
   - fold into `<issue>`: another issue rewrites that code anyway, so add the fix to its acceptance
     criteria, as its own commit;
   - drop: polish or taste.
   Kept FIX issues go under one parent bug issue with a Notes section saying where folded or dropped
   items went. Never rename or change the public API of code the task source says not to change;
   list those as follow-ups.
3. Same body format as Part 1. Wait for `create`, then create the issues and attach sub-issues.
