import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { provideWorkingDirectoryFixture, unsupportedInbox, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentRegistry, { agentEvents, type Agent, type PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as toolSkill from '@deepseek-ai/dsh-tool-skill'

const tempDirs: string[] = []
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `moran-skill-budget-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

async function writeSkill(root: string, name: string, description: string, body: string): Promise<void> {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`)
}

async function setup(home: string, config: toolSkill.Config = {}): Promise<Context> {
  const ctx = new Context()
  provideWorkingDirectoryFixture(ctx, home)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(SkillFileSystem, { dshHome: join(home, '.dsh'), agentsHome: join(home, '.agents'), watch: false })
  await ctx.plugin(toolSkill, config)
  return ctx
}

function makeAgent(cwd: string): Agent {
  const id = SessionId(`moran-skill-budget-${cwd}`)
  const session = Session.create(id, [], {
    version: SESSION_FORMAT_VERSION, id, createdAt: 0, cwd, isSeeded: false,
  })
  return {
    ctx: new Context(),
    id,
    options: {},
    session,
    model: unsupportedModel(),
    inbox: unsupportedInbox(),
    status: 'idle',
    send: () => {},
    followup: () => {},
    steer: () => {},
    inject: () => { throw new Error('unexpected inject') },
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
}

async function runPreStep(ctx: Context, agent: Agent, text = 'hello'): Promise<PreStepDecision> {
  const message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
  return agentEvents(ctx, agent).waterfall(
    'agent/pre-step',
    {
      turn: 1,
      step: 1,
      messages: [message],
      signal: new AbortController().signal,
      modelSelection: { provider: 'moran', model: 'superfast' },
    },
    () => Promise.resolve({ kind: 'enter' as const, messages: [message], startsRequestSeries: true as const }),
  )
}

describe('tool-skill catalog total character budget', () => {
  it('caps total rendered catalog entries to catalogMaxChars and records omittedCount', async () => {
    const home = await makeTempDir('cap')
    const skillsRoot = join(home, '.agents', 'skills')
    for (let index = 1; index <= 10; index += 1) {
      const padded = String(index).padStart(2, '0')
      await writeSkill(skillsRoot, `skill-${padded}`, `Description for skill ${padded} `.repeat(3), `Body ${padded}`)
    }

    const ctx = await setup(home, { catalogMaxChars: 240 })
    const agent = makeAgent(home)
    const decision = await runPreStep(ctx, agent)
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return

    const catalog = decision.messages.find(msg => msg.source.kind === 'skill-catalog')
    expect(catalog).toBeDefined()
    expect(catalog?.source.kind).toBe('skill-catalog')
    if (catalog === undefined || catalog.source.kind !== 'skill-catalog') return

    expect(catalog.source.entries.length).toBeGreaterThan(0)
    expect(catalog.source.entries.length).toBeLessThan(10)
    expect(catalog.source.omittedCount).toBe(10 - catalog.source.entries.length)
    const text = catalog.content[0]?.type === 'text' ? catalog.content[0].text : ''
    expect(text).toContain(`${catalog.source.omittedCount} additional skills were omitted`)

    // Omitted skills remain directly loadable by exact name via the skill tool.
    const omittedSkill = await ctx.skills.get('skill-10', { cwd: home, scope: agent })
    expect(omittedSkill?.content).toContain('Body 10')

    await ctx.fiber.dispose()
  })

  it('omits omittedCount when all skills fit within catalogMaxChars', async () => {
    const home = await makeTempDir('fits')
    await writeSkill(join(home, '.agents', 'skills'), 'alpha', 'Short description.', 'Alpha body')

    const ctx = await setup(home, { catalogMaxChars: 4096 })
    const agent = makeAgent(home)
    const decision = await runPreStep(ctx, agent)
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return

    const catalog = decision.messages.find(msg => msg.source.kind === 'skill-catalog')
    expect(catalog?.source).toEqual({
      kind: 'skill-catalog',
      form: 'catalog',
      entries: [{ name: 'alpha', description: 'Short description.' }],
    })
    const text = catalog?.content[0]?.type === 'text' ? catalog.content[0].text : ''
    expect(text).not.toContain('omitted to stay within the catalog size budget')

    await ctx.fiber.dispose()
  })

  it('rejects catalogMaxChars below 64', async () => {
    const home = await makeTempDir('invalid')
    await expect(setup(home, { catalogMaxChars: 63 })).rejects.toThrow('greater than or equal to 64')
  })

  it('bounds large Korean skill catalogs under the default 16 KiB character cap', async () => {
    const home = await makeTempDir('default-cap')
    const skillsRoot = join(home, '.agents', 'skills')
    const koreanDesc = '모란코드 연수 현장 한국어 스킬 설명 문장입니다. '.repeat(14)
    for (let index = 1; index <= 80; index += 1) {
      const padded = String(index).padStart(3, '0')
      await writeSkill(skillsRoot, `korean-skill-${padded}`, `스킬 ${padded} ${koreanDesc}`, `Body ${padded}`)
    }

    const ctx = await setup(home)
    const agent = makeAgent(home)
    const decision = await runPreStep(ctx, agent)
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return

    const catalog = decision.messages.find(msg => msg.source.kind === 'skill-catalog')
    expect(catalog?.source.kind).toBe('skill-catalog')
    if (catalog === undefined || catalog.source.kind !== 'skill-catalog') return

    expect(catalog.source.entries.length).toBeGreaterThan(0)
    expect(catalog.source.entries.length).toBeLessThan(80)
    expect(catalog.source.omittedCount).toBe(80 - catalog.source.entries.length)
    const text = catalog.content[0]?.type === 'text' ? catalog.content[0].text : ''
    // Default cap is 16,384 chars for entries plus a small framing header/footer.
    expect(text.length).toBeLessThan(18_500)

    await ctx.fiber.dispose()
  })
})
