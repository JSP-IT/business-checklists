import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'coverage/**', 'data/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['server/**/*.ts', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // Every connection to another server goes through one function, which knows isolated mode.
    files: ['server/src/**/*.ts'],
    ignores: ['server/src/outbound.ts'],
    rules: {
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Use the function of outbound.ts.' }, 'WebSocket', 'EventSource', 'XMLHttpRequest'],
      'no-restricted-properties': ['error', { object: 'globalThis', property: 'fetch', message: 'Use the function of outbound.ts.' }],
      'no-restricted-imports': ['error', 'node:http', 'node:https', 'node:http2', 'node:net', 'node:tls', 'node:dgram', 'undici'],
    },
  },
  {
    files: ['client/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-control-regex': 'off',
    },
  },
);
