/**
 * Fixed first-use Workspace naming, shared by the Host that creates the
 * directory and by browser consumers that label the resulting row. A pure fold
 * with no imports, so client bundles inline it instead of requesting a
 * module-table row this package does not publish.
 * @module @deepseek-ai/dsh-api-workspace-controller/default-workspace
 */

/**
 * Leaf directory name of the first-use Workspace under
 * `<Documents>/MoRanCode`. Language-neutral, so one installation keeps
 * one on-disk path across language switches. The registry derives the initial
 * title from this same segment, which is a title
 * {@link workspaceDisplayTitle} recognizes as automatic.
 */
export const DEFAULT_WORKSPACE_DIRECTORY = 'my-workspace'

/** Automatic first-use titles: the current directory name and the one releases through 1.0.107 created. */
const AUTOMATIC_TITLES: readonly string[] = [DEFAULT_WORKSPACE_DIRECTORY, 'default-workspace']

/**
 * The text one Workspace is labeled with. The default Workspace reads as the
 * caller's localized default name while it still carries an automatic
 * first-use title; every other title reads verbatim in every language,
 * including that of an ordinary folder that happens to share the name.
 * @param workspace - stored Workspace title and whether the registry records it as the default.
 * @param localizedDefault - the default Workspace name in the active language.
 * @returns the title to display.
 */
export function workspaceDisplayTitle(
  workspace: { readonly title: string; readonly isDefault?: true }, localizedDefault: string,
): string {
  return workspace.isDefault === true && AUTOMATIC_TITLES.includes(workspace.title) ? localizedDefault : workspace.title
}
