# AI evaluation for the review service: design

Date: 2026-12-06. Repo: code-review-backend.

## Why

The review service (ESLint, Ruff, PMD, the secret scan and the LLM reviewer) has been tuned by
hand against a few files (`inventory_service.py`, `orderCart.ts`, `UserAccountService.java`, and
others pasted into Lens). Nothing measures how good the findings are on code it has not seen.
We want a number we can trust and repeat: how many real problems it finds, and how many of its
findings are wrong. It should also show what the LLM adds on top of the fast analyzers, and give
a fixed yardstick for later changes to prompts, rule cards or models.

## Goals

- A repeatable score for the service on code it was never tuned on.
- Two test sets:
  - **Set A, our own held-out set:** 12 to 15 small files in Python, TypeScript and Java. Some
    have planted problems; some are clean. The expected findings are written down first.
  - **OWASP Benchmark (Java):** the industry yardstick for Java security tools, with
    2,740 servlets, each a real vulnerability or a look-alike that is safe.
- Scores split by analyzer (`source`) and by run: fast analyzers only, and the full service with
  the LLM.
- Results in the README, with the date, the commit and the models used.

## Non-goals

- Not part of CI: the LLM run takes hours and needs Ollama.
- No change to how the service reviews code. This only measures it.
- No scoring of severity, wording, suggestions or why-cards. Only "was the problem found, on
  the right line, as the right kind".
- No comparison against other tools.

## Anti-goals (a failure even if it works)

- **Tuning to the test set.** Once Set A's expected findings are committed, no prompt, rule
  card or analyzer setting may change because of a Set A or OWASP result. If a result
  suggests a change, the change is checked on other code, and the set is not reused as proof
  of the fix. This is written in `eval/README.md`.
- **GPL files in our repo.** OWASP Benchmark is GPL-2.0 and this repo has no licence. Its files
  are downloaded at a pinned commit into a git-ignored folder and never committed.
- **Answer leaks.** OWASP file paths contain the answer category (see "OWASP run"). The script
  must remove it before the service sees the code.
- **Reusing tuning files.** None of the files used to tune the reviewer go into Set A.

## Approaches considered

1. **A TypeScript script in `eval/` that calls a running service over HTTP** (chosen). It
   tests the service exactly as Lens uses it, Docker or `npm run dev`, with no special entry
   point. It is slower than calling the analyzers in-process, but the LLM dominates the time
   either way.
2. **A vitest suite calling the orchestrator in-process.** Fits the existing tests, but
   it ties the evaluation to the test runner and its timeouts, mixes a scoring report into
   pass/fail tests, and skips the HTTP layer the real service uses. Rejected.
3. **OWASP's own BenchmarkUtils scorecard.** It expects SARIF or a known tool's report format.
   We would have to convert our findings, and it would cover OWASP only, not Set A. Rejected; we
   use the same formula ourselves (true-positive rate minus false-positive rate) so the numbers
   are comparable with published ones.

## How a run works

The script is `eval/run.ts`, run with ts-node (already a dev dependency): `npm run eval -- ...`.

Settings (command-line flags):

| Flag | Default | Meaning |
|---|---|---|
| `--url` | `http://localhost:4000` | The running review service. |
| `--set` | `a` | `a`, `owasp`, or `all`. |
| `--owasp-sample` | `200` | How many OWASP files to send. `all` means all 2,740. |
| `--seed` | `1` | Seed for the OWASP sample, so the same files are picked each time. |
| `--label` | none | A name for the run, such as `fast` or `llm`, used in the results file name. |

Before sending anything, the script calls `GET /ready` (the readiness check). It records whether
the LLM is on and which model it uses from the detail text, plus the service's git commit if
it can get one. Then it sends one `POST /review` per file (`{filename, language, code}`), one at a
time. A request that fails is retried once, then recorded as an error and left out of the
score. The count of errors is shown in the report.

*(Our call.)* In the full run, an LLM failure also counts as a failed request. When the LLM
times out, can't reach Ollama or returns bad JSON, the service still answers 200 with the
linter findings and a `warnings[]` entry with `source: 'llm'`. Scoring that answer would quietly
mix fast-only results into the full run, so the script retries once, then records the file as
an error. If more than 5% of files end up as errors, the summary says the run is not
trustworthy.

