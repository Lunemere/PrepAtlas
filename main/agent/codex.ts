import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { tx } from '@shared/i18n'
import type { AgentEvent, AgentRunner } from './types'
import { AgentError, classify, ERROR_HINT } from './types'

const q = (s: string) => JSON.stringify(s) // TOML 基本字符串与 JSON 字符串写法兼容
export const codexRunner: AgentRunner = {
  versionArgs: ['--version'], minVersion: '0.170.0',
  command(task, p, _bin, secret) {
    const env: NodeJS.ProcessEnv = { ...process.env }
    for (const k of Object.keys(env)) if (/^(OPENAI_|CODEX_API_KEY|ELECTRON_)/.test(k)) delete env[k]
    const args = ['exec']
    if (task.resumeSessionId) args.push('resume')
    args.push('--json', '--skip-git-repo-check', '--ignore-rules')
    if (p.auth === 'api_key') {
      if (!secret) throw new AgentError('auth', tx`这个配置还没有填写 API Key`)
      const home = path.join(app.getPath('userData'), 'agents', 'codex', p.id); fs.mkdirSync(home, { recursive: true }); env.CODEX_HOME = home
      env[p.baseUrl ? 'PREPATLAS_CODEX_KEY' : 'CODEX_API_KEY'] = secret
      fs.writeFileSync(path.join(home, 'config.toml'), p.baseUrl ? `model_provider = "prepatlas"\n[model_providers.prepatlas]\nname = "PrepAtlas"\nbase_url = ${q(p.baseUrl)}\nenv_key = "PREPATLAS_CODEX_KEY"\nwire_api = "responses"\n` : '')
    } else {
      // 沿用用户 config.toml 里的服务商与登录（由 Codex 自己读取），但不加载他的 MCP 服务和项目说明
      args.push('-c', 'mcp_servers={}', '-c', 'project_doc_max_bytes=0')
    }
    // resume 不接受 --sandbox，用配置项保证用户自己的全局设置不会放宽权限
    if (task.resumeSessionId) args.push('-c', `sandbox_mode="${task.access === 'write' ? 'workspace-write' : 'read-only'}"`)
    if (!task.resumeSessionId) args.push('--sandbox', task.access === 'write' ? 'workspace-write' : 'read-only', '--web-search', 'disabled')
    if (p.model) args.push('--model', p.model)
    if (task.outputSchema) { const f = path.join(task.workDir, '.schema.json'); fs.writeFileSync(f, JSON.stringify(strictSchema(task.outputSchema))); args.push('--output-schema', f) }
    if (task.resumeSessionId) args.push(task.resumeSessionId)
    args.push('-'); return { args, env, stdin: task.prompt }
  },
  parser() {
    let session: string | undefined, last = ''
    return e => {
      const out: AgentEvent[] = []
      if (e.type === 'thread.started') { session = e.thread_id; out.push({ type: 'started', sessionId: session }) }
      if (e.type === 'item.started' && e.item?.type === 'command_execution') out.push({ type: 'progress', message: tx`执行命令` })
      if (e.type === 'item.completed' && e.item?.type === 'file_change') out.push({ type: 'progress', message: tx`写入文件` })
      if (e.type === 'item.completed' && e.item?.type === 'agent_message') { const t = String(e.item.text ?? ''); out.push({ type: 'text', delta: (last ? '\n\n' : '') + t }); last = t }
      if (e.type === 'turn.failed' || e.type === 'error') { const raw = String(e.error?.message ?? e.message ?? tx`未知错误`); if (e.type === 'error' && /reconnect|retry/i.test(raw)) return [{ type: 'progress', message: tx`连接不稳定，正在重试` }]; const code = classify(raw); throw new AgentError(code, code === 'unknown' ? tx`运行失败：${raw.slice(0, 300)}` : ERROR_HINT[code], raw) }
      if (e.type === 'turn.completed') { let output: unknown; try { output = JSON.parse(last) } catch { /* 非 JSON 结果 */ } out.push({ type: 'done', text: last, output, sessionId: session }) }
      return out
    }
  }
}
/** OpenAI 的严格模式要求所有字段必填且禁止多余字段 */
export function strictSchema(s: any): any {
  if (Array.isArray(s)) return s.map(strictSchema)
  if (!s || typeof s !== 'object') return s
  const o: any = Object.fromEntries(Object.entries(s).filter(([k]) => k !== '$schema').map(([k, v]) => [k, k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([a, b]) => [a, strictSchema(b)])) : strictSchema(v)]))
  if (o.type === 'object' && o.properties) { o.required = Object.keys(o.properties); o.additionalProperties = false }
  return o
}
