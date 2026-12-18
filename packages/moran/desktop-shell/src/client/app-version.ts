/**
 * Build-time copy of the MoRanCode Desktop display version for the sidebar status row.
 *
 * In the Desktop app the row shows `window.moran.appVersion()` (the main
 * process `app.getVersion()` with the patch padded to three digits); this copy
 * is drawn until that answers and in browsers, which have no bridge. It mirrors
 * `MORAN_DISPLAY_VERSION` in apps/desktop/scripts/moran-app.mjs;
 * tests/app-version.client.spec.ts fails when the two drift.
 */
export const MORAN_APP_VERSION = '1.0.118'
