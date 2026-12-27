import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { tx } from '@shared/i18n'
import type { AgentEvent, AgentRunner } from './types'
import { AgentError, classify, ERROR_HINT } from './types'

/** 内置程序与 API Key 方式都使用独立配置目录，不读写用户自己的 ~/.claude */
export const claudeConfigDir = (): string => path.join(app.getPath('userData'), 'agents', 'claude-code', 'config')

/** 清除继承来的密钥、地址和会话变量，防止误用其他账号计费 */
export function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDECODE$|CLAUDE_CODE_(ENTRYPOINT|SESSION|SSE|CHILD)|ELECTRON_)/.test(k)) delete env[k]
  return env
}
/** 用户可能在自己的 settings.json 里配置了接口和密钥。把文件路径交给 Claude Code 读取，本软件不读取内容 */
const userSettings = (): string | undefined => { const f = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'settings.json'); return fs.existsSync(f) ? f : undefined }

export const claudeRunner: AgentRunner = {
  versionArgs: ['--version'], minVersion: '2.1.259',
  command(task, p, _bin, secret) {
    const env = cleanEnv()
    env.DISABLE_AUTOUPDATER = '1'
    if (p.install === 'builtin' || p.auth === 'api_key') env.CLAUDE_CONFIG_DIR = claudeConfigDir()
    if (p.auth === 'api_key') {
      delete env.CLAUDE_CODE_OAUTH_TOKEN
      if (!secret) throw new AgentError('auth', tx`这个配置还没有填写 API Key`)
      env[p.keyHeader === 'bearer' ? 'ANTHROPIC_AUTH_TOKEN' : 'ANTHROPIC_API_KEY'] = secret
      if (p.baseUrl) env.ANTHROPIC_BASE_URL = p.baseUrl
    }
    const shell = process.platform === 'win32' ? ['Bash', 'PowerShell'] : ['Bash']
    const tools = task.access === 'write' ? ['Read', 'Glob', 'Grep', 'Write', 'Edit', ...shell] : task.access === 'read' ? ['Read', 'Glob', 'Grep'] : []
    const args = ['-p', '--restricted', '--strict-mcp-config', '--tools', tools.join(','), '--permission-mode', task.access === 'write' ? 'auto' : 'dontAsk', '--permission-prompts', 'none',
      '--output-format', 'stream-json', '--verbose', '--include-partial-messages']
    // 沿用已有设置时仍关闭其中的钩子、插件和自定义说明
    const own = p.install === 'system' && p.auth === 'agent_login' ? userSettings() : undefined; if (own) args.push('--safe-mode', '--settings', own)
    if (p.model) args.push('--model', p.model)
    if (p.budgetUsd) args.push('--max-budget-usd', String(p.budgetUsd))
    if (task.outputSchema) args.push('--json-schema', JSON.stringify(task.outputSchema))
    if (task.resumeSessionId) args.push('--resume', task.resumeSessionId)
    return { args, env, stdin: task.prompt } // 提示词走标准输入，避开 Windows 命令行长度与引号问题
  },
  parser() {
    let text = ''
    return e => {
      const out: AgentEvent[] = []
      if (e.type === 'system' && e.subtype === 'init') out.push({ type: 'started', sessionId: e.session_id })
      // 密钥无效时 Claude Code 也会重试 10 次，要等几分钟。第一次失败可能只是登录状态需要刷新，第二次就不再等
      if (e.type === 'system' && e.subtype === 'api_retry' && e.error === 'authentication_failed' && e.attempt >= 2) throw new AgentError('auth', ERROR_HINT.auth)
      if (e.type === 'system' && e.subtype === 'api_retry') out.push({ type: 'progress', message: tx`连接不稳定，正在重试（${e.attempt}/${e.max_retries}）` })
      if (e.type === 'stream_event' && !e.parent_tool_use_id && e.event?.type === 'content_block_delta' && e.event.delta?.type === 'text_delta') { text += e.event.delta.text; out.push({ type: 'text', delta: e.event.delta.text }) }
      if (e.type === 'assistant') for (const c of e.message?.content ?? []) if (c.type === 'tool_use') { const m = describe(c.name, c.input ?? {}); if (m) out.push({ type: 'progress', message: m }) }
      if (e.type === 'result') {
        if (e.is_error || e.subtype !== 'success') { const raw = String(e.result ?? e.errors?.join('\n') ?? e.subtype), code = /budget/.test(e.subtype) ? 'quota' : classify(raw); throw new AgentError(code, code === 'unknown' ? tx`运行失败：${raw.slice(0, 300)}` : ERROR_HINT[code], raw) }
        out.push({ type: 'done', text: String(e.result ?? text), output: e.structured_output, costUsd: e.total_cost_usd, sessionId: e.session_id })
      }
      return out
    }
  }
}
function describe(tool: string, input: Record<string, any>): string | null {
  const f = input.file_path ? path.basename(String(input.file_path)) : ''
  switch (tool) { case 'Read': return tx`阅读 ${f}`; case 'Write': return tx`写入 ${f}`; case 'Edit': return tx`修改 ${f}`; case 'Glob': case 'Grep': return tx`查找内容`; case 'Bash': case 'PowerShell': return input.description ? String(input.description).slice(0, 60) : tx`执行命令`; default: return null }
}
