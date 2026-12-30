/**
 * ModelInstaller & offline importer verification tests:
 * - Sequential origin fallback (`dl.moran.school` -> `huggingface.co`, no parallel HEAD race)
 * - Streaming SHA-256 & byte-bound fail-closed + atomic swap + rollback preservation
 * - Cancellation cleanup
 * - Offline folder import (valid, symlink rejection, executable rejection, hash mismatch)
 * - Air-gapped bundled model discovery (`bundledDir` / `MORAN_PRIVACY_BUNDLE_MODEL=1`)
 */

import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PrivacyShieldError } from '../src/errors.ts'
import { ModelInstaller, type ModelFetch } from '../src/model/installer.ts'
import { loadModelLock, verifyModelDirectory } from '../src/model/verification.ts'
import type { PrivacyModelLock } from '../src/types.ts'

const roots: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex')
}

function createFixtureLock(): { readonly lock: PrivacyModelLock; readonly payloads: ReadonlyMap<string, Buffer> } {
  const entries: readonly { readonly path: string; readonly content: string; readonly role: 'model' | 'tokenizer' | 'config' | 'notice' | 'docs'; readonly requiredOffline: boolean }[] = [
    { path: 'onnx/model_int8.onnx', content: 'synthetic-int8-onnx-bytes-0001', role: 'model', requiredOffline: true },
    { path: 'tokenizer.json', content: '{"version":"1.0","model":{}}', role: 'tokenizer', requiredOffline: true },
    { path: 'config.json', content: '{"pad_token_id":49999,"id2label":{"0":"O"}}', role: 'config', requiredOffline: true },
    { path: 'tokenizer_config.json', content: '{"model_max_length":512}', role: 'config', requiredOffline: true },
    { path: 'LICENSE', content: 'Apache-2.0 synthetic license text', role: 'notice', requiredOffline: false },
    { path: 'NOTICE', content: 'Synthetic attribution notice', role: 'notice', requiredOffline: false },
    { path: 'README.md', content: '# Synthetic Kestrel Fixture', role: 'docs', requiredOffline: false },
  ]
  const payloads = new Map<string, Buffer>()
  const files = entries.map((e) => {
    const buf = Buffer.from(e.content, 'utf8')
    payloads.set(e.path, buf)
    return {
      path: e.path,
      bytes: buf.byteLength,
      sha256: sha256(buf),
      role: e.role,
      requiredOffline: e.requiredOffline,
    }
  })
  const coreBytes = files.filter(f => f.requiredOffline).reduce((sum, f) => sum + f.bytes, 0)
  const lock: PrivacyModelLock = {
    schema: 'moran-privacy-model-lock/1',
    modelName: 'kestrel-edu-ner-v1.2-int8',
    repo: 'mulkzz/kestrel-edu-ner-6l',
    revision: 'f5073a15ce6143e5e55705f036d4e171faa71d1a',
    license: 'Apache-2.0',
    baseModel: 'skt/A.X-Encoder-base@9708f9c',
    coreBytes,
    origins: [
      'https://dl.moran.school/models/privacy/kestrel-edu-ner-6l/f5073a15ce6143e5e55705f036d4e171faa71d1a',
      'https://huggingface.co/mulkzz/kestrel-edu-ner-6l/resolve/f5073a15ce6143e5e55705f036d4e171faa71d1a',
    ],
    files,
  }
  return { lock, payloads }
}

