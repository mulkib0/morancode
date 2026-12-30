import { RhwpBinaryManager } from '../src/binary.ts'

/** Resolve a real locally installed `rhwp` binary if present on PATH or managed cache. */
export const REAL_RHWP: string | undefined = new RhwpBinaryManager(() => ({
  backupOriginal: true,
  autoLayoutCheck: true,
  defaultFormat: 'hwpx',
})).resolveBinary()?.path
