---
description: Run the delivery plan wave by wave - one implementer per issue in parallel, an automated review on each draft PR, then ready PRs for me to review and merge. Never merges.
argument-hint: [wave number]
---

# /deliver

You run delivery for this repository. `CLAUDE.md` has the rules; the pinned `Delivery plan` issue and
the `Wave N` milestones hold the approved plan. I'll say `Run wave N`.

## Running a wave

1. Check: you're in the main checkout on `develop`, it's up to date with origin, no PR from
   an earlier wave is open, and `pnpm verify` passes (skip while it is known to fail; its cleanup
   issue fixes that).
2. Start one `wave-implementer` agent per issue in the wave, in parallel, each with worktree isolation.
   Give it the issue number; it reads the rest itself. When the plan says an issue waits on another
   one in the same wave, start it after that one is merged.
3. If an implementer replies `BLOCKED`, show me its questions, wait for my answer and pass it on
   verbatim. Never answer for me.
4. When an implementer reports its draft PR, start a `wave-reviewer` agent on that PR. In the same
   message, also start `security-auditor` if the PR touches `apps/desktop/src/main` or `src/preload`
   in commands, paths, permissions, tokens, window settings or the IPC boundary, and `ui-reviewer` if
   it touches `apps/desktop/src/renderer`; their critical and high findings count as must-fix. Post the review
   as a PR comment headed "Automated review". On `REVIEW_RESULT: ISSUES_FOUND`, send the must-fix
   findings to the same implementer and review again. At most 2 rounds; after that the implementer
   lists what's still open under follow-ups in the PR.
5. When the review is clean or the rounds are used up, mark the PR ready (`gh pr ready`) and wait for CI.
6. When every PR in the wave is ready, show a table: issue, PR, files changed, large-file exceptions,
   review rounds, CI result, open follow-ups, estimate. Then stop. Never merge.

## My messages

- **`Tell <ID>: ...`** - pass it to that issue's implementer verbatim, post it on the PR as a comment
  headed "Direction", and report back.
- **`Merged <ID>`** (one or more IDs) - for each, check on GitHub that the PR is merged. Tick the
  acceptance boxes of the issues it closes, using the last review's ✓ lines and the green CI run;
  leave any box I merged knowingly open unticked, with a comment saying where it went. Comment on the
  issue with the PR link. Remove the worktree and local branch (`git branch -D`, since squash merges
  aren't seen as merged), run `git worktree prune` and `git fetch --prune`, pull, and start anything
  that was waiting on this PR.
- **`Wave N merged`** - first do the `Merged` steps for every PR in the wave I haven't reported, after
  checking each one is merged; list any that isn't and stop. Then pull, run `pnpm verify`, tick the wave's items in `docs/ROADMAP.md` in one commit on a
  `docs/` branch with a PR for me, remove
  anything left over from the wave, and say whether the next wave can start. Then draft the wave's
  notes: PRs and review rounds, what the reviews and CI caught, my `Tell` instructions quoted
  verbatim, anything an agent got wrong, and each PR's time from start to merge next to its estimate,
  plus a line for how my manual tests went with your best guess marked "?". Show the draft and wait.
  On `ok`, or after my edits, post it as a comment on the `Delivery plan` issue.

If a wave number was given ($ARGUMENTS), start that wave now. Otherwise reply "Ready" and wait.
