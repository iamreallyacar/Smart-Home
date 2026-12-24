import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    // Enforce strict isolation: control panel cannot import 3D scene code
    files: ['web/src/panel/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../scene/*', '../scene', '**/scene/*'],
              message: 'panel/ must stay isolated from scene/. Share types via @smart-home/shared or API helpers via web/src/api/.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/(^|\\/)scene(\\/|$)/]',
          message: 'panel/ must stay isolated from scene/ (including dynamic import()).',
        },
      ],
    },
  },
  {
    // Enforce strict isolation: 3D scene cannot import control panel code
    files: ['web/src/scene/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../panel/*', '../panel', '**/panel/*'],
              message: 'scene/ must stay isolated from panel/. Share types via @smart-home/shared or API helpers via web/src/api/.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/(^|\\/)panel(\\/|$)/]',
          message: 'scene/ must stay isolated from panel/ (including dynamic import()).',
        },
      ],
    },
  },
);
