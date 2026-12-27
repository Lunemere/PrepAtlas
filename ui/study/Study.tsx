import { tx } from '@shared/i18n'
import { useStore } from '../app/store'
import { SHEET } from '../components/brand'
import { cx, Empty } from '../components/ui'
import { Home } from '../materials/Home'
import { RawView } from '../materials/RawView'
import { OrganizeView } from '../materials/Organize'
import { ProblemView } from './Problem'
import { ChatPanel } from './Chat'
import { Sidebar } from './Sidebar'
import { DocView } from './Doc'

export function Study() {
  const sel = useStore(s => s.sel), problem = useStore(s => (s.sel.kind === 'problem' ? s.data!.problems.find(p => p.id === (s.sel as { id: string }).id) : undefined)), doc = useStore(s => (s.sel.kind === 'doc' ? s.data!.docs.find(d => d.id === (s.sel as { id: string }).id) : undefined))
  const wide = sel.kind === 'raw' || sel.kind === 'organize'
  return <div className={cx('grid h-full min-h-0 grid-rows-[minmax(0,1fr)] gap-x-2 pr-2 pb-2', wide ? 'grid-cols-[252px_minmax(0,1fr)]' : 'grid-cols-[252px_minmax(0,1fr)_clamp(320px,27vw,420px)]')}>
    <Sidebar /><main className={cx(SHEET, 'min-h-0 min-w-0')}>{sel.kind === 'home' ? <Home /> : sel.kind === 'raw' ? <RawView key={sel.id} id={sel.id} page={sel.page} /> : sel.kind === 'organize' ? <OrganizeView id={sel.id} /> : sel.kind === 'problem' ? problem ? <ProblemView key={problem.id} p={problem} /> : <Empty title={tx`这道题已被删除`} /> : doc ? <DocView key={doc.id} doc={doc} sec={sel.kind === 'doc' ? sel.sec : undefined} /> : <Empty title={tx`这份文档已被删除`} />}</main>
    {!wide && <ChatPanel key={problem?.id ?? 'general'} problem={problem} />}
  </div>
}
