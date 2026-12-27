import fs from 'node:fs'
import path from 'node:path'
import { nativeImage } from 'electron'
import { z } from 'zod'
import { normalizePrompt, transcribePartPrompt, transcribePrompt, verifyTranscriptPrompt, type InputNote } from '@prompts'
import { tx } from '@shared/i18n'
import { inspectTranscript } from '@shared/checks'
import type { Engine, Issue, Job, Partition, RawFile } from '@shared/types'
import { ask } from '../agent/ask'
import { runToEnd } from '../agent'
import { getJob, itemDir, registerJob, startJob, type ItemCtx } from '../core/jobs'
import { mineruMarkdown, runMineru } from './mineru'
import { cropPng, renderPdf } from './render'
import { getSettings, profileFor } from '../core/settings'
import { changed, vault } from '../core/state'
import { newId, readJson, removeTemp, sha, writeJson } from '../core/util'
import { prepareOffice, readOffice, slideOrder } from './office'
import { followTranscript, importProblems, readPaper } from '../study/problems'

export const SUPPORTED = ['.pdf', '.docx', '.pptx', '.png', '.jpg', '.jpeg']
const CHUNK = 20
export interface FileCheck { pages: number; error?: string }
/** 导入前检查：能否打开、有多少页 */
export async function inspect(file: string): Promise<FileCheck> {
  try {
    const ext = path.extname(file).toLowerCase()
    if (['.doc', '.ppt'].includes(ext)) throw new Error(tx`旧版 .doc / .ppt 需要先另存为 .docx / .pptx 或 PDF`)
    if (!SUPPORTED.includes(ext)) throw new Error(tx`不支持 ${ext || tx`没有扩展名的`} 文件，可用 PDF、DOCX、PPTX、PNG、JPG`)
    if (ext === '.pdf') return { pages: await renderPdf(new Uint8Array(fs.readFileSync(file)), 1, 0, () => {}) }
    if (ext === '.pptx') return { pages: slideOrder(readOffice(file)).length }
    if (ext === '.docx') { if (!readOffice(file)['word/document.xml']) throw new Error(tx`不是有效的 Word 文件`); return { pages: 0 } }
    if (nativeImage.createFromPath(file).isEmpty()) throw new Error(tx`图片无法打开`); return { pages: 1 }
  } catch (e) { return { pages: 0, error: (e as Error).message } }
}

const rawPath = (subjectId: string, r: RawFile): string => path.join(vault().dir(subjectId), r.path)
export async function startTranscribe(subjectId: string, rawIds: string[], engine: Engine): Promise<Job> {
  const raws = vault().subject(subjectId).rawFiles.filter(r => rawIds.includes(r.id)), items: { label: string; target: string }[] = []
  if (engine === 'agent') profileFor('transcribe')
  for (const r of raws) {
    const c = await inspect(rawPath(subjectId, r)); if (c.error) throw new Error(tx`${r.name}：${c.error}`)
    if (engine === 'mineru' && c.pages > getSettings().mineru.maxPages) throw new Error(tx`${r.name} 有 ${c.pages} 页，超过 MinerU 单个文件 ${getSettings().mineru.maxPages} 页的上限。请先拆分文件，或改用 agent 转写`)
    if (engine === 'mineru' && fs.statSync(rawPath(subjectId, r)).size > getSettings().mineru.maxMb * 1e6) throw new Error(tx`${r.name} 超过 MinerU 单个文件 ${getSettings().mineru.maxMb} MB 的上限`)
    const paged = /\.pdf$/i.test(r.name)
    for (let a = 1; a <= (paged ? c.pages : 1); a += CHUNK) { const b = Math.min(c.pages, a + CHUNK - 1); items.push({ label: paged && c.pages > CHUNK ? tx`${r.name}（第 ${a}–${b} 页）` : r.name, target: `${r.id}|${paged ? a : 0}|${paged ? b : 0}|${engine}` }) }
  }
  return startJob(subjectId, 'transcribe', raws.length === 1 ? tx`转写 ${raws[0]!.name}` : tx`转写 ${raws.length} 份资料`, items)
}

