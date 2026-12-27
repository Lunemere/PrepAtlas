import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { z } from 'zod'
import { chatPrompt, distillPrompt } from '@prompts'
import { tx } from '@shared/i18n'
import type { ChatMessage } from '@shared/types'
import { runAgent } from '../agent'
import { ask, fixTex } from '../agent/ask'
import { AgentError } from '../agent/types'
import { getSettings, profileFor } from '../core/settings'
import { changed, emit, vault } from '../core/state'
import { newId, now, readJson, writeJson } from '../core/util'
import { CardZ, toDrafts } from './cards'
import { indexOf, inTmp, problemMd, sectionTexts, write, writeIndex } from './context'
import { copyAssets, fromVaultImages } from './problems'

const MARK = '```prepatlas-cards'
/** 从流式文字中隐去结尾的候选卡片代码块 */
export function visibleText(full: string): string {
  const i = full.indexOf(MARK); if (i >= 0) return full.slice(0, i).trimEnd()
  for (let n = Math.min(MARK.length - 1, full.length); n > 0; n--) if (full.endsWith(MARK.slice(0, n))) return full.slice(0, -n)
  return full
}
export function parseCardBlock(full: string): z.infer<typeof CardZ>[] {
  const i = full.indexOf(MARK); if (i < 0) return []
  const json = full.slice(i + MARK.length).replace(/```[\s\S]*$/, '').trim(), item = z.object({ title: z.string().min(1), summary_formula: z.string().default(''), body: z.string().min(1), merge_into: z.string().default(''), edges: CardZ.shape.edges.catch([]).default([]) })
  for (const t of [json, json.replace(/\\(?!["\\/bfnrtu])|\\(?=[bfnrtu][a-zA-Z])/g, '\\\\')]) try { return fixTex(z.array(item).parse(JSON.parse(t))).slice(0, 3) } catch { /* 尝试修复反斜杠后再解析 */ }
  return []
}
interface Link { session?: string; profile?: string; count: number }
const chatDir = (id: string) => path.join(app.getPath('userData'), 'chats', id)
const sending = new Map<string, AbortController>()

export function sendChat(subjectId: string, sessionId: string, text: string): ChatMessage {
  if (sending.has(sessionId)) throw new Error(tx`上一条回答还没有结束`)
  const v = vault(), s = v.chat(subjectId, sessionId), profile = profileFor('chat'), m: ChatMessage = { id: newId('m'), role: 'user', content: text, at: now() }; v.appendChat(subjectId, sessionId, m); changed(subjectId)
  const ac = new AbortController(); sending.set(sessionId, ac)
  void (async () => {
    const root = chatDir(sessionId), dir = path.join(root, 'work'), link = readJson<Link>(path.join(root, 'link.json'), { count: 0 }), p = s.problemId ? v.list(subjectId, 'problem').find(x => x.id === s.problemId) : undefined
    fs.rmSync(path.join(dir, 'docs'), { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true })
    const docs = v.list(subjectId, 'doc'); docs.forEach(d => write(dir, `docs/${path.basename(d.path)}`, fromVaultImages(`# ${d.title}\n\n${d.body}`))); writeIndex(subjectId, dir)
    if (p) { write(dir, 'problem.md', problemMd(p)); copyAssets(subjectId, p.stem + p.solution, dir) }
    const know = p ? fromVaultImages(sectionTexts(subjectId, p.sections)) : '', index = JSON.stringify(indexOf(subjectId)), hasImage = !!p && /!\[/.test(p.stem)
    const full = () => `${chatPrompt(getSettings().autoCards, !!p)}\n\n${p ? `# 正在讨论的题目（problem.md 的全文）\n\n${problemMd(p).slice(0, 12000)}\n\n${know ? `# 本题涉及的课程内容（docs/ 中的相关小节）\n\n${know.slice(0, 10000)}\n\n` : ''}` : ''}${index.length < 12000 ? `# 目录（index.json 的全文${p ? '' : `；docs/ 中有这些文档：${docs.map(d => path.basename(d.path)).join('、')}`}）\n\n${index}\n\n` : ''}以上内容已经完整给出，不必再打开对应的文件${hasImage ? '；只有回答确实取决于图中信息时才查看图片' : ''}。\n\n${s.messages.length ? `# 之前的对话\n\n${s.messages.slice(-20).map(x => `${x.role === 'user' ? '学生' : '老师'}：${x.content}`).join('\n\n').slice(-16000)}\n\n` : ''}# 学生的问题\n\n${text}`
    let resume = link.profile === profile.id && link.count === s.messages.length ? link.session : undefined, out = '', sent = 0, session: string | undefined
    try {
      for (;;) {
        out = ''; sent = 0
        try {
          for await (const e of runAgent({ kind: 'chat', workDir: dir, prompt: resume ? text : full(), access: 'read', resumeSessionId: resume, timeoutMs: 10 * 60_000 }, profile, ac.signal)) {
            if (e.type === 'text') { out += e.delta; const vis = visibleText(out); if (vis.length > sent) { emit({ type: 'chat', sessionId, delta: vis.slice(sent) }); sent = vis.length } }
            else if (e.type === 'progress') { emit({ type: 'chat', sessionId, status: e.message }); if (out && !out.endsWith('\n\n')) out += '\n\n' }
            else if (e.type === 'done') { session = e.sessionId; if (!out.includes(e.text.slice(0, 40))) out = e.text }
          }
          break
        } catch (e) {
          // agent 自己的会话记录可能已被清理，改用保存的历史重新开始
          if (resume && e instanceof AgentError && !['auth', 'quota', 'network', 'rate_limit', 'canceled', 'timeout'].includes(e.code) && !out) { resume = undefined; continue }
          throw e
        }
      }
      const a: ChatMessage = { id: newId('m'), role: 'assistant', content: visibleText(out).trim(), at: now() }, cards = toDrafts(subjectId, parseCardBlock(out), { kind: p ? 'problem_chat' : 'general_chat', sessionId, ...(p && { problemId: p.id }) })
      if (cards.length) a.cards = cards
      v.appendChat(subjectId, sessionId, a); writeJson(path.join(root, 'link.json'), { session, profile: profile.id, count: s.messages.length + 2 } satisfies Link); emit({ type: 'chat', sessionId, done: a })
    } catch (e) {
      const vis = visibleText(out).trim()
      if (vis) { const a: ChatMessage = { id: newId('m'), role: 'assistant', content: tx`${vis}\n\n*（回答中断）*`, at: now() }; v.appendChat(subjectId, sessionId, a); emit({ type: 'chat', sessionId, done: a }) }
      emit({ type: 'chat', sessionId, error: (e as Error).message })
    } finally { sending.delete(sessionId); changed(subjectId) }
  })()
  return m
}
export function stopChat(sessionId: string): void { sending.get(sessionId)?.abort() }
export const activeChats = (): string[] => [...sending.keys()]

export function distill(subjectId: string, sessionId: string): Promise<{ tags: string[]; idea: string }> {
  const v = vault(), s = v.chat(subjectId, sessionId), p = v.get(subjectId, 'problem', s.problemId ?? ''); if (!s.messages.length) throw new Error(tx`还没有讨论内容`)
  return inTmp(async dir => {
    // 讨论很长时保留最近的部分
    const chat = s.messages.map(m => `${m.role === 'user' ? '学生' : '老师'}：${m.content}`).join('\n\n').slice(-40_000), tags = [...new Set(v.list(subjectId, 'problem').flatMap(x => x.tags))].join('、') || '（无）'
    return (await ask('card', dir, distillPrompt({ problem: problemMd(p), chat, tags }), z.object({ tags: z.array(z.string()).max(5), idea: z.string().min(1) }), { timeoutMs: 5 * 60_000, access: 'none' })).value
  })
}
