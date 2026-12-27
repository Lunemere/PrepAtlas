import { CircleAlert, ClipboardPaste, History, ListTodo, Loader2, Plus, Settings as Gear, Upload, X } from 'lucide-react'
import { Component, useEffect, useState, type ReactNode } from 'react'
import { tx } from '@shared/i18n'
import { api } from './api'
import { Archetypes } from '../playbooks/Archetypes'
import { CardDialog, DraftDialog } from '../knowledge/Cards'
import { Graph } from '../knowledge/Graph'
import { JobsPanel } from './Jobs'
import { EntityIcon, Logo } from '../components/brand'
import { PagesDialog } from '../components/Original'
import { ImportDialog } from '../materials/Import'
import { RedoDialog } from '../materials/RawView'
import { CaptureDialog, toPng } from '../study/Capture'
import { HistoryDialog } from '../settings/History'
import { SettingsDialog } from '../settings/Settings'
import { Welcome } from '../settings/Welcome'
import { Study } from '../study/Study'
import { boot, close, dropToast, entityText, listen, open, openSubject, patch, run, useStore, type Conflict, type Modal } from './store'
import { Act, Button, Checkbox, cx, Dialog, Field, IconButton, Input, Notice, Select, Tabs, Textarea } from '../components/ui'

class Guard extends Component<{ children: ReactNode; name: string }, { e: Error | null }> {
  state = { e: null as Error | null }
  static getDerivedStateFromError(e: Error) { return { e } }
  render() { return this.state.e ? <div className="p-8"><Notice tone="red" action={<Button small onClick={() => this.setState({ e: null })}>{tx`重试`}</Button>}>{tx`这部分界面出错了，你的文件没有受影响。\n${this.state.e.message}`}</Notice></div> : this.props.children }
}
export function App() {
  const { ready, vault, data, tab, settings } = useStore(), [err, setErr] = useState('')
  useEffect(() => { const off = listen(); void boot().catch(e => setErr((e as Error).message)); return off }, [])
  useEffect(() => { // 在任意位置粘贴截图即可录题；拖入文件即可导入
    const paste = (e: ClipboardEvent) => { const s = useStore.getState(); if (!s.data || s.modals.length || s.vault?.readonly) return; const f = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'))?.getAsFile(); if (f) { e.preventDefault(); void toPng(f).then(image => open({ kind: 'capture', image })) } }
    const over = (e: DragEvent) => e.preventDefault(), drop = (e: DragEvent) => { e.preventDefault(); const s = useStore.getState(), files = [...(e.dataTransfer?.files ?? [])].map(f => window.bridge.pathOf(f)).filter(Boolean); if (files.length && s.data && !s.modals.length && !s.vault?.readonly) open({ kind: 'import', files }) }
    window.addEventListener('paste', paste); window.addEventListener('dragover', over); window.addEventListener('drop', drop); return () => { window.removeEventListener('paste', paste); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop) }
  }, [])
  if (err) return <div className="p-10"><Notice tone="red">{tx`启动失败：${err}`}</Notice></div>
  if (!ready) return <div className="flex h-full flex-col items-center justify-center gap-4 text-ink2"><Logo size={56} />{tx`正在打开…`}</div>
  return <>{!vault || !data || !settings ? <Welcome /> : <div className="flex h-full flex-col"><Header />{vault.readonly && <div className="px-2 pb-2"><Notice tone="amber">{vault.readonly}</Notice></div>}<div className="min-h-0 flex-1"><Guard key={tab} name={tab}>{tab === 'study' ? <Study /> : tab === 'graph' ? <Graph key={data.subject.id} /> : <Archetypes key={data.subject.id} />}</Guard></div></div>}<Modals /><Toasts /></>
}
function Header() {
  const { subjects, data, tab, jobs, vault } = useStore(), [show, setShow] = useState(false), [add, setAdd] = useState(false), running = jobs.filter(j => j.status === 'running').length, ro = !!vault?.readonly
  return <header className="titlebar relative flex h-12 shrink-0 items-center gap-1.5"><span className="drag flex shrink-0 pr-0.5"><Logo /></span><Select bare label={tx`科目`} className="w-48 min-w-28 shrink" value={data!.subject.id} onChange={v => void run(() => openSubject(v))} options={subjects.map(s => ({ value: s.id, label: s.name }))} /><IconButton label={tx`新建科目`} disabled={ro} onClick={() => setAdd(true)}><Plus size={16} /></IconButton>
    <div className="mx-2"><Tabs label={tx`工作区`} value={tab} onChange={v => patch({ tab: v })} items={[{ value: 'study', label: <><EntityIcon of="problem" className="max-[1120px]:hidden" />{tx`知识与题目`}</> }, { value: 'graph', label: <><EntityIcon of="card" className="max-[1120px]:hidden" />{tx`知识图谱`}</> }, { value: 'arch', label: <><EntityIcon of="play" className="max-[1120px]:hidden" />{tx`题型与解法`}</> }]} /></div><span className="drag h-full flex-1" />
    <Button small aria-label={tx`导入资料`} title={tx`导入资料`} disabled={ro} onClick={() => open({ kind: 'import' })}><Upload size={14} /><span className="max-[1240px]:hidden">{tx`导入资料`}</span></Button><Button small aria-label={tx`录入题目`} disabled={ro} title={tx`也可以直接按 Ctrl+V 粘贴截图`} onClick={() => open({ kind: 'capture' })}><ClipboardPaste size={14} /><span className="max-[1240px]:hidden">{tx`录入题目`}</span></Button>
    <Button small kind="ghost" aria-expanded={show} onClick={() => setShow(!show)}>{running ? <Loader2 size={15} className="animate-spin text-accent" /> : <ListTodo size={15} />}{tx`任务${running > 0 && ` ${running}`}`}</Button><IconButton label={tx`修改记录`} onClick={() => open({ kind: 'history' })}><History size={16} /></IconButton><IconButton label={tx`设置`} onClick={() => open({ kind: 'settings' })}><Gear size={16} /></IconButton>
    {show && <JobsPanel onClose={() => setShow(false)} />}{add && <NewSubject onClose={() => setAdd(false)} />}
  </header>
}
function NewSubject({ onClose }: { onClose(): void }) { const [n, set] = useState(''), go = async () => { const s = await run(() => api.createSubject(n)); if (s) { patch({ subjects: await api.subjects() }); await openSubject(s.id); onClose() } }; return <Dialog title={tx`新建科目`} width={420} onClose={onClose} footer={<><Button onClick={onClose}>{tx`取消`}</Button><Act kind="primary" disabled={!n.trim()} run={go}>{tx`创建`}</Act></>}><Field label={tx`名称`}><Input autoFocus value={n} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && n.trim()) void go() }} /></Field></Dialog> }

