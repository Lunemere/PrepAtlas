import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
const at = (p: string): string => resolve(import.meta.dirname, p)
export default defineConfig({ resolve: { alias: { '@shared': at('shared'), '@prompts': at('prompts/index.ts') } }, test: { include: ['tests/**/*.test.ts'] } })
