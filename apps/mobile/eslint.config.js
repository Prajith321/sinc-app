const { defineConfig, globalIgnores } = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  globalIgnores(['.expo/**', 'android/**', 'ios/**', 'dist*/**', 'expo-env.d.ts']),
  ...expo,
  {
    rules: {
      // React Compiler advice, kept visible as warnings like on the website (../../eslint.config.mjs).
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
    },
  },
]);
