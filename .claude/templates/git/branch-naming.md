# Branch names

```
<type>/<issue-number>-<short-description>
```

| Type | Use for |
|---|---|
| `feat/` | new user-visible behaviour |
| `fix/` | bug fixes |
| `chore/` | tooling, dependencies, refactors |
| `test/` | test-only changes |
| `docs/` | documentation and ADRs only |
| `build/` | packaging, signing, release |
| `ci/` | pipeline and workflow changes |

- Lowercase kebab-case, about 50 characters at most: `feat/42-bitbucket-cloud`, not `feat/bb`.
- Leave out the issue number when there is no issue: `docs/neutral-demo-wording`.
- Keep the type in line with the PR title's type.

Never force-push a shared branch, and never push to `main` or `develop` directly.
