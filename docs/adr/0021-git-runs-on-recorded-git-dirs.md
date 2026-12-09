# 0021. PRoblem's git runs on git dirs recorded at start

- Status: accepted (finishes the hardening of issue #47, ADR 0016)
- Date: 2026-12-08

## Context
An approved command in a review's folder can rewrite the worktree's `.git` file, write
`.git/commondir` or `.git/config.worktree`, or plant a `sub/.git`. Git would then read its config
from a folder the review controls, where `filter.*.smudge` and `core.fsmonitor` are programs that run
outside the sandbox. #51 denied those writes in the sandbox and added pointer checks before the
app's own git calls. Left open: a check and the git call that follows are two steps; the checks
for a worktree needed a git call themselves; `config.worktree` of an in-place review was only
remembered in memory; and Windows names of `.git` were not covered.

## Options
1. **Keep checking the pointer before each call.** Con: the check can be stale by the time git
   reads the file, and it asks git (which reads the same pointer) where the repository is.
2. **Never read the pointer: tell git where everything is.** Record the git dir and common dir
   when the review starts, and run every call with `--git-dir`, `--work-tree` and
   `GIT_COMMON_DIR`. Keep the checks as a safety net.

## Decision
Option 2. What the pin does and does not do: git never *reads a pointer* (`.git` file, `commondir`,
`gitdir`) in a folder the review controls. For an isolated review the pinned git dir lies in the
project's `.git/worktrees/`, outside the review's folder, so the pin is complete. For an in-place
review the pinned git dir is `<project>/.git`, a path inside the folder the review can write to:
a `.git` renamed away and replaced by a copy would be read. In-place reviews therefore also rely
on an identity check (below) and on the sandbox's `.git` deny.
- **Record at start.** An isolated review reads its dirs right after `git worktree add`
  (`readGitDirs`) and asserts the git dir is `<common dir>/worktrees/<review id>`; otherwise the
  start is undone (`checkout_failed`). An in-place review records the project's dirs after the
  project folder passed its checks. Both go on the review row (migration 12: `git_dir`,
  `git_common_dir`, and for in-place reviews `worktree_config` (a sha256 or `absent`), `git_ident`
  (`dev:ino` of the git dir) and `git_files` (one hash over the tree of git dirs: `config`,
  `config.worktree`, `info/attributes`, `commondir` and `gitdir` in the git dir, in
  `worktrees/*` and in `modules/**`, plus the `hooks/` listing and contents, without `*.sample`,
  in the git dir and `modules/**`; a link, a file with other links, or a non-folder where a folder
  belongs refuses, and so does a walk over too many folders; a folder inside `hooks/`, such as
  a hook manager's `pre-commit.d`, refuses too, and so does a stray `.DS_Store` in `worktrees/` or
  `modules/`: it fails closed, delete it and trust the project again).
  The columns are nullable and main-only: the shared `Review` schema, IPC and renderer do not
  change.
- **PRoblem's own worktree registrations are checked, not skipped blindly.** `git worktree add`
  and `remove` write `worktrees/<review id>`, so that folder is left out of the in-place
  baseline, both when it is taken and when it is checked. In exchange every one is checked against
  what PRoblem knows it must hold (`git/adminDir.ts`): a real folder; `commondir` leading to the
  recorded common dir; `gitdir` equal to `<review folder>/.git`; plain files with one link; no
  `modules/` inside; and the review's recorded `config.worktree`. `HEAD`, `index`, `logs` and
  `info/sparse-checkout` may change freely. The check runs when the in-place baseline is checked
  (so the close refuses and pauses) and in `assertWorktreePointer` for the isolated review. An
  isolated review from before records was kept is recorded before an in-place baseline is taken
  (`projectGit`), whatever order the app starts in. A user's own `git submodule update` in an
  isolated worktree creates `worktrees/<id>/modules/`, which is refused (it fails closed: the
  review cannot be used; close it). `commondir` must be exactly what git writes (`../..`), and
  `gitdir` absolute (PRoblem adds the worktree with `worktree.useRelativePaths=false`) or a
  relative one that leads to the review's `.git`. Removing the worktree uses `--force --force`, so
  a lock the user set does not leave the registration behind.
- **Pointers are followed as git follows them.** Node's `resolve()` and JS `realpathSync` fold
  `a/..` as text before following symbolic links; git follows each component. A `commondir` of
  `<P>/lnk/../.git` with `lnk` a link to `<P>/fake/sub` would read as `<P>/.git`
  and be `<P>/fake/.git` to git. Every pointer (`.git` file, `commondir`, `gitdir`) is therefore followed with
  `realpathSync.native` on the joined path (`followPointer`), never normalised first.
- **Run on them.** `runGit` takes a `PinnedRepo` as well as a folder and adds
  `--git-dir=<gitDir> --work-tree=<workTree>` and `GIT_COMMON_DIR=<commonDir>` (inherited `GIT_*`
  variables are still dropped). With the common dir set, git also ignores `<gitDir>/commondir`.
  `reviews/guard.ts` hands out the targets from the database: `projectGit` (the project folder;
  the open in-place review's target, else the folder) and `reviewGit` (the review's own folder).
  The in-memory map of `config.worktree` fingerprints is gone.
- **The project's record is taken when the project is added**, the user's explicit moment of
  trust: the git dir, the common dir and the git dir's `dev:ino`, on the `projects` row (migration
  12). `projectGit` always compares the folder with it (a `.git` folder must be exactly the
  recorded one; a `.git` file, absolute or relative, must point at exactly the recorded dir; the
  identity must match) and runs pinned on it. Because the record, not the shape of the files,
  decides, linked worktrees, submodules (`gitdir: ../.git/modules/sub`), `--separate-git-dir`
  repositories and relative `.git` paths are all accepted at add and pinned from then on. The
  folder's files are only checked to be consistent with themselves (git's answer matches what the
  `.git` leads to, including the `commondir` of a worktree); they are not judged against other
  repositories. A project that existed before migration 12 is recorded on its first use: a
  **one-time trust** of the folder as it is then.
