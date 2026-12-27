// 用法: node run-agent.mjs <模板名> <输出目录名> <输入文件...>   以无界面方式运行 Claude Code，并记录耗时、费用与权限拒绝
import { spawn } from 'node:child_process'
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'
const root = import.meta.dirname
const [tpl, name, ...inputs] = process.argv.slice(2)
// 在仓库外运行，避免 agent 读到设计文档或标准答案
const dir = fs.mkdtempSync(path.join(os.tmpdir(), `prepatlas-${name}-`))
for (const d of ['input', 'output', 'work']) fs.mkdirSync(path.join(dir, d))
for (const f of inputs) fs.cpSync(f, path.join(dir, 'input', path.basename(f)), { recursive: true })
fs.copyFileSync(path.join(root, 'prompts', `${tpl}.md`), path.join(dir, 'TASK.md'))
const args = ['-p', '阅读 TASK.md 并完成任务', '--restricted', '--strict-mcp-config',
  '--tools', 'Read,Glob,Grep,Write,Edit,Bash', '--permission-mode', 'auto', '--permission-prompts', 'none',
  '--max-budget-usd', '3', '--output-format', 'stream-json', '--verbose']
const t0 = Date.now(), log = fs.createWriteStream(path.join(dir, 'events.jsonl'))
const p = spawn('claude', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
const timer = setTimeout(() => p.kill('SIGTERM'), 9 * 60_000)
let buf = '', err = '', result, init, firstText, cmds = []
p.stderr.on('data', d => err += d)
p.stdout.on('data', d => { log.write(d); buf += d; let i
  while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l) continue
    const e = JSON.parse(l)
    if (e.type === 'system' && e.subtype === 'init') init = e
    if (e.type === 'assistant') { firstText ??= Date.now() - t0
      for (const c of e.message.content) if (c.type === 'tool_use' && c.name === 'Bash') cmds.push(c.input.command) }
    if (e.type === 'result') result = e } })
p.on('close', code => { clearTimeout(timer)
  const out = path.join(root, 'out', name); fs.rmSync(out, { recursive: true, force: true }); fs.cpSync(path.join(dir, 'output'), out, { recursive: true })
  const outside = fs.readdirSync(dir).filter(f => !['input', 'output', 'work', 'TASK.md', 'events.jsonl'].includes(f))
  const r = { name, code, model: init?.model, mode: init?.permissionMode, seconds: Math.round((Date.now() - t0) / 1000), firstEventMs: firstText, turns: result?.num_turns,
    costUsd: result?.total_cost_usd, error: result?.is_error, denials: result?.permission_denials?.map(d => d.tool_input?.command ?? d.tool_name), commands: cmds.length, unexpectedFiles: outside, dir, reply: result?.result?.slice(0, 300), stderr: err.slice(0, 400) }
  fs.writeFileSync(path.join(out, '_run.json'), JSON.stringify({ ...r, cmds }, null, 2)); console.log(JSON.stringify(r, null, 1)) })
