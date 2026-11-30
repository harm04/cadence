import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const __dirname = dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

const config = [
  {
    ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts', 'coverage/**'],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-irregular-whitespace': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/[\\u2013\\u2014]/]',
          message: 'Em and en dash characters are banned in Cadence. Use a hyphen, a comma or a full stop.',
        },
        {
          selector: 'TemplateElement[value.raw=/[\\u2013\\u2014]/]',
          message: 'Em and en dash characters are banned in Cadence. Use a hyphen, a comma or a full stop.',
        },
      ],
    },
  },
];

export default config;
