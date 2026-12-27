import fs from 'node:fs'
import path from 'node:path'
import { app, safeStorage } from 'electron'
import { setLang, tx } from '@shared/i18n'
import type { AgentProfile, Settings, TaskKind } from '@shared/types'
import { readJson, writeJson } from './util'

const DEFAULTS: Omit<Settings, 'language'> = {
  profiles: [], taskProfiles: {}, agentPaths: {},
  mineru: { baseUrl: 'https://mineru.net', hasToken: false, maxPages: 200, maxMb: 200 },
  engine: 'agent', modelVerify: true, autoSolve: true, autoCards: true, concurrency: 3, consents: []
}
const file = () => path.join(app.getPath('userData'), 'settings.json')
const secretFile = () => path.join(app.getPath('userData'), 'secrets.json')
let cache: Settings | null = null

export function getSettings(): Settings {
  if (!cache) {
    let raw: Partial<Settings> = {}; try { raw = readJson(file(), {}) } catch { /* 设置损坏时使用默认值 */ }
    // 首次使用时跟随系统语言；已经在用的保持中文，由用户自己切换
    const language = raw.language ?? (fs.existsSync(file()) || /^zh/i.test(app.getPreferredSystemLanguages()[0] ?? 'zh') ? 'zh' : 'en')
    cache = { ...DEFAULTS, ...raw, language, mineru: { ...DEFAULTS.mineru, ...raw.mineru } }; setLang(language)
  }
  return cache
}
export function patchSettings(p: Partial<Settings>): Settings { cache = { ...getSettings(), ...p }; setLang(cache.language); writeJson(file(), cache); return cache }

function encryptionReady(): boolean {
  if (process.platform === 'linux' && process.env.PREPATLAS_ALLOW_PLAIN) safeStorage.setUsePlainTextEncryption(true) // 仅供自动测试
  // Linux 没有密钥环时 Electron 会退回明文方案，此时拒绝保存
  return safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text' && !process.env.PREPATLAS_ALLOW_PLAIN)
}
export function setSecret(key: string, value: string | null): void {
  const all = readJson<Record<string, string>>(secretFile(), {})
  if (value) { if (!encryptionReady()) throw new Error(tx`系统的加密存储不可用，为避免明文保存，密钥未保存`); all[key] = safeStorage.encryptString(value).toString('base64') } else delete all[key]
  writeJson(secretFile(), all)
}
export function getSecret(key: string): string | undefined {
  const v = readJson<Record<string, string>>(secretFile(), {})[key]; if (!v) return undefined
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')) } catch { return undefined }
}
export function profileFor(task: TaskKind): AgentProfile {
  const s = getSettings(), id = s.taskProfiles[task] ?? s.defaultProfileId, p = s.profiles.find(x => x.id === id) ?? s.profiles.find(x => x.id === s.defaultProfileId)
  if (!p) throw new Error(tx`还没有可用的 agent，请先在设置中安装或选择一个`)
  return p
}
