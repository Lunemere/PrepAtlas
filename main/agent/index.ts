import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, session } from 'electron'
import { tx } from '@shared/i18n'
import type { AgentKind, AgentProfile, AgentStatus, AgentTest } from '@shared/types'
import { log } from '../core/log'
import { localize } from '@prompts'
import { getSecret, getSettings, profileFor } from '../core/settings'
import { removeTemp } from '../core/util'
import { claudeConfigDir, claudeRunner, cleanEnv } from './claude'
import { codexRunner } from './codex'
import { builtinClaude } from './install'
import { AgentError, classify, ERROR_HINT, type AgentEvent, type AgentRunner, type AgentTask } from './types'
export * from './types'

const RUNNERS: Record<AgentKind, AgentRunner> = { 'claude-code': claudeRunner, codex: codexRunner }
const win = process.platform === 'win32'
const running = new Set<ChildProcess>()

function kill(p: ChildProcess): void {
  if (p.pid == null || p.exitCode != null) return
  // 结束整个进程树，防止 agent 启动的命令继续运行
  if (win) execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {})
  else { try { process.kill(-p.pid, 'SIGTERM') } catch { p.kill('SIGTERM') } const pid = p.pid; setTimeout(() => { if (p.exitCode == null) try { process.kill(-pid, 'SIGKILL') } catch { /* 已退出 */ } }, 3000).unref() }
}
const within = (p: Promise<unknown>, ms: number): Promise<boolean> => new Promise(r => { const t = setTimeout(() => r(false), ms); void p.then(() => { clearTimeout(t); r(true) }) })
export function killAll(): void { for (const p of running) kill(p) }

/** 系统安装位置：先查 PATH，再查默认目录（macOS 图形程序拿不到终端的 PATH） */
export function systemPath(kind: AgentKind): string | undefined {
  const custom = getSettings().agentPaths[kind]; if (custom && fs.existsSync(custom)) return custom
  const name = kind === 'claude-code' ? 'claude' : 'codex', h = os.homedir()
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), path.join(h, '.local/bin'), path.join(h, '.npm-global/bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(win ? [path.join(process.env.APPDATA ?? h, 'npm'), path.join(process.env.LOCALAPPDATA ?? h, 'Microsoft/WinGet/Links')] : [])]
  for (const d of dirs) {
    if (!d) continue
    if (!win) { const f = path.join(d, name); try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f } catch { continue } continue }
    const e = path.join(d, `${name}.exe`); if (fs.existsSync(e)) return e
    // npm 安装的是 .cmd 启动脚本，直接定位其中的真实程序，避免经过 cmd.exe
    if (fs.existsSync(path.join(d, `${name}.cmd`))) { const real = kind === 'claude-code' ? path.join(d, 'node_modules/@anthropic-ai/claude-code/bin/claude.exe') : findExe(path.join(d, 'node_modules/@openai/codex'), 'codex.exe', 7); if (real && fs.existsSync(real)) return real }
  }
  return undefined
}
function findExe(dir: string, name: string, depth: number): string | undefined {
  if (depth < 0 || !fs.existsSync(dir)) return undefined
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, d.name); if (d.isFile() && d.name === name) return f; if (d.isDirectory()) { const r = findExe(f, name, depth - 1); if (r) return r } }
  return undefined
}
export function binaryOf(p: Pick<AgentProfile, 'agent' | 'install'>): string | undefined { return p.install === 'builtin' ? (p.agent === 'claude-code' ? builtinClaude() : undefined) : systemPath(p.agent) }

/** 让 agent 与软件使用同一个系统代理 */
async function proxyEnv(url: string): Promise<NodeJS.ProcessEnv> {
  if (process.env.HTTPS_PROXY || process.env.https_proxy) return {}
  const m = (await session.defaultSession.resolveProxy(url).catch(() => 'DIRECT')).match(/^(PROXY|HTTPS)\s+([^;\s]+)/)
  return m ? { HTTPS_PROXY: `http://${m[2]}`, HTTP_PROXY: `http://${m[2]}` } : {}
}

