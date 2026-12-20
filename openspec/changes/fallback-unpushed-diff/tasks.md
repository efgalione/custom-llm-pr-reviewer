# Tasks

## 1. CLI & Diff Loading Behavior

- [x] 1.1 Remove `--unpushed` from `ParsedCliArgs`, `LoadDiffOptions`, `parseCliArgs()`, `printHelp()`, and `main()` in `src/index.ts`, and verify `--unpushed` is rejected as an unknown option in `tests/review.test.ts`
- [x] 1.2 Update `loadDiffInput()` in `src/index.ts` to automatically fall back to committed unpushed changes (`resolveUnpushedBaseRef()` + `git diff <base>...HEAD`, respecting `includeLockfiles`) when the working tree diff is empty, and verify fallback, lockfile, and error cases in `tests/review.test.ts`

## 2. Documentation & Verification

- [x] 2.1 Update `README.md` to remove `--unpushed` references and document automatic unpushed-commit fallback, and verify `npm run dev -- --help` matches
- [x] 2.2 Run `npm run lint`, `npm run build`, `npm test`, and `npx openspec validate fallback-unpushed-diff --strict` and verify all checks pass
