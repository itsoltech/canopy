import { defineConfig } from "oxlint";
import config from "./oxlint.config.ts";

// Keep the semantic pass explicit. The native correctness preset includes additional typed rules.
export default defineConfig({
  ignorePatterns: config.ignorePatterns,
  categories: { correctness: "off" },
  plugins: ["typescript"],
  rules: {
    "typescript/no-array-delete": "error",
    "typescript/no-for-in-array": "error",
    "typescript/no-implied-eval": "error",
    "typescript/no-unsafe-unary-minus": "error",
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/return-await": ["error", "error-handling-correctness-only"],
  },
  overrides: [
    // React is opt-in here so the native pass keeps its repo-wide correctness preset.
    {
      files: ["apps/mobile/**/*.{ts,tsx}"],
      plugins: ["typescript", "react"],
      rules: {
        "react/rules-of-hooks": "error",
        "react/jsx-key": "error",
        "react/jsx-no-duplicate-props": "error",
        "react/jsx-no-comment-textnodes": "error",
      },
    },
    {
      files: ["packages/domain/src/**/*.ts", "apps/gateway/src/computers/range-*.ts"],
      rules: {
        "typescript/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: true }],
      },
    },
  ],
});
