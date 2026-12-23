import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const config = [
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // Secrecy by construction (section 8.3): the web app never touches the secrets module.
      'no-restricted-imports': ['error', { paths: [{ name: '@traitors/db/secrets', message: 'Secrets are only read by packages/server (commands.ts, views.ts).' }] }],
    },
  },
  { ignores: ['.next/**', 'next-env.d.ts'] },
];

export default config;
