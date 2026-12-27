import { tx } from '@shared/i18n'
import type { AgentProfile, TaskKind } from '@shared/types'

export interface AgentTask {
  kind: TaskKind
  /** agent 的工作目录，只应在此读写 */
  workDir: string
  prompt: string
  /** none 表示所需内容都在提示词里，不提供任何工具 */
  access: 'none' | 'read' | 'write'
  /** 需要固定格式结果时提供 JSON Schema */
  outputSchema?: object
  resumeSessionId?: string
  timeoutMs: number
}
export type ErrorCode = 'auth' | 'quota' | 'rate_limit' | 'network' | 'timeout' | 'canceled' | 'bad_output' | 'not_found' | 'unknown'
export type AgentEvent =
  | { type: 'started'; sessionId?: string }
  | { type: 'progress'; message: string }
  | { type: 'text'; delta: string }
  | { type: 'done'; text: string; output?: unknown; costUsd?: number; sessionId?: string }
export class AgentError extends Error { constructor(public code: ErrorCode, message: string, public raw?: string) { super(message) } }

export interface AgentRunner {
  /** 返回命令、参数、环境变量；密钥只通过环境变量传给这一次进程 */
  command(task: AgentTask, profile: AgentProfile, bin: string, secret?: string): { args: string[]; env: NodeJS.ProcessEnv; stdin?: string }
  /** 解析一行 JSON 输出 */
  parser(): (line: Record<string, any>) => AgentEvent[]
  versionArgs: string[]
  minVersion: string
}
export function classify(msg: string): ErrorCode {
  if (/not logged in|login|authenticat|unauthori[sz]ed|invalid.*(api.?key|token)|\b401\b|\b403\b|oauth/i.test(msg)) return 'auth'
  if (/credit balance|insufficient|quota|billing|usage limit|limit reached|budget/i.test(msg)) return 'quota'
  if (/rate.?limit|\b429\b|overloaded|\b529\b/i.test(msg)) return 'rate_limit'
  if (/ENOTFOUND|ECONN|ETIMEDOUT|network|fetch failed|connection|socket|certificate|proxy/i.test(msg)) return 'network'
  return 'unknown'
}
export const ERROR_HINT: Record<ErrorCode, string> = {
  get auth() { return tx`认证失败：请在设置中检查 API Key，或重新登录账号` }, get quota() { return tx`额度或预算已用完：请检查账号余额、用量上限或单次预算` }, get rate_limit() { return tx`请求过于频繁，稍后会自动重试` }, get network() { return tx`网络连接失败：请检查网络或代理` },
  get timeout() { return tx`运行超时，已停止` }, get canceled() { return tx`已取消` }, get bad_output() { return tx`返回内容的格式不符合要求` }, get not_found() { return tx`找不到 agent 程序，请在设置中重新安装或选择` }, get unknown() { return tx`运行失败` }
}
