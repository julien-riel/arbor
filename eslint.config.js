// @ts-check
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '_raw/**', '*.csv'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Determinism guard-rail: Math.random() and Date.now() are forbidden in
      // generation code. All randomness must flow through a seeded Rng.
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Determinism: use a seeded Rng (src/core/math/rng).' },
        { object: 'Date', property: 'now', message: 'Determinism: no wall-clock in generation code.' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Offline scripts and examples may use I/O and console freely.
    files: ['scripts/**/*.ts', 'examples/**/*.ts'],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
);
