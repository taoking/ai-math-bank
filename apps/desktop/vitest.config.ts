import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    // Node by default; renderer DOM tests opt in with a `@vitest-environment jsdom` docblock.
    environment: 'node'
  }
})
