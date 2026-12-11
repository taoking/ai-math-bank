import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Entries use electron-vite defaults:
//   main     src/main/index.ts      -> out/main/index.js
//   preload  src/preload/index.ts   -> out/preload/index.js (CommonJS, required by sandbox: true)
//   renderer src/renderer/index.html -> out/renderer/
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()]
  }
})
