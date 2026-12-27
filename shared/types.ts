import { EN } from './en'
import { tx, type Lang } from './i18n'
export type Partition = 'ppt' | 'homework' | 'past_exam'
export type Engine = 'agent' | 'mineru'
export type SolutionSource = 'raw_paired' | 'ai_generated' | 'user_written' | 'none'
export type Relation = 'prerequisite' | 'derives' | 'contrast' | 'related'
export const DIRECTED: Relation[] = ['prerequisite', 'derives']
export const RELATION_LABEL: Record<Relation, string> = { get prerequisite() { return tx`前置依赖` }, get derives() { return tx`推导衍生` }, get contrast() { return tx`易混对比` }, get related() { return tx`相关` } }

/** 连线上保存的是默认名称时，按当前语言显示；用户自己写的名称原样显示 */
export const relationText = (e: { relation: Relation; label: string }): string => (!e.label || isDefault(e.label) ? RELATION_LABEL[e.relation] : e.label)
const isDefault = (label: string): boolean => ['前置依赖', '推导衍生', '易混对比', '相关'].some(k => k === label || EN[k] === label)

export interface RawFile {
  id: string; partition: Partition; name: string; path: string; hash: string; addedAt: string
  /** 若是答案卷，指向对应的题目卷 */
  answerOf?: string
  activeTranscriptId?: string
  /** 课件已整理成知识文档，或作业、试卷已生成题目 */
  organized?: boolean
}
export interface SubjectMeta { id: string; name: string; createdAt: string; rawFiles: RawFile[]; tagAliases: Record<string, string> }
export interface Subject extends SubjectMeta { folder: string }

export interface FileBacked { id: string; path: string; hash: string }
export interface Transcript extends FileBacked { rawFileId: string; engine: Engine; pageCount: number; checked: boolean; body: string }
export interface SectionSource { transcriptId: string; pages: number[] }
export interface DocSection { id: string; title: string; sources: SectionSource[] }
export interface KnowledgeDoc extends FileBacked { title: string; order: number; sections: DocSection[]; body: string }
export interface SubQuestion { id: string; label: string; summary: string }
export interface ProblemSource { kind: 'raw' | 'clipboard' | 'manual'; rawFileId?: string; transcriptId?: string; pages?: number[]; no?: number; capture?: string }
export interface Problem extends FileBacked {
  displayNo: string; tags: string[]; sections: string[]; subQuestions: SubQuestion[]
  solutionSource: SolutionSource; solutionNote?: string; source: ProblemSource; reviewed: boolean
  stem: string; solution: string; myMethod: string
}
export interface CardEdge { to: string; relation: Relation; label: string }
export interface CardLink { type: 'problem' | 'archetype'; id: string; origin: 'problem_chat' | 'ai_suggested' | 'manual' }
export interface CardSource { kind: 'general_chat' | 'problem_chat' | 'doc_selection' | 'manual'; sessionId?: string; problemId?: string; sectionId?: string }
export interface Card extends FileBacked { title: string; summaryFormula: string; source: CardSource; edges: CardEdge[]; links: CardLink[]; body: string }
export interface ArchetypeProblem { problemId: string; subQuestionIds: string[]; variationNote: string }
export interface Archetype extends FileBacked {
  title: string; order: number; canonical: { problemId: string; subQuestionIds: string[] }; problems: ArchetypeProblem[]
  trigger: string; method: string; canonicalSolution: string
}
export interface BoardNode { x: number; y: number; pinned?: boolean }
export interface ChatMessage { id: string; role: 'user' | 'assistant'; content: string; at: string; cards?: CardDraft[] }
/** 对话列表里的一条；updatedAt 是最后一条消息的时间 */
export interface ChatInfo { id: string; kind: 'general' | 'problem'; problemId?: string; title: string; createdAt: string; updatedAt: string }
export interface ChatSession { id: string; kind: 'general' | 'problem'; problemId?: string; title: string; createdAt: string; messages: ChatMessage[] }

/** dir=in 表示已有卡片指向新卡 */
export interface DraftEdge { card: string; relation: Relation; label: string; dir: 'in' | 'out' }
export interface CardDraft {
  title: string; summaryFormula: string; body: string
  edges: DraftEdge[]; links: CardLink[]
  /** 卡池中已有相近卡片时，建议补充到该卡片 */
  mergeInto?: string
  source: CardSource; addedAs?: string
}
export interface LinkSuggestion { cardId: string; targetType: 'problem' | 'archetype'; targetId: string; reason: string }
export interface BrokenFile { path: string; error: string }

export interface SubjectData {
  subject: Subject; transcripts: Transcript[]; docs: KnowledgeDoc[]; problems: Problem[]; cards: Card[]; archetypes: Archetype[]
  board: Record<string, BoardNode>; chats: ChatInfo[]; suggestions: LinkSuggestion[]; broken: BrokenFile[]
}

