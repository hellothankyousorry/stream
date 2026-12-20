import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      // Archived worktrees and generated browser evidence duplicate the source tree.
      'build/**',
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/.vite/**',
      '**/*.d.ts',
      'package-lock.json',
      // Rust build output: tauri's codegen emits JS that we neither wrote nor can
      // meaningfully lint.
      '**/src-tauri/target/**',
      '**/src-tauri/gen/**',
      // Raw evidence written by apps/desktop/scripts/sandbox-probe.mjs, including
      // throwaway scripts used during an investigation. Gitignored, not source.
      '**/.sandbox-probe/**',
      // WP6-B prototype experiment scripts. Their `console.log` is the script's
      // output (round-trip results, search hits), not production logging. Kept as
      // verifiable evidence of the prototype, not linted as product code.
      'prototypes/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Template literals with numbers are used deliberately for ids, keys and logs.
      '@typescript-eslint/restrict-template-expressions': 'off',
      // The persistence port is async by contract (a remote driver will need it)
      // while the local SQLite driver is synchronous, so several `async`
      // methods intentionally contain no `await`.
      '@typescript-eslint/require-await': 'off',
      // React components and event handlers legitimately return promises.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
    },
  },
  {
    // Plain JS config files and build scripts (which the project service does not
    // resolve because they sit outside the TypeScript project or at the
    // repository root) get the syntax rules only — no type-aware passes.
    files: ['**/*.js', '**/*.mjs', 'playwright.config.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  prettier,
);
