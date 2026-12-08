# PR descriptions

```markdown
## Summary
- What changed and why (2-5 bullets)
- Modules touched (`apps/desktop` main / preload / renderer, `packages/shared`)
- Roadmap item: <phase and item, or none>
- Migration or breaking-change notes, if any
- Closes #<issue>

## How to test
Copy-paste commands, run from the repo root, so a reviewer can follow them without looking
anything up: check out the PR, install, start what the change needs (against temporary data, on a
free port), then what to open or click.
1. `gh pr checkout <number> && pnpm install` - expected: installs cleanly
2. `pnpm verify` - expected: lint, typecheck, tests and build pass
3. `pnpm dev`, then <what to do> - expected: <result>
Edge cases: <...>
Keyboard and accessibility (UI changes): <...>

## Large files
None. <Or: each source file over 300 lines and why it stays whole.>

## Checklist
### Errors
- [ ] A failure shows the user a clear message
- [ ] A failure leaves data consistent (no partial writes)

### UI (if the change has one)
- [ ] Works at narrow widths; no overflowing text
- [ ] Works with the keyboard, with visible focus
- [ ] Fluent components and `tokens` only, in dark, light and high-contrast themes

### PRoblem
- [ ] Seen working in the Electron window (`pnpm dev`)
- [ ] Security invariants unchanged: sandboxed renderer, IPC through the dispatcher, Claude read-only by default, nothing posted without a click
- [ ] Migrations are append-only; a new one is added at the end
- [ ] An ADR is written if the change picks between real alternatives

## Follow-ups
- <anything deliberately left out>
```

Tick every item: the ones you checked, and the ones that don't apply as
`[x] <item> - N/A: <reason>`, keeping the item's text. An
unticked item means "not done", and a reviewer treats it as missing.
