import { tx } from '@shared/i18n'
import type { AppEvent } from '@shared/types'
import type { Db } from '../library/db'
import type { Vault } from '../library/vault'

/** 当前打开的资料库。未打开时访问会给出明确提示 */
export const state: { vault?: Vault; db?: Db; emit: (e: AppEvent) => void } = { emit: () => {} }
export function vault(): Vault { if (!state.vault) throw new Error(tx`还没有打开资料库`); return state.vault }
export function db(): Db { if (!state.db) throw new Error(tx`还没有打开资料库`); return state.db }
export const emit = (e: AppEvent): void => state.emit(e)
export const changed = (subjectId: string): void => emit({ type: 'subject-changed', subjectId })
