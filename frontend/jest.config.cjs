// Jest unit tests for pure frontend modules. The app itself is ESM + Vite, so
// ts-jest compiles TypeScript to CommonJS with a dedicated tsconfig
// (tsconfig.test.json). Tests live in `tests/` — outside `src/`, so the
// production `tsc && vite build` never sees them.
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/*.test.ts", "**/*.test.tsx"],
  moduleFileExtensions: ["ts", "tsx", "js", "cjs", "json"],
  transform: {
    "^.+\\.tsx?$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.test.json" }],
  },
  clearMocks: true,
  restoreMocks: true,
};