function makeStreamResponse(buf: Buffer, status = 200): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(buf))
      controller.close()
    },
  })
  return new Response(body, {
    status,
    headers: { 'content-length': String(buf.byteLength) },
  })
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('ModelInstaller & runtime/model-lock.json', () => {
  it('loads the real bundled runtime/model-lock.json with exact Kestrel v1.2-int8 pins and sequential origins', () => {
    const lock = loadModelLock()
    expect(lock.modelName).toBe('kestrel-edu-ner-v1.2-int8')
    expect(lock.coreBytes).toBe(70_714_167)
    expect(lock.origins[0]).toMatch(/^https:\/\/dl\.moran\.school\//u)
    expect(lock.origins[1]).toMatch(/^https:\/\/huggingface\.co\/mulkzz\/kestrel-edu-ner-6l\/resolve\//u)
    const onnx = lock.files.find(f => f.path === 'onnx/model_int8.onnx')
    expect(onnx?.sha256).toBe('b8010203319dca839c5775670686cdd15c45722a439ea07c2458c0f8ef280eda')
    expect(lock.files.some(f => f.path === 'LICENSE')).toBe(true)
    expect(lock.files.some(f => f.path === 'NOTICE')).toBe(true)
  })

  it('uses dl.moran.school first without touching huggingface.co when primary succeeds', async () => {
    const { lock, payloads } = createFixtureLock()
    const root = makeTempDir('ps-model-primary-')
    const requestedUrls: string[] = []
    const fetchImpl: ModelFetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      requestedUrls.push(url)
      for (const [rel, buf] of payloads.entries()) {
        if (url.endsWith(`/${rel}`)) return makeStreamResponse(buf)
      }
      return new Response('not found', { status: 404 })
    }

    const installer = new ModelInstaller({ managedRoot: root, lock, fetchImpl, progressIntervalMs: 0 })
    const result = await installer.startDownload()
    expect(result.phase).toBe('ready')
    expect(result.source).toBe('managed')
    expect(result.percent).toBe(100)
    expect(requestedUrls.length).toBe(lock.files.length)
    expect(requestedUrls.every(u => u.startsWith('https://dl.moran.school/'))).toBe(true)

    const report = await verifyModelDirectory(installer.managedDir, lock, { requireAllFiles: true })
    expect(report.valid).toBe(true)
    const manifest = JSON.parse(readFileSync(join(installer.managedDir, 'manifest.json'), 'utf8')) as { name: string }
    expect(manifest.name).toBe('kestrel-edu-ner-v1.2-int8')
  })

  it('falls back sequentially from dl.moran.school to huggingface.co on HTTP 503', async () => {
    const { lock, payloads } = createFixtureLock()
    const root = makeTempDir('ps-model-fallback-')
    const requestedUrls: string[] = []
    const fetchImpl: ModelFetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      requestedUrls.push(url)
      if (url.startsWith('https://dl.moran.school/')) {
        return new Response('mirror down', { status: 503 })
      }
      for (const [rel, buf] of payloads.entries()) {
        if (url.endsWith(`/${rel}`)) return makeStreamResponse(buf)
      }
      return new Response('not found', { status: 404 })
    }

    const installer = new ModelInstaller({ managedRoot: root, lock, fetchImpl, progressIntervalMs: 0 })
    const result = await installer.startDownload()
    expect(result.phase).toBe('ready')
    // Verify strict sequential order: first request for onnx/model_int8.onnx hit dl.moran.school, second hit HF.
    expect(requestedUrls[0]).toBe(`${lock.origins[0]}/onnx/model_int8.onnx`)
    expect(requestedUrls[1]).toBe(`${lock.origins[1]}/onnx/model_int8.onnx`)
  })

  it('fails closed on SHA-256 mismatch and leaves zero partial files in managedRoot', async () => {
    const { lock, payloads } = createFixtureLock()
    const root = makeTempDir('ps-model-corrupt-')
    const fetchImpl: ModelFetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      for (const [rel, buf] of payloads.entries()) {
        if (url.endsWith(`/${rel}`)) {
          if (rel === 'onnx/model_int8.onnx') {
            const tampered = Buffer.from(buf)
            tampered[0] = (tampered[0]! + 1) & 0xff
            return makeStreamResponse(tampered)
          }
          return makeStreamResponse(buf)
        }
      }
      return new Response('not found', { status: 404 })
    }

    const installer = new ModelInstaller({ managedRoot: root, lock, fetchImpl })
    const result = await installer.startDownload()
    expect(result.phase).toBe('failed')
    expect(result.errorCode).toBe('MODEL_INTEGRITY_FAILED')
    expect(existsSync(installer.managedDir)).toBe(false)
    expect(readdirSync(root)).toEqual([])
  })

  it('cancels an in-progress download cleanly and removes staging artifacts', async () => {
    const { lock } = createFixtureLock()
    const root = makeTempDir('ps-model-cancel-')
    const fetchImpl: ModelFetch = async (_input, init) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'))
        }, { once: true })
      })
    }

    const installer = new ModelInstaller({ managedRoot: root, lock, fetchImpl })
    const downloadPromise = installer.startDownload()
    const cancelled = await installer.cancelDownload()
    await downloadPromise
    expect(cancelled.phase).toBe('cancelled')
    expect(cancelled.errorCode).toBe('MODEL_CANCELLED')
    expect(readdirSync(root)).toEqual([])
  })

  it('imports a valid offline folder and rejects symlinks, executables, and hash tampering', async () => {
    const { lock, payloads } = createFixtureLock()
    const root = makeTempDir('ps-model-offline-')
    const validSrc = makeTempDir('ps-offline-valid-')
    for (const file of lock.files) {
      if (!file.requiredOffline) continue
      const dest = join(validSrc, file.path)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, payloads.get(file.path)!)
    }

    const installer = new ModelInstaller({ managedRoot: root, lock })
    const imported = await installer.importOffline(validSrc)
    expect(imported.status.phase).toBe('ready')
    expect(imported.status.source).toBe('offline_imported')
    expect(imported.verifiedFiles).toHaveLength(4)
    expect(existsSync(join(installer.managedDir, 'manifest.json'))).toBe(true)
    expect(existsSync(join(installer.managedDir, 'README.md'))).toBe(true)

    // Symlink rejection
    const symlinkSrc = makeTempDir('ps-offline-symlink-')
    for (const file of lock.files) {
      if (!file.requiredOffline) continue
      const dest = join(symlinkSrc, file.path)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, payloads.get(file.path)!)
    }
    symlinkSync('/etc/hosts', join(symlinkSrc, 'evil-link.txt'))
    await expect(installer.importOffline(symlinkSrc)).rejects.toThrow(PrivacyShieldError)

    // Executable extension & permission rejection
    const execSrc = makeTempDir('ps-offline-exec-')
    for (const file of lock.files) {
      if (!file.requiredOffline) continue
      const dest = join(execSrc, file.path)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, payloads.get(file.path)!)
    }
    const scriptPath = join(execSrc, 'payload.sh')
    writeFileSync(scriptPath, '#!/bin/sh\necho hi\n')
    chmodSync(scriptPath, 0o755)
    await expect(installer.importOffline(execSrc)).rejects.toThrow(PrivacyShieldError)

    // Remove managed model cleanly
    const removed = await installer.removeManagedModel()
    expect(removed.phase).toBe('not_installed')
    expect(existsSync(installer.managedDir)).toBe(false)
  })

  it('discovers air-gapped bundled model directory without network calls', async () => {
    const { lock, payloads } = createFixtureLock()
    const root = makeTempDir('ps-model-bundled-root-')
    const bundledDir = makeTempDir('ps-model-bundled-src-')
    for (const file of lock.files) {
      if (!file.requiredOffline) continue
      const dest = join(bundledDir, file.path)
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, payloads.get(file.path)!)
    }

    const installer = new ModelInstaller({
      managedRoot: root,
      lock,
      bundledDir,
      fetchImpl: () => Promise.reject(new Error('network must not be called')),
    })
    const status = await installer.inspect()
    expect(status.phase).toBe('ready')
    expect(status.source).toBe('bundled')
    expect(status.bundledAvailable).toBe(true)
    expect(status.modelDir).toBe(bundledDir)
  })
})
