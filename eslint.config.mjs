import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default defineConfig([
  globalIgnores(["dist/", ".qa/"]),
  {
    files: [
      "*.mjs",
      "gh-atlas",
      "{src,lib,worker,scripts,tests}/**/*.{js,jsx,mjs}",
    ],
    extends: [js.configs.recommended],
  },
  {
    files: ["src/**/*.{js,jsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: globals.browser,
    },
  },
  {
    files: ["lib/**/*.mjs"],
    languageOptions: {
      globals: {
        URL: "readonly",
        Response: "readonly",
        TextDecoder: "readonly",
        structuredClone: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
    },
  },
  {
    files: ["worker/**/*.js"],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ["*.mjs", "gh-atlas", "{scripts,tests}/**/*.{js,mjs}"],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ["tests/**/*.mjs"],
    rules: { "no-unused-vars": ["error", { ignoreRestSiblings: true }] },
  },
]);
