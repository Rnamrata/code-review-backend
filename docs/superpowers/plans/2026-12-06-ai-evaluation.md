# AI Evaluation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a script in `eval/` that sends a held-out test set (Set A) and the OWASP
Benchmark to a running review service, then scores the findings: recall and precision for
Set A, and TPR − FPR for OWASP.

**Architecture:** The scoring code is made of pure functions with unit tests:
- `eval/setA/score.ts` scores Set A;
- the `eval/owasp/*.ts` modules handle the OWASP data, sample and score;
- `eval/report.ts` builds the Markdown summary.

The scoring code never touches the network. The rest is thin glue:
- `eval/client.ts` sends HTTP requests, with fetch injectable for tests;
- `eval/run.ts` is the command line;
- `eval/owasp/fetch.ts` downloads the data.

**Tech Stack:**
- TypeScript 5.9 and Node ≥ 20.19 (built-in `fetch`);
- ts-node 10.9 to run the scripts;
- vitest 4 for the tests;
- `tar` through `child_process` for the download.

No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-ai-evaluation-design.md`

## Global Constraints

- **No changes to the service.** Nothing under `src/` changes. The main `tsconfig.json` and
  `Dockerfile` stay as they are.
- **No GPL files in git.** OWASP data lives only in `eval/owasp/data/`, which is git-ignored.
- **Pinned OWASP commit:** `cf1a3e951c25e07dee587d5d6f5474f22f81928c`. Answer key:
  `expectedresults-1.2.csv`.
- **Defaults:**
  - `--url http://localhost:4000`
  - `--set a`
  - `--owasp-sample 200`
  - `--seed 1`
- **Set A line tolerance:** ±2.
- **Scored categories:** `security`, `bug` and `reliability`, plus any finding with
  `source: 'secrets'`.
- **OWASP flag rule:** a finding flags a file when it is a security finding (`category` is
  `security` or `source` is `secrets`) **and** either its `why.id` is in the category's card
  list or its message matches the category's keywords. The table is in Task 3.
- **Overall OWASP score:** the plain average of the 11 per-category scores.
- **Failures:** a failed request, or an LLM warning in a run with the LLM on, is retried once.
  If it still fails, the file is an error and is left out of the score. When more than 5% of
  files are errors, the summary says the run is not trustworthy.
- **No README edits by the script.** Results are pasted by hand.
- **No attribution lines.** No Co-Authored-By and no "Generated with Claude Code" in commits or
  PRs. The user runs all git commands.

## Review Focus

1. **An OWASP file whose category text also appears elsewhere**, such as `sqli` in a variable
   name. Only the `/<category>-NN/` URL pattern is replaced, and line numbers never change.
   Tested in Task 3.
2. **A service that isn't running, or a `/ready` that answers 503.** The script stops with a
   clear message and sends nothing. Tested in Task 4.
3. **The OWASP data is missing.** `--set owasp` fails with "run npm run eval:fetch-owasp
   first". Tested in Task 4.
4. **A Set A finding with no `category` and no `why`**, such as some linter output. It counts
   as a style note, not as wrong, and doesn't crash the scorer. Tested in Task 2.
5. **Docker build context.** `eval/owasp/data/` is about 2,700 files, and
   `.dockerignore` must exclude `eval`, so `docker build` doesn't send them. Checked in Task 1.

---

### Task 1: Scaffolding (types, tsconfig, test include, scripts, CI, ignores)

**Files:**
- Create:
  - `eval/types.ts`
  - `tsconfig.eval.json`
  - `eval/types.spec.ts`
- Modify:
  - `vitest.config.mts` (the `include` setting)
  - `package.json` (the scripts)
  - `.gitignore`
  - `.dockerignore`
  - `.github/workflows/ci.yml` (after the "Typecheck" step)

**Interfaces:**
- Produces, in `eval/types.ts`:
  ```ts
  import type { Finding } from '../src/models/finding';
  import type { ReviewResponse } from '../src/models/review.model';
  export type { Finding, ReviewResponse };
  export const SCORED_CATEGORIES = ['security', 'bug', 'reliability'] as const;
  export type ScoredCategory = (typeof SCORED_CATEGORIES)[number];
  export function isScored(f: Finding): boolean;      // category in SCORED_CATEGORIES or source === 'secrets'
  export interface EvalFile { id: string; filename: string; language: string; code: string; }
  export type FileResult =
    | { id: string; ok: true; findings: Finding[] }
    | { id: string; ok: false; error: string };
  ```