interface Part { md: string; issues: Issue[]; pages: number }
export interface TranscribeInput { file: string; partition: Partition; from: number; to: number; engine: Engine; subjectId: string; mineruDir: string; verify: boolean }
const mineruRuns = new Map<string, Promise<void>>()

/** 处理一个文件（或其中一段页码），图片写入 01_transcripts/assets，返回 Markdown 与待核对的问题 */
export async function transcribePart(t: TranscribeInput, ctx: Pick<ItemCtx, 'dir' | 'signal' | 'progress' | 'cost'>): Promise<Part> {
  const ext = path.extname(t.file).toLowerCase(), office = ext === '.docx' || ext === '.pptx', input = path.join(ctx.dir, 'input'), output = path.join(ctx.dir, 'output'), issues: Issue[] = []
  for (const d of [input, output]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }) }
  const pageFile = (n: number, e: string) => path.join(input, `page-${String(n).padStart(3, '0')}.${e}`)
  let from = t.from || 1, to = t.to || 1, textLen = 0, slides = 0
  if (ext === '.pdf') { ctx.progress(tx`正在渲染页面`); await renderPdf(new Uint8Array(fs.readFileSync(t.file)), from, to, p => { fs.writeFileSync(pageFile(p.page, 'png'), p.png); if (p.text.length > 20) { textLen += p.text.length; fs.writeFileSync(pageFile(p.page, 'txt'), p.text) } }) }
  else if (!office) {
    let img = nativeImage.createFromPath(t.file); const { width, height } = img.getSize(), long = Math.max(width, height)
    if (long > 2400) img = img.resize(width > height ? { width: 2400 } : { height: 2400 }); fs.writeFileSync(pageFile(1, 'png'), img.toPNG())
  } else if (t.engine === 'agent') { const o = prepareOffice(t.file, input); slides = o.slides; from = slides ? 1 : 0; to = slides; for (const w of o.warnings) issues.push({ message: w, level: 'warn', from: 'program' }) }
  if (office && t.engine === 'mineru') { from = 0; to = 0 }

  let prompt: string
  if (t.engine === 'mineru') {
    // 同一个文件只上传一次，各分块共用结果
    const key = t.mineruDir; if (!mineruRuns.has(key)) mineruRuns.set(key, runMineru(t.file, ext !== '.docx' && ext !== '.pptx' && !textLen, key, ctx.progress, ctx.signal).finally(() => mineruRuns.delete(key)))
    ctx.progress(tx`等待 MinerU 识别`); await mineruRuns.get(key)
    const md = mineruMarkdown(t.mineruDir, office ? 0 : from, office ? 0 : to); fs.writeFileSync(path.join(input, 'full.md'), md)
    let hasAgent = true; try { profileFor('transcribe') } catch { hasAgent = false }
    if (!hasAgent) { const p = finishMd(`# ${path.parse(t.file).name}\n\n${md}`, t, ctx.dir, issues); p.issues.push({ message: tx`没有可用的 agent，标题层级未整理，公式未核对。作业和试卷需要手动补上「## 第N题」标题才能切题`, level: t.partition === 'ppt' ? 'warn' : 'error', from: 'program' }); return p }
    prompt = normalizePrompt(t.partition, !office)
  } else {
    const note: InputNote = { office, from, to, hasText: textLen > 0 }
    prompt = transcribePrompt(t.partition, note)
  }
  if (from > 1) prompt += `\n\n${transcribePartPrompt(t.partition, from, to)}`
  const file = path.join(output, 'transcript.md'); let tries = 0, left: Issue[] = []
  const r = await runToEnd({ kind: 'transcribe', workDir: ctx.dir, prompt, access: 'write', timeoutMs: 30 * 60_000 }, {
    signal: ctx.signal, onProgress: ctx.progress,
    check: () => {
      if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').trim()) return tx`没有生成 output/transcript.md，或内容为空`
      left = inspectTranscript(fs.readFileSync(file, 'utf8'), t.partition, from, to)
      // 已要求修正过一次仍有问题时照常入库，交给用户在校对台处理
      return left.length && tries++ === 0 ? `请直接修改 output/transcript.md 中的这些问题：\n${left.slice(0, 20).map(i => `- ${i.page ? `第 ${i.page} 页：` : ''}${i.message}${i.quote ? `（${i.quote}）` : ''}`).join('\n')}` : null
    }
  })
  ctx.cost(r.costUsd ?? 0)
  const part = finishMd(fs.readFileSync(file, 'utf8'), t, ctx.dir, issues); part.pages = to || 0
  if (t.verify && !office) {
    ctx.progress(tx`正在对照原页校验`); const dir = path.join(ctx.dir, 'verify'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir)
    for (const f of fs.readdirSync(input)) if (/^page-\d+\.png$/.test(f)) fs.copyFileSync(path.join(input, f), path.join(dir, f)); fs.writeFileSync(path.join(dir, 'transcript.md'), fs.readFileSync(file))
    try {
      const v = await ask('verify', dir, verifyTranscriptPrompt(), z.object({ issues: z.array(z.object({ page: z.number().int().describe('页码'), quote: z.string().describe('转写稿中的原文片段'), message: z.string().describe('哪里不一致，原页实际是什么') })) }), { signal: ctx.signal, onProgress: m => ctx.progress(tx`校验：${m}`), timeoutMs: 20 * 60_000 })
      ctx.cost(v.costUsd); for (const i of v.value.issues) part.issues.push({ ...i, level: 'warn', from: 'agent' })
    } catch (e) { if (ctx.signal.aborted) throw e; part.issues.push({ message: tx`自动校验没有完成：${(e as Error).message}`, level: 'warn', from: 'program' }) }
  }
  return part
}

