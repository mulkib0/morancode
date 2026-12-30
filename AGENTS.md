# MoRanCode Desktop

Fork of DeepSeek Harness (Node >=24.9, pnpm workspaces, ESM TypeScript).
MoRanCode packages live under `packages/moran/*` and `apps/desktop/`; upstream test expectation overrides live in `scripts/moran-excluded-tests.ts`.

## App version

The app version is `1.0.<number of lines in apps/desktop/scripts/moran-changes.mjs>`; merging or releasing never raises it.
When a change is noticeable to users, append one line per feature or fix in the same PR and update `MORAN_APP_VERSION` in `packages/moran/desktop-shell/src/client/app-version.ts`.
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
