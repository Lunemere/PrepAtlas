import { FolderOpen, Languages } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getLang, tx, type Lang } from '@shared/i18n'
import type { BackupInfo } from '@shared/types'
import { api } from '../app/api'
import { boot, close, confirm, patch, reload, run, saveSettings, switchLanguage, toast, useStore } from '../app/store'
import { Logo } from '../components/brand'
import { Act, Checkbox, cx, Dialog, Field, Input, Select, time } from '../components/ui'
import { EngineChoice } from '../components/EngineChoice'
import { AgentPage } from './Agents'

export function MineruForm() {
  const s = useStore(x => x.settings), [t, setT] = useState(''), [url, setUrl] = useState(s.mineru.baseUrl), baseUrl = url.trim() || 'https://mineru.net', empty = !t.trim() && !s.mineru.hasToken
  return <div className="space-y-3"><Field label="MinerU Token" hint={s.mineru.hasToken ? tx`已保存。留空表示不修改。` : tx`在 mineru.net 的“API 管理”中创建，加密保存在本机。`}><Input type="password" autoComplete="off" value={t} placeholder={s.mineru.hasToken ? '••••••••' : ''} onChange={e => setT(e.target.value)} /></Field><Field label={tx`接口地址`}><Input value={url} onChange={e => setUrl(e.target.value)} /></Field><div className="flex gap-2"><Act disabled={empty} run={() => run(async () => { await saveSettings({ mineru: { ...s.mineru, baseUrl } }); if (t.trim()) patch({ settings: await api.setMineruToken(t) }); setT('') }, tx`已保存`)}>{tx`保存`}</Act><Act disabled={empty} run={() => run(() => api.testMineru(baseUrl, t), tx`MinerU 可以使用`)}>{tx`测试`}</Act>{s.mineru.hasToken && <Act kind="ghost" run={() => run(async () => patch({ settings: await api.setMineruToken(null) }), tx`已删除 Token`)}>{tx`删除 Token`}</Act>}</div></div>
}
function TranscribePage() {
  const s = useStore(x => x.settings), set = (p: Parameters<typeof saveSettings>[0]) => void run(() => saveSettings(p))
  return <div className="space-y-7">
    <section className="space-y-3"><h3 className="text-base font-semibold">{tx`默认转写方式`}</h3><EngineChoice value={s.engine} onChange={engine => set({ engine })} /><p className="text-[13px] text-ink2">{tx`这里只是默认选项，导入、重新转写和截图录题时都可以另选。`}</p></section>
    <section><h3 className="mb-3 text-base font-semibold">MinerU</h3><MineruForm /></section>
    <section className="space-y-3"><h3 className="text-base font-semibold">{tx`自动处理`}</h3>
      <Checkbox checked={s.modelVerify} onChange={modelVerify => set({ modelVerify })}>{tx`自动校验`}<span className="block text-[13px] text-ink2">{tx`转写完，再让 AI 对照原页检查一遍，把不一致的地方列给你核对；AI 写完解答，再独立做一遍看结果对不对。更可靠，但用量大约翻倍。`}</span></Checkbox>
      <Checkbox checked={s.autoSolve} onChange={autoSolve => set({ autoSolve })}>{tx`为没有答案的题自动生成参考解答`}</Checkbox>
      <Checkbox checked={s.autoCards} onChange={autoCards => set({ autoCards })}>{tx`对话中自动推荐知识卡`}<span className="block text-[13px] text-ink2">{tx`关闭后，仍可在每条回答下手动提炼。`}</span></Checkbox>
      <label className="flex items-start justify-between gap-6"><span>{tx`同时进行的任务数`}<span className="block text-[13px] text-ink2">{tx`后台最多几个 AI 任务一起跑。例如 60 页的 PDF 会分成 3 批转写，设为 3 就是 3 批同时做。数字越大越快，但越容易被服务商限制频率；不影响对话。`}</span></span><Select className="w-20 shrink-0" value={String(s.concurrency)} onChange={v => set({ concurrency: Number(v) })} options={['1', '2', '3', '4', '6'].map(v => ({ value: v, label: v }))} /></label>
    </section>
  </div>
}

