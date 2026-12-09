# 0023. Threat model and when an audit finding gets fixed

- Status: accepted
- Date: 2026-12-09

## Context
PRoblem has a single user, on their own Mac, reviewing branches and pull requests with Claude. The
`.git` redirect work (#47 → #51, #53 → #54, #55 → #56 and #57) went through many security-audit
rounds. Each fix added code, the next round audited that code, and every finding was fixed or
filed, because nothing said which attacks the app defends against. That added about 6,500
lines, two migrations and five follow-up issues, while the first fix (#51) closed the realistic
attack. We need a written scope so an audit has a place to stop.

## Options
1. **Fix every finding.** Con: it never converges; most late findings needed an attacker that
   already controls the machine, the UI process, or an unusual filesystem.
2. **Write down what is in scope; findings outside it are noted, not fixed.**

## Decision
Option 2.

**In scope (we defend against these):**
- **A hostile pull request.** Its code, comments, docs, config and git metadata are untrusted.
  That includes instructions that trick Claude, and `.claude/`, `.mcp.json`, hooks or git config
  that would run something when Claude or PRoblem's own git runs in the checkout.
- **Claude acting on those instructions** within whatever the permission gate and sandbox allow.
- **Untrusted text reaching the UI** from the PR, Claude or GitHub/Bitbucket. The renderer's own
  protections are in scope: sandbox, CSP, text-only rendering, IPC validation and sender checks.
- **Secrets** reaching the renderer, logs, Claude's context or loosely protected files.
- **Anything written to GitHub or Bitbucket** without the user's click.

**Out of scope (findings are noted in the PR, not fixed or filed):**
- **An attacker who already runs code in the renderer** and tries to get past a later UI step.
  The answer to that is keeping the renderer from being compromised, not more main-process
  confirmations. The Trust dialog from ADR 0022 stays, but nothing further is added in that
  direction.
- **An attacker with write access to the user's home folder, PRoblem's data folder or the
  database.** They already have the machine.
- **Filesystems other than APFS** (HFS+, FAT, network drives) and **platforms PRoblem doesn't
  ship on**. Linux and Windows come into scope when a build for them is released.
- **Code paths that no longer run for anyone**, such as one-time migrations that have already
  run.
- **Hardening of a second line of defence** when the first line (the sandbox and permission gate)
  already blocks the attack.

**Stopping rule:** a security finding is fixed in the same PR only if it is in scope and has a
concrete exploit path. A finding that is in scope but low severity is fixed if it is cheap;
otherwise it is filed once, and not again for the code its fix adds. Findings out of scope go
under "Noted, out of scope" in the PR body. A change gets at most two audit rounds; anything left
after that is a decision for the maintainer.

## Consequences
- The `security-auditor` agent reads this ADR and labels each finding in scope or out of scope.
- #58, #59 and #60 were closed as not planned under this rule; #62 keeps the three cheap,
  in-scope items.
- The merged hardening (ADR 0021, 0022) stays; it works and is tested.
- When PRoblem gains other users, other platforms or a remote surface, revisit this ADR first.
