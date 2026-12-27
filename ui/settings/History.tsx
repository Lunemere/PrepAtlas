import { useEffect, useState } from 'react'
import { tx } from '@shared/i18n'
import type { ChangesetInfo } from '@shared/types'
import { api } from '../app/api'
import { close, confirm, run, toast } from '../app/store'
import { Act, cx, Dialog, time } from '../components/ui'

export function HistoryDialog() {
  const [list, set] = useState<ChangesetInfo[] | null>(null), load = () => run(async () => set(await api.changesets())); useEffect(() => { void load() }, [])
  const undo = async (c: ChangesetInfo) => { const r = await run(() => api.undo(c.id, false)); if (!r) return; if (r.conflicts.length) { if (!(await confirm(tx`有文件在这之后又被改过`, tx`仍然撤销`, tx`继续会丢失这些文件后来的修改：\n${r.conflicts.map(x => x.split('/').pop()).join('\n')}`, true))) return; if (!(await run(() => api.undo(c.id, true)))) return } toast(tx`已撤销`); await load() }
  return <Dialog title={tx`修改记录`} onClose={() => close()} width={620}><p className="mb-3 text-ink2">{tx`批量写入、删除、合并和归纳题型都可以整体撤销。`}</p>{list?.length ? <ul className="divide-y divide-line">{list.map(c => <li key={c.id} className="flex items-center gap-3 py-2"><div className="min-w-0 flex-1"><div className={cx('truncate', c.undone && 'text-ink3 line-through')}>{c.label}</div><div className="text-[13px] text-ink2">{tx`${time(c.at)} · ${c.files} 个文件`}</div></div>{c.undone ? <span className="text-ink3">{tx`已撤销`}</span> : <Act small run={() => undo(c)}>{tx`撤销`}</Act>}</li>)}</ul> : <p className="py-6 text-center text-ink2">{list ? tx`还没有可以撤销的修改。` : tx`正在读取…`}</p>}</Dialog>
}