/** secret 用于测试还没有保存的密钥，不传时使用已保存的 */
export async function* runAgent(task: AgentTask, profile: AgentProfile, signal?: AbortSignal, secret = getSecret(`profile:${profile.id}`)): AsyncGenerator<AgentEvent> {
  const runner = RUNNERS[profile.agent], bin = binaryOf(profile)
  if (!bin) throw new AgentError('not_found', ERROR_HINT.not_found)
  if (signal?.aborted) throw new AgentError('canceled', ERROR_HINT.canceled)
  const { args, env, stdin } = runner.command(task, profile, bin, secret), t0 = Date.now()
  Object.assign(env, await proxyEnv(profile.baseUrl ?? (profile.agent === 'claude-code' ? 'https://api.anthropic.com' : 'https://api.openai.com')))
  const p = spawn(bin, args, { cwd: task.workDir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: !win })
  running.add(p)
  let stopped: 'timeout' | 'canceled' | null = null, err = '', spawnError: Error | null = null
  const stop = (why: 'timeout' | 'canceled') => { stopped ??= why; kill(p) }, onAbort = () => stop('canceled')
  const timer = setTimeout(() => stop('timeout'), task.timeoutMs); signal?.addEventListener('abort', onAbort)
  p.on('error', e => { spawnError = e }); p.stdin.on('error', () => {}); p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000) })
  const closed = new Promise<number | null>(r => p.once('close', r)), exited = Promise.race([closed, new Promise(r => p.once('exit', r))]); p.stdin.end(stdin ?? '')
  const parse = runner.parser(); let finished = false
  try {
    let buf = ''; p.stdout.setEncoding('utf8')
    for await (const chunk of p.stdout) {
      buf += chunk
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line.startsWith('{')) { if (line) err = (err + '\n' + line).slice(-4000); continue }
        let e: Record<string, any>; try { e = JSON.parse(line) } catch { continue }
        for (const ev of parse(e)) { if (ev.type === 'done') finished = true; yield ev }
      }
      if (finished) break
    }
    if (!finished) {
      const code = await closed
      if (stopped) throw new AgentError(stopped, ERROR_HINT[stopped])
      if (spawnError) throw new AgentError('not_found', tx`无法启动 agent：${(spawnError as Error).message}`)
      const c = classify(err); throw new AgentError(c, c === 'unknown' ? tx`agent 异常退出（代码 ${code}）${err ? tx`：` + err.trim().slice(-300) : ''}` : ERROR_HINT[c], err)
    }
  } catch (e) { if (stopped && !(e instanceof AgentError && e.code === stopped)) throw new AgentError(stopped, ERROR_HINT[stopped]); throw e }
  finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort)
    void closed.then(() => running.delete(p))
    // 等进程退出后再返回：workDir 是它的当前目录，在 Windows 上退出之前不能删除或重建
    if (!finished) kill(p)
    if (!(await within(exited, 5000))) { kill(p); await within(exited, 5000) }
    log(finished ? 'info' : 'warn', 'agent.run', { agent: profile.agent, kind: task.kind, ok: finished, ms: Date.now() - t0 })
  }
}

export interface RunResult { text: string; output?: unknown; costUsd?: number; sessionId?: string }
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, bad) => { const t = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(t); bad(new AgentError('canceled', ERROR_HINT.canceled)) }, { once: true }) })

/** 运行到结束。网络与限流错误自动重试；check 返回问题说明时，带着说明重试一次 */
export async function runToEnd(task: AgentTask, opt: { signal?: AbortSignal; onProgress?: (m: string) => void; check?: (r: RunResult) => string | null; profile?: AgentProfile; secret?: string } = {}): Promise<RunResult> {
  const profile = opt.profile ?? profileFor(task.kind); const first = localize(task.prompt); let prompt = first, resume = task.resumeSessionId, cost = 0, fixed = false
  for (let attempt = 1; ; attempt++) {
    try {
      let r: RunResult | null = null
      for await (const e of runAgent({ ...task, prompt, resumeSessionId: resume }, profile, opt.signal, opt.secret)) { if (e.type === 'progress') opt.onProgress?.(e.message); if (e.type === 'done') r = e }
      cost += r!.costUsd ?? 0
      const problem = opt.check?.(r!) ?? null
      if (!problem) return { ...r!, costUsd: cost }
      if (fixed) throw new AgentError('bad_output', tx`${ERROR_HINT.bad_output}：${problem}`, r!.text)
      fixed = true; opt.onProgress?.(tx`结果不符合要求，正在让 agent 修正`); prompt = `你刚才的结果有问题，请修正后重新输出完整结果：\n${problem}`; resume = r!.sessionId
      if (!resume) prompt = `${first}\n\n注意，上一次的结果有这些问题，请避免：\n${problem}`
    } catch (e) {
      if (!(e instanceof AgentError) || !['network', 'rate_limit'].includes(e.code) || attempt >= 3) throw e
      opt.onProgress?.(tx`${ERROR_HINT[e.code]}（第 ${attempt} 次重试）`); await sleep(5000 * attempt ** 2, opt.signal)
    }
  }
}

