/**
 * w9 활동 카드: 맡길 일 나누기(시안 `.who2`), 완료 기준과 계획(`critList(null)` → 계획 승인), 기준으로 확인(`critList([...])`).
 * 계획은 MoRanCode 계획 모드(`/plan`, `exit_plan_mode` 승인)를 그대로 쓴다. 완료 기준 카드는 모델이 보는 카드라 계획에 기준이 들어간다.
 */

import { useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CriteriaPlanCard, TaskOwner } from '@morancode/literacy/types'
import { Frame, Intro, type LessonCardProps } from './cards-w7.tsx'
import { LessonIcon } from './icons.tsx'
import css from './Lesson.module.css'
import { approvedPlanAfter, didLine, latestCard, OWNERS, type LessonT } from './model.ts'
import { SaveRow, Segmented, TextField, useSave } from './parts.tsx'

/**
 * 글 목록 칸: 줄마다 입력과 빼기, 끝에 더하기.
 * @param props - 값, 바뀐 값, 줄 이름표, 자리 글, 더하기 · 빼기 글, 줄 오른쪽에 둘 것.
 * @returns 목록.
 */
function ListEditor(props: {
  readonly items: readonly string[]
  readonly onChange: (items: readonly string[]) => void
  readonly label: (index: number) => string
  readonly placeholder: string
  readonly add: string
  readonly remove: string
  readonly trailing?: (index: number) => ReactNode
}): ReactNode {
  const set = (index: number, value: string): void => { props.onChange(props.items.map((item, at) => at === index ? value : item)) }
  return (
    <>
      <div className={css.who}>
        {props.items.map((item, index) => [
          <div key={`t${String(index)}`}>
            <input
              className={css.inline}
              aria-label={props.label(index)}
              placeholder={props.placeholder}
              value={item}
              onChange={(event) => { set(index, event.target.value) }}
            />
            {props.items.length > 1 && (
              <Button variant="ghost" size="sm" aria-label={`${props.remove} · ${props.label(index)}`} onClick={() => { props.onChange(props.items.filter((_, at) => at !== index)) }}>
                <LessonIcon name="xC" size={14} />
              </Button>
            )}
          </div>,
          <div key={`s${String(index)}`}>{props.trailing?.(index)}</div>,
        ])}
      </div>
      <div className={css.actions} style={{ justifyContent: 'flex-start' }}>
        <Button variant="outline" size="sm" onClick={() => { props.onChange([...props.items, '']) }}>{props.add}</Button>
      </div>
    </>
  )
}

/**
 * 맡길 일 나누기: 일마다 나 · 함께 · AI와 이유. 이유 칸 하나를 모든 일의 이유로 남긴다(시안 `field('이유', …)`).
 * @param props - 카드 값.
 * @returns 카드.
 */
export function DivideWorkCard(props: LessonCardProps): ReactNode {
  const { t } = props
  const [tasks, setTasks] = useState<readonly string[]>([''])
  const [owners, setOwners] = useState<readonly (TaskOwner | null)[]>([null])
  const [reason, setReason] = useState('')
  const save = useSave()
  const filled = tasks.map((task, index) => ({ task: task.trim(), owner: owners[index] ?? null })).filter(row => row.task !== '')
  const ready = filled.length > 0 && filled.every(row => row.owner !== null) && reason.trim() !== ''
  const submit = async (): Promise<boolean> => await props.actions.submit({
    kind: 'work-division',
    tasks: filled.map(row => ({ task: row.task, owner: row.owner as TaskOwner, reason: reason.trim() })),
  }) && await props.actions.advance()
  const changeTasks = (next: readonly string[]): void => {
    // 지운 줄의 주인도 같은 자리에서 빠진다.
    if (next.length < tasks.length) {
      const removed = tasks.findIndex((task, index) => next[index] !== task)
      setOwners(owners.filter((_, index) => index !== removed))
    } else if (next.length > tasks.length) {
      setOwners([...owners, null])
    }
    setTasks(next)
  }
  return (
    <Frame props={props}>
      <Intro text={props.activity.card} />
      <ListEditor
        items={tasks}
        onChange={changeTasks}
        label={() => t('divide.task')}
        placeholder={t('divide.taskPlaceholder')}
        add={t('divide.add')}
        remove={t('divide.remove')}
        trailing={index => (
          <Segmented
            label={t('divide.task')}
            options={OWNERS.map(owner => ({ value: owner, label: t(`owner.${owner}`) }))}
            value={owners[index] ?? null}
            onChange={(owner) => { setOwners(owners.map((value, at) => at === index ? owner : value)) }}
          />
        )}
      />
      <TextField label={t('divide.reason')} value={reason} onChange={setReason} />
      <SaveRow label={t('action.save')} disabled={!ready} save={save} onSave={submit} t={t} />
    </Frame>
  )
}

/**
 * 완료 기준 목록(시안 `critList()`).
 * @param props - 기준, 기준마다 맞음 여부(없으면 판정 전), 틀린 기준 아래 글, 번역 함수.
 * @returns 목록.
 */
