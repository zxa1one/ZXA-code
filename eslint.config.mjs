import babel from '@babel/eslint-parser'

const correctness = {
  'no-debugger': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'no-cond-assign': ['error', 'except-parens'],
}
export default [
  { ignores: ['dist*/**', 'node_modules/**', 'release/**', 'verified-release/**', 'artifacts/**'] },
  { files: ['**/*.{js,cjs,mjs}'], rules: correctness },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: babel,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: ['typescript', 'jsx', 'decorators'] } },
      },
    },
    rules: correctness,
  },
]
