/**
 * `hwp_render` — renders document pages via `rhwp export-png` (with `export-svg` fallback)
 * into multimodal attachments without leaving temporary PNGs in the workspace.
 * @module @morancode/hwp/tools/render
 */

import { basename } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AttachmentId, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-llm'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { HwpKitError } from '../errors.ts'
import { assertReadableHostPath } from '../security.ts'
import type { HwpToolPresentationMeta } from '../types.ts'
import { requireHwpKit, resolveExecCwd, toJsonMeta } from './helpers.ts'

const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const satisfies readonly ImageMediaType[]

/**
 * Create the `hwp_render` multimodal page preview tool.
 * @param ctx - Host plugin context.
 * @returns tool definition ready for registration.
 */
export function createHwpRenderTool(ctx: Context): ToolDefinition {
  return defineTool({
    name: 'hwp_render',
    description: 'Render pages of an HWP/HWPX/HML document as images (PNG via rhwp, SVG fallback) for visual inspection and optional layout-anomaly checks. Leaves no temp files in the workspace.',
    parameters: {
      input: { type: 'string', required: true, description: 'Path to .hwp, .hwpx, or .hml file.' },
      pages: { type: 'array', items: { type: 'integer' }, description: 'Zero-based page indices to render (defaults to first 8).' },
      dpi: { type: 'integer', description: 'Optional render DPI for PNG output.' },
      checkAnomalies: { type: 'boolean', description: 'Include layout-anomaly summary alongside rendered pages.' },
      password: { type: 'string', description: 'Optional password passed via --password-stdin (never logged).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          images: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                page: { type: 'integer', required: true },
                attachmentId: { type: 'string', required: true },
                mediaType: { type: 'string', enum: IMAGE_MEDIA_TYPES, required: true },
                bytes: { type: 'integer', required: true },
                width: { type: 'integer', required: true },
                height: { type: 'integer', required: true },
              },
            },
          },
          meta: { type: 'object', additionalProperties: true, required: true },
        },
      },
      render: (_args, value) => [
        { type: 'text', text: value.text },
        ...value.images.map(img => ({
          type: 'image' as const,
          attachment: {
            attachmentId: brandString<AttachmentId>(img.attachmentId),
            mediaType: img.mediaType,
            bytes: img.bytes,
            width: img.width,
            height: img.height,
          },
        })),
      ],
      presentationMeta: (_args, value) => value.meta,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const kit = requireHwpKit(ctx)
      const cwd = await resolveExecCwd(ctx, exec)
      const target = await assertReadableHostPath(ctx, args.input, { cwd, signal: exec.signal })
      const rendered = await kit.runner.renderPages(target.hostPath, {
        pages: args.pages,
        dpi: args.dpi,
        checkAnomalies: args.checkAnomalies ?? true,
        password: args.password,
        signal: exec.signal,
      })

      const savedImages: Array<{
        page: number
        attachmentId: string
        mediaType: 'image/png' | 'image/jpeg' | 'image/webp'
        bytes: number
        width: number
        height: number
      }> = []

      const attachments = ctx.get('attachments')
      const llm = ctx.get('llm')
      const agent = exec.agent
      let canAttachImages = false
      if (rendered.format === 'png' && attachments !== undefined && llm !== undefined && agent !== undefined) {
        const header = agent.session.requestHeader()?.config
        const model = header?.model ?? agent.options.model
        const provider = header?.provider ?? agent.options.provider
        if (provider !== undefined && model !== undefined) {
          const info = await llm.resolveModelInfo(provider, model, exec.signal).catch(() => undefined)
          canAttachImages = info?.inputModalities?.includes('image') === true
        }
      }

      if (canAttachImages && attachments !== undefined) {
        const stem = basename(target.hostPath)
        let refs: readonly ImageAttachmentRef[]
        try {
          refs = await attachments.saveImages(rendered.pages.map(item => ({
            data: new Uint8Array(item.data),
            mediaType: 'image/png' as const,
            name: `${stem}-p${String(item.page + 1)}.png`,
          })))
        } catch (error) {
          throw new HwpKitError('output-too-large', error instanceof Error ? error.message : String(error), undefined, { cause: error })
        }
        rendered.pages.forEach((item, idx) => {
          const ref = refs[idx]
          if (ref !== undefined && ref.mediaType !== 'image/gif') {
            savedImages.push({
              page: item.page,
              attachmentId: ref.attachmentId,
              mediaType: ref.mediaType,
              bytes: ref.bytes,
              width: ref.width,
              height: ref.height,
            })
          }
        })
      }

      const anomalyLines = rendered.anomalies.map(a => `- ${String(a.page + 1)}쪽 [${a.kind}]: ${a.message}`)
      const summaryLines = [
        `렌더링 완료 (${rendered.format.toUpperCase()}, 총 ${String(rendered.pageCount)}쪽 중 ${String(rendered.pages.length)}쪽)`,
        ...(savedImages.length > 0 ? [`첨부 이미지 ${String(savedImages.length)}건`] : rendered.format === 'svg' ? ['SVG 대체 경로로 렌더링했습니다(PNG 미지원 또는 실패).'] : ['현재 모델이 이미지 입력을 지원하지 않아 요약만 반환합니다.']),
        anomalyLines.length > 0
          ? `레이아웃 경고 ${String(anomalyLines.length)}건:\n${anomalyLines.join('\n')}`
          : '레이아웃 이상 없음 (여백 초과·겹침 0건)',
      ]
      const meta: HwpToolPresentationMeta = {
        toolName: 'hwp_render',
        status: rendered.anomalies.length > 0 ? 'warn' : 'ok',
        path: target.hostPath,
        counts: { anomalies: rendered.anomalies.length },
        details: summaryLines,
      }
      return { text: summaryLines.join('\n'), images: savedImages, meta: toJsonMeta(meta) }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Render ${args.input}`,
      kind: 'read',
      locations: [{ path: args.input }],
    }),
  })
}