export function CriteriaList(props: {
  readonly criteria: readonly string[]
  readonly met?: readonly (boolean | null)[]
  readonly t: LessonT
  readonly trailing?: (index: number) => ReactNode
}): ReactNode {
  return (
    <ol className={css.crit}>
      {props.criteria.map((criterion, index) => {
        const met = props.met?.[index] ?? null
        return (
          <li key={index} className={`${css.critItem} ${met === true ? css.met : met === false ? css.unmet : ''}`}>
            <LessonIcon name={met === true ? 'checkC' : met === false ? 'xC' : 'circle'} size={16} />
            <span className={css.critText}>{criterion}</span>
            {props.trailing === undefined ? <span className={css.critNo}>{props.t('criteria.item', { n: index + 1 })}</span> : props.trailing(index)}
          </li>
        )
      })}
    </ol>
  )
}

/**
 * 완료 기준과 계획: 기준을 먼저 남기면 `/plan` 초안을 넣어 계획 모드로 잇고, 계획을 승인하면 계획 줄과 함께 승인을 남긴다.
 * @param props - 카드 값.
 * @returns 카드.
 */
export function CriteriaPlanCardView(props: LessonCardProps): ReactNode {
  const { t, state, activity, actions } = props
  const saved = latestCard(state, activity.order, 'criteria-plan')
  const [criteria, setCriteria] = useState<readonly string[]>(['', '', ''])
  const save = useSave()
  if (saved === undefined) {
    const filled = criteria.map(item => item.trim()).filter(item => item !== '')
    const submit = async (): Promise<boolean> => {
      if (!await actions.submit({ kind: 'criteria-plan', criteria: filled, plan: [], approved: false })) return false
      actions.draft(`/plan ${t('criteria.planPrompt')}`)
      return true
    }
    return (
      <Frame props={props}>
        <Intro text={activity.card} />
        <ListEditor
          items={criteria}
          onChange={setCriteria}
          label={index => t('criteria.item', { n: index + 1 })}
          placeholder={t('criteria.placeholder')}
          add={t('criteria.add')}
          remove={t('criteria.remove')}
          trailing={index => <span className={css.critNo}>{t('criteria.item', { n: index + 1 })}</span>}
        />
        <SaveRow label={t('action.save')} disabled={filled.length === 0} save={save} onSave={submit} t={t} />
      </Frame>
    )
  }
  const plan = approvedPlanAfter(props.transcript, saved.time)
  const approve = async (lines: readonly string[]): Promise<boolean> => {
    const card: CriteriaPlanCard = { ...saved.card, plan: lines, approved: true }
    return await actions.submit(card) && await actions.advance()
  }
  return (
    <Frame props={props}>
      <CriteriaList criteria={saved.card.criteria} t={t} />
      {plan === null
        ? (
          <>
            <p className={css.hint}>{t('criteria.waiting')}</p>
            <div className={css.actions}>
              <Button variant="outline" size="sm" onClick={() => { actions.draft(`/plan ${t('criteria.planPrompt')}`) }}>{t('criteria.plan')}</Button>
            </div>
          </>
        )
        : <SaveRow label={t('action.next')} disabled={false} save={save} onSave={() => approve(plan)} t={t} />}
    </Frame>
  )
}

/**
 * 기준으로 확인: 남긴 완료 기준마다 맞음 · 틀림. 틀린 기준은 '고쳐 달라고 하기'로 입력창 초안이 되고,
 * AI가 만든 `.html` 파일은 미리보기로 연다.
 * @param props - 카드 값.
 * @returns 카드.
 */
export function CriteriaCheckCard(props: LessonCardProps): ReactNode {
  const { t, state, actions } = props
  const criteria = state.binding.activities.flatMap(activity => latestCard(state, activity.order, 'criteria-plan')?.card.criteria ?? [])
  const [met, setMet] = useState<readonly (boolean | null)[]>(() => criteria.map(() => null))
  const save = useSave()
  const pages = [...new Set(props.transcript.tools.map(call => didLine(call, null)).filter(line => line.category === 'write' && line.target.endsWith('.html')).map(line => line.target))]
  const unmet = criteria.filter((_, index) => met[index] === false)
  const submit = async (): Promise<boolean> => await actions.submit({
    kind: 'criteria-check',
    results: criteria.map((criterion, index) => ({ criterion, met: met[index] === true })),
  }) && await actions.advance()
  return (
    <Frame props={props}>
      <Intro text={props.activity.card} />
      <CriteriaList
        criteria={criteria}
        met={met}
        t={t}
        trailing={index => (
          <Segmented
            label={t('criteria.item', { n: index + 1 })}
            options={[{ value: 'met', label: t('check.met') }, { value: 'unmet', label: t('check.unmet') }]}
            value={met[index] === true ? 'met' : met[index] === false ? 'unmet' : null}
            onChange={(value) => { setMet(met.map((item, at) => at === index ? value === 'met' : item)) }}
          />
        )}
      />
      <SaveRow
        label={t('action.save')}
        disabled={criteria.length === 0 || met.some(item => item === null)}
        save={save}
        onSave={submit}
        t={t}
        extra={(
          <>
            {pages.map(page => (
              <Button key={page} variant="ghost" size="sm" onClick={() => { actions.openFile(page) }}><LessonIcon name="eye" size={14} />{page}</Button>
            ))}
            <Button variant="ghost" size="sm" onClick={() => { actions.openTab('did') }}><LessonIcon name="list" size={14} />{t('tab.did')}</Button>
            <Button
              variant="outline"
              size="sm"
              disabled={unmet.length === 0}
              onClick={() => { actions.draft(unmet.map(criterion => t('check.draft', { criterion })).join('\n')) }}
            >
              {t('check.fix')}
            </Button>
          </>
        )}
      />
    </Frame>
  )
}
