import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Entries use electron-vite defaults:
//   main     src/main/index.ts      -> out/main/index.js
//   preload  src/preload/index.ts   -> out/preload/index.js (CommonJS, required by sandbox: true)
//   renderer src/renderer/index.html -> out/renderer/
export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'word-worker': resolve(__dirname, 'src/main/imports/worker.ts')
        }
      }
    }
  },
  preload: {},
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    build: {
      // Keep fonts (KaTeX) as files: inlined data: URLs would need font-src data: in the CSP.
      assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined)
    }
  }
})
