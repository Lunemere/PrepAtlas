import { useState } from 'react'
import { tx } from '@shared/i18n'
import { api } from '../app/api'
import { boot, run, useStore } from '../app/store'
import { Logo } from '../components/brand'
import { Act, Button, cx, Field, Input } from '../components/ui'
import { InstallAgent, ProfileForm } from './Agents'
import { LanguagePicker } from './Settings'

/** 首次使用：选择资料库 → 准备 agent → 新建科目 */
export function Welcome() {
  const { vault, defaultVault, agents, settings, subjects } = useStore(), [ready, setReady] = useState(settings.profiles.length > 0), [name, setName] = useState('')
  const step = !vault ? 0 : !ready ? 1 : 2, use = (root: string, create: boolean) => run(async () => { await api.openVault(root, create); await boot() })
  return <main className="scroll relative flex h-full justify-center"><div className="titlebar absolute inset-x-0 top-0 h-12" /><div className="relative w-full max-w-xl px-6 pt-16 pb-14">
    <div className="flex items-start justify-between"><h1 className="flex items-center gap-3.5 text-3xl font-semibold tracking-tight"><Logo size={48} />PrepAtlas</h1><div className="w-32"><LanguagePicker /></div></div><p className="mt-4 text-base text-ink2">{tx`把课件、作业和往年题整理成知识文档、题库和题型解法。`}</p>
    <ol className="mt-9 flex gap-6">{[tx`选择资料库`, tx`准备 AI`, tx`新建科目`].map((t, i) => <li key={t} aria-current={i === step ? 'step' : undefined} className={cx('flex items-center gap-2', i === step ? 'font-semibold' : 'text-ink3')}><span className={cx('inline-flex size-6 items-center justify-center rounded-full text-[13px] tabular-nums', i === step ? 'bg-accent text-accent-ink' : i < step ? 'bg-accent-soft text-accent-text' : 'bg-ink/7')}>{i + 1}</span>{t}</li>)}</ol>
    <div className="mt-5 rounded-xl border border-line bg-panel p-6 shadow-sheet">
      {step === 0 && <div className="space-y-4"><p>{tx`资料库是一个普通文件夹，所有内容都以 Markdown 和原文件的形式保存在里面。请避免放在正在同步的网盘中。`}</p><p className="break-all text-ink2">{tx`默认位置：${defaultVault}`}</p><div className="flex gap-2"><Act kind="primary" run={() => use(defaultVault, true)}>{tx`使用默认位置`}</Act><Act run={async () => { const f = await run(() => api.chooseFolder()); if (f) await use(f, false) }}>{tx`选择其他文件夹`}</Act></div></div>}
      {step === 1 && (agents === null ? <p className="text-ink2">{tx`正在检测 Claude Code 和 Codex…`}</p> : <div className="space-y-5">{agents.some(a => a.ok) ? <ProfileForm onSaved={() => setReady(true)} /> : <><p>{tx`转写、整理、解题和对话都由本机的 AI agent 完成。电脑上没有找到可用的 Claude Code 或 Codex。`}</p><InstallAgent /></>}<div className="border-t border-line pt-3"><Button kind="ghost" onClick={() => setReady(true)}>{tx`以后再设置`}</Button></div></div>)}
      {step === 2 && <form className="space-y-4" onSubmit={e => { e.preventDefault(); void run(async () => { const s = await api.createSubject(name); try { localStorage.setItem('subject', s.id) } catch { /* 仅为方便 */ } await boot() }) }}><Field label={subjects.length ? tx`新科目名称` : tx`第一个科目叫什么？`}><Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={tx`例如：概率论与数理统计`} /></Field><Button kind="primary" type="submit" disabled={!name.trim()}>{tx`创建科目`}</Button></form>}
    </div>
  </div></main>
}
