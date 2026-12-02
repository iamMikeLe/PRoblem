---
description: Group open issues into waves that can run in parallel without file conflicts, publish the plan as a pinned issue, and create one milestone per wave. Stops for approval first.
---

# /plan-waves

Read every open issue (`gh issue list --state open --limit 200`, then `gh issue view` each) and the
code. Don't change any files.

## Rules

1. For each issue, list the files it will actually change. Check the code; don't trust "Files likely
   touched" blindly.
2. If there are cleanup issues, they form wave 0: the one that makes the check command pass runs
   alone first, then the others. Without cleanup issues, wave 0 is the first feature wave.
3. An issue goes in a later wave than everything it depends on.
4. Issues in the same wave never change the same file. When several must touch one shared file, put
   them in different waves, or merge them into one PR if they're small and closely related. Say which.
5. Ordering:
   - bugs before the features that touch the same code, unless the feature rewrites it (then fold);
   - an API or endpoint before the client feature that uses it;
   - a shared component before the issues that style or restyle it;
   - a `packages/shared` contract change (schemas, `ipc.ts`, events) before the issues that use it;
   - issues that add a migration never share a wave (migrations are append-only and numbered in order);
   - issues that need an ADR get their ADR number in the plan, in order, so parallel PRs don't collide.
6. 2-4 issues per wave. Merge waves that hold only one issue where files allow.
7. Optional tasks and end-to-end tests go last and head the "cut first" list, followed by cosmetic bugs.

## Output

Show, and wait for `approve`:
- one table per wave: issue, title, files, depends on, estimate;
- per wave, the summed effort and the expected clock time (agents run in parallel; my review and
  merge of each PR, about 10 minutes, is the bottleneck); totals against the time budget;
- the critical path;
- every shared-file conflict and how the plan avoids it;
- risks, and what to cut first if time runs short.

If artifact pages are available, also publish it as a private "Delivery plan" page.

## After `approve`

1. Create an issue `Delivery plan` with the same content and pin it.
2. Create milestones `Wave 0`, `Wave 1`, ... and assign every issue to its wave.
3. If I change the plan later, update the pinned issue and the milestones together.