- **Content hashes only while an in-place review is open.** The review row keeps the baseline from
  its start: `config.worktree` (a sha256 or `absent`), `dev:ino` and one hash over every config-bearing
  file under the git dir: `config`, `config.worktree` and `info/attributes` in it, in `worktrees/*`
  and in `modules/**` (a sorted listing with content hashes; it refuses on anything unreadable or
  not a regular file). Other git dirs inside the one in use matter as much: a sibling worktree's
  `config.worktree`, or a submodule's `config` that the project added for that submodule uses. A
  swapped `.git` or an edited file refuses while the review is open. A clean close leaves no
  baseline, so a normal `git sparse-checkout set` or `git config` afterwards just works. An
  isolated review records the hash of its own `<git dir>/config.worktree` (outside its folder, so
  it never changes legitimately) and checks it before each use.
- **Quarantine and recovery.** The project is paused (`quarantined_paths`, keyed by path so removing
  and adding the project again does not lift it; shown as `Project.gitQuarantined`) when (1) the
  close of an in-place review fails for any reason in the checks (fail closed), which also pauses
  every project whose recorded git dir or common dir lies under that `.git` (the submodule's
  project, linked worktrees' projects), or (2) `projectGit` finds that the folder no longer matches
  the project's record (a re-clone, a restore, a changed `.git`), or its first recording (a project
  from before migration 12) fails the checks. A project folder that is not there at all (an
  unmounted drive, a move) is not paused: `projectGit` refuses it as unavailable (`path_not_found`)
  and it works again when the folder is back; startup skips it. Closing an in-place review while the
  folder is missing does pause the project (fail closed), and the close note says so. `projectGit`
  refuses a paused project, naming it. The settings page of the project shows a warning and **Trust
  this project's git again** (`projects:trustGit`), behind a confirmation that says what to look at
  (`config`, hooks, files that point elsewhere), why the project was paused and the git dir and
  common dir it would record and whether they differ from the recorded ones (`projects:trustPreview`,
  read-only). It re-reads the folder like add does (not while an in-place review is open), asks for
  a native confirmation in the main process, records the new dirs and lifts the pause. Nothing else
  lifts it, and the one-time backfill never does. The confirmation, the reasons and the file named
  in a mismatch are in ADR 0022.
