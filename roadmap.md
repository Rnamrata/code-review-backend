# Code Review Backend - Roadmap

**Last updated:** November 2026
**Architecture:** stateless, adapter-based review service
**Consumer:** the chatbot, which sends code and reads `findings`

---

## 1. What this service is

A small, stateless HTTP service. The chatbot sends one file's code, the service runs every analyzer that supports its language, merges the results and returns them.

```
POST /review  { filename, language, code }
        |
   controller        validate body, extension, size; normalize language
        |
   orchestrator      pick analyzers by language, run in parallel
        |             (per-analyzer timeout, failures become warnings)
        |-- eslint adapter   (JS / TS)
        |-- ruff adapter     (Python)
        |-- pmd adapter      (Java)
        |-- llm adapter      (Ollama, optional)
        |
   findingsMerger    merge across analyzers only (same-source findings are kept),
        |             linters win ties, highest severity kept, sort by severity
        |
   reviewSummary     counts by severity / source / category
        |
   { findings, warnings, summary }
```

### Design principles

1. **Wrap real tools, don't reimplement them.** Static and security analysis comes from ESLint, Ruff and similar; we only translate their output into `Finding`.
2. **One contract for every analyzer.** Each implements `Analyzer` (`name`, `supports`, `analyze`). Adding a source means writing one file and registering it.
3. **Partial results beat failures.** One analyzer failing or timing out produces a `warning`, not a 500.
4. **Stateless.** No sessions, no uploads, no persistence. The chatbot owns conversation state.
5. **Never mislead.** If no analyzer supports a language, say so in `warnings` rather than returning a clean result.

---

## 2. Current state

### Done