- [ ] **Step 1: Write the failing test** `eval/types.spec.ts`. Use `describe('isScored')` with
  these cases:
  - `{category:'security'}` → true
  - `{category:'reliability'}` → true
  - `{category:'maintainability'}` → false
  - `{source:'secrets'}`, with no category → true
  - no category and no source → false

  Fill the other required Finding fields with minimal values.
- [ ] **Step 2: Widen the vitest include** to `['src/**/*.spec.ts', 'eval/**/*.spec.ts']`.
  Run `npx vitest run eval`. Expected: FAIL, because `eval/types.ts` doesn't exist yet.
- [ ] **Step 3: Implement `eval/types.ts`** as shown in Interfaces.
- [ ] **Step 4: Add `tsconfig.eval.json`.** It extends `./tsconfig.json` and overrides:
  - `"rootDir": "."`
  - `"noEmit": true`
  - `"include": ["eval/**/*", "src/**/*"]`
  - `"exclude": ["node_modules", "dist", "eval/owasp/data"]`
- [ ] **Step 5: Add the npm scripts:**
  - `"eval": "ts-node --project tsconfig.eval.json eval/run.ts"`
  - `"eval:fetch-owasp": "ts-node --project tsconfig.eval.json eval/owasp/fetch.ts"`
  - `"typecheck:eval": "tsc -p tsconfig.eval.json"`
- [ ] **Step 6: Update the ignores and CI:**
  - `.gitignore`: add `eval/owasp/data/`, with a comment saying the data is GPL-2.0 and must
    not be committed.
  - `.dockerignore`: add `eval`.
  - `ci.yml`: add a step "Typecheck eval" that runs `npm run typecheck:eval`, right after
    "Typecheck".
- [ ] **Step 7: Verify.** Each of these must exit 0, and the tests must pass:
  - `npx vitest run eval`
  - `npm run typecheck:eval`
  - `npx tsc --noEmit`
  - `npm run build`

  Check that `dist/server.js` still exists.
- [ ] **Step 8: Commit.** Message: `chore: eval scaffolding (types, tsconfig, scripts, CI typecheck)`.

### Task 2: Set A scoring

**Files:**
- Create:
  - `eval/setA/score.ts`
  - `eval/setA/score.spec.ts`

**Interfaces:**
- Consumes: `Finding`, `isScored` and `FileResult` from Task 1.
- Produces:
  ```ts
  export interface Expected { file: string; line: number; category: ScoredCategory; cards: string[]; note: string; }
  export interface SetAFile { file: string; language: string; clean: boolean; }   // from expected.json "files"
  export interface Match { expected: Expected; finding: Finding; }
  export interface Counts { expected: number; found: number; scoredFindings: number; right: number; duplicates: number; }
  export interface SetAScore {
    overall: Counts; byLanguage: Record<string, Counts>; bySource: Record<string, Counts>;
    wrongOnClean: number; matches: Match[]; unmatched: Finding[]; styleNotes: Finding[];
    recall: number; precision: number;   // overall found/expected and right/scoredFindings (0 when the divisor is 0)
  }
  export function matchesExpected(f: Finding, e: Expected): boolean;
  export function scoreSetA(files: SetAFile[], expected: Expected[], results: FileResult[]): SetAScore;
  ```
  `expected.json` has the shape `{ files: SetAFile[], expected: Expected[] }`.

- [ ] **Step 1: Write the failing tests** in `score.spec.ts`:
  - `matchesExpected` is true for the same file, line +2, and `why.id` in `cards`.
  - It is false at line +3.
  - It is true when `why` is missing but `category` equals `e.category`.
  - It is false for another file.
  - Two findings on one expected problem give `found=1`, `right=1` and `duplicates=1`. The
    duplicate is in neither `unmatched` nor the precision divisor.
  - One expected problem must not be matched twice. When two expected problems sit 1 line
    apart and there is one finding, `found=1`.
  - A `maintainability` finding goes to `styleNotes` and doesn't change precision.
  - A finding with no category, source or why goes to `styleNotes` and doesn't crash
    (Review Focus 4).
  - A scored finding on a `clean: true` file adds to `wrongOnClean` and to `unmatched`.
  - A result with `ok:false` is left out entirely: its file's expected problems don't count
    in `expected`.
  - `bySource['llm']` counts only findings whose `source` is `llm`. `byLanguage['python']`
    counts only Python files.
  - With no scored findings, `precision` is 0, not NaN.
