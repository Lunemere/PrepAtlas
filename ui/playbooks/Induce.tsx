import { useState } from 'react'
import { tx } from '@shared/i18n'
import type { Problem } from '@shared/types'
import { api } from '../app/api'
import { needAgent, run, tagOf, useStore } from '../app/store'
import { ProblemLine } from '../components/problem'
import { Act, Button, Checkbox, cx, Dialog } from '../components/ui'

/** 挑几道题交给 AI 归纳题型：先按标签选，再逐题增减 */
export function InduceDialog({ onClose }: { onClose(): void }) {
  const d = useStore(s => s.data)!, [tags, setTags] = useState<string[]>([]), [on, setOn] = useState(() => new Set<string>()), count = new Map<string, number>()
  for (const p of d.problems) for (const t of new Set(p.tags.map(tagOf))) count.set(t, (count.get(t) ?? 0) + 1)
  const has = (p: Problem, ts: string[]) => p.tags.some(t => ts.includes(tagOf(t))), match = tags.length ? d.problems.filter(p => has(p, tags)) : d.problems, rest = tags.length ? d.problems.filter(p => !has(p, tags)) : []
  // 选中标签时勾上它的题；取消标签时，只去掉不属于其他已选标签的题
  const pick = (t: string) => { const add = !tags.includes(t), next = add ? [...tags, t] : tags.filter(x => x !== t), n = new Set(on); for (const p of d.problems) if (has(p, [t])) { if (add) n.add(p.id); else if (!has(p, next)) n.delete(p.id) } setTags(next); setOn(n) }
  const start = async () => { if (await needAgent('archetype') && (await run(() => api.startArchetypes(d.subject.id, [...on], tags), tx`已开始归纳，完成后可以逐条查看`))) onClose() }
  const rows = (ps: Problem[]) => <ul>{ps.map(p => { const at = d.archetypes.filter(a => a.problems.some(x => x.problemId === p.id)); return <li key={p.id} className="border-b border-line py-1.5 last:border-0"><Checkbox wide checked={on.has(p.id)} onChange={v => { const n = new Set(on); if (v) n.add(p.id); else n.delete(p.id); setOn(n) }}><span className="flex min-w-0 items-baseline gap-2"><ProblemLine p={p} /></span>{at.length > 0 && <span className="block truncate text-[13px] text-ink2">{tx`已归入：${at.map(a => a.title).join(tx`、`)}`}</span>}</Checkbox></li> })}</ul>
  return <Dialog title={tx`从几道题归纳题型`} width={760} onClose={onClose} footer={<><span className="mr-auto text-ink2">{on.size < 2 ? tx`至少选两道题` : tx`已选 ${on.size} 道题`}</span><Button onClick={onClose}>{tx`取消`}</Button><Act kind="primary" disabled={on.size < 2} run={start}>{tx`开始归纳`}</Act></>}>
    <p className="text-ink2">{tx`选几道你觉得是同一类的题。AI 会比较它们的解法，提炼出共同的识别特征和步骤；做法不同的题会单独列出并说明原因。`}</p>
    {count.size > 0 ? <div className="mt-4"><p className="mb-2 font-medium">{tx`按标签选`}</p><div className="flex flex-wrap gap-2">{[...count].sort((a, b) => b[1] - a[1]).map(([t, n]) => <button key={t} type="button" aria-pressed={tags.includes(t)} onClick={() => pick(t)} className={cx('rounded-md border px-2.5 py-1', tags.includes(t) ? 'border-accent bg-accent-soft font-medium text-accent-text' : 'border-line2 hover:bg-panel2')}>{t}<span className="ml-1.5 font-normal text-ink3 tabular-nums">{n}</span></button>)}</div></div> : <p className="mt-3 rounded-md bg-panel2 px-3 py-2 text-ink2">{tx`还没有题目打过标签。给同类的题打上相同的标签，就能在这里一次选中；现在也可以直接勾选。`}</p>}
    <p className="mt-5 mb-1 font-medium">{tags.length ? tx`有这些标签的题` : tx`全部题目`}</p>{rows(match)}
    {rest.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-ink2">{tx`其他题目（${rest.length}）`}</summary><div className="mt-1">{rows(rest)}</div></details>}
  </Dialog>
}
