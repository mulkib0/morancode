/**
 * Names shown in terminal diagnostics and package-operation logs. A process sets `DSH_COMMAND_NAME` and
 * `DSH_PRODUCT_NAME` to name its own command and application; without them messages name the `morancode`
 * command and MoRanCode. Package names, manifest keys, and environment names are not display names.
 */

type Environment = Readonly<Record<string, string | undefined>>

/** Command name of the development launcher, the only command that manages several profiles. */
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
 * Command that manages one profile's plugins, as suggested in diagnostics. Only the development launcher
 * selects a profile; any other command manages its own profile and accepts no profile option.
 * @param profile - Profile whose plugins the command manages.
 * @param env - Environment that may carry `DSH_COMMAND_NAME`.
 * @returns `dsh plugin --profile <profile>` for the launcher, otherwise `<command> plugin`.
 */
export function pluginCommand(profile: string, env: Environment = process.env): string {
  const command = commandName(env)
  return command === LAUNCHER_COMMAND ? `${command} plugin --profile ${profile}` : `${command} plugin`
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
