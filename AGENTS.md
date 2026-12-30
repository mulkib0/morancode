# MoRanCode Desktop

Fork of DeepSeek Harness (Node >=24.9, pnpm workspaces, ESM TypeScript).
MoRanCode packages live under `packages/moran/*` and `apps/desktop/`; upstream test expectation overrides live in `scripts/moran-excluded-tests.ts`.

## App version

The internal app version is `1.0.<entry count of apps/desktop/scripts/moran-changes.mjs>`. Merging or releasing never raises it.
When a change is noticeable to users, append one line per feature or fix in the same PR. Both client bundles read the display version automatically.
In all MoRanCode app screens, show only `R` and the change number padded to at least four digits (`1.0.147` → `R0147`). Omit dates and the `v` prefix.
Use `moranDisplayVersion` from `apps/desktop/src/moran/version.ts` or the generated `moran:app-version` value. Keep the internal version for packaging, update comparisons and actions, and the CLI.
If product code changes with nothing noticeable, put `Version-Unchanged: <reason>` on its own line in a commit message.

## Verification

- `pnpm run typecheck`
- `pnpm run lint`
- `pnpm run verify-design-tokens`
- `pnpm run verify-client-architecture`
- `pnpm run verify-package-hygiene`
- `pnpm run verify-moran-version`
- `pnpm run verify-client-ui-i18n`
- `pnpm run verify-plugin-entry-exports`
- `pnpm run verify-export-jsdoc`
- `pnpm run verify-no-unknown-casts`
- `pnpm run test:coverage`
- `pnpm exec vitest run <spec>`