| Area | Status | Where |
|---|---|---|
| Express server, helmet, CORS, access log, health check, 404 + error handler | Done | `src/server.ts`, `src/middlewares/` |
| `POST /review` with request validation (shape, extension, size) | Done | `src/controllers/review.controller.ts` |
| Language normalization (aliases, extension fallback) | Done | `src/constants/fileTypes.ts` |
| Models: `Finding`, `Severity`, `ReviewRequest`, `ReviewResponse`, `Analyzer` | Done | `src/models/` |
| Orchestrator: parallel run, timeout, warnings, unsupported-language response | Done | `src/services/reviewOrchestrator.service.ts` |
| Findings merger: across analyzers, a linter's wording, line and severity win. With the model on one side, the same line or one line apart, with fitting categories or the same topic ("except", "SQL", "timeout"…); two exact checks (linters, the secret scan) only on the same line and the same topic, so a secret is never folded into an XSS warning on the next line. Copies from one analyzer (same line and message) are dropped | Done | `src/services/findingsMerger.service.ts` |
| Summary builder | Done | `src/services/reviewSummary.service.ts` |
| ESLint adapter (JS/TS, with security plugin) | Done | `src/services/adapters/eslint.adapter.ts` |
| Ruff adapter (Python; isolated config, `noqa` ignored, per-run timeout) | Done | `src/services/adapters/ruff.adapter.ts` |
| PMD adapter (Java; 19 chosen rules, private temp file removed after each run, `NOPMD` and `@SuppressWarnings` cannot hide findings, a parse failure becomes one syntax-error finding; `PMD_ENABLED`, in `/ready`, in the Docker image with a Java runtime, installed in CI) | Done | `src/services/adapters/pmd.adapter.ts` |
| Config and env handling, logging | Done | `src/config/`, `src/utils/logger.util.ts` |
| GitHub Actions CI (Node 20 and 22; pinned Ruff and PMD installs; typecheck, build, test, audit) | Done | `.github/workflows/ci.yml` |
| Express `app` separated from the listener, so tests can import it | Done | `src/app.ts`, `src/server.ts` |
| Vitest suite: 1,318 tests in 37 files (unit, adapter, orchestrator, route and end-to-end; 2 run only where PMD is installed) | Done | `src/**/*.spec.ts`, `vitest.config.mts` |
| README and design notes (`planning-docs/`) match the current design | Done | `README.md`, `planning-docs/` |
| Analyzer hardening: sync throws become warnings, per-analyzer `timeoutMs`, abort signal (Ruff process is killed on timeout), `isSeverity` | Done | `src/services/reviewOrchestrator.service.ts`, `src/models/`, adapters |
| Request IDs (`X-Request-Id` in and out) and per-analyzer / per-review timing logs | Done | `src/controllers/review.controller.ts`, `src/utils/logger.util.ts` |
| LLM analyzer via Ollama: opt-in (`LLM_ENABLED`), JSON-schema reply, untrusted items dropped, severity capped at `high`, size limit, warning instead of failure | Done | `src/services/adapters/llm.adapter.ts` |
| LLM line accuracy and repeatability: the model quotes the offending line and the adapter locates it by that text; `category` required; temperature 0 with a fixed seed | Done | `src/services/adapters/llm.adapter.ts`, `src/config/app.config.ts` |
| Java rule cards: 20 short reminders (SQL built from strings, command injection, path traversal, unsafe deserialization, XXE, weak hashes, `java.util.Random` for tokens, switched-off TLS checks, secrets in logs, `==` on strings, unchecked null results, `Optional.get()`, swallowed exceptions, unclosed resources, `equals` without `hashCode`, shared static `SimpleDateFormat` and maps, `+=` on a String in a loop; since Step 3 also a map lookup unboxed into an `int`, a value used before its null check and loops past the end, while hard-coded secrets moved to the secret scan). A cheap pattern check on the submitted code picks the cards that apply (security first, at most 6) and only those go into the prompt; with no match the three general reminders are used. Checks only choose between fixed texts, so the code cannot add instructions. Python and JavaScript/TypeScript have their own cards (see below). On 12 Java files (44 known issues, four runs each) the known issues found rose from 19.2 to 30.2, and on the 4 files nobody had seen before the final run from 3.5 to 7.0 of 12; the average review took about 13 s instead of 8 s | Done | `src/services/adapters/javaRules.ts`, `src/services/adapters/llm.adapter.ts` |
| ESLint on plain JavaScript: Node and browser globals (`globals` package), `require()` allowed in JS but still flagged in TypeScript, identical repeated findings collapsed | Done | `src/services/adapters/eslint.adapter.ts` |
| ESLint rules (Step 3): `eqeqeq` (allowing `== null`), HTML written from strings (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`) through the built-in `no-restricted-syntax`, and `security/detect-object-injection` turned off (it flagged ordinary array loops) | Done | `src/services/adapters/eslint.adapter.ts` |
| Secret scan (Step 3): a supplementary analyzer (`secrets`) for keys in a provider's own format (Stripe, AWS, GitHub, Slack, Google, OpenAI/Anthropic, private keys, JSON Web Tokens, passwords in connection URLs) and names such as `DB_PASSWORD` set to a string. It skips placeholders, setting names, URLs, comments and documentation examples, never repeats the secret, and only runs next to another analyzer. On 2,000 library files it reported 24, all real-looking strings | Done | `src/services/adapters/secrets.adapter.ts` |
| Rule cards for Python and JavaScript/TypeScript (Step 3): what the linters cannot see, mostly logic bugs (division by a length, ranges one past the end, unclosed files, ignored errors, unchecked responses, unawaited promises, `splice` in a loop, `sort()` in place). No general reminders for these two: with them, correct files got invented findings. Cards ignore comment lines | Done | `src/services/adapters/ruleCards.ts`, `pythonRules.ts`, `scriptRules.ts` |
| `reliability` category (Step 3) for things that fail or leak at run time, with the categories explained in the prompt. The reply schema writes `snippet` straight after `line`: a `"` copied from the code into the last field used to end the reply after one finding | Done | `src/services/adapters/llm.adapter.ts` |
| Measured after Step 3 on three sample files with 40 planted problems (Python, TypeScript, Java), the same in two runs: 30 found (18 before), and three correct files got no more findings than before (0, 3 and 0) | Done | — |
| AI timeouts explained (Step 3): the chatbot's Ask Lens loads the same model with a 16,384-token context; reviews used 8,192, so Ollama reloaded the model and the review ran past its 40 s limit with no AI findings, which looked like the model giving different answers. `LLM_NUM_CTX` is now 16384, `LLM_TIMEOUT_MS` 90000 (a warm Java review took up to 50 s on an M4 laptop) and `SHUTDOWN_TIMEOUT_MS` 100000; the chatbot waits 120 s | Done | `src/config/app.config.ts` |
| "Why" cards (Step 5): 40 short cards, each with why the problem matters, how to fix it (worded for the file's language) and its source with a link (OWASP cheat sheets, PEP 8 and the Python docs, MDN, the Google JavaScript Style Guide, the TypeScript handbook, Oracle's Java docs), in our own words. Linter and secret-scan findings get the card for their rule; AI findings get one only when the topic of their message clearly fits. Every finding with a card carries it as `why` | Done | `src/services/why/` |
| Dependencies: unused `axios` removed and `npm audit fix` applied; production audit is 10 moderate, no critical or high | Done | `package.json` |
| End-to-end check with the real chatbot: upload, chat about a finding in a real session, Ollama down and review service down all verified | Done | `llm-chatbot` |
| Chatbot opening message built in code from the findings (exact counts, the review service's warnings shown, never called "clean" when a check did not run); 51 chatbot tests | Done | `llm-chatbot` repo: `src/modules/review_summary.py` |
| Chatbot repo: GitHub Actions CI (Python 3.12, tests on every pull request) and the Whisper speech model loaded lazily, so tests need no PyTorch or model download | Done | `llm-chatbot` repo: `.github/workflows/ci.yml` |
| OpenAPI 3.1 spec of the API (`/review`, `/health`, `/ready`, every error and header) with `curl` examples in the README | Done | `openapi.yaml`, `README.md` |
| Request validation in a zod schema behind its own middleware (answers are unchanged: the old and the new build gave identical responses to 69 different requests), the request id in its own middleware so a rejected request still carries it, `logError` for server errors and failed analyzers, `logSecurity` for rejected requests | Done | `src/schemas/review.schema.ts`, `src/middlewares/`, `src/controllers/review.controller.ts` |
| OpenAPI contract test: every example in `openapi.yaml` must fit its schema, the enums must match the code, and real responses and headers of the service must match the spec | Done | `src/openapi.contract.spec.ts` |
| Clean-up: every answer from `/review` carries `X-Request-Id`, even for a body that is not valid JSON or too large (the request id is attached before the body parser); the three unused logger helpers are removed; the log folder is only created when log files are written, so the Docker image needs no workaround; test output has no dotenv banners, listener warnings or expected-error blocks | Done | `src/app.ts`, `src/utils/logger.util.ts`, `vitest.setup.ts` |
| Structured logs and metrics: `LOG_FORMAT=json` prints one flat JSON object per line (ISO timestamps, `requestId` on every line of a review, a numeric `durationMs`), one access-log line per answer replaces morgan (probes at debug level, no query string, no body), the error handler logs the request id, and `GET /metrics` serves Prometheus metrics (`http_requests_total`, `reviews_total`, `review_duration_seconds`, `analyzer_duration_seconds`, `analyzer_failures_total` by `timeout`/`error`, `findings_total`, `rate_limited_total`, and Node's own numbers). The old and the new build gave identical answers to 15 different requests, and the Docker smoke test checks the JSON logs and the counters | Done | `src/utils/logger.util.ts`, `src/services/metrics.service.ts`, `src/middlewares/accessLog.middleware.ts`, `src/middlewares/metrics.middleware.ts` |
| Docker image (Node 22, Ruff pinned, PMD pinned with a Java 21 runtime, non-root, read-only filesystem, health check on `/ready`), `docker-compose.yml`, and a CI job that builds the image and smoke-tests it; a stop with a review running waits for it (60 s grace period) | Done | `Dockerfile`, `docker-compose.yml`, `scripts/docker-smoke-test.sh`, `.github/workflows/ci.yml` |
| Image publishing to the GitHub container registry (`ghcr.io/rnamrata/code-review-backend`, amd64 and arm64): `edge` and `sha-...` from `master`, `X.Y.Z`, `X.Y` and `latest` from a `vX.Y.Z` tag that must match `package.json`; the build cache is shared with the tested build, the published image is smoke-tested by digest, and a later push never cancels a publish (only pull-request runs are cancelled) | Done | `.github/workflows/ci.yml`, `README.md` |
| Monitoring: the Lens compose file's optional `monitoring` profile runs Prometheus (scrapes `/metrics` every 15 s) and a Grafana dashboard of reviews, review and analyzer times, analyzer failures, findings and HTTP requests. Counters with a fixed set of labels (findings by source and severity, review outcomes, analyzer failures) start at 0, so `increase()` and `rate()` count the first ones of a kind | Done | `src/services/metrics.service.ts`; `chatbot-frontend` repo: `compose.yaml`, `monitoring/` |
| Evaluation: `npm run eval` sends two test sets to a running service and scores the findings. Set A has 15 held-out files with 23 planted problems and 6 clean files, scored by found (recall) and right (precision). OWASP Benchmark (Java) has 2,740 files, downloaded at a pinned commit and never committed, scored by TPR − FPR per category. Scores are given per analyzer too, failed reviews are left out, and the run is marked untrustworthy above 5% failures | Done | `eval/`, `eval/README.md` |
| Hardening: rate limiting on `/review` (429 with `Retry-After`, refusals logged), CORS off unless `CORS_ORIGIN` is set and `*` refused in production, request body limit follows `MAX_FILE_SIZE_MB`, graceful shutdown (running reviews finish first), `GET /ready` checks Ruff, PMD and Ollama, startup failures exit with code 1 | Done | `src/middlewares/`, `src/shutdown.ts`, `src/services/readiness.service.ts`, `src/server.ts` |

### In progress

Nothing active. Phases A to D and F are done, and Phase E has started (the secret scan, rule cards for every language, the "why" cards, PMD for Java). Next: the coverage report, and complexity findings.

### Known gaps

- The LLM finds only part of the known issues, so it supplements the linters and cannot replace them. On three sample files with 40 planted problems, the linters, the secret scan and the model found 30 after Step 3 (18 before); Java, which only the LLM reviewed then, found 7 of 11; PMD now also checks Java and catches the unclosed resources and `equals` without `hashCode` listed next. It still misses unclosed connections, `equals` without `hashCode`, `sort()` in place and state cleared before an async call finishes, and put the Java use-before-null-check on a nearby line. Checked on sample files only, most of them written for this project; try more real code.
- Results depend on the model more than on settings. Temperatures 0, 0.1 and 0.2 (three seeds each) and merging two runs gave no gain on average, and any prompt change reshuffles which issues a small model reports (the catch-line wording gained one Java finding and lost another). The two other models tried (`qwen2.5-coder:14b` and `llama3.2`) did not beat the 7B, so a bigger or smaller model is not an easy lever either (see Phase D).
- The Java rule cards are pattern checks on the submitted code, so they only help where the code looks like what they expect (a query built on one line, a catch block on one line). A problem written in another shape gets no card. They remind the 7B model but do not make it find everything: on a file with a command built on one line and run on the next, the model reported the building line, and it ignored a SHA-1 card. They also make reviews slower (about 13 s per Java file instead of 8 s, never more than 20 s in the tests) because the model now reports more.
- With no card matching, a correct Java file got no findings with the three general reminders but 12 false ones in four runs without any (measured on one file, so treat it as modest evidence). For Python and TypeScript it was the other way round: general reminders made a correct file get up to 11 invented findings, so those two get none. A file that is mostly fine but has a doubtful `hashCode` still gets comments from the model.
- The model is sensitive to small prompt changes: a different set of cards, an extra instruction line or a schema change each flipped Java between one finding and six. Measure on the sample files after any prompt change.
- "Why" cards for AI findings are matched by the words of the message, so an unusual wording gets no card (by design: no card rather than a wrong one). The card links were all checked to open; the advice is a summary, so the linked page is the authority.
- The secret scan cannot tell a real key from an example that looks real (OAuth tokens in documentation, `password='password1'` in a docstring); about one file in a hundred of library code gets such a finding.
- A short quote (such as `}`) cannot be matched to a line, so that finding keeps the model's own line number, which can be one off. A statement quoted joined from up to 4 lines is matched to its first line.
- One kind of repeated AI finding is checked against the code: SQL injection reported on a statement that passes every value through placeholders and builds no string is dropped (a small model copied its real finding onto a safe `UPDATE`). Other false findings still get through, marked as from the AI reviewer.
- A merged finding shows only the linter's source, so a reader cannot tell the LLM agreed. An optional field (for example `alsoFoundBy`) would show it.
- 10 moderate audit findings remain, all one `minimatch` advisory reached through ESLint. npm's only fix is downgrading ESLint 10 to 9, so it is left alone; the code path is not reachable because the adapter lints a virtual file name, never a caller-supplied glob.
- Ollama normally serves one request at a time, so a chat answer and a review share a queue. The first review after a pause takes 15 s or more while the model loads (`LLM_KEEP_ALIVE` reduces this).
- ESLint cannot be interrupted once running; its abort support only refuses to start if already aborted. The 1 MB input cap bounds the worst case.
- Test coverage is not measured.
- `fileTypes.ts` lists Java, C++ and C#. Java is reviewed by PMD (and the LLM when enabled); C++ and C# have no analyzer. The `.cpp`, `.c` and `.cs` extensions are also not in the allow-list.
- Config keys with no consumer yet: the three complexity thresholds (planned for Phase E).
- Rate limits count requests by client address, in memory. The chatbot sends every user's reviews from one address, so they all share one counter: the default of 100 reviews per 15 minutes is for the whole chatbot, so raise `RATE_LIMIT_MAX_REQUESTS` if that is too tight. Behind a reverse proxy every client would appear with the proxy's address (a trust-proxy setting would be needed), and several instances would each count on their own.
- The logger catches uncaught exceptions and keeps the process running (`exitOnError: false`). Startup failures now exit with code 1, but a runtime uncaught exception is only logged.
- `GET /ready` answers 503 when Ruff or PMD is missing, although reviews in the other languages would still work. Where Java isn't installed, set `PMD_ENABLED=false`.
- The published image (`ghcr.io/rnamrata/code-review-backend`) is not signed, and `edge` and `latest` move, so use a version tag or a digest in production. A package made by CI starts private: after the first publish, set its visibility to public in the GitHub package settings (once). The arm64 half is built under emulation, so it is only exercised on pushes to `master` and tags, not on pull requests; a native arm64 runner for the smoke test would close that gap.
- Metrics are kept in memory: they start from zero on a restart, and each instance counts on its own (a scraper adds them up). `GET /metrics` has no key, like `/health`, so the service must stay on an internal network. Prometheus and a Grafana dashboard read it in the Lens compose file's optional `monitoring` profile; there are no alerts.
- `prom-client` (15.1.3, the metrics library) is deprecated in favour of the Prometheus project's own `@prometheus-io/client`. That package needs Node 22 or newer, so it cannot be used while Node 20 is supported. Switching is one import line (all tests pass with it); do it when Node 20 is dropped.
- The `route` label of the http metrics is one of `/review`, `/health`, `/ready`, `/metrics` or `unmatched`. A request for any other path is counted under `unmatched`, so a scanner cannot create thousands of time series; the price is that the path itself is not visible in the metrics (the access log has it).
- The Ruff and PMD versions are pinned in two places, the `Dockerfile` and the CI workflow, and must be changed together (for PMD, the SHA-256 too).
- Docker's default stop timeout (10 s) cuts a slow review off. The compose file sets 110 s; with plain `docker run`, use `--stop-timeout 110` or `docker stop -t 110`.
- The contract test (`src/openapi.contract.spec.ts`) does not check the `format` of values such as `date-time`, nor the exact wording of messages.
- Two behaviours are untested end to end: a hung Ruff run (timeout kill), and ESLint on very large inputs, which cannot be aborted.

---

## 3. Roadmap

Phases are ordered by dependency. Each has an explicit "done when" so progress is checkable.

### Phase A - Finish Python support (done)

- [x] Write `src/services/adapters/ruff.adapter.ts`
  - Spawns Ruff with an argument array (never through a shell); code goes in via stdin with `--output-format json`.
  - `--isolated` ignores any local Ruff config, and `--ignore-noqa` stops submitted code from hiding findings.
  - Uses `appConfig.ruffBin` and `appConfig.ruffTimeoutMs`; the process is killed on timeout.
  - Maps Ruff codes to `category` and `severity`: `S*` is security/high, `B*`, `E9`, `F5`, `F63`, `F7`, `F82` are bug/medium, syntax errors are bug/high, the rest are maintainability/low.
  - Treats a missing binary, a non-0/1 exit, empty output or invalid JSON as an analyzer error, which becomes a warning.
- [x] Register `ruffAdapter` in the orchestrator's `analyzers` array.
- [x] Document Ruff as a runtime dependency in the README.
- [x] CI step to install Ruff (done in Phase B).

**Done:** a `.py` file with an unused import and a hard-coded `eval` returns findings with `source: 'ruff'`, and a missing Ruff binary returns a warning instead of failing the request.

### Phase B - Tests and a meaningful CI (done)

- [x] Choose a runner and make `npm test` run it: Vitest 4 (supports the Node 20 and 22 CI matrix).
- [x] Unit tests, in priority order:
  - `findingsMerger`: tie-breaking, suggestion carry-over, sort order, one-to-one matching.
  - `normalizeLanguage` and `Validator`.
  - Category and severity mapping in the ESLint and Ruff adapters (Ruff also with its process mocked).
  - `reviewCode`: unsupported language, one analyzer failing, timeout path (fake timers).
  - `buildSummary`.
  - The error handler: client errors, hidden 5xx detail in production, stack only in development.
- [x] Integration tests with `supertest` against the Express app: valid review, each 400 case, 413, unknown route, real end-to-end reviews.
- [x] Export the Express `app` without starting the listener under test (`app.ts` split from `server.ts`).
- [x] CI: install Ruff (pinned), run tests, fail the build on test failure.

**Done:** 281 tests in 11 files. Each spec was checked by breaking the code under test on purpose, and CI passes on Node 20 and 22.

Not done in this phase: a coverage report, and a test for a hung Ruff process being killed for real (the kill is tested only with a mocked process).

### Phase C - Hardening

- [x] `express-rate-limit` on `/review`: `RATE_LIMIT_MAX_REQUESTS` per `RATE_LIMIT_WINDOW_MINUTES` per client address, 429 with the standard error shape and `Retry-After`, refusals logged with `logSecurity`.
- [x] Restrict CORS: no browser origin is allowed unless `CORS_ORIGIN` lists some (the chatbot calls from its server, not a browser); `*` is refused in production and the process exits with code 1.
- [x] Move body validation into a zod schema (`src/schemas/review.schema.ts`) behind a middleware (`validateReview`); the inline checks are gone. The rules and messages are unchanged: shape, then file extension, then code size, and the first failure is reported.
- [x] Align the body-size limit with `MAX_FILE_SIZE_MB`: the JSON limit is twice the file limit (JSON escaping), at least 1 MB.
- [x] Return 413 for oversized payloads with the standard error shape (covered by the route specs).
- [x] Add request IDs to logs and responses (`X-Request-Id`; a safe incoming value is kept, otherwise a UUID).
- [x] Wire in the logger helpers that were already written:
  - `createChildLogger` in the controller, with a request ID, so every log line of one review is correlated across the orchestrator and adapters.
  - `logPerformance` around each analyzer and the whole review, with a per-call threshold (the default 1 s would warn on every LLM call).
  - `logError` in the error handler and for failed analyzers, so stack traces are logged consistently. Server errors (5xx) and failed analyzers use it; a client mistake such as bad JSON is a short warning without a stack.
  - `logSecurity` for rejected requests (`invalid_request`, with the reason and never the submitted code) and for rate-limit events.
  - `logRequest`, `logAnalysis` and `logRag` were never used and are removed.
- [x] Default `NODE_ENV` to production-safe behaviour so stack traces never reach a client by accident.
- [x] Graceful shutdown: on SIGINT or SIGTERM stop accepting connections, let running reviews finish (up to `SHUTDOWN_TIMEOUT_MS`), drop idle keep-alive connections, and stop at once on a second signal.
- [x] Remove dead code: the old CORS settings and the unused `host` config key. The rate-limit values are now used; the complexity thresholds stay for Phase E. (The `enable*` analysis flags, the unused `ReviewResponse` import and the empty `sessions/` and `uploads/` directories are already removed.)
- [x] `GET /ready` checks that Ruff runs and, when the LLM is on, that Ollama is reachable and has the configured model (200 or 503). `/health` stays cheap.
- [x] `server.ts` loads the app inside a try/catch and exits with code 1 when startup fails; the logger would otherwise swallow the error and let the process end with 0.

**Done when:** an abusive client is throttled, bad input gets a consistent 4xx, and a startup with unsafe CORS settings fails loudly. All three hold.

### Phase D - LLM analyzer (done)

**Decision:** the adapter calls Ollama directly (`/api/chat` with a JSON-schema output), on the same Ollama server the chatbot uses. Routing through the chatbot would make the two services depend on each other, and the chatbot's stored documents do not help review code. Retrieval can be added later as an optional extra step without changing the adapter's interface.

Prerequisites, done first on their own branch (merged) so the adapter has a safe base:

- [x] Per-analyzer timeouts: let each analyzer declare its own limit instead of the shared 45 s.
- [x] Make `analyze` cancellable (an abort signal), so a timed-out model call is stopped and not merely abandoned.
- [x] Treat a synchronous throw from an analyzer as a warning (wrap the call in the orchestrator, plus one test).
- [x] Wire `createChildLogger` and `logPerformance` (see Phase C) so analyzer timing is visible.
- [x] Re-add `isSeverity` to `finding.ts` for validating model output.

Adapter:

- [x] LLM settings in `app.config.ts` and `.env.example`: base URL, model (`qwen2.5-coder:7b`), timeout, context window, keep-alive, temperature, seed, size and finding limits.
- [x] Write `src/services/adapters/llm.adapter.ts` implementing `Analyzer`:
  - Send numbered code and the language to Ollama, with the reply constrained to a findings schema (line, severity, category, message, quoted line, optional suggestion).
  - Validate the reply and drop untrusted items: line outside the file, severity not allowed (`isSeverity`), empty message. Severity is capped at `high`; an unknown category is dropped; at most `LLM_MAX_FINDINGS` are kept.
  - Locate each finding by the line the model quoted, because models often miscount by one but copy text correctly.
  - Tag results `source: 'llm'`; keep `suggestion` populated where available.
  - Refuse files over `LLM_MAX_CODE_CHARS` with a warning, so the context window never truncates them silently.
- [x] Register it; make it optional via `LLM_ENABLED` (off by default) so linters still work if Ollama is down.
- [x] Use a timeout of its own (`LLM_TIMEOUT_MS`): first 40 s under the chatbot's 60 s; since Step 3, 90 s under the chatbot's 120 s, with the same context size as the chatbot so the model is never reloaded between them.
- [x] Tune the merger on real output: merge across analyzers within one line when both categories are known and equal, pick the closest candidate, and keep a linter's severity over the model's.
- [x] Make results repeatable: temperature 0 with a fixed seed.
- [x] Java checklist in the prompt for Java requests only. On three Java samples (16 known issues) it found 8 instead of 5.
- [x] Other models tried for Java on the same 12 files (four runs each, rule cards on). `qwen2.5-coder:14b`: known issues 31.2 against 30.2 of 44, but findings off the known lines 12.0 against 5.0, 31 s per review against 13 s (5 of 48 over the 40 s timeout) and 10 GB of memory on a 16 GB machine. `llama3.2` (3B, the model the chatbot uses): twice as fast (6.5 s) and light on memory, but only 20.2 of 44 and 19.2 findings off the known lines, because it repeats the hints back instead of judging the code. `qwen2.5-coder:7b` stays. Revisit only with more memory or a different model family.
- [x] Java rule cards in place of the fixed checklist (`javaRules.ts`): a pattern check picks the cards that fit the file, at most 6, so the prompt stays short. Measured against the old checklist on 12 Java files, four runs each (temperature 0 plus three seeds at 0.1): known issues found 19.2 against 30.2 of 44, findings off the known lines 6.2 against 5.0, no timeouts. Four cards instead of six made no difference. Tuned on 3 files and then on 5 more, so a last set of 4 files written before the final run is the fair test: 3.5 against 7.0 of 12.
- [x] Try other settings: temperatures 0.1 and 0.2 with three seeds each, and merging two runs. No gain on average (about 30 of 46 known issues across 8 files in every case), so the defaults stay at temperature 0 and seed 42. At temperature 0 the seed has no effect.

**Done when:** a review returns linter and LLM findings together, an Ollama outage yields a warning, and duplicates between sources are merged. All three hold.

**Measured** with an experiment harness (temperature 0, seed 7) on four sample files (Python, JavaScript, TypeScript, Java) with `qwen2.5-coder:7b`, two runs each:

| | Before tuning | After tuning |
|---|---|---|
| LLM findings on exactly the right line | 22 of 29 | 28 of 30 |
| Known issues reported | 22 of 50 | 28 of 50 |
| Files with identical results across two runs | 2 of 4 | 4 of 4 |

On the shipped settings (temperature 0, seed 42), run through the real service: all four files gave identical results across two runs, all 7 findings that only the LLM reported were on the correct line, and the linters and the LLM together reported 17 of 25 known issues.

Still open in this area: more real-world samples (the Java files measured so far were written for this project), and showing when the LLM agreed with a linter (see Known gaps).

### Phase E - Broader language and rule coverage

- [x] A linter for Java: PMD (SpotBugs needs compiled classes, which one uploaded file can't give).
- [ ] Decide for C/C++ and C#, which have nothing: add an adapter (for example cppcheck) or remove them from `fileTypes.ts` and the extension allow-list so the config matches reality.
- [ ] Add complexity findings (ESLint `complexity`, Ruff `C901`) with configurable thresholds.
- [x] Secret scan for every reviewed language (Step 3).
- [x] Rule cards for Python and JavaScript/TypeScript, and logic-bug cards for Java (Step 3).
- [x] "Why" cards with a reason, a fix and a source link on each finding (`Finding.why`, Step 5), in place of the planned `Finding.references`.
- [ ] Make rule sets configurable per request or by env, not only compiled in.

**Done when:** every extension the API accepts has at least one analyzer behind it.

### Phase F - Operations

- [x] Dockerfile (Node 22, Ruff 0.17.0 pinned, non-root user, read-only filesystem, health check on `/ready`) and `docker-compose.yml` for a local run with Ollama on the host machine. CI builds the image and smoke-tests it (`scripts/docker-smoke-test.sh`). A compose-managed Ollama is not included: on macOS it would run on the CPU only.
- [x] Readiness check that verifies the Ruff binary and Ollama reachability (`/health` stays cheap): done in Phase C as `GET /ready`.
- [x] Structured JSON logs and basic metrics (request count, analyzer duration, failure rate): `LOG_FORMAT=json`, an access log with the request id, and `GET /metrics` (Prometheus text format, `prom-client`). `openapi.yaml` lists every metric and a contract test keeps the list and the real output in step.
- [x] Image publishing: a `publish` job in CI pushes `linux/amd64` and `linux/arm64` images to `ghcr.io/rnamrata/code-review-backend` after the build and Docker jobs pass, for pushes to `master` (tags `edge`, `sha-...`) and version tags `vX.Y.Z` (tags `X.Y.Z`, `X.Y`, `latest`); a tag that does not match `package.json` is refused, only that job can write packages, and the published image is pulled by digest and smoke-tested again.
- [x] Dashboards: Prometheus and a Grafana dashboard for `/metrics`, as an optional `monitoring` profile in the Lens compose file (`chatbot-frontend` repo, `monitoring/`). Counters with a fixed set of labels start at 0, so the first findings, reviews and failures of a kind show up. No alerts.
- [x] Promotion to production: `.github/workflows/promote.yml` (the same in all three repos) waits for approval in the `production` environment after a successful CI run on `master`, then moves the `stable` tag to that commit's tested image (`sha-...`) without rebuilding it; run by hand with an older commit, it rolls production back. A Lens server set up with `deploy/install.sh` (`chatbot-frontend` repo) follows `stable`: a systemd timer checks after boot and every 5 minutes, restarts only the services that changed, and puts the previous images back if they aren't healthy within 5 minutes. Tested on an Ubuntu laptop with CPU-only Ollama.
- [x] OpenAPI spec (`openapi.yaml`, OpenAPI 3.1) for `/review`, `/health` and `/ready`, plus `curl` examples in the README. Checked against the real service: every example in the spec validates against its schemas, and the responses and headers of the running service match.

**Done when:** a fresh machine can run the service with one command, and the API is documented.

---

## 4. Out of scope (deliberately)

These were part of the earlier session-based plan and are **not** being built:

- Sessions, file upload, JSON persistence, progress polling, review cancel.
- Hand-written security, complexity and style analyzers.
- Report grades, weighted scores and action plans.
- Chat and explain-issue endpoints (the chatbot owns the conversation).

Revisit only if the chatbot needs the service to hold state or to produce scored reports. Any such feature should be added as a new layer on top of `/review`, not by changing the adapter contract.

---

## 5. Working agreements

- **Add an analyzer:** implement `Analyzer`, add a unit test, register it in the orchestrator, add its `FindingSource` value, update this file.
- **Add a field to `Finding`:** make it optional first so the chatbot keeps working; document it.
- **Never break the response shape:** the chatbot reads `findings`; `warnings` and `summary` are extras.
- **Branch per phase item**, PR into `master`; CI must pass.

---

## 6. Progress tracker

| Phase | Scope | Status |
|---|---|---|
| Foundation | Server, `/review`, orchestrator, merger, summary, ESLint adapter, CI | Done |
| A | Ruff adapter | Done |
| B | Tests and meaningful CI | Done |
| C | Hardening | Done (rate limiting, CORS, body limit, graceful shutdown, `/ready`, request IDs, schema validation, error logging) |
| D | LLM analyzer (Ollama) | Done (opt-in; Java rule cards, measured on 12 Java files) |
| E | Language and rule coverage | Started (secret scan, rule cards for every language, "why" cards, PMD for Java; complexity still to do) |
| F | Operations and docs | Done (readiness check, OpenAPI spec, Docker, structured logs and metrics, image publishing, approval-gated promotion and a self-updating server with rollback) |
