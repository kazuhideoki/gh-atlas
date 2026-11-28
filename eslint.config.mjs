import js from '@eslint/js';
import globals from 'globals';
export default [
  {ignores:['dist/**','node_modules/**','.qa/**']},
  {files:['src/**/*.{js,jsx}','lib/**/*.mjs','server.mjs','scripts/session.mjs','scripts/session-command.mjs','scripts/dev.mjs','tests/*.test.mjs'],languageOptions:{ecmaVersion:'latest',sourceType:'module',parserOptions:{ecmaFeatures:{jsx:true}},globals:{...globals.browser,...globals.node}},rules:{...js.configs.recommended.rules,'no-unused-vars':'off'}}
];