function Modals() { const ms = useStore(s => s.modals); return <>{ms.map((m, i) => <One key={i} m={m} />)}</> }
function One({ m }: { m: Modal }) {
  switch (m.kind) {
    case 'settings': return <SettingsDialog page={m.page} />
    case 'import': return <ImportDialog files={m.files} />
    case 'capture': return <CaptureDialog image={m.image} />
    case 'history': return <HistoryDialog />
    case 'draft': return <DraftDialog draft={m.draft} from={m.from} />
    case 'card': return <CardDialog id={m.id} append={m.append} />
    case 'pages': return <PagesDialog rawId={m.rawId} capture={m.capture} page={m.page} />
    case 'redo': return <RedoDialog rawId={m.rawId} />
    case 'conflict': return <ConflictDialog m={m} c={m.c} />
    case 'confirm': { const end = (ok: boolean) => { close(m); m.resolve(ok) }; return <Dialog title={m.title} width={460} onClose={() => end(false)} footer={<><Button onClick={() => end(false)}>{tx`取消`}</Button><Button kind={m.danger ? 'danger' : 'primary'} onClick={() => end(true)}>{m.ok}</Button></>}><p className="whitespace-pre-wrap text-ink2">{m.body ?? tx`确定要继续吗？`}</p></Dialog> }
    case 'consent': return <ConsentDialog m={m} />
  }
}
function ConsentDialog({ m }: { m: Extract<Modal, { kind: 'consent' }> }) {
  const [always, setAlways] = useState(false), end = (ok: boolean) => { close(m); m.resolve({ ok, always }) }
  return <Dialog title={tx`允许发送内容？`} width={520} onClose={() => end(false)} footer={<><span className="mr-auto"><Checkbox checked={always} onChange={setAlways}>{tx`不再询问`}</Checkbox></span><Button onClick={() => end(false)}>{tx`不允许`}</Button><Button kind="primary" onClick={() => end(true)}>{tx`允许`}</Button></>}><p>{m.what}</p></Dialog>
}
function ConflictDialog({ m, c }: { m: Modal; c: Conflict }) {
  const end = (k: 'mine' | 'disk') => { close(m); c.resolve(k) }
  return <Dialog title={tx`这个文件在别处被修改过`} width={960} dismissable={false} onClose={() => {}} footer={<><Button onClick={() => end('disk')}>{tx`使用磁盘上的版本`}</Button><Button kind="primary" onClick={() => end('mine')}>{tx`用我的版本覆盖`}</Button></>}><p className="mb-3 text-ink2">{tx`${c.mine.path.split('/').pop()}。请选择保留哪一版，另一版的改动会丢失；需要合并时，先从下面复制出来。`}</p><div className="grid grid-cols-2 gap-4"><div><p className="mb-1 font-medium">{tx`磁盘上的版本`}</p><Textarea readOnly aria-label={tx`磁盘上的版本`} rows={20} value={c.disk} className="font-mono text-[13px]" /></div><div><p className="mb-1 font-medium">{tx`我的版本`}</p><Textarea readOnly aria-label={tx`我的版本`} rows={20} value={entityText(c.mine)} className="font-mono text-[13px]" /></div></div></Dialog>
}
function Toasts() { const ts = useStore(s => s.toasts); return <div role="status" aria-live="polite" popover="manual" ref={e => { if (!e) return; try { if (e.matches(':popover-open')) e.hidePopover(); if (ts.length) e.showPopover() } catch { /* 不支持时按普通元素显示 */ } }} className="fixed top-auto right-auto bottom-20 left-1/2 m-0 -translate-x-1/2 flex-col items-center gap-2 bg-transparent p-0 open:flex">{ts.map(t => <div key={t.id} className={cx('rise flex max-w-md items-start gap-2.5 rounded-lg px-4 py-2.5 shadow-pop', t.bad ? 'bg-red-soft text-red' : 'bg-ink text-bg')}>{t.bad && <CircleAlert size={15} className="mt-0.5 shrink-0" />}<span className="min-w-0 break-words whitespace-pre-wrap">{t.text}</span><button type="button" aria-label={tx`关闭提示`} onClick={() => dropToast(t.id)}><X size={14} className="mt-1" /></button></div>)}</div> }