- [ ] **Step 2: Run `npx vitest run eval/setA`.** Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement the scorer.**
  - Matching is greedy per file. Go through the scored findings in line order, and match each
    one to the nearest unmatched expected problem it fits.
  - A finding that fits only an expected problem that is already matched is a duplicate.
  - Per-language and per-source counts use the same rules, restricted to their slice.
- [ ] **Step 4: Run `npx vitest run eval/setA`.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(eval): Set A matching and scores`.

### Task 3: OWASP data, sample and scoring

**Files:**
- Create:
  - `eval/owasp/data.ts`
  - `eval/owasp/sample.ts`
  - `eval/owasp/score.ts`
  - `eval/owasp/owasp.spec.ts`

**Interfaces:**
- Consumes: `Finding` and `FileResult` from Task 1.
- Produces:
  ```ts
  // data.ts
  export const OWASP_COMMIT = 'cf1a3e951c25e07dee587d5d6f5474f22f81928c';
  export const OWASP_DATA_DIR: string;                       // path.join(__dirname, 'data')
  export const CATEGORIES = ['cmdi','crypto','hash','ldapi','pathtraver','securecookie','sqli','trustbound','weakrand','xpathi','xss'] as const;
  export type OwaspCategory = (typeof CATEGORIES)[number];
  export interface OwaspCase { name: string; category: OwaspCategory; real: boolean; cwe: number; }
  export function parseExpected(csv: string): OwaspCase[];   // skips the '#' header line and blank lines
  export function stripCategory(code: string): string;       // replaces /<category>-NN/ with /test/
  export function loadOwasp(dir?: string): { cases: OwaspCase[]; codeFor(name: string): string };  // throws the Review Focus 3 message when the data is missing
  // sample.ts
  export function sampleCases(cases: OwaspCase[], size: number | 'all', seed: number): OwaspCase[];
  // score.ts
  export const RULES: Record<OwaspCategory, { cards: string[]; keywords: RegExp }>;
  export function flags(f: Finding, category: OwaspCategory): boolean;
  export interface CategoryScore { category: OwaspCategory; tp: number; fn: number; fp: number; tn: number; tpr: number; fpr: number; score: number; }
  export interface OwaspScore { categories: CategoryScore[]; overall: { tpr: number; fpr: number; score: number }; flaggedBy: Record<string, Finding>; }
  export function scoreOwasp(cases: OwaspCase[], results: FileResult[], source?: string): OwaspScore;  // source filters findings, for the per-source scores
  ```
- `RULES` has these values, copied from the spec (all regexes are case-insensitive):

  | Category | cards | keywords |
  |---|---|---|
  | cmdi | `['command-injection']` | `/command\|exec\|process/` |
  | crypto | `['weak-hash']` | `/cipher\|\bDES\b\|ECB\|encrypt/` |
  | hash | `['weak-hash']` | `/hash\|MD5\|SHA-?1\b/` |
  | ldapi | `[]` | `/LDAP/` |
  | pathtraver | `['path-traversal']` | `/path\|traversal\|file ?name/` |
  | securecookie | `[]` | `/cookie[\s\S]*secure\|secure[\s\S]*cookie/` |
  | sqli | `['sql-injection']` | `/SQL\|query/` |
  | trustbound | `[]` | `/session attribute\|trust boundary/` |
  | weakrand | `['insecure-random']` | `/random/` |
  | xpathi | `[]` | `/XPath/` |
  | xss | `['xss-html']` | `/XSS\|cross-site\|HTML\|escap/` |

- [ ] **Step 1: Write the failing tests** in `owasp.spec.ts`:
  - **`parseExpected`:** given a header line plus `BenchmarkTest00001,pathtraver,true,22`, it
    returns `[{name:'BenchmarkTest00001', category:'pathtraver', real:true, cwe:22}]`.
  - **`stripCategory`:**
    - It turns `@WebServlet(value = "/sqli-03/BenchmarkTest01234")` into
      `@WebServlet(value = "/test/BenchmarkTest01234")`.
    - It turns `getRequestDispatcher("/xss-00/BenchmarkTest00002.html")` into
      `"/test/BenchmarkTest00002.html"`.
    - It leaves `String sqliHelper = "x";` unchanged.
    - The output has the same number of lines as the input (Review Focus 1).
  - **`sampleCases`**, on 22 groups of 20 cases each:
    - size 200 gives 200 cases;
    - every (category, real) group has at least 9;
    - the same seed gives the same names, and seed 2 gives a different set;
    - `'all'` returns everything.
  - **`flags`:**
    - It is true for `{category:'security', why:{id:'sql-injection'}}` on sqli.
    - It is false for the same finding on pathtraver.
    - It is true for `{category:'security', message:'LDAP filter built from input'}` on ldapi.
    - It is false for `{category:'bug', message:'SQL ...'}` on sqli, because it isn't a
      security finding.
  - **`scoreOwasp`**, with 2 real and 2 safe sqli cases, where one real and one safe are
    flagged:
    - sqli has `tpr=0.5`, `fpr=0.5` and `score=0`;
    - `ok:false` results are left out;
    - the overall score averages only the categories that have cases.
- [ ] **Step 2: Run `npx vitest run eval/owasp`.** Expected: FAIL.
- [ ] **Step 3: Implement the three modules.**
  - `stripCategory` uses `` new RegExp(`/(?:${CATEGORIES.join('|')})-\\d{2}/`, 'g') ``.
  - `sampleCases`:
    - shuffle each of the 22 groups with a seeded mulberry32 PRNG (inline it, about 8 lines,
      with no dependency);
    - take `floor(size/22)` from each group;
    - fill the remainder from the largest groups first, using the remaining shuffled items;
    - return the result sorted by name.
  - `loadOwasp` reads `<dir>/expectedresults-1.2.csv` and `<dir>/testcode/<name>.java`.
- [ ] **Step 4: Run `npx vitest run eval/owasp`.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(eval): OWASP answer key, even sample and TPR-FPR scoring`.

