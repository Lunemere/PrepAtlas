import { Download, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { tx } from '@shared/i18n'
import type { AgentKind, AgentProfile, AgentTest, TaskKind } from '@shared/types'
import { TASK_HINT, TASK_LABEL } from '@shared/types'
import { api } from '../app/api'
import { confirm, patch, refreshAgents, run, saveSettings, useStore } from '../app/store'
import { Act, Badge, Button, Field, IconButton, Input, Notice, Select } from '../components/ui'

export const AGENT: Record<AgentKind, string> = { 'claude-code': 'Claude Code', codex: 'Codex' }
const newProfile = (p: Partial<AgentProfile>): AgentProfile => ({ id: `p${Date.now().toString(36)}`, name: '', agent: 'claude-code', install: 'builtin', auth: 'api_key', ...p })
async function saveProfile(p: AgentProfile, key?: string): Promise<void> {
  const s = useStore.getState().settings, rest = s.profiles.filter(x => x.id !== p.id), i = s.profiles.findIndex(x => x.id === p.id), profiles = i < 0 ? [...rest, p] : s.profiles.map(x => (x.id === p.id ? p : x))
  await saveSettings({ profiles, defaultProfileId: s.defaultProfileId ?? p.id }); if (key !== undefined && key.trim()) patch({ settings: await api.setProfileKey(p.id, key) })
}

/** 在软件自己的目录里安装 Claude Code */
export function InstallAgent({ onDone }: { onDone?(): void }) {
  const inst = useStore(s => s.install), busy = inst && !inst.done
  useEffect(() => { if (inst?.done && !inst.error) onDone?.() }, [inst?.done]) // eslint-disable-line
  if (busy) return <div className="space-y-2 rounded-md bg-panel2 p-3"><div className="flex items-center justify-between gap-3"><span aria-live="polite">{inst.message}</span><Button small onClick={() => void api.cancelInstall()}>{tx`取消`}</Button></div><div className="h-1.5 overflow-hidden rounded bg-line" role="progressbar" aria-valuenow={inst.percent ?? 0} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-accent transition-[width]" style={{ width: `${inst.percent ?? 0}%` }} /></div></div>
  return <div className="space-y-3">
    {inst?.error && <Notice tone="red">{inst.error}</Notice>}
    <p className="text-ink2">{tx`从 Anthropic 官方服务器下载原版 Claude Code（约 320 MB），放在 PrepAtlas 自己的数据文件夹里，不改动电脑上的其他设置，也不影响你已安装的版本。`}</p>
    <Button kind="primary" onClick={() => { patch({ install: { message: tx`正在准备`, percent: 0 } }); void run(() => api.installAgent()) }}><Download size={15} />{inst?.error ? tx`重新安装` : tx`下载并安装`}</Button>
  </div>
}

function Login({ install }: { install: 'builtin' | 'system' }) {
  const l = useStore(s => s.login), [code, setCode] = useState(''), url = l?.output.match(/https:\/\/\S+/)?.[0]
  const go = (k: 'claudeai' | 'console') => { patch({ login: { output: '' } }); void run(() => api.login(install, k)) }
  if (l && !l.done) return <div className="space-y-2 rounded-md bg-panel2 p-3"><p>{tx`请在浏览器中完成登录。`}{url && <>{tx`没有自动打开时，`}<a className="text-accent-text underline" href={url} target="_blank" rel="noreferrer">{tx`点这里打开登录页`}</a>{tx`。`}</>}</p><form className="flex gap-2" onSubmit={e => { e.preventDefault(); void api.loginInput(code); setCode('') }}><Input aria-label={tx`登录码`} placeholder={tx`网页给出登录码时，粘贴到这里`} value={code} onChange={e => setCode(e.target.value)} /><Button type="submit" disabled={!code.trim()}>{tx`提交`}</Button><Button onClick={() => { void api.cancelLogin(); patch({ login: null }) }}>{tx`取消`}</Button></form></div>
  return <div className="space-y-2">{l?.done && !l.ok && <Notice tone="red">{tx`登录没有完成`}</Notice>}<div className="flex gap-2"><Button onClick={() => go('claudeai')}>{tx`用 Claude 账号登录`}</Button><Button onClick={() => go('console')}>{tx`用 Anthropic Console 登录`}</Button></div><p className="text-[13px] text-ink2">{tx`登录由 Claude Code 自己完成，PrepAtlas 不读取登录凭据。`}</p></div>
}

export function ProfileForm({ initial, onSaved, onCancel }: { initial?: AgentProfile; onSaved(): void; onCancel?(): void }) {
  const agents = useStore(s => s.agents) ?? [], first = agents.find(a => a.ok), [p, set] = useState<AgentProfile>(initial ?? newProfile(first ? { agent: first.agent, install: first.install, auth: first.loggedIn ? 'agent_login' : 'api_key' } : {})), [key, setKey] = useState(''), [res, setRes] = useState<AgentTest | null>(null), [testing, setTesting] = useState(false), up = (x: Partial<AgentProfile>) => { set({ ...p, ...x }); setRes(null) }
  const cur = agents.find(a => a.agent === p.agent && a.install === p.install), sources = agents.map(a => ({ value: `${a.agent}|${a.install}`, label: tx`${AGENT[a.agent]} ${a.version}（${a.install === 'builtin' ? tx`软件内` : tx`电脑上已有`}）` })), claude = p.agent === 'claude-code'
  if (!sources.some(s => s.value === `${p.agent}|${p.install}`)) sources.unshift({ value: `${p.agent}|${p.install}`, label: tx`${AGENT[p.agent]}（${p.install === 'builtin' ? tx`软件内，未安装` : tx`没有找到`}）` })
  const incomplete = p.auth === 'api_key' ? !p.hasKey && !key.trim() : !cur?.loggedIn, unsaved = !initial || !!key.trim() || JSON.stringify(p) !== JSON.stringify(initial)
  const filled = (): AgentProfile => ({ ...p, name: p.name.trim() || `${AGENT[p.agent]}${p.model ? ` · ${p.model}` : ''}`, model: p.model?.trim() || undefined, baseUrl: p.auth === 'api_key' ? p.baseUrl?.trim() || undefined : undefined }), newKey = p.auth === 'api_key' ? key : undefined
  const save = async () => { await saveProfile(filled(), newKey); onSaved() }
  const test = async () => { setRes(null); setTesting(true); try { setRes(await api.testProfile(filled(), newKey)) } finally { setTesting(false) } }
  return <div className="space-y-4"><fieldset disabled={testing} className="min-w-0 space-y-4">
    <div className="grid grid-cols-[3fr_2fr] gap-4">
      <Field label={tx`使用的 agent`}><Select className="w-full" value={`${p.agent}|${p.install}`} onChange={v => { const [agent, install] = v.split('|') as [AgentKind, 'builtin' | 'system']; up({ agent, install, baseUrl: undefined, model: undefined }) }} options={sources} /></Field>
      <Field label={tx`名称`}><Input value={p.name} placeholder={AGENT[p.agent]} onChange={e => up({ name: e.target.value })} /></Field>
    </div>
    {cur && !cur.ok && <Notice tone="red">{cur.message}</Notice>}
    <fieldset className="space-y-2"><legend className="mb-1 font-medium">{tx`认证方式`}</legend>
      <div className="flex gap-5">{([['api_key', tx`填写 API Key`], ['agent_login', p.install === 'system' ? tx`沿用它现有的登录或设置` : tx`使用账号登录`]] as const).map(([v, l]) => <label key={v} className="flex items-center gap-1.5"><input type="radio" name="auth" className="accent-accent" checked={p.auth === v} onChange={() => up({ auth: v })} />{l}</label>)}</div>
    </fieldset>
    {p.auth === 'api_key' ? <>
      <Field label="API Key" hint={p.hasKey ? tx`已保存。留空表示不修改。` : tx`加密保存在本机，只在启动 agent 时交给它使用。`}><Input type="password" autoComplete="off" value={key} onChange={e => { setKey(e.target.value); setRes(null) }} placeholder={p.hasKey ? '••••••••' : claude ? 'sk-ant-…' : 'sk-…'} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label={tx`接口地址（可选）`} hint={claude ? tx`使用中转服务时填写，须兼容 Anthropic 格式；只支持 OpenAI 格式的地址不能用。` : tx`须支持 OpenAI 的 Responses API。`}><Input value={p.baseUrl ?? ''} placeholder={claude ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'} onChange={e => up({ baseUrl: e.target.value })} /></Field>
        {claude && <Field label={tx`密钥传递方式`} hint={tx`中转服务要求 Bearer 时改选。`}><Select className="w-full" value={p.keyHeader ?? 'x-api-key'} onChange={v => up({ keyHeader: v })} options={[{ value: 'x-api-key', label: tx`x-api-key（官方）` }, { value: 'bearer', label: 'Authorization: Bearer' }]} /></Field>}
      </div>
    </> : claude ? cur?.loggedIn ? <Notice tone="accent">{p.install === 'system' ? tx`可以直接使用你在 Claude Code 里已有的登录或接口设置。` : tx`已登录。`}</Notice> : <Login install={p.install} /> : <Notice>{cur?.loggedIn ? tx`已登录。` : tx`请先在终端运行 codex login，完成后点“重新检测”。`}</Notice>}
    <div className="grid grid-cols-2 gap-4">
      <Field label={tx`模型（可选）`} hint={tx`留空使用 agent 的默认模型。`}><Input value={p.model ?? ''} onChange={e => up({ model: e.target.value })} placeholder={tx`默认`} /></Field>
      {claude && <Field label={tx`单次任务费用上限（可选）`} hint={tx`美元，达到后停止。`}><Input type="number" min={0} step={0.5} value={p.budgetUsd ?? ''} onChange={e => up({ budgetUsd: Number(e.target.value) || undefined })} placeholder={tx`不限`} /></Field>}
    </div></fieldset>
    {res && <div role="status"><Notice tone={res.ok ? 'accent' : 'red'}>{res.ok ? tx`测试通过，用时 ${res.seconds} 秒。${unsaved ? tx`配置还没有保存。` : ''}` : res.message ?? tx`测试没有通过`}</Notice></div>}
    <div className="flex justify-end gap-2">{onCancel && <Button onClick={onCancel}>{tx`取消`}</Button>}<Act disabled={!cur?.ok || incomplete} run={() => run(test)}>{tx`测试`}</Act><Act kind="primary" disabled={incomplete} run={() => run(save, tx`已保存`)}>{tx`保存`}</Act></div>
  </div>
}

export function AgentPage() {
  const { settings: s, agents } = useStore(), [edit, setEdit] = useState<AgentProfile | 'new' | null>(null), builtin = agents?.find(a => a.install === 'builtin')
  if (edit) return <><h3 className="mb-4 text-base font-semibold">{edit === 'new' ? tx`新增配置` : tx`修改配置`}</h3><ProfileForm initial={edit === 'new' ? undefined : edit} onSaved={() => setEdit(null)} onCancel={() => setEdit(null)} /></>
  return <div className="space-y-7">
    <section><div className="mb-2 flex items-center justify-between"><h3 className="text-base font-semibold">{tx`本机 agent`}</h3><div className="flex gap-1"><Act small kind="ghost" run={async () => { const f = await api.chooseAgentPath(); if (!f) return; const k: AgentKind = /codex/i.test(f) ? 'codex' : 'claude-code'; await run(() => saveSettings({ agentPaths: { ...s.agentPaths, [k]: f } })); await refreshAgents() }}>{tx`手动选择程序`}</Act><Act small kind="ghost" run={refreshAgents}><RefreshCw size={13} />{tx`重新检测`}</Act></div></div>
      {!agents ? <p className="text-ink2">{tx`正在检测…`}</p> : <ul className="divide-y divide-line rounded-md border border-line">{agents.map(a => <li key={a.agent + a.install} className="flex items-center gap-3 px-3 py-2"><div className="min-w-0 flex-1"><div className="font-medium">{AGENT[a.agent]} {a.version}</div><div className="truncate text-[13px] text-ink2" title={a.path}>{a.install === 'builtin' ? tx`安装在 PrepAtlas 内` : a.path}</div>{a.message && <div className="text-red">{a.message}</div>}</div>{a.loggedIn && <Badge tone="accent">{tx`可直接使用`}</Badge>}{a.install === 'builtin' && <Act small kind="danger" run={async () => { if (await confirm(tx`卸载软件内的 Claude Code？`, tx`卸载`, tx`会同时删除它的登录状态和会话记录。电脑上单独安装的版本不受影响。`, true)) { await run(() => api.uninstallAgent(), tx`已卸载`); patch({ install: null }); await refreshAgents() } }}>{tx`卸载`}</Act>}</li>)}{!agents.length && <li className="px-3 py-2 text-ink2">{tx`没有检测到 Claude Code 或 Codex。`}</li>}</ul>}
      {agents && !builtin && <div className="mt-3"><InstallAgent /></div>}
    </section>
    <section><div className="mb-2 flex items-center justify-between"><h3 className="text-base font-semibold">{tx`配置`}</h3><Button small onClick={() => setEdit('new')} disabled={!agents?.length}><Plus size={14} />{tx`新增配置`}</Button></div>
      {s.profiles.length ? <ul className="divide-y divide-line rounded-md border border-line">{s.profiles.map(p => <li key={p.id} className="flex items-center gap-2 px-3 py-2"><div className="min-w-0 flex-1"><div className="flex items-center gap-2 font-medium">{p.name}{s.defaultProfileId === p.id && <Badge tone="accent">{tx`默认`}</Badge>}{p.auth === 'api_key' && !p.hasKey && <Badge tone="red">{tx`缺少 API Key`}</Badge>}</div><div className="truncate text-[13px] text-ink2">{AGENT[p.agent]}{p.install === 'builtin' ? tx`（软件内）` : ''} · {p.auth === 'api_key' ? p.baseUrl || 'API Key' : tx`账号登录`} · {p.model || tx`默认模型`}</div></div>{s.defaultProfileId !== p.id && <Button small kind="ghost" onClick={() => void run(() => saveSettings({ defaultProfileId: p.id }))}>{tx`设为默认`}</Button>}<Button small kind="ghost" onClick={() => setEdit(p)}>{tx`修改`}</Button><IconButton label={tx`删除 ${p.name}`} onClick={() => void (async () => { if (!(await confirm(tx`删除配置「${p.name}」？`, tx`删除`, undefined, true))) return; await run(() => api.setProfileKey(p.id, null)); const profiles = s.profiles.filter(x => x.id !== p.id); await run(() => saveSettings({ profiles, defaultProfileId: s.defaultProfileId === p.id ? profiles[0]?.id : s.defaultProfileId })) })()}><Trash2 size={15} /></IconButton></li>)}</ul> : <p className="text-ink2">{tx`还没有配置。新增一个配置后，才能使用转写、整理、解题和对话。`}</p>}
    </section>
    {s.profiles.length > 0 && <section><h3 className="mb-1 text-base font-semibold">{tx`按任务指定`}</h3><p className="mb-3 text-ink2">{tx`每种任务可以使用不同的配置，例如让校验换一个模型。`}</p><div className="divide-y divide-line rounded-md border border-line">{(Object.keys(TASK_LABEL) as TaskKind[]).map(t => <label key={t} className="flex items-center justify-between gap-4 px-3 py-2"><span className="min-w-0"><span className="block font-medium">{TASK_LABEL[t]}</span><span className="block text-[13px] text-ink2">{TASK_HINT[t]}</span></span><Select className="w-52 shrink-0" value={s.taskProfiles[t] ?? ''} onChange={v => void run(() => saveSettings({ taskProfiles: v ? { ...s.taskProfiles, [t]: v } : Object.fromEntries(Object.entries(s.taskProfiles).filter(([k]) => k !== t)) }))} options={[{ value: '', label: tx`跟随默认` }, ...s.profiles.map(p => ({ value: p.id, label: p.name }))]} /></label>)}</div></section>}
  </div>
}