**Service setup.** The user starts the service; the script does not.
- The rate limit is 100 requests in 15 minutes, so the run needs a high
  `RATE_LIMIT_MAX_REQUESTS` (for example 100000).
- In Lens's compose the review service publishes no port. So use
  code-review-backend's own `docker-compose.yml` (port 4000) or `npm run dev`.
- Fast run: `LLM_ENABLED=false`. Full run: `LLM_ENABLED=true` with Ollama running.

`eval/README.md` gives the exact commands.

**The two runs.**
- **Fast:** LLM off, all of Set A and **all 2,740** OWASP files. Takes minutes.
- **Full:** LLM on, all of Set A and the **200-file OWASP sample**. Takes about 3 hours on
  the laptop; Ollama is busy meanwhile.
- Both runs report scores per `source` (eslint, ruff, pmd, secrets, llm), as well as overall.
  *(Our call.)* The overall score is the main number, because it is what Lens shows. The
  service merges findings that hit the same problem, and the linter's finding wins. So
  `source = llm` means "what the LLM adds beyond the linters", not how well the LLM does on its
  own. The README says so. Measuring the LLM alone would need a change to the service, which is a
  non-goal.
- The full run also scores the fast analyzers on the same 200 files, so the two runs can be
  compared on equal ground.

## Set A: our held-out set

**Contents.** 12 to 15 files in `eval/set-a/`, roughly equal across Python, TypeScript and Java.
- About two thirds have 1 to 4 planted problems. Mix security (injection, weak hash,
  guessable random, path built from input) and bugs (missing null check, swallowed error,
  off-by-one, unawaited promise).
- About one third are clean: realistic code with no known problem, to measure wrong
  findings.
- Files are 40 to 150 lines and look like ordinary application code, not puzzles.
- No comments that hint at the problem.

**Answer key.** `eval/set-a/expected.json` lists every planted problem:
`{ file, line, category, cards, note }`.
- `category` is one of security, bug or reliability.
- `cards` lists the why-card ids from `src/services/why/whyCards.ts` that fit, such as
  `["sql-injection"]`. It may be empty.
- The key is committed **in its own commit before the first run**, so git history shows it was
  not adjusted afterwards.

**Matching.** A finding matches an expected problem when all of these hold:
- the file is the same;
- the line is within ±2;
- the kind matches: the finding's `why.id` is in `cards`, **or** its `category` equals the
  key's `category`. *(Our call.)* LLM findings get their why-card from keywords in the
  message, so a correct finding worded differently can get another card or none. Requiring the
  exact card would score the why-matcher, which is a non-goal.

Each expected problem can be matched once. Extra findings on the same problem are
counted as duplicates, not as wrong.

**Which findings count.** *(Our call.)* Only findings in the categories security, bug and
reliability, plus all secret-scan findings, count towards "Right" and "wrong on clean files".
These are the kinds the key plants. Style and tidiness notes (maintainability, performance,
info severity, or no category) are counted and listed on their own, but not scored. Otherwise,
precision would mostly measure linter style rules, and the clean files would have to be written
around them.

**Scores.**
- **Found:** matched expected problems ÷ all expected problems (recall).
- **Right:** matched findings ÷ all findings, not counting duplicates (precision).
- **Wrong findings on clean files:** a count, shown on its own.
- Each score is reported overall, per language and per `source`.

Findings that match nothing are listed in the results file with their message, so a person can
look at them. They are still scored as wrong: the key is fixed, and a real but unplanted problem
means the key was incomplete. The script does not change the key.

## OWASP run

**Download.** `eval/owasp/fetch.ts` (or `npm run eval:fetch-owasp`) downloads BenchmarkJava at the
pinned commit `cf1a3e951c25e07dee587d5d6f5474f22f81928c` (the latest on 2026-12-06, version 1.2)
as a tarball from GitHub into `eval/owasp/data/`, which is git-ignored. It keeps only
`src/main/java/org/owasp/benchmark/testcode/*.java` and `expectedresults-1.2.csv`. The script
fails with a clear message if the data is missing.