### Task 4: Client, report and command line

**Files:**
- Create:
  - `eval/client.ts`
  - `eval/report.ts`
  - `eval/run.ts`
  - `eval/client.spec.ts`
  - `eval/report.spec.ts`
- Modify: `.gitignore`. Add nothing for `eval/results/`, because results are committed by
  choice.

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  ```ts
  // client.ts
  export interface ReadyInfo { llmEnabled: boolean; llmModel: string | null; raw: unknown; }
  export async function checkReady(url: string, fetchFn?: typeof fetch): Promise<ReadyInfo>;   // throws "Review service not ready at <url>: ..." on a network error or a non-200
  export async function reviewFile(url: string, file: EvalFile, opts: { llmEnabled: boolean; fetchFn?: typeof fetch }): Promise<FileResult>;
  // report.ts
  export interface RunMeta { date: string; label: string; url: string; commit: string | null; ready: ReadyInfo; sample: number | 'all'; seed: number; errors: number; total: number; }
  export function errorRateTooHigh(errors: number, total: number): boolean;   // errors / total > 0.05
  export function renderMarkdown(meta: RunMeta, setA?: SetAScore, owasp?: { all: OwaspScore; bySource: Record<string, OwaspScore> }): string;
  ```

- [ ] **Step 1: Write the failing tests.**
  - **`client.spec.ts`**, with a fake `fetchFn`:
    - **`checkReady`:**
      - It throws `/not ready/` on a 503 (Review Focus 2).
      - It throws `/not ready/` when fetch rejects.
      - It parses an LLM check whose detail is `model qwen2.5-coder:7b is installed` into
        `{llmEnabled:true, llmModel:'qwen2.5-coder:7b'}`.
      - It parses `not used (LLM_ENABLED is false)` into `llmEnabled:false`.

      First, read `src/services/readiness.service.ts` and `src/app.ts:47`. They show the exact
      `/ready` JSON shape, and the fakes must copy it.
    - **`reviewFile`:**
      - A 500 then a 200 gives `ok:true`, after 2 calls.
      - Two 500s give `ok:false`.
      - With `llmEnabled:true`, a 200 carrying a `warnings` entry with `source:'llm'` twice
        gives `ok:false`, with error `/llm/`.
      - With `llmEnabled:false`, the same response gives `ok:true`.
      - The body sent is exactly `{filename, language, code}`.
  - **`report.spec.ts`:**
    - **`errorRateTooHigh`:** `(5,100)` is false and `(6,100)` is true.
    - **`renderMarkdown`:**
      - It contains a Set A table with the found, right and wrong-on-clean figures.
      - It contains an OWASP table with one row per category, plus an Overall row, with
        scores as whole percents.
      - It includes the model name and the sample size.
      - It includes the line `**Not trustworthy:**` when the error rate is too high.
