/**
 * Account settings section (`settings.section`, id `account`): the place
 * ui-settings-account's section took upstream, whose row the MoRan layer
 * disables because it reads the DeepSeek account. A signed-in run shows who
 * is signed in (role, school, and a student's classroom; for a training-code run, the profile, training and days
 * left), switch-account, and sign-out; a run that started without
 * signing in shows a sign-in prompt. Profile edits take effect immediately. Other actions use
 * the Desktop shell's own confirmation dialog.
 */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { type MoranAccountInfo, accountDisplayName, accountInitial, runAccountAction, trainingDaysLeft } from './account.ts'
import type { MoranAccountSectionProps } from './contract.ts'
import css from './AccountSection.module.css'

/**
 * Render the account section. The plugin registers it only once the sign-in state is known, so any state other than
 * `account` renders as a run without an account.
 * @param props - the sign-in state hook, the Desktop shell's account actions, and the locale seat.
 * @returns the section.
 */
export function AccountSection({ useAccount, accountActions, t }: MoranAccountSectionProps) {
  const state = useAccount(value => value)
  if (state.kind !== 'account') {
    return (
      <section className={css.section} aria-label={t('account.nav')}>
        <div className={css.signedOut}>
          <div className={css.copy}>
            <span className={css.name}>{t('account.signedOut.title')}</span>
            <span className={css.secondary}>{t('account.signedOut.description')}</span>
          </div>
          <Button variant="primary" className={css.action} onClick={() => { runAccountAction(accountActions, 'signIn') }}>
            {t('account.signIn.moran')}
          </Button>
        </div>
      </section>
    )
  }
  const { account } = state
  const role = account.role === 'teacher' ? t('account.role.teacher') : t('account.role.student')
  const affiliation = account.organization === null ? role : t('account.affiliation', { role, organization: account.organization })
  const daysLeft = account.training === undefined ? null : trainingDaysLeft(account.training)
  const secondary = account.training !== undefined
    ? daysLeft === null ? t('account.training') : t('account.training.left', { days: String(daysLeft) })
    : account.classroom === null ? affiliation : t('account.classroom', { affiliation, classroom: account.classroom })
  return (
    <section className={css.section} aria-label={t('account.nav')}>
      <div className={css.identity}>
        <span className={css.avatar} aria-hidden="true">{accountInitial(account)}</span>
        <div className={css.copy}>
          <span className={css.name}>{accountDisplayName(account)}</span>
          {account.training?.affiliation && <span>{account.training.affiliation}</span>}
          <span className={css.secondary}>{secondary}</span>
        </div>
      </div>
      {account.training !== undefined && accountActions.updateProfile !== undefined &&
        <TrainingProfileEditor account={account} save={accountActions.updateProfile} t={t} />}
      <div className={css.rows}>
        <div className={css.row}>
          <div className={css.copy}>
            <span>{t('account.switch')}</span>
            <span className={css.secondary}>{t('account.switch.description')}</span>
          </div>
          <Button variant="outline" className={css.action} onClick={() => { runAccountAction(accountActions, 'switch') }}>
            {t('account.switch')}
          </Button>
        </div>
        <div className={css.divider} />
        <div className={css.row}>
          <div className={css.copy}>
            <span>{t('account.signOut')}</span>
            <span className={css.secondary}>{t('account.signOut.description')}</span>
          </div>
          <Button variant="outline" className={css.action} onClick={() => { runAccountAction(accountActions, 'signOut') }}>
            {t('account.signOut')}
          </Button>
        </div>
      </div>
    </section>
  )
}

function TrainingProfileEditor({ account, save, t }: {
  account: MoranAccountInfo
  save: NonNullable<MoranAccountSectionProps['accountActions']['updateProfile']>
  t: MoranAccountSectionProps['t']
}) {
  const [draft, setDraft] = useState<{ name: string; affiliation: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const name = draft?.name.trim() ?? ''
  const affiliation = draft?.affiliation.trim() ?? ''
  const ready = name !== '' && affiliation !== '' && (name !== account.name || affiliation !== account.training?.affiliation)
  async function submit() {
    if (!ready || busy) return
    setBusy(true)
    setFailed(false)
    try {
      if (await save({ name, affiliation })) setDraft(null)
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  if (draft === null) return (
    <div className={css.rows}>
      <div className={css.row}>
        <div className={css.copy}>
          <span>{t('profile.title')}</span>
          {account.organization && <span className={css.secondary}>{t('profile.course')} · {account.organization}</span>}
        </div>
        <Button variant="outline" onClick={() => {
          setFailed(false)
          setDraft({ name: account.name ?? '', affiliation: account.training?.affiliation ?? '' })
        }}>{t('profile.edit')}</Button>
      </div>
    </div>
  )
  return (
    <form className={css.rows} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <label className={css.copy}>{t('profile.affiliation')}
        <input autoComplete="off" className={css.input} maxLength={80} required disabled={busy} value={draft.affiliation}
          onChange={(event) => { setDraft({ ...draft, affiliation: event.target.value }) }} />
      </label>
      <label className={css.copy}>{t('profile.name')}
        <input autoComplete="off" className={css.input} maxLength={32} required disabled={busy} value={draft.name}
          onChange={(event) => { setDraft({ ...draft, name: event.target.value }) }} />
      </label>
      {failed && <span role="alert">{t('profile.error')}</span>}
      <div className={css.row}>
        <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(null) }}>{t('profile.cancel')}</Button>
        <Button type="submit" disabled={!ready || busy}>{t('profile.save')}</Button>
      </div>
    </form>
  )
}
