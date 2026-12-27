import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => h.root, getPreferredSystemLanguages: () => ['zh-CN'] }, session: { defaultSession: { resolveProxy: async () => 'DIRECT' } }, net: {}, safeStorage: {} }))
import { claudeRunner } from '../main/agent/claude'
import { runToEnd } from '../main/agent'
import { patchSettings } from '../main/core/settings'
import { cleanTemp, removeTemp } from '../main/core/util'

beforeEach(() => { h.root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-')) })
afterEach(() => { fs.rmSync(h.root, { recursive: true, force: true }) })

// 假的 agent 是带 shebang 的脚本，Windows 不能直接启动
it.skipIf(process.platform === 'win32')('返回结果时 agent 进程已经退出，并使用传入的未保存密钥', async () => {
  const bin = path.join(h.root, 'claude'), work = path.join(h.root, 'work'); fs.mkdirSync(work)
  fs.writeFileSync(bin, `#!${process.execPath}\nconsole.log(JSON.stringify({ type: 'result', subtype: 'success', result: process.env.ANTHROPIC_API_KEY })); setTimeout(() => require('fs').writeFileSync('exited', ''), 400)\n`, { mode: 0o755 })
  patchSettings({ agentPaths: { 'claude-code': bin } })
  const r = await runToEnd({ kind: 'chat', workDir: work, access: 'read', timeoutMs: 10_000, prompt: '' }, { profile: { id: 'p1', name: '', agent: 'claude-code', install: 'system', auth: 'api_key' }, secret: 'unsaved-key' })
  expect(r.text).toBe('unsaved-key')
  expect(fs.existsSync(path.join(work, 'exited'))).toBe(true)
})

it('密钥无效时不等 agent 重试完', () => {
  const parse = claudeRunner.parser(), retry = (attempt: number, error: string) => parse({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, error })
  expect(retry(1, 'authentication_failed')).toHaveLength(1); expect(retry(5, 'overloaded')).toHaveLength(1); expect(() => retry(2, 'authentication_failed')).toThrow('认证失败')
})

it('启动时只清理一天前遗留的临时文件夹', async () => {
  const old = new Date(Date.now() - 2 * 86_400_000), make = (n: string, aged: boolean) => { const d = path.join(h.root, n); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'x'), ''); if (aged) fs.utimesSync(d, old, old) }
  make('prepatlas-test-KMGWBK', true); make('prepatlas-aB3dE9', true); make('prepatlas-aB3dE8', false); make('prepatlas-backup-2026', true); make('other', true)
  await cleanTemp(h.root); expect(fs.readdirSync(h.root).sort()).toEqual(['other', 'prepatlas-aB3dE8', 'prepatlas-backup-2026'])
  await expect(removeTemp(path.join(h.root, '不存在'))).resolves.toBeUndefined()
})