function finishMd(md: string, t: TranscribeInput, dir: string, issues: Issue[]): Part {
  const assets = (data: Uint8Array, ext: string) => { const n = `${sha(data).slice(0, 16)}${ext}`; vault().writeBinary(t.subjectId, `01_transcripts/assets/${n}`, data); return `assets/${n}` }
  const lost = (alt: string, why: string) => { issues.push({ message: tx`配图没有保存：${why}`, quote: alt, level: 'warn', from: 'program' }); return tx`<!-- 看不清: 配图「${alt.replace(/--/g, '')}」${why} -->` }
  const out = md.replace(/\r\n/g, '\n').replace(/!\[((?:[^\]\\]|\\.)*)\]\(([^)\s]*(?:\s[^)]*)?)\)/g, (_m, alt: string, src: string) => {
    const c = src.match(/^crop:\s*(\d+)\s*[,，]\s*([\d.]+)\s*[,，]\s*([\d.]+)\s*[,，]\s*([\d.]+)\s*[,，]\s*([\d.]+)\s*$/)
    if (c) { const f = path.join(dir, 'input', `page-${c[1]!.padStart(3, '0')}.png`); const png = fs.existsSync(f) ? cropPng(fs.readFileSync(f), [Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5])]) : null; return png ? `![${alt}](${assets(png, '.png')})` : lost(alt, tx`裁图位置无效`) }
    const name = path.posix.basename(decodeURIComponent(src.trim())), base = src.trim().startsWith('images/') ? path.join(t.mineruDir, 'images') : path.join(dir, 'input', 'media'), f = path.join(base, name), ext = path.extname(name).toLowerCase()
    if (!fs.existsSync(f)) return lost(alt, tx`找不到图片文件`)
    if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'].includes(ext)) return lost(alt, tx`${ext} 格式无法显示`)
    return `![${alt}](${assets(fs.readFileSync(f), ext)})`
  })
  return { md: out, issues, pages: t.to }
}

