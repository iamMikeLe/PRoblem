---
description: Work on one task - an issue, a ticket or a plain description - from context to a reviewed, committed change, with a human checkpoint before the plan and before any commit.
argument-hint: <TASK-ID or short description> [here]
---

# /work-on

Task: $ARGUMENTS

Nothing is committed, pushed or posted until I reply with the exact word each checkpoint asks for.

## 1. Workspace

Create a worktree for this task under `.claude/worktrees/`, on a new branch named after it
(`.claude/templates/git/branch-naming.md`), starting from an up-to-date `develop`. Note
its path; every later step works there, and my main checkout stays untouched.

Only if the arguments end with `here`, work in the current checkout instead. Refuse `here` on
`main` or `develop`.

## 2. Context

- If the task is an ID, fetch it from the tracker: title, description, status, labels and every
  comment, oldest first. `gh issue view <ID> --comments`
- If it's a description, use it as given and ask about anything blocking before planning.
- Follow links that hold real context (specs, docs, error reports) and fetch them. If a fetch fails,
  note the link and the reason and carry on.
- Put it all in one context block. Leave out sections with nothing in them.

## 3. Plan

Get a plan from the `architect` agent when the change is structural, otherwise draft it yourself:
problem summary, affected files with a reason each, numbered steps (intent, not code), tests to write,
risks.

## 4. Is there enough to go on?

The task is **not ready** if a risk is blocking (unknown expected behaviour, an ambiguous rule, a
missing contract), if the affected files can only be guessed, or if two incompatible solutions both
fit and nothing decides between them. Non-blocking risks don't count.

If not ready, show what is clear, a numbered list of concrete questions, and these options:
- `post comment` - post the questions on the issue (tracked tasks only) and wait for the answers;
- `proceed anyway` - continue, with an "Assumptions" section in the plan;
- or I answer the questions here.

## 5. Plan approval

Show the plan under `## Plan - awaiting approval`, and ask whether end-to-end tests should be part of
it. Wait. Only `proceed` (optionally with edits) continues; apply any edits and show the plan again.

## 6. Build and review

1. Start the `implementer` agent with the context, the approved plan and the worktree path.
2. When it reports a clean quality gate, start the `task-reviewer` agent on the worktree.
3. On `ISSUES_FOUND`, send the `[FAIL]` lines to the implementer and review again. At most 3 rounds,
   then list what's still open.

## 7. Docs check

Search the project docs for the feature names, labels and settings this change touched. If a page is
now wrong, show the outdated text, the suggested change and why. Apply only after `update docs`.

## 8. Commit checkpoint

Show the changed files, the quality gate result, the last review verdict and the proposed commit
message (`.claude/templates/git/commit-message.md`). Wait for `commit`. Stage files by name, never
with `git add -A`.

## 9. Push and PR

After committing, ask:

```
Committed <short sha> on <branch>. Open a pull request?
- PR: push and open a draft PR against develop
- push: push the branch only
- no: keep it local
```

Wait for the answer. For `PR`, push with `git push -u origin HEAD`, open a draft PR with a title from
`.claude/templates/git/pr-title.md` and a body from `.claude/templates/git/pr-description.md` (with
"How to test" filled in), and give me the link. Never merge it.

## 10. Finish

Give a short report: what changed, what was verified, what is still open. Keep the worktree until
the branch is merged or I say `clean up`; then remove the worktree and its local branch.