// ---------- 设置 ----------
export type AgentKind = 'claude-code' | 'codex'
export type TaskKind = 'transcribe' | 'organize' | 'verify' | 'solve' | 'chat' | 'card' | 'archetype'
export const TASK_LABEL: Record<TaskKind, string> = { get transcribe() { return tx`转写` }, get organize() { return tx`整理` }, get verify() { return tx`校验` }, get solve() { return tx`解题` }, get chat() { return tx`对话` }, get card() { return tx`建卡` }, get archetype() { return tx`归纳题型` } }
/** 每种任务具体做什么，显示在设置里 */
export const TASK_HINT: Record<TaskKind, string> = {
  get transcribe() { return tx`把 PDF、图片、PPT、Word 变成可以编辑的文字和公式` }, get organize() { return tx`把课件整理成知识文档；给题目挂知识点，并检查原卷答案` }, get verify() { return tx`对照原页检查转写稿；把 AI 写的解答独立验算一遍` }, get solve() { return tx`给没有答案的题写参考解答` },
  get chat() { return tx`右侧的问答，包括讨论某一道题` }, get card() { return tx`从对话或文档提炼知识卡、标签和解法；推荐卡片之间、卡片与题目的关联` }, get archetype() { return tx`比较几道题的解法，归纳出题型的识别特征和通用解法` }
}
export interface AgentProfile {
  id: string; name: string; agent: AgentKind; auth: 'api_key' | 'agent_login'
  /** builtin = 安装在 PrepAtlas 自己目录中的程序；system = 用户电脑上已有的程序 */
  install: 'builtin' | 'system'
  model?: string; baseUrl?: string; keyHeader?: 'x-api-key' | 'bearer'; hasKey?: boolean
  budgetUsd?: number
}
export interface Settings {
  /** 界面语言，也决定 AI 用哪种语言写内容 */
  language: Lang
  vaultPath?: string
  profiles: AgentProfile[]; defaultProfileId?: string; taskProfiles: Partial<Record<TaskKind, string>>
  agentPaths: Partial<Record<AgentKind, string>>
  mineru: { baseUrl: string; hasToken: boolean; maxPages: number; maxMb: number }
  engine: Engine; modelVerify: boolean; autoSolve: boolean; autoCards: boolean; concurrency: number
  consents: string[]
}
export interface AgentStatus { agent: AgentKind; install: 'builtin' | 'system'; path: string; version: string; ok: boolean; loggedIn?: boolean; message?: string }
export interface AgentTest { ok: boolean; image: boolean; schema: boolean; message?: string; seconds?: number }

// ---------- 任务 ----------
export type JobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'canceled'
export interface JobItem { id: string; label: string; target: string; status: JobStatus; attempts: number; progress?: string; error?: string; costUsd?: number }
export type JobKind = 'transcribe' | 'outline' | 'organize' | 'solve' | 'archetype'
export interface Job { id: string; subjectId: string; kind: JobKind; title: string; status: JobStatus; createdAt: string; items: JobItem[]; stagingDir: string }

export interface Issue { page?: number; message: string; quote?: string; level: 'error' | 'warn'; from: 'program' | 'agent' }
export interface OutlineChapter { key: string; title: string; sources: SectionSource[]; summary: string; mergeInto?: string }
export interface Outline { chapters: OutlineChapter[]; skipped: { transcriptId: string; page: number; reason: string }[] }
export interface StagedSection { key: string; title: string; sources: SectionSource[]; from?: string[] }
export interface StagedDoc { chapterKey: string; title: string; mergeInto?: string; sections: StagedSection[]; body: string }
export interface StagedProblem {
  key: string; include: boolean; no: number; score: number | null; stem: string; subs: { no: number; text: string }[]; pages: number[]
  rawFileId: string; transcriptId: string; solution: string
  answerMatch: boolean | null; answerCorrect: boolean | null; note: string; sections: string[]
  duplicateOf?: string; duplicateAction?: 'keep' | 'skip'
}
export interface Staged { jobId: string; docs: StagedDoc[]; problems: StagedProblem[]; sectionMap: Record<string, string>; skipped: Outline['skipped'] }
export type OrganizeStage = 'outline_running' | 'outline_review' | 'organizing' | 'review' | 'done' | 'failed'
export interface OrganizeState { id: string; subjectId: string; stage: OrganizeStage; outline?: Outline; staged?: Staged; transcriptIds: string[]; createdAt: string; error?: string }

export interface ArchetypeDraft { title: string; trigger: string; method: string; canonicalProblemId: string; canonicalSubIds: string[]; canonicalSolution: string; problems: ArchetypeProblem[] }
export type ArchetypeChange =
  | { type: 'create'; id: string; draft: ArchetypeDraft; reason: string }
  | { type: 'attach'; id: string; archetypeId: string; link: ArchetypeProblem; reason: string }
  | { type: 'alias'; id: string; from: string; to: string; reason: string }
  /** 没有归入任何题型的题，只用来说明原因 */
  | { type: 'skip'; id: string; problemId: string; reason: string }
export interface EdgeSuggestion { from: string; to: string; relation: Relation; label: string }
export interface CapturedProblem { stem: string; subs: { no: number; text: string }[]; solution: string; capture?: string; duplicateOf?: string }
/** 生成题目的结果。waiting 表示这份题目还有没核对的转写稿或答案卷，核对后再交给 AI 解答 */
export interface ImportResult { created: number; updated: number; skipped: number; waiting: boolean }
export interface MenuItem { id?: string; label?: string; checked?: boolean; submenu?: MenuItem[]; separator?: boolean }
export interface ChangesetInfo { id: string; label: string; at: string; files: number; undone?: boolean }
export interface BackupInfo { name: string; at: string; bytes: number }

export type AppEvent =
  | { type: 'subject-changed'; subjectId: string }
  | { type: 'job'; job: Job }
  | { type: 'organize'; state: OrganizeState }
  | { type: 'chat'; sessionId: string; delta?: string; status?: string; done?: ChatMessage; error?: string }
  | { type: 'install'; percent?: number; message: string; done?: boolean; error?: string }
  | { type: 'login'; output: string; done?: boolean; ok?: boolean }
