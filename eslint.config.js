const eslint = require('@eslint/js')
const tseslint = require('typescript-eslint')
const figmaPlugin = require('@figma/eslint-plugin-figma-plugins')

module.exports = tseslint.config(
  eslint.configs.recommended,
  // The type-checked recommended ruleset is too aggressive for widget code.
  tseslint.configs.recommended,
  {
    ignores: [
      '**/code.js',
      '**/dist',
      'eslint.config.js',
      '.github/modernize/.runtime/agent-hooks/**',
    ],
  },
  {
    files: ['svg-link-exporter/src/plugin/**/*.ts', 'webp-base64-exporter/src/plugin/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
      },
    },
    plugins: {
      '@figma/figma-plugins': figmaPlugin,
    },
    rules: {
      ...figmaPlugin.configs.recommended.rules,
      // Allow underscore-prefixing of unused variables.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
)