function VaultPage() {
  const v = useStore(s => s.vault), [backups, setB] = useState<BackupInfo[] | null>(null); useEffect(() => { void run(async () => setB(await api.backups())) }, [])
  return <div className="space-y-7">
    <section><h3 className="mb-2 text-base font-semibold">{tx`资料库位置`}</h3><p className="mb-3 break-all text-ink2">{v?.root}</p><div className="flex flex-wrap gap-2"><Act run={() => run(async () => { const f = await api.chooseFolder(); if (f) { await api.openVault(f); await boot() } })}><FolderOpen size={15} />{tx`打开其他资料库`}</Act><Act run={async () => { const d = await run(() => api.exportVault()); if (d) toast(tx`已导出到 ${d}`) }}>{tx`导出整个资料库`}</Act><Act run={async () => { const c = await run(() => api.rebuildIndex()); if (c) { await reload(); toast(tx`索引已重建：${c.entities} 个文件，${c.links} 条关系`) } }}>{tx`重建索引`}</Act></div></section>
    <section><h3 className="mb-1 text-base font-semibold">{tx`备份`}</h3><p className="mb-3 text-ink2">{tx`每天第一次修改前自动备份，保留最近 7 份。包含文档、题目、卡片、题型和对话，不包含原始资料和配图。`}</p>{backups?.length ? <ul className="divide-y divide-line rounded-lg border border-line">{backups.map(b => <li key={b.name} className="flex items-center gap-3 px-3 py-1.5"><span className="flex-1">{b.name.startsWith('before-restore') ? tx`恢复前的状态（${time(b.at)}）` : b.name}</span><span className="text-[13px] text-ink2 tabular-nums">{Math.max(1, Math.round(b.bytes / 1024))} KB</span><Act small kind="ghost" run={async () => { if (await confirm(tx`恢复到这份备份？`, tx`恢复`, tx`会先备份当前状态，再用备份中的文件覆盖现有文件。备份之后新增的文件会保留。`, true)) { await run(() => api.restoreBackup(b.name), tx`已恢复`); setB(await api.backups()) } }}>{tx`恢复`}</Act></li>)}</ul> : <p className="text-ink2">{backups ? tx`还没有备份。` : tx`正在读取…`}</p>}</section>
  </div>
}
function AboutPage() {
  const v = useStore(s => s.version)
  return <div className="space-y-4"><div className="flex items-center gap-3"><Logo size={44} /><p className="text-lg font-semibold">PrepAtlas <span className="font-normal text-ink2 tabular-nums">{v}</span></p></div><p>A local-first AI exam-prep desktop app that turns raw slides &amp; past exams into clean Markdown, emergent card-based knowledge graphs, and structured problem-solving playbooks.</p><p className="text-ink2">{tx`只有使用转写、整理、对话等 AI 功能时，相关内容才会发送给你选择的服务商。`}</p><p className="text-ink2">{tx`API Key 和 Token 由操作系统加密后保存在本机，不能防范以你的身份运行的其他程序。`}</p><div><Act run={async () => { if (await run(() => api.exportLogs())) toast(tx`已导出，可以先打开查看内容`) }}>{tx`导出诊断信息`}</Act><p className="mt-1 text-[13px] text-ink2">{tx`日志不含资料正文、对话内容和密钥。`}</p></div></div>
}
export function LanguagePicker() { return <label className="flex items-center gap-2"><Languages size={16} className="shrink-0 text-ink2" /><Select<Lang> label="界面语言 / Language" className="min-w-0 flex-1" value={getLang()} onChange={v => void run(() => switchLanguage(v))} options={[{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]} /></label> }
const PAGES = [['agent', tx`agent 与 API`], ['transcribe', tx`转写与自动处理`], ['vault', tx`资料库与备份`], ['about', tx`关于`]] as const
export function SettingsDialog({ page }: { page?: string }) {
  const [p, set] = useState<string>(page ?? 'agent')
  return <Dialog title={tx`设置`} width={900} onClose={() => close()}><div className="flex min-h-[60vh] gap-7"><nav className="w-40 shrink-0 space-y-0.5" aria-label={tx`设置分类`}>{PAGES.map(([k, l]) => <button key={k} type="button" aria-current={p === k || undefined} onClick={() => set(k)} className={cx('block w-full rounded-md px-3 py-1.5 text-left font-medium transition-colors', p === k ? 'bg-accent-soft text-accent-text' : 'text-ink2 hover:bg-ink/5 hover:text-ink')}>{l}</button>)}<div className="mt-6 border-t border-line pt-4"><LanguagePicker /><p className="mt-1.5 text-[13px] text-ink2">{tx`AI 写的内容也会使用这种语言。`}</p></div></nav><div className="min-w-0 flex-1">{p === 'agent' ? <AgentPage /> : p === 'transcribe' ? <TranscribePage /> : p === 'vault' ? <VaultPage /> : <AboutPage />}</div></div></Dialog>
}
