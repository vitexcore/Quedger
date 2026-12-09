// ESLint flat config — backend.
// TypeScript project lint with a pragmatic, security-conscious ruleset.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node tooling scripts (plain .mjs) need Node globals.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    rules: {
      // Keep the codebase honest without blocking legitimate patterns.
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-console': 'off', // structured pino logging is used in request paths; console is allowed in CLI scripts
      'no-throw-literal': 'error',
    },
  },
);