- **Safety net, stricter.** Before each use the guard still checks `.git`: an isolated review's
  file must be a plain file with one link pointing at exactly the recorded dir (synchronous, no
  git call). Files a review could replace are read without blocking and only if regular: a FIFO
  refuses instead of stalling the app. After `rev-parse` the answer is compared with what the
  checks saw. The nested-`.git` walk accepts only a top-level entry named `.git` (any case);
  `.git.` or `GIT~1` at the top level refuse.
  `git worktree add/remove` take the project's fixed target too; they work with it, so no
  exception was needed for the admin commands.
- **Reviews that started before the record** are filled in on first use. Isolated: the expected
  `<real common dir>/worktrees/<folder name>`, accepted only if the review's `.git` file points
  there now. In-place: the review's baseline is read once the folder passes its checks.
  The records are taken at startup, before any session resumes or a background check runs
  (`recordGitBaselines`), so the window is only the time the app was not running. That is a **one-time trust**: if the folder was already redirected before the
  update, the redirect is recorded. It happens at the first start of the new build, before
  anything uses git; the old build had the sandbox denies and the pointer checks while it ran.
- **Attributes: explained, not blocked.** No `--attr-source`. With the git dir fixed, a
  `.gitattributes` can name a filter but not define one: its program must come from the user's own
  config, which a PR's committed `.gitattributes` could already trigger (ADR 0009's residual
  risk). `--attr-source=<base>` would stop that but would convert the PR's own line endings and
  encodings wrongly, and diffs already use `--no-textconv --no-ext-diff`.
- **Windows names.** `isDotGitName` (`git/dotGit.ts`) treats `.git.`, `.git `, `GIT~1` and
  `.git::$INDEX_ALLOCATION` as `.git`, case-insensitively, on every platform, like git's
  `core.protectNTFS`. `isInside` (the gate) and the nested-`.git` walk use it. The sandbox has no
  extra `denyWrite` entries for these: `failIfUnavailable: true` makes Bash refuse where there is
  no sandbox (Windows), and a test keeps it true.
- **The fingerprint lives on the row**, not in timestamps: mtime and ctime can be set by the
  commands that write the file.
- **Real check.** `test/main/claude/realSandbox.test.ts` runs one real turn of `claude` with the
  review's sandbox options. It is opt-in (`PROBLEM_REAL_SANDBOX=1`, macOS) and never runs in CI.

## Consequences
- A rewritten `.git` is never read by the app's git; the checks only turn that into a clear
  refusal instead of a silently ignored change.
- `legacy.ts` repairs the worktrees once, when the app's data folder is moved, on the project's
  pinned git dirs and only for a review whose `.git` file still points at the registration git
  made for it (the registration's own `gitdir` is stale then, so it is not compared). A project
  that has no record yet is recorded at that moment, so a legacy repair on an unrecorded project
  is still a one-time trust; the gain is the folder checks plus git run pinned.
- Residual risks, known and accepted: (H1) between a check and the git call that follows, a
  review running in an in-place folder could still swap `.git`; the sandbox deny is the barrier,
  and the real-sandbox check probes the rename. (H2) For a linked-worktree project, the git dir's
  own `config.worktree` lies under the common dir's `worktrees/*` and is hashed with the rest; a
  review's own registration is left to that review's check. A symlinked hook is hashed by its target
  text, not the content it points at.
  (H5) A process detached from a turn can write after the close check; under a broken sandbox it is
  the same window as H1, and the Changes view reads the folder inside it. (H6) Hooks planted in
  `.git/hooks` do not run in PRoblem's git (`noHooks`) but would in the user's own git. They are
  hashed now, so a planted one refuses the close and pauses the project, and the pause notice tells
  the user to look in `hooks/` too. (H3) `dev:ino` can be reused by the file system (ext4) after a delete; the identity check
  narrows a swap but is not proof. (H4) A quarantined project needs the user to look at the folder
  by hand; the app cannot tell a planted change from the user's own.
- A project that moves on disk, or a git dir that is moved, makes an open review refuse until it
  is closed.
- `denyWrite` lists all eight case spellings of `.git`, at the root and under `**/`, on every
  platform, as literal entries. Unverified until the maintainer runs the real check: that the
  Seatbelt rules hold for `.GiT/commondir` and `sub2/.GIT` on a case-insensitive APFS volume, and
  Linux coverage of `**` in the sandbox's deny paths.
