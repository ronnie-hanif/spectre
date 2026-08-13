import { defineConfig } from 'vitest/config'
export default defineConfig({
  // No CSS pipeline in this repo — stop vite walking up parent dirs and
  // picking up a stray postcss.config.js (e.g. from $HOME).
  css: { postcss: { plugins: [] } },
  test: {
    root: __dirname,
    include: ['packages/*/src/__tests__/**/*.test.ts'],
    environment: 'node',
  },
})