const NUMBERED = /^(##\s+(?:第\s*|Problem\s+))(\d+)\b(?!\s*题\s*答案|\s+Answer)/gim
/** 合并分块：只留第一个一级标题；试卷题号重新从 1 开始时顺延 */
export function mergeParts(parts: string[], partition: Partition): { md: string; renumbered: boolean } {
  let max = 0, renumbered = false
  const out = parts.map((p, i) => {
    let t = i ? p.replace(/^#\s+.*\n?/m, '').trim() : p.trim()
    if (partition !== 'ppt') {
      const nos = [...t.matchAll(NUMBERED)].map(m => Number(m[2])), shift = i && nos.length && Math.min(...nos) <= max ? max : 0
      if (shift) { renumbered = true; t = t.replace(NUMBERED, (_, a, n) => `${a}${Number(n) + shift}`) }
      max = Math.max(max, ...nos.map(n => n + shift))
    }
    return t
  })
  return { md: out.join('\n\n') + '\n', renumbered }
}

const issueFile = (id: string) => { if (!/^tr_\w+$/.test(id)) throw new Error(tx`无效的转写稿`); return path.join(vault().root, '.prepatlas', 'issues', `${id}.json`) }
export const getIssues = (transcriptId: string): Issue[] => readJson(issueFile(transcriptId), [])
export const saveIssues = (transcriptId: string, v: Issue[]): void => writeJson(issueFile(transcriptId), v)

const parse = (target: string) => { const [rawId, a, b, engine] = target.split('|'); return { rawId: rawId!, from: Number(a), to: Number(b), engine: engine as Engine } }
registerJob('transcribe', {
  async run(j, i, ctx) {
    const t = parse(i.target), raw = vault().subject(j.subjectId).rawFiles.find(r => r.id === t.rawId); if (!raw) throw new Error(tx`原件已被删除`)
    const part = await transcribePart({ ...t, file: rawPath(j.subjectId, raw), partition: raw.partition, subjectId: j.subjectId, mineruDir: path.join(j.stagingDir, `mineru-${raw.id}`), verify: getSettings().modelVerify }, ctx)
    writeJson(path.join(ctx.dir, 'part.json'), part)
  },
  settled(j, i) {
    const t = parse(i.target), mine = j.items.filter(x => parse(x.target).rawId === t.rawId); if (mine.some(x => x.status !== 'succeeded')) return
    const v = vault(), raw = v.subject(j.subjectId).rawFiles.find(r => r.id === t.rawId)!, parts = mine.map(x => readJson<Part>(path.join(itemDir(j, x), 'part.json'), { md: '', issues: [], pages: 0 }))
    const m = mergeParts(parts.map(p => p.md), raw.partition), id = newId('tr'), issues = parts.flatMap(p => p.issues), pages = Math.max(...parts.map(p => p.pages))
    if (m.renumbered) issues.push({ message: tx`各部分题号有重复，已顺延编号，请核对`, level: 'warn', from: 'program' })
    // 没有需要核对的地方就直接当作已确认；作业和试卷切出的题目随后放进题库
    const checked = !issues.length && !inspectTranscript(m.md, raw.partition, 1, pages).length, before = readPaper(j.subjectId, raw.id)
    v.changeset(tx`转写 ${raw.name}`, () => {
      v.create(j.subjectId, 'transcript', { id, rawFileId: raw.id, engine: t.engine, pageCount: pages, checked, body: m.md }, `${raw.partition === 'past_exam' ? 'exam' : raw.partition}_${path.parse(raw.name).name}.${t.engine}.raw`)
      v.updateSubject(j.subjectId, s => { s.rawFiles.find(r => r.id === raw.id)!.activeTranscriptId = id }); followTranscript(j.subjectId, before)
    })
    saveIssues(id, issues)
    for (const x of mine) for (const d of ['input', 'verify']) void removeTemp(path.join(itemDir(j, x), d))
    void removeTemp(path.join(j.stagingDir, `mineru-${raw.id}`)); changed(j.subjectId); importProblems(j.subjectId, raw.id, true)
  }
})
export { getJob }
