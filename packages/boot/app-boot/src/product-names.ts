/**
 * Names shown in terminal diagnostics and package-operation logs. A process sets `DSH_COMMAND_NAME` and
 * `DSH_PRODUCT_NAME` to name its own command and application; without them messages name the `morancode`
 * command and MoRanCode. Package names, manifest keys, and environment names are not display names.
 */

type Environment = Readonly<Record<string, string | undefined>>

/** Former command name of the development launcher; setting it still selects the launcher's plugin grammar. */
const LAUNCHER_COMMAND = 'dsh'

/**
 * Name of the terminal command, used as the diagnostic prefix and in suggested commands.
 * @param env - Environment that may carry `DSH_COMMAND_NAME`.
 * @returns The configured command name, or `morancode`.
 */
export function commandName(env: Environment = process.env): string {
  return env.DSH_COMMAND_NAME || 'morancode'
}

/**
 * Name of the application in a sentence.
 * @param env - Environment that may carry `DSH_PRODUCT_NAME`.
 * @returns The configured product name, or `MoRanCode`.
 */
export function productName(env: Environment = process.env): string {
  return env.DSH_PRODUCT_NAME || 'MoRanCode'
}

/**
 * Command that manages one profile's plugins, as suggested in diagnostics. The development launcher selects
 * among several profiles and requires `--profile`; it runs with `DSH_COMMAND_NAME` unset, empty, or `dsh`.
 * A process that sets any other `DSH_COMMAND_NAME` is an installed command bound to one profile, such as the
 * desktop application's `morancode`, and its plugin command accepts no profile option.
 * @param profile - Profile whose plugins the command manages.
 * @param env - Environment that may carry `DSH_COMMAND_NAME`.
 * @returns `<command> plugin --profile <profile>` for the development launcher, otherwise `<command> plugin`.
 */
export function pluginCommand(profile: string, env: Environment = process.env): string {
  const configured = env.DSH_COMMAND_NAME
  const selectsProfile = !configured || configured === LAUNCHER_COMMAND
  const command = commandName(env)
  return selectsProfile ? `${command} plugin --profile ${profile}` : `${command} plugin`
}

/**
 * Name of the runtime before a runtime version; the runtime version differs from the application version.
 * @param env - Environment that may carry `DSH_PRODUCT_NAME`.
 * @returns `<product> runtime`.
 */
export function runtimeName(env: Environment = process.env): string {
  return `${productName(env)} runtime`
}

/**
 * Option that names the runtime version in version-exemption commands; `--dsh-version` is still accepted.
 * @returns `--runtime-version`.
 */
export function runtimeVersionOption(): string {
  return '--runtime-version'
}