- [ ] **Step 2: Run `npx vitest run eval`.** Expected: the new tests FAIL.
- [ ] **Step 3: Implement `client.ts` and `report.ts`.**
- [ ] **Step 4: Run `npx vitest run eval`.** Expected: PASS.
- [ ] **Step 5: Implement `eval/run.ts`.** It has no tests; it is glue.
  - **Flags:** parse `--url`, `--set` (`a`, `owasp` or `all`), `--owasp-sample` (a number or
    `all`, default 200), `--seed` (default 1) and `--label` (default `llm` or `fast`, based on
    readiness). Use `node:util` `parseArgs`.
  - **Readiness:** call `checkReady` first, and exit 1 with its message on failure.
  - **Commit:** run `git rev-parse --short HEAD`, and use `null` if that fails.
  - **Set A:** load `eval/setA/expected.json` and the files in `eval/setA/files/`.
  - **OWASP:** call `loadOwasp()`, which exits 1 with its message when the data is missing.
    Then `sampleCases`, then `stripCategory` on each file. Send each as
    `{filename: name + '.java', language: 'java'}`.
  - **Sending:** send the files one at a time. Print progress every 10 files, with the count
    done, the errors and the elapsed time.
  - **OWASP scores:** compute them overall and per source (`pmd`, `secrets`, `llm`).
  - **Results file:** write `eval/results/<YYYY-MM-DD>-<label>.json` with the meta, all
    results, both scores, `unmatched`, `styleNotes` and `flaggedBy`. Create the folder if it
    is missing.
  - **Summary:** print `renderMarkdown(...)`.
- [ ] **Step 6: Check the error paths by hand:**
  - `npm run eval -- --url http://localhost:4999` prints "Review service not ready at
    http://localhost:4999" and exits 1.
  - With the service running and no OWASP data, `npm run eval -- --set owasp` prints the
    "run npm run eval:fetch-owasp first" message.
- [ ] **Step 7: Run `npm run typecheck:eval && npm test`.** Expected: both pass.
- [ ] **Step 8: Commit.** Message: `feat(eval): review client, Markdown report and eval command`.

### Task 5: OWASP download

**Files:**
- Create: `eval/owasp/fetch.ts`

**Interfaces:**
- Consumes: `OWASP_COMMIT` and `OWASP_DATA_DIR` from Task 3.
- Produces: `npm run eval:fetch-owasp`. After it runs, `eval/owasp/data/` holds
  `expectedresults-1.2.csv` and `testcode/*.java`, which is 2,740 files.

- [ ] **Step 1: Implement `fetch.ts`.**
  - Download `https://codeload.github.com/OWASP-Benchmark/BenchmarkJava/tar.gz/<OWASP_COMMIT>`
    into a temp file in `os.tmpdir()`.
  - Extract only `*/expectedresults-1.2.csv` and
    `*/src/main/java/org/owasp/benchmark/testcode/*.java` into a temp folder, using `tar -xzf`
    with `--wildcards` where supported. Use `execFileSync`, never a shell string.
  - Move them into `OWASP_DATA_DIR`.
  - Write `OWASP_DATA_DIR/COMMIT`, containing the SHA.
  - If the folder already has a matching `COMMIT`, print "already downloaded" and exit 0.

  Note: macOS bsdtar doesn't accept `--wildcards`; it matches patterns by default. Detect the
  tar flavour with `tar --version`.
