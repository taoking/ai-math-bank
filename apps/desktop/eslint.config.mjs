import { builtinModules } from 'node:module'
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ]
    }
  },
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts', 'tests/**/*.ts', '*.config.ts'],
    languageOptions: { globals: globals.node }
  },
  {
    files: ['scripts/**/*.cjs'],
    languageOptions: { globals: globals.node, sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    ...reactHooks.configs.flat['recommended-latest']
  },
  {
    // Renderer and shared code must not reach Electron, Node or the main/preload
    // modules directly; the renderer goes through window.mathBank only.
    files: ['src/renderer/**/*.{ts,tsx}', 'src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'electron', message: 'Use window.mathBank (IPC) instead.' },
            ...builtinModules.map((name) => ({
              name,
              message: 'Node modules are not available in the renderer; add an IPC command.'
            }))
          ],
          patterns: [
            { group: ['node:*'], message: 'Node modules are not available in the renderer.' },
            {
              group: ['**/main', '**/main/**', '**/preload', '**/preload/**'],
              message: 'Do not import main-process or preload code; share types via src/shared.'
            }
          ]
        }
      ]
    }
  }
)
