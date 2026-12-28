import {
  configDefaults,
  coverageConfigDefaults,
  defineConfig,
} from "vitest/config";

export default defineConfig({
  test: {
    // Measured only when a run asks for it (`--coverage.enabled`), so a
    // local run stays as fast as without it. Every source file under
    // `include` counts, a file no test loads at 0%; AST-aware remapping
    // names exactly the executable lines a run missed.
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: [
        ...coverageConfigDefaults.exclude,
        "**/__test-utils__/**",
        "**/__fixtures__/**",
        "**/__mocks__/**",
        // Workflow modules whose functions run only inside the Temporal
        // workflow sandbox: the suites reach them through the worker's bundle,
        // which V8 coverage never maps back to these files, so their bodies
        // would read as unrun and refuse every edit made inside them. The list
        // names files, not a rule: a module whose functions a test calls
        // in-process comes off the list, so it is measured again.
        "src/temporal/agentexecution/workflows/invoke-agent-execution.ts",
        // Generated stubs are buf's output, not code a test owes coverage to
        // (scripts/test-coverage.mjs: a generated module is excluded here).
        "src/sandbox/substrate/gen/**",
      ],
      reporter: ["json", "json-summary"],
      reportOnFailure: true,
      experimentalAstAwareRemapping: true,
    },
    // The sample organization's seeder is the one script with tests: it
    // writes through the store's own code, so it is held to the package's
    // typecheck and suite (scripts/sample-org/README.md).
    include: [
      "src/**/__tests__/**/*.test.ts",
      "scripts/sample-org/**/__tests__/**/*.test.ts",
    ],
    // The load class (`*.load.test.ts`) runs on its own cadence, by hand,
    // through vitest.load.config.ts (`npm run test:load`), and the live class
    // (`*.live.test.ts`) through vitest.live.config.ts against the system its
    // entry point makes: never a variable a default run could flip.
    exclude: [
      ...configDefaults.exclude,
      "**/*.load.test.ts",
      "**/*.live.test.ts",
    ],
    // Transport tests bind real sockets; a generous-but-bounded timeout keeps
    // a hung listen/connect from stalling the suite instead of failing it.
    testTimeout: 15_000,
    // A Postgres file (`*.postgres.test.ts`) creates and drops its own
    // database in its hooks, and a loaded run (coverage, other suites beside
    // it) can hold a create or a drop past vitest's 10 s default with every
    // case green (#2312). A hook that truly hangs still fails, only later; a
    // hook that passes its own timeout keeps it. The same bound as
    // `ee/server` and `test/conformance`.
    hookTimeout: 60_000,
  },
});
