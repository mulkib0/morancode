/**
 * `hwp_preset` — lists, inspects, registers from existing HWP/HWPX files, renames,
 * and deletes reusable document presets across `workspace > profile > builtin`.
 * @module @morancode/hwp/tools/preset-tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { HwpKitError } from '../errors.ts'
import { assertReadableHostPath, isSessionReadOnly } from '../security.ts'
import type { HwpPresetScope, HwpToolPresentationMeta } from '../types.ts'
import { boundedJson, requireHwpKit, resolveExecCwd, toJsonMeta } from './helpers.ts'

/**
 * Create the `hwp_preset` preset management tool.
 * @param ctx - Host plugin context.
 * @returns tool definition ready for registration.
 */
export function createHwpPresetTool(ctx: Context): ToolDefinition {
  return defineTool({
    name: 'hwp_preset',
    description: 'Manage reusable HWP/HWPX document presets (workspace > profile > builtin precedence). Supports list, get, register_from_file, rename, and delete.',
    parameters: {
      action: { type: 'string', required: true, enum: ['list', 'get', 'register_from_file', 'rename', 'delete'], description: 'Preset action.' },
      id: { type: 'string', description: 'Preset id or name (for get, rename, delete).' },
      scope: { type: 'string', enum: ['builtin', 'profile', 'workspace'], description: 'Scope filter (list) or target tier (register/rename/delete).' },
      filePath: { type: 'string', description: 'Existing .hwp or .hwpx file path for register_from_file.' },
      name: { type: 'string', description: 'Display name for register_from_file or rename.' },
      category: { type: 'string', description: 'Optional category label for register_from_file.' },
      description: { type: 'string', description: 'Optional description for register_from_file.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          meta: { type: 'object', additionalProperties: true, required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (_args, value) => value.meta,
    },
    isConcurrencySafe: args => args.action === 'list' || args.action === 'get',
    async execute(args, exec) {
      const kit = requireHwpKit(ctx)
      const cwd = await resolveExecCwd(ctx, exec)
      const readOnly = isSessionReadOnly(ctx, exec.agent?.session)

      if (args.action === 'list') {
        const list = kit.presets.list(cwd, args.scope)
          .map(({ thumbnailSvg: _thumb, ...rest }) => rest)
        const meta: HwpToolPresentationMeta = {
          toolName: 'hwp_preset',
          status: 'info',
          details: [`서식 ${String(list.length)}종 (작업 폴더 → 프로필 → 내장 순)`],
        }
        return { text: boundedJson({ count: list.length, presets: list }), meta: toJsonMeta(meta) }
      }

      if (args.action === 'get') {
        if (!args.id) throw new HwpKitError('plan-invalid', 'get 액션에는 id(또는 이름)가 필요합니다.')
        const detail = kit.presets.get(args.id, cwd)
        if (detail === undefined) throw new HwpKitError('invalid-document', `서식 "${args.id}"을(를) 찾지 못했습니다.`)
        const { thumbnailSvg: _thumb, ...safe } = detail
        const meta: HwpToolPresentationMeta = {
          toolName: 'hwp_preset',
          status: 'info',
          path: detail.templatePath,
          counts: { fields: detail.fields.length },
          details: [`${detail.name} · ${detail.scope} · ${String(detail.pageCount)}쪽`],
        }
        return { text: boundedJson(safe), meta: toJsonMeta(meta) }
      }

      if (readOnly) {
        throw new HwpKitError('permission-denied', '읽기 전용 세션에서는 서식을 등록·변경·삭제할 수 없습니다.')
      }

      if (args.action === 'register_from_file') {
        if (!args.filePath) throw new HwpKitError('plan-invalid', 'register_from_file에는 filePath가 필요합니다.')
        const target = await assertReadableHostPath(ctx, args.filePath, { cwd, signal: exec.signal })
        const scope = args.scope === 'workspace' ? 'workspace' : 'profile'
        const saved = await kit.presets.registerFromFile(kit.runner, target.hostPath, {
          name: args.name ?? '',
          scope,
          workspaceRoot: cwd,
          category: args.category,
          description: args.description,
          signal: exec.signal,
        })
        const { thumbnailSvg: _thumb, ...safe } = saved
        const meta: HwpToolPresentationMeta = {
          toolName: 'hwp_preset',
          status: 'ok',
          counts: { fields: saved.fields.length },
          details: [`서식 등록 완료: ${saved.name} (${saved.scope})`],
        }
        return { text: boundedJson(safe), meta: toJsonMeta(meta) }
      }

      if (args.action === 'rename') {
        if (!args.id || !args.name) throw new HwpKitError('plan-invalid', 'rename에는 id와 name이 필요합니다.')
        const targetScope: HwpPresetScope = args.scope === 'workspace' ? 'workspace' : args.scope === 'builtin' ? 'builtin' : 'profile'
        const updated = kit.presets.rename(args.id, targetScope, args.name, cwd)
        const { thumbnailSvg: _thumb, ...safe } = updated
        const meta: HwpToolPresentationMeta = {
          toolName: 'hwp_preset',
          status: 'ok',
          details: [`서식 이름 변경: ${updated.name}`],
        }
        return { text: boundedJson(safe), meta: toJsonMeta(meta) }
      }

      if (!args.id) throw new HwpKitError('plan-invalid', 'delete에는 id가 필요합니다.')
      const delScope: HwpPresetScope = args.scope === 'workspace' ? 'workspace' : args.scope === 'builtin' ? 'builtin' : 'profile'
      kit.presets.delete(args.id, delScope, cwd)
      const meta: HwpToolPresentationMeta = {
        toolName: 'hwp_preset',
        status: 'ok',
        details: [`서식 삭제 완료: ${args.id} (${delScope})`],
      }
      return { text: boundedJson({ deleted: true, id: args.id, scope: delScope }), meta: toJsonMeta(meta) }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Preset ${args.action}${args.id ? ` (${args.id})` : ''}`,
      kind: args.action === 'list' || args.action === 'get' ? 'read' : 'edit',
    }),
  })
}
