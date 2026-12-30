/** GitHub Environment that protects production SSL.com secrets on `main`. */
export const SIGNING_ENVIRONMENT: 'windows-signing'

/** Workflow filename executed on `main` for signed Windows installers. */
export const SIGNED_WORKFLOW_FILE: 'moran-windows-signed.yml'

/** Artifact name carrying the rolling Windows signature cache across runs. */
export const SIGNATURE_CACHE_ARTIFACT: 'moran-windows-signature-cache'

/** Default GitHub repository slug. */
export const DEFAULT_REPOSITORY: 'mulkib0/morancode'

/** Required secrets stored in the `windows-signing` GitHub Environment. */
export const REQUIRED_SIGNING_SECRETS: readonly string[]

/** Optional secrets stored in the `windows-signing` GitHub Environment. */
export const OPTIONAL_SIGNING_SECRETS: readonly string[]

/** CodeSignTool release archive used by `moran-windows-signed.yml`. */
export const CODESIGNTOOL_URL: string

/** Expected SHA-256 digest of {@link CODESIGNTOOL_URL}. */
export const CODESIGNTOOL_SHA256: string

/** Minimal GitHub Actions artifact record inspected when selecting the signature cache. */
export interface SignatureCacheArtifact {
  readonly id?: number
  readonly expired?: boolean
  readonly created_at?: string
  readonly size_in_bytes?: number
  readonly workflow_run?: {
    readonly id?: number
    readonly head_branch?: string
    readonly head_repository_id?: number
    readonly repository_id?: number
  }
}

/** Parsed invocation options for `moran-windows-signing-cli.mjs`. */
export interface SigningCliOptions {
  readonly help: boolean
  readonly command?: 'setup' | 'status' | 'run'
  readonly check: boolean
  readonly ref: string
  readonly limit?: string
  readonly compression: '3' | '7'
  readonly runner: 'windows-2025' | 'windows-2022'
  readonly watch: boolean
  readonly download?: string
  readonly yes: boolean
  readonly repo?: string
  readonly skipLocalCheck: boolean
}

/**
 * Extract `owner/repo` from a GitHub HTTPS or SSH remote URL.
 * @param remoteUrl Git remote URL.
 * @returns Normalized `owner/repo` slug, or undefined when unrecognized.
 */
export function parseGitHubRepository(remoteUrl: string | undefined): string | undefined

/**
 * Validate a signing secret value before sending it to GitHub Environment `windows-signing`.
 * @param name Secret environment variable name.
 * @param value Candidate secret value.
 * @returns Validated value (empty string only for optional secrets).
 */
export function validateSigningSecretValue(name: string, value: string | undefined): string

/**
 * Parse credential IDs printed by `CodeSignTool get_credential_ids`.
 * @param output Combined stdout/stderr text from CodeSignTool.
 * @returns Extracted credential IDs in output order.
 */
export function parseCodeSignToolCredentialIds(output: string): string[]

/**
 * Select the newest non-expired signature cache artifact produced on the target branch
 * of the same repository.
 * @param artifacts Artifact records from the GitHub Actions API.
 * @param branch Branch name allowed to supply cached signatures.
 * @returns Matching newest artifact, or undefined when cache is cold.
 */
export function selectSignatureCacheArtifact(
  artifacts: readonly SignatureCacheArtifact[],
  branch?: string,
): SignatureCacheArtifact | undefined

/**
 * Recommend a per-stage new-signature limit based on signature cache availability.
 * @param cacheArtifact Latest usable cache artifact, if any.
 * @returns `'20'` for a warm cache, `'200'` for a cold cache.
 */
export function recommendSigningLimit(cacheArtifact: object | undefined): '20' | '200'

/**
 * Parse CLI arguments for `moran-windows-signing-cli.mjs`.
 * @param argv Arguments after the script path.
 * @returns Parsed CLI invocation.
 */
export function parseSigningCliArguments(argv: readonly string[]): SigningCliOptions

/**
 * Build the `gh workflow run` argv array for {@link SIGNED_WORKFLOW_FILE}.
 * @param options Dispatch parameters.
 * @returns Argument vector passed to `gh`.
 */
export function buildWorkflowDispatchArguments(options: {
  readonly repo: string
  readonly ref: string
  readonly limit: string
  readonly compression: '3' | '7'
  readonly runner: 'windows-2025' | 'windows-2022'
  readonly checkOnly: boolean
}): string[]
