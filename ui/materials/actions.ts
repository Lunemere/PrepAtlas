import { tx } from '@shared/i18n'
import type { Engine, MenuItem, Partition, RawFile } from '@shared/types'
import { api } from '../app/api'
import { confirm, go, mayUseAgent, needAgent, needMineru, open, problemTasks, reload, run, toast, useStore } from '../app/store'

export const PARTITION: Record<Partition, string> = { ppt: tx`课件`, homework: tx`作业`, past_exam: tx`往年题` }

/** 开始转写。作业和试卷转写完会直接生成题目并交给 AI 解答，所以一并征求同意 */
export async function transcribe(ids: string[], engine: Engine): Promise<boolean> {
  const { data, settings } = useStore.getState(), sid = data!.subject.id, paper = data!.subject.rawFiles.some(r => ids.includes(r.id) && r.partition !== 'ppt'); if (engine === 'mineru' && !(await needMineru())) return false
  if (engine === 'agent' || settings.profiles.length) { if (!(await needAgent('transcribe', ...(settings.modelVerify ? ['verify' as const] : []), ...(paper ? problemTasks() : [])))) return false }
  return !!(await run(() => api.transcribe(sid, ids, engine), tx`已开始转写，可以先做别的事`))
}
/** 确认转写稿；作业和试卷同时生成题目 */
export async function makeProblems(raw: RawFile, transcriptId: string): Promise<void> {
  const sid = useStore.getState().data!.subject.id, paper = raw.partition !== 'ppt', r = await run(async () => ({ r: await api.checkTranscript(sid, transcriptId, paper && (await mayUseAgent(...problemTasks()))) })); if (!r) return
  await reload(); if (!r.r) return paper && !raw.answerOf ? toast(tx`没有生成题目。请打开转写稿，先修正标为错误的项`, true) : toast(paper ? tx`已确认` : tx`已确认，可以开始整理`)
  const { created, updated, skipped, waiting } = r.r
  toast([created > 0 && tx`生成了 ${created} 道题`, updated > 0 && tx`更新了 ${updated} 道题`, skipped > 0 && tx`${skipped} 道与已有题目相同，没有重复添加`, waiting && tx`题目和答案都核对后，AI 才会开始解答`].filter(Boolean).join(tx`；`) || tx`已确认`)
}

/** 原件的右键菜单 */
export async function rawMenu(raw: RawFile): Promise<void> {
  const { data, vault } = useStore.getState(), d = data!, sid = d.subject.id, name = (id: string) => d.subject.rawFiles.find(r => r.id === id)?.name ?? ''
  const reveal: MenuItem = { id: 'reveal', label: tx`在文件夹中显示` }
  const items: MenuItem[] = vault?.readonly ? [reveal] : [
    ...(raw.partition === 'ppt' ? [] : [{ label: tx`内容`, submenu: [{ id: 'is|', label: tx`题目`, checked: !raw.answerOf }, ...d.subject.rawFiles.filter(r => r.id !== raw.id && r.partition === raw.partition && !r.answerOf).map(r => ({ id: `is|${r.id}`, label: tx`「${r.name}」的答案`, checked: raw.answerOf === r.id }))] }]),
    { id: 'redo', label: raw.activeTranscriptId ? tx`重新转写…` : tx`开始转写…` }, reveal, { separator: true }, { id: 'remove', label: tx`移除…` }]
  const pick = await run(() => api.menu(items)); if (!pick) return
  if (pick === 'reveal') await run(() => api.reveal(`${d.subject.folder}/${raw.path}`))
  else if (pick === 'redo') open({ kind: 'redo', rawId: raw.id })
  else if (pick === 'remove') await remove(raw)
  else {
    const target = pick.split('|')[1] || null, n = d.problems.filter(p => p.source.rawFileId === raw.id).length; if (target === (raw.answerOf ?? null)) return
    if (target && n && !(await confirm(tx`把「${raw.name}」改成答案？`, tx`更改`, tx`由它生成的 ${n} 道题会被删除，它的内容会作为答案配到「${name(target)}」的题目上。可以在“修改记录”中撤销。`, true))) return
    const ai = await mayUseAgent(...problemTasks()); await run(() => api.setAnswerOf(sid, raw.id, target, ai), tx`已更改`)
  }
}
async function remove(raw: RawFile): Promise<void> {
  const d = useStore.getState().data!, n = d.problems.filter(p => p.source.rawFileId === raw.id).length
  if (!(await confirm(tx`移除「${raw.name}」？`, tx`移除`, tx`原件会放入回收站，转写稿和已生成的文档、题目都会保留。${n ? tx`\n有 ${n} 道题将不能再查看原页。` : ''}`, true))) return
  await run(() => api.removeRaw(d.subject.id, raw.id)); const sel = useStore.getState().sel; if (sel.kind === 'raw' && sel.id === raw.id) go({ kind: 'home' })
}
