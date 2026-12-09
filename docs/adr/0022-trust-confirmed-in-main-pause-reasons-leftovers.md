# 0022. Trust is confirmed in the main process, pauses keep their reason, leftover folders are retried

- Status: accepted (follow-up to ADR 0021, issue #55)
- Date: 2026-12-09

## Context
ADR 0021 pauses a project whose `.git` no longer matches its record, and lets the user lift the
pause with **Trust this project's git again** (`projects:trustGit`). Three gaps were left:
1. The renderer's click alone lifted the pause. A compromised renderer could call the same
   channel, so the pause was no barrier against it.
2. The dialog said what would be trusted, not why the project was paused, so the user could not
   tell a planted hook from a harmless change.
3. When closing an isolated review could not remove its worktree folder (a locked file, a scan, a
   folder open elsewhere), the review was archived and the note said "Delete ... yourself". Nothing
   retried, and a folder PRoblem made stayed on disk.

## Options
1. **Keep the renderer's dialog as the only confirmation.** Con: a compromised renderer skips it.
2. **A native dialog from the main process** (`dialog.showMessageBox`), passed into the project
   service as a required dependency. Con: one more window to test; mitigated by keeping the text
   builder Electron-free and the service tested with a fake.
3. For leftovers: leave the note as it is (the user deletes the folder), or **retry removal** when
   another review of the project closes and at start-up.

## Decision
- **Confirmation in the main process.** `ProjectServiceDeps.confirmTrust` is required and has no
  default. `trustGit` checks what it did before, reads the folder (record A), asks the user, and
  on "Cancel" fails with `trust_cancelled` (the pause and the record stay). On "Trust" it reads the
  folder again (record B), refuses with `checkout_failed` when the git dir, common dir or identity
  differ from what the dialog showed (the folder changed while the user decided), and only then
  saves B and lifts the pause. A second call for the same project while a dialog is open is
  refused (`checkout_busy`): one confirmation per project at a time. The dialog's text is built in
  `projects/trustDialog.ts` (Electron-free) from what the main process read; `index.ts` shows it
  owned by the focused window, `Cancel` first, default and cancel button, type warning. The
  renderer still shows its own dialog first (it can read the preview and say what to look at); it
  closes quietly on `trust_cancelled`.
- **Pause reasons.** Migration 13 adds `reason` and `paused_at` to `quarantined_paths`.
  `quarantineProject(db, id, reason, now)` keeps `INSERT OR IGNORE`: the first reason stays, as the
  first pause does. A refusal is a `GitRefusal` (an `AppFailure` carrying its short `what`);
  `pauseReason` finds it through the cause chain. Triggers give their own reason: a refused close
  of an in-place review, the same for a project whose git dir lies under the refused one, a
  folder that no longer matches its record, and the first recording of an older project. Reasons
  come from a folder a review could write, so control and bidirectional characters are dropped and
  the text is cut (500 characters). `projects:trustPreview` returns `pause: { reason, at } | null`;
  a pause from before migration 13 has a null reason and the dialog says PRoblem kept none.
- **Naming the file that changed.** Migration 13 also adds `reviews.git_files_list`: the sorted
  listing `git_files` is the hash of (`gitTreeListing`; the hash is still `sha256(listing.join("\n"))`,
  so older records match). On a mismatch the refusal names up to ten added, removed or changed
  entries (`config changed`, `hooks/post-checkout added`); without a stored listing it says only
  that something changed. Names are cleaned like reasons.
- **Retrying removals.** `reviews/leftovers.ts`. `removeOwnFolder` tries `git worktree remove`
  through the project's pinned git (a refusal or a git failure is logged), and if the folder is
  still there deletes it itself with `rm`. It acts only on `<worktreesDir>/<projectId>/<review id>`
  under the real path of the worktrees folder, never through a link. `sweepLeftovers` goes through
  the real folders under `<worktreesDir>/<projectId>/` named like a **closed isolated review of
  that project whose recorded workdir is exactly that path**; open reviews, stray names and links
  are never touched. A project that is paused is swept without running git (the leftover is
  deleted; git's own record of it is pruned by a later `worktree prune`). The sweep runs inside a
  project's queue when a review of it closes and once at start-up, after the git baselines and
  before sessions resume. The close note says PRoblem tries again.
- **Small pointer fixes** (from the final audit of ADR 0021): a `commondir` is stripped of its
  trailing line ending only, as git does (a folder named `.git ` is not `.git`), and the
  project folder is resolved with `realpathSync.native`.

## Consequences
- A compromised renderer can no longer lift a pause; it can only ask for the system dialog, and
  that is limited: one dialog at a time in the whole app, none for 60 seconds after a cancel, and
  none while no PRoblem window has focus (`getFocusedWindow()`, which does not prove a recent user action). A user who clicks Trust in both dialogs without reading
  is not protected, as before.
- What a compromised renderer can still do is add a new, never-paused project: that is the
  trust-at-add decision of ADR 0021. The pause stores the project's path and recorded dirs in
  `quarantined_paths`, so removing the project does not forget them, and a project paused before
  it had recorded dirs still matches by its path. `projects:create` refuses a folder whose path,
  git dir or common dir equals, lies inside or contains one of those (a submodule, a linked
  worktree or a nested repository of it). The same folder added again is allowed: it stays paused.
  This covers shared git dirs, common dirs and paths only. A repository that reaches the tampered
  `.git` through `include.path` or `includeIf` in its config, or through `objects/info/alternates`,
  remains part of ADR 0021's trust-at-add risk.
- Between the dialog and the save only the git dir, common dir and identity are compared with what
  the dialog showed, because a project's record holds no hash of its config or hooks.
- A dialog is only for a project that is paused. A cancel, or a `.git` that changed while the
  dialog was open, starts one 60-second cooldown for the whole app, not per project.
- The dialog's text is cleaned (control, zero-width and bidi characters, line separators; cut by
  code points) and shows the folder's path in its title: the project's name is editable from the
  renderer, so it only appears in the body.
- The baseline of an in-place review leaves out the registrations of closed isolated reviews that
  still hold what PRoblem wrote, so the sweep that prunes one is not taken for a change.
- The dialog's reason is only as good as the check that refused. A refusal without a listing (a
  record from before migration 13) names no file.
- PRoblem may now delete a folder it made itself with `rm -r` when git cannot. The path rules above
  keep that to its own folders, and the user never has to delete one.
- Open: `pathPolicy.ts` folds `lnk/..` with `resolve()` before following links (out of scope here).