function exec(bin: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<{ code: number; out: string }> { return new Promise(r => execFile(bin, args, { env, timeout: 20_000, windowsHide: true }, (e, so, se) => r({ code: e ? 1 : 0, out: (so + se).trim() }))) }
export async function detectAgents(): Promise<AgentStatus[]> {
  const found: { agent: AgentKind; install: 'builtin' | 'system'; path?: string }[] = [{ agent: 'claude-code', install: 'builtin', path: builtinClaude() }, { agent: 'claude-code', install: 'system', path: systemPath('claude-code') }, { agent: 'codex', install: 'system', path: systemPath('codex') }]
  return Promise.all(found.filter(f => f.path).map(async f => {
    const r = await exec(f.path!, ['--version']), version = r.out.match(/\d+\.\d+\.\d+/)?.[0] ?? '', min = RUNNERS[f.agent].minVersion, old = version && version.localeCompare(min, undefined, { numeric: true }) < 0
    const status: AgentStatus = { agent: f.agent, install: f.install, path: f.path!, version, ok: r.code === 0 && !!version && !old, message: r.code || !version ? tx`无法运行：${r.out.slice(0, 200)}` : old ? tx`版本过低，需要 ${min} 或更高` : undefined }
    if (status.ok) {
      if (f.agent === 'claude-code') { const s = await exec(f.path!, ['auth', 'status', '--json'], f.install === 'builtin' ? { ...cleanEnv(), CLAUDE_CONFIG_DIR: claudeConfigDir() } : cleanEnv()); try { status.loggedIn = !!JSON.parse(s.out).loggedIn } catch { status.loggedIn = false } }
      else status.loggedIn = (await exec(f.path!, ['login', 'status'])).code === 0
    }
    return status
  }))
}

// 一张写着 7294 的小图，用于检查模型能否读图
const DIGITS: Record<string, string[]> = { 7: ['111', '001', '010', '010', '010'], 2: ['111', '001', '111', '100', '111'], 9: ['111', '101', '111', '001', '111'], 4: ['101', '101', '111', '001', '001'] }
async function testImage(file: string): Promise<void> {
  const { nativeImage } = await import('electron'), s = 14, w = (4 * 4 + 1) * s, h = 7 * s, buf = Buffer.alloc(w * h * 4, 255)
  ;[...'7294'].forEach((d, i) => DIGITS[d]!.forEach((row, y) => [...row].forEach((c, x) => { if (c === '1') for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) { const o = (((y + 1) * s + a) * w + ((i * 4 + 1 + x) * s + b)) * 4; buf[o] = buf[o + 1] = buf[o + 2] = 20 } })))
  fs.writeFileSync(file, nativeImage.createFromBitmap(buf, { width: w, height: h }).toPNG())
}
/** 只测试，不保存。secret 是用户刚填写、还没有保存的密钥 */
export async function testProfile(profile: AgentProfile, secret?: string): Promise<AgentTest> {
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'prepatlas-test-')), t0 = Date.now()
  try {
    await testImage(path.join(dir, 'number.png'))
    const r = await runToEnd({ kind: 'chat', workDir: dir, access: 'read', timeoutMs: 120_000, prompt: '读取当前目录的 number.png，图中有一个四位数。把它填入 number 字段；看不到图片就填空字符串。', outputSchema: { type: 'object', properties: { number: { type: 'string' } }, required: ['number'], additionalProperties: false } }, { profile, secret })
    const o = r.output as { number?: string } | undefined, schema = typeof o?.number === 'string', image = schema && o!.number!.replace(/\D/g, '') === '7294'
    return { ok: schema && image, schema, image, seconds: Math.round((Date.now() - t0) / 1000), message: !schema ? tx`能连接，但不能按指定格式返回，建卡和解题等功能无法使用` : !image ? tx`能连接，但不能读图，扫描件和截图无法转写` : undefined }
  } catch (e) { return { ok: false, image: false, schema: false, message: (e as Error).message } } finally { await removeTemp(dir) }
}

let login: ChildProcess | null = null
/** 登录在官方流程中完成，凭据由 Claude Code 自己保存在独立配置目录 */
export function startLogin(install: 'builtin' | 'system', kind: 'claudeai' | 'console', onOutput: (s: string) => void, onDone: (ok: boolean) => void): void {
  const bin = install === 'builtin' ? builtinClaude() : systemPath('claude-code'); if (!bin) throw new Error(ERROR_HINT.not_found)
  if (login) kill(login)
  const env = cleanEnv()
  if (install === 'builtin') env.CLAUDE_CONFIG_DIR = claudeConfigDir()
  const p = (login = spawn(bin, ['auth', 'login', `--${kind}`], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: !win })); running.add(p)
  const f = (d: Buffer) => onOutput(d.toString().replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')); p.stdout!.on('data', f); p.stderr!.on('data', f)
  p.on('error', e => onOutput(e.message)); p.on('close', c => { running.delete(p); if (login === p) login = null; onDone(c === 0) })
}
export function loginInput(code: string): void { login?.stdin?.write(code.trim() + '\n') }
export function cancelLogin(): void { if (login) kill(login) }
