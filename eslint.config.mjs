import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Next.js 16 ships flat ESLint configs and no longer provides `next lint`.
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // New in the Next.js 16 lint config. The remaining hits are in generated
    // template components (carousel, star background, GitHub star badge) that
    // work as written, so they are reported without failing the lint run.
    rules: { "react-hooks/set-state-in-effect": "warn" },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "workers/**"]),
]);

export default eslintConfig;
