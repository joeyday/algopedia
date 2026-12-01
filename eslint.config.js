import { defineConfig } from 'eslint/config'
import { neostandard } from 'neostandard'
import astro from 'eslint-plugin-astro'
import tseslint from 'typescript-eslint'

export default defineConfig([
  { ignores: ['dist/', '.astro/', '.scratch/'] },

  // Standard style for JS, TS and the scripts inside .astro files.
  ...neostandard({ ts: true, noJsx: true, files: ['**/*.astro'], filesTs: ['**/*.astro/*.ts'] }),

  // Astro's parser and rules for .astro files, after neostandard so its parser wins there.
  ...astro.configs.recommended,
  {
    // Ternaries in templates choose between blocks of markup, laid out like the HTML around them.
    files: ['**/*.astro'],
    rules: { '@stylistic/multiline-ternary': 'off' }
  },

  // The type-aware checks ts-standard ran, which neostandard leaves out.
  {
    files: ['**/*.ts'],
    // The <script> blocks of .astro files arrive as virtual .ts files the project service can't see.
    ignores: ['**/*.astro/*.ts'],
    languageOptions: { parserOptions: { projectService: true } },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/strict-boolean-expressions': ['error', {
        allowString: false,
        allowNumber: false,
        allowNullableObject: false,
        allowNullableBoolean: false,
        allowNullableString: false,
        allowNullableNumber: false,
        allowAny: false
      }],
      '@typescript-eslint/explicit-function-return-type': ['error', {
        allowExpressions: true,
        allowHigherOrderFunctions: true,
        allowTypedFunctionExpressions: true,
        allowDirectConstAssertionInArrowFunctions: true
      }],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/prefer-nullish-coalescing': ['error', { ignoreConditionalTests: false, ignoreMixedLogicalExpressions: false }],
      '@typescript-eslint/prefer-optional-chain': 'error',
      '@typescript-eslint/restrict-plus-operands': ['error', { skipCompoundAssignments: false }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' }]
    }
  }
])