**Removing the answer.** Each servlet carries its category in its URL, for example
`@WebServlet(value = "/pathtraver-00/BenchmarkTest00001")` and
`getRequestDispatcher("/pathtraver-00/BenchmarkTest00001.html")`. The script replaces every
`/<category>-NN/` in the code with `/test/` before sending it. It sends the file as
`BenchmarkTest00001.java` with language `java`. The code is otherwise unchanged, so line numbers
still match.

**Sample.** For the 200-file sample, the script picks files evenly across the 22 groups
(11 categories × real or safe). That is 9 per group, plus 2 more from the largest groups to
reach 200, chosen with the fixed seed. The same seed gives the same files every time.

**When is a file "flagged"?** OWASP scores per file, not per line. A file counts as flagged for
its category when the service returns at least one finding that both:
- is a security finding, i.e. `category` is `security` or `source` is `secrets`; and
- is of that category's kind: its `why.id` is in the category's list, or its message matches
  the category's keywords.

| OWASP category | why-card ids | Keywords in the message (case ignored) |
|---|---|---|
| cmdi | command-injection | command, exec, process |
| crypto | weak-hash | cipher, DES, ECB, encryption |
| hash | weak-hash | hash, MD5, SHA-1, SHA1 |
| ldapi | none | LDAP |
| pathtraver | path-traversal | path, traversal, file name |
| securecookie | none | cookie and secure |
| sqli | sql-injection | SQL, query |
| trustbound | none | session attribute, trust boundary |
| weakrand | insecure-random | random |
| xpathi | none | XPath |
| xss | xss-html | XSS, cross-site, HTML, escape |

A security finding of another kind (say an SQL finding on a path-traversal file) does not flag
the file for its category, the same rule OWASP applies to other tools.

**Scores**, per category and overall (the overall score is the average of the 11 categories, as
OWASP does it):
- True-positive rate: real vulnerabilities flagged ÷ real vulnerabilities.
- False-positive rate: safe files flagged ÷ safe files.
- **Score = TPR − FPR**, from −100% to +100%. 0 means no better than guessing.

## Output

- Each run writes `eval/results/<YYYY-MM-DD>-<label>.json`: the settings, the readiness info,
  every request's findings, the matches, the unmatched findings and the scores. Results that
  go in the README are committed; the rest can be deleted.
- The script prints a Markdown summary to the console, ready to paste:
  - Set A: found, right and wrong-on-clean, overall and per language and source.
  - OWASP: TPR, FPR and score per category and overall.
- The README gets an "Evaluation" section with a short table for each set, plus a line with
  the date, commit, models, run label and sample size. Results are pasted by hand after a run;
  the script does not edit the README.

## Tests

The scoring is code, so it gets vitest unit tests (`eval/*.spec.ts`, included in the existing
test run), with no service and no network:
- matching (line tolerance, kind, duplicates);
- the precision and recall maths;
- the OWASP flag rule and TPR, FPR and score;
- the even sample (same seed, same files; 9 per group);
- removing the category from the servlet URL.

*(Our call.)* `eval/` gets its own `tsconfig.eval.json`, so the main `tsconfig.json`
(`rootDir: ./src`) and `dist/` stay as they are. CI adds `npx tsc --noEmit -p tsconfig.eval.json`
next to the existing type check. The repo has no lint setup for its own code, and none is added.
The unit tests go in `eval/*.spec.ts`, and vitest's include pattern is widened if needed.

## Left to the builder

- The exact Set A files and the problems planted in them, within the limits above. They are
  written fresh and never shown to the reviewer while it is being tuned.
- How the script is split into files, and the shape of the results JSON.
- How the tarball is downloaded and unpacked (for example `tar` through `child_process`), as long
  as nothing outside `eval/owasp/data/` is written.

## Known limits (stated in the README)

- The fast analyzers have almost no Java injection rules (PMD's security rules here are
  only `HardCodedCryptoKey` and `InsecureCryptoIv`). So the fast OWASP score will be near 0 for
  most categories. That is expected; it is the baseline the LLM is measured against.
- 200 files is about 18 per category. A category score moves by about ±10 points from chance
  alone, so differences smaller than that are not meaningful. The overall score is steadier.
- Keyword matching can count a loosely worded finding as the right kind. The results file keeps
  each flagged file's matching finding, so this can be checked.