- [ ] **Step 2: Run `npm run eval:fetch-owasp`.** Then check:
  - `ls eval/owasp/data/testcode | wc -l` prints `2740`;
  - `head -2 eval/owasp/data/expectedresults-1.2.csv` shows the header and the first case;
  - `git status --short` shows nothing under `eval/owasp/data`.
- [ ] **Step 3: Commit.** Message: `feat(eval): download OWASP Benchmark at a pinned commit (git-ignored)`.

### Task 6: Set A files and answer key

This task must be its own commit, before any run against Set A.

**Files:**
- Create:
  - `eval/setA/files/*`: 12 to 15 files
  - `eval/setA/expected.json`

**Interfaces:**
- Consumes: the `Expected` and `SetAFile` shapes from Task 2.

- [ ] **Step 1: Write the files.** Follow the spec:
  - **Languages:** about 5 each of `.py`, `.ts` and `.java`.
  - **Problems:** about two thirds have 1 to 4 planted problems, mixing security and bugs. The
    rest are clean.
  - **Style:** 40 to 150 lines of realistic application code, with no hint comments.
  - **Not tuning material:** nothing copied from `inventory_service.py`, `orderCart.ts`,
    `UserAccountService.java` or the service's own spec fixtures.
  - **Filenames:** every filename must pass the service's extension allow-list
    (`src/constants/fileTypes.ts`).
- [ ] **Step 2: Write `expected.json`.**
  - Use the shape `{ files: [...], expected: [...] }`, with one entry per planted problem.
  - Give each its exact line, its `category` and its `cards`, using ids from
    `src/services/why/whyCards.ts`, or `[]`.
  - Add a one-line `note`.
- [ ] **Step 3: Add a test in `score.spec.ts` that validates the real key.** It checks that:
  - every expected entry points to a file in `files`;
  - its line is within the file's length;
  - its `category` is a `ScoredCategory`;
  - every card id exists in `whyCards.ts`;
  - every clean file has no expected entries.
- [ ] **Step 4: Run `npx vitest run eval/setA`.** Expected: PASS.
- [ ] **Step 5: Commit, on its own.** Message: `test(eval): Set A held-out files and answer key (frozen before first run)`.

### Task 7: Docs and a short smoke run

**Files:**
- Create: `eval/README.md`
- Modify:
  - `README.md`: a new "Evaluation" section, plus `eval/` in the file tree
  - `roadmap.md`: a Done row

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write `eval/README.md`.** It covers:
  - **Why it exists.**
  - **The no-tuning rule,** quoting the spec's anti-goal.
  - **The GPL note.**
  - **The exact commands.** The fast run uses the service with the LLM off:

    ```bash
    LLM_ENABLED=false RATE_LIMIT_MAX_REQUESTS=100000 npm run dev
    ```

    ```bash
    npm run eval -- --set all --owasp-sample all --label fast
    ```

    The full run uses `LLM_ENABLED=true` with Ollama running, then:

    ```bash
    npm run eval -- --set all --label llm
    ```

    It takes about 3 hours with the default sample of 200. Also give the Docker variant:
    `docker compose up` with the same environment variables, port 4000.
  - **How matching and scoring work,** in short.
  - **The known limits,** from the spec.
- [ ] **Step 2: Add the README "Evaluation" section.** It has:
  - a short description;
  - a link to `eval/README.md`;
  - empty tables for Set A and OWASP, with the note "No results yet; see eval/README.md to
    run".
- [ ] **Step 3: Smoke run, with the LLM off.**
  1. Start the service: `LLM_ENABLED=false RATE_LIMIT_MAX_REQUESTS=100000 npm run dev`.
  2. Run `npm run eval -- --set all --owasp-sample 22 --label smoke`.

  Expected:
  - it finishes;
  - it prints both tables and has 0 errors;
  - the results file exists.

  Delete the smoke results file afterwards. The smoke run doesn't count as a reported result,
  and it changes nothing in the answer key.
- [ ] **Step 4: Run the full checks:**
  - `npm run typecheck:eval`
  - `npx tsc --noEmit`
  - `npm run build`
  - `npm test`

  All must pass.
- [ ] **Step 5: Commit.** Message: `docs(eval): how to run the evaluation and read the scores`.

The real fast and full runs, and pasting their tables into the README, happen after this
plan. The user runs them, or asks for them, as a follow-up.
