# code-review-backend

A small, stateless HTTP service that reviews source code. You send it one file's
code, it runs every analyzer that supports the file's language, and it returns a
merged, ranked list of findings.

It is built to be called by a chatbot, which sends code and reads `findings`.
The service holds no sessions and stores nothing.

## Table of Contents

- [How it works](#how-it-works)
- [API](#api)
- [Supported languages](#supported-languages)
- [Getting started](#getting-started)
- [Logs and metrics](#logs-and-metrics)
- [Docker](#docker)
- [Optional LLM analyzer](#optional-llm-analyzer)
- [Why cards](#why-cards)
- [Configuration](#configuration)
- [Project layout](#project-layout)
- [Adding an analyzer](#adding-an-analyzer)
- [CI](#ci)
- [Evaluation](#evaluation)
- [Limitations](#limitations)
- [Status](#status)

## How it works

```
POST /review  { filename, language, code }
      |
  controller      validate body, extension and size; normalize language
      |
  orchestrator    pick analyzers for the language, run them in parallel
      |             (own timeout each; a failure becomes a warning)
      |-- ESLint adapter   JavaScript / TypeScript
      |-- Ruff adapter     Python
      |-- PMD adapter      Java
      |-- secret scan      keys, tokens and passwords in the code (next to the others)
      |-- LLM adapter      optional, via Ollama (off by default)
      |
  merger          de-duplicate across analyzers, sort by severity
      |
  { findings, warnings, summary }
```

Analysis comes from real tools (ESLint, Ruff, PMD) and, when enabled, a local model
through Ollama; the service only translates their output into one `Finding` shape. Submitted code is never executed or saved.

## API

The full contract, with every response, error, header and example, is in [`openapi.yaml`](openapi.yaml)
(OpenAPI 3.1). Open it in the Swagger Editor or Redoc to browse it, or import it into Postman to get a
ready-made request for each endpoint. `src/openapi.contract.spec.ts` keeps the file honest: every example
in it must fit its schemas, and what the service really answers must fit what the file promises.

### `POST /review`

```json
{
  "filename": "app.py",
  "language": "python",
  "code": "print(undefined_name)\n"
}
```

Response (`200`):

```json
{
  "findings": [
    {
      "file": "app.py",
      "line": 1,
      "message": "Undefined name `undefined_name` (F821)",
      "severity": "medium",
      "category": "bug",
      "source": "ruff"
    }
  ],
  "warnings": [],
  "summary": {
    "total": 1,
    "bySeverity": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0 },
    "bySource": { "ruff": 1 },
    "byCategory": { "bug": 1 }
  }
}
```

Try it with `curl`:

```bash
curl -s -X POST http://localhost:4000/review \
  -H 'Content-Type: application/json' \
  -H 'X-Request-Id: my-first-review' \
  -d '{"filename":"app.py","language":"python","code":"print(undefined_name)\n"}'
```

- `findings` is top-level and sorted by severity, then line. Each has `file`,
  `line`, `message`, `severity`, and optionally `category`, `source`, `suggestion` and `why`
  (see [Why cards](#why-cards)).
- `warnings` lists non-fatal problems: an analyzer failed or timed out, or no
  analyzer supports the language. An empty `findings` list with a warning does
  **not** mean the code is clean.
- Errors return `400` (bad input), `413` (body too large), `429` (too many requests; the
  `Retry-After` header says when to try again) or `500`, with
  `{ success, error, message, timestamp }`.
- The optional `X-Request-Id` request header ties a review to the service's log lines and is sent back in
  the response (a UUID is generated when you leave it out). Every answer from `/review` carries it, errors
  included. Reviews also carry `RateLimit` and
  `RateLimit-Policy` headers, and a `429` carries `Retry-After`.

### `GET /health`

Returns `{ "status": "healthy", "timestamp": "..." }`. It only says the process is running.

### `GET /ready`

Checks what a review needs: that Ruff runs, that PMD runs (unless `PMD_ENABLED=false`) and,
when `LLM_ENABLED=true`, that Ollama is reachable and has the configured model. It answers `200` when everything passes and `503`
when something does not, so a container or load balancer can hold traffic back.

```json
{
  "ready": true,
  "checks": {
    "ruff": { "ok": true, "detail": "ruff 0.17.0" },
    "pmd": { "ok": true, "detail": "PMD 7.29.0" },
    "ollama": { "ok": true, "detail": "model qwen2.5-coder:7b is installed" }
  }
}
```

## Supported languages

| Language | Analyzer | Notes |
|---|---|---|
| JavaScript, TypeScript (`.js .jsx .ts .tsx`) | ESLint + security plugin | runs in-process; also `eqeqeq` and HTML written from strings (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`) |
| Python (`.py`) | Ruff | needs the `ruff` binary |
| Java (`.java`) | PMD | needs Java and PMD (`brew install pmd` brings both); `PMD_ENABLED=false` turns it off |
| Python, JavaScript, TypeScript, Java | LLM (optional), with rule cards | a second opinion next to the linters |
| Python, JavaScript, TypeScript, Java | secret scan | runs next to another analyzer, never alone |

**PMD.** Reads the source, so one file is enough and nothing is compiled. It runs 19 rules picked
for problems that matter in a review: resources left open, strings compared with `==`, empty catch
blocks and `printStackTrace()`, lost stack traces, null checks in the wrong place, `equals` without
`hashCode`, fall-through in `switch`, `return` inside `finally`, a shared static `SimpleDateFormat`, double-checked locking,
`+=` on a String in a loop, hard-coded crypto keys and fixed IVs, and unused private fields, methods
and variables. The code is written to a private temporary folder that is removed after the run, and
it cannot hide findings with `// NOPMD` or `@SuppressWarnings("PMD")`. A file PMD cannot parse gives
one "Java syntax error" finding on its line.

**Secret scan.** Finds keys in a provider's own format (Stripe, AWS, GitHub, Slack, Google, OpenAI and
Anthropic keys, private keys, JSON Web Tokens, passwords in connection URLs) and names such as
`DB_PASSWORD` or `apiKey` set to a string. It skips placeholders, names of settings, URLs, comments
and documentation examples, and a finding never repeats the secret. On 2,000 files of Python
libraries it reported 24, all strings that look like real secrets (mostly example tokens in docs).

`language` accepts aliases such as `js`, `ts`, `py`; if it is unknown the file
extension is used.

## Getting started

Requirements: **Node 20.19+**; for Python analysis, **Ruff** (`brew install ruff` or `pip install ruff`);
for Java analysis, **PMD**, which needs Java (`brew install pmd` installs both).
Without PMD, set `PMD_ENABLED=false`: Java reviews then get only the secret scan and the AI reviewer.

```bash
npm install
cp .env.example .env
npm run dev          # http://localhost:4000
```

Other scripts: `npm run build`, `npm start` (runs `dist/`), `npm run watch`, `npm test`.

### `GET /metrics`

Counters and timings in the Prometheus text format: answers by route and status, review and
analyzer durations, analyzer failures (split into `timeout` and `error`), findings by source and
severity, and refused requests, plus Node's own numbers. Labels never hold a filename, a request id
or any of the submitted code. The counters live in memory and start again from zero when the service
restarts. Findings, review outcomes and analyzer failures are listed at 0 from the start, for every
source, severity, outcome and analyzer, so `rate()` and `increase()` also count the first ones of a
kind. There is no key, like `/health`, so keep the service on an internal network.
`METRICS_ENABLED=false` removes the route. The full list is in [`openapi.yaml`](openapi.yaml).

## Logs and metrics

Logs go to the console, and to files when `LOG_TO_FILE=true`. With `LOG_FORMAT=json` (the default
when `NODE_ENV=production`, so also in the Docker image) the console prints one JSON object per
line, which a log collector can parse and filter:

```json
{"durationMs":113.29,"level":"info","message":"HTTP request","method":"POST","path":"/review","requestId":"demo-1","status":200,"timestamp":"2026-11-12T06:45:31.406Z"}
```

- Every line that belongs to a review carries the `requestId`, so one `grep` or filter follows a
  review from the access line through the analyzer timings to any error. Send your own
  `X-Request-Id` to find a review by the id your caller knows.
- There is one access line per answer. `/health`, `/ready` and `/metrics` are logged at `debug`
  level so probes do not drown out the reviews. Query strings and request bodies are never logged.
- `LOG_FORMAT=pretty` (the default elsewhere) prints coloured lines for reading in a terminal. The
  log files are always JSON.
- Timestamps are ISO 8601 in UTC in both formats.

Prometheus examples, for the metrics above:

```
# share of reviews where an analyzer failed, over 5 minutes
sum(rate(reviews_total{outcome="partial"}[5m])) / sum(rate(reviews_total[5m]))

# 95th percentile review time
histogram_quantile(0.95, sum(rate(review_duration_seconds_bucket[5m])) by (le))

# analyzers that time out
sum(rate(analyzer_failures_total{reason="timeout"}[5m])) by (analyzer)
```

## Docker

The image bundles Node, the compiled service, Ruff (pinned to 0.17.0), and PMD (pinned to 7.29.0)
with a Java 21 runtime. It runs as a normal
user, on a read-only filesystem, and logs JSON lines to the console.

```bash
docker build -t code-review-backend .
docker run --rm -p 4000:4000 --stop-timeout 60 code-review-backend
```

Or with Docker Compose, which also sets the stop timeout, the read-only filesystem and the defaults:

```bash
docker compose up --build                     # ESLint, Ruff, PMD and the secret scan
REVIEW_LLM_ENABLED=true docker compose up --build    # also asks Ollama running on your machine
```

The service is then at `http://localhost:4000` (set `REVIEW_PORT` for another port). `docker ps`
shows `healthy` once `GET /ready` passes: Ruff and PMD run and, when the LLM is on, Ollama has the model.

- **Ollama stays on your machine.** From a container the host is `host.docker.internal`, which is
  the default `OLLAMA_BASE_URL` in the compose file. On a Mac this keeps the model on the GPU:
  Ollama inside a container on macOS would run on the CPU only and be far slower. On Linux, start
  Ollama with `OLLAMA_HOST=0.0.0.0` so the container can reach it.
- **Stopping.** Give the container time to finish running reviews: `docker stop -t 60` (compose does
  this for you). Docker's default of 10 s cuts a slow review off.
- **Settings** are the variables in [Configuration](#configuration). With `docker run`, pass them with
  `-e`. The compose file takes them as `REVIEW_PORT`, `REVIEW_LLM_ENABLED`, `REVIEW_OLLAMA_URL`,
  `REVIEW_LLM_MODEL`, `REVIEW_RATE_LIMIT_MAX_REQUESTS` and `REVIEW_CORS_ORIGIN`. They have their own
  names because Compose reads the `.env` in this folder, which is the one for `npm run dev`:
  it names Ollama as `localhost`, which inside a container is the container itself.
- Your local `.env` is never copied into the image.
- Logs and metrics: the container prints JSON lines (see [Logs and metrics](#logs-and-metrics)) and
  serves `GET /metrics`.
- To check an image: `bash scripts/docker-smoke-test.sh code-review-backend`

### With llm-chatbot and Lens

To run all three projects in containers (with [Kiri](https://github.com/libracoder/kiri) or Docker Desktop), use the compose file in Lens instead of this one: it starts this service, llm-chatbot and Lens together, opened at http://localhost:4200. See "In containers" in the [Lens README](https://github.com/Rnamrata/chatbot-frontend#in-containers-kiri-or-docker).

### Published image

Every push to `master` and every release publishes the image, for `linux/amd64` and `linux/arm64`
(Apple Silicon and ARM servers run it natively), to the GitHub container registry:

```bash
docker run --rm -p 4000:4000 --stop-timeout 60 ghcr.io/rnamrata/code-review-backend:0.1.0
```

| Tag | Moves? | What it is |
|---|---|---|
| `0.1.0` | no | one release. Use this one in production |
| `0.1` | yes | the newest `0.1.x` release |
| `latest` | yes | the newest release |
| `edge` | yes | the latest `master`, not a release |
| `stable` | yes | the `master` image last approved for production (below) |
| `sha-abc1234` | no | one exact commit |

The image is tested before and after it is published (CI smoke-tests the built image, then pulls
the published one and tests that). Pass settings with `-e`, as in [Configuration](#configuration).
To pin an image completely, use its digest: `ghcr.io/rnamrata/code-review-backend@sha256:...`.

**Releasing.** Change `version` in `package.json` and in `openapi.yaml` (a test checks they match),
merge, then tag the merge commit and push the tag:

```bash
git tag v0.2.0 && git push origin v0.2.0
```

CI refuses a tag that does not match the version in `package.json`.

**Promoting to production.** After each successful CI run on `master`,
`.github/workflows/promote.yml` waits for approval in the `production` environment, then moves
`stable` to that commit's tested image (`sha-...`), without building it again. Run it by hand
(Actions > Promote to production > Run workflow) with an older commit to roll back. Lens servers
that follow `stable` update themselves and roll back an unhealthy image (chatbot-frontend's `deploy/`).

## Optional LLM analyzer

The linters work on their own. To add a local model as a second opinion:

```bash
ollama serve                       # leave it running
ollama pull qwen2.5-coder:7b
# in .env:  LLM_ENABLED=true
npm run dev
```

Findings from the model have `"source": "llm"` and never rank above `high`.
Anything the model returns that cannot be trusted (a line outside the file, an
unknown severity, an empty message) is dropped. If Ollama is down, the model is
missing, the file is too large for the context window or the call times out, the
review still returns the linter findings plus a warning with the reason.

**Rule cards.** The model is given short reminders of the problems a small model tends to miss. A
cheap pattern check on the submitted code picks the cards that apply, at most six, and only those go
into the prompt; the code itself is never copied into it. A debug log line lists the cards a review got.

- Java ([`javaRules.ts`](src/services/adapters/javaRules.ts)): SQL built from strings, command
  injection, path traversal, unsafe deserialization, XML external entities, weak hashes, insecure
  random tokens, a map lookup unboxed into an `int`, a value used before its null check, swallowed
  exceptions, loops past the end, `==` on strings, unclosed resources and a few more. With no match
  it gets three general reminders, which stopped the model inventing findings on correct files.
- Python ([`pythonRules.ts`](src/services/adapters/pythonRules.ts)) and JavaScript/TypeScript
  ([`scriptRules.ts`](src/services/adapters/scriptRules.ts)): what the linters cannot see, mostly
  logic bugs: division by a length that can be zero, ranges one past the end, files and connections
  never closed, ignored errors, unawaited promises, unchecked responses, `splice` in a loop, `sort()`
  changing an array in place. They get no general reminders: with them, correct files got invented findings.

On three sample files with 40 planted problems, the linters, the secret scan and the model with these
cards found 30 (18 before), and three correct files got no more findings than before. They help the
model; they do not make it complete.

**Categories.** The model files each finding as `security`, `bug`, `reliability` (fails or leaks at
run time: an unclosed file or connection, a swallowed exception, a missing timeout), `maintainability`
or `performance`.

**Why the 7B model.** `qwen2.5-coder:7b` is the default because it did best on Java among the three tried. `qwen2.5-coder:14b` found about the same issues but invented more and took over twice as long (10 GB of memory), and `llama3.2` was twice as fast but missed a third of the issues and added many false ones. Details are in [roadmap.md](roadmap.md).

The first review after a pause can take 15 s or more while Ollama loads the model.
`LLM_KEEP_ALIVE` keeps it loaded between reviews. Ollama normally serves one request
at a time, so a chat answer and a review share the queue.

Keep `LLM_NUM_CTX` equal to the chatbot's `REVIEW_NUM_CTX` (both 16384): Ask Lens uses the same
model, and Ollama reloads a model to change its context size. A review that had to wait for that
reload ran past its time limit and came back with no AI findings, which looked like the model
giving different answers to the same file.

## Why cards

Each finding that has one carries a `why` card: why the problem matters, how to fix it (worded for
the file's language), and where the advice comes from, with a link. The 40 cards are in
[`src/services/why/whyCards.ts`](src/services/why/whyCards.ts), written in our own words from the
OWASP cheat sheets, PEP 8 and the Python docs, MDN and the Google JavaScript Style Guide, the
TypeScript handbook and Oracle's Java docs.

```json
"why": {
  "id": "sql-injection",
  "title": "SQL built from input",
  "reason": "Text that reaches the query can change what it does: one quote in a name can read, change or delete other rows.",
  "fix": "Pass values as parameters: cursor.execute(\"... WHERE name = ?\", (name,)).",
  "source": "OWASP SQL Injection Prevention",
  "url": "https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html"
}
```

Linter and secret-scan findings get the card for their rule (`S608`, `eqeqeq`, …). AI findings get
one only when the topic of their message clearly fits; otherwise none, rather than a wrong one. To
add a card, add it to `WHY_CARDS` and point a rule or topic at it in
[`whyMatcher.ts`](src/services/why/whyMatcher.ts); the tests check that every rule points to a card.

## Configuration

Set in `.env` (see `.env.example`):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | listen port |
| `NODE_ENV` | `production` | set `development` locally; only `development` includes stack traces in errors |
| `CORS_ORIGIN` | empty | browser origins allowed to call the service (comma separated). Empty allows none, which is right when only another server calls it; `*` is refused in production |
| `RUFF_BIN` | `ruff` | path to the Ruff binary |
| `RUFF_TIMEOUT_MS` | `15000` | Ruff run limit |
| `PMD_ENABLED` | `true` | run PMD on Java files; `false` where Java isn't installed |
| `PMD_BIN` | `pmd` | path to the PMD launcher (`bin/pmd` in the PMD download) |
| `PMD_TIMEOUT_MS` | `30000` | PMD run limit (Java starts slowly) |
| `LLM_ENABLED` | `false` | turn the LLM analyzer on |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | where Ollama is running |
| `LLM_MODEL` | `qwen2.5-coder:7b` | model used for reviews |
| `LLM_TEMPERATURE`, `LLM_SEED` | `0`, `42` | keep the model's answers the same for the same file |
| `LLM_TIMEOUT_MS` | `90000` | LLM run limit (keep it under the chatbot's `REVIEW_TIMEOUT_SECONDS`, 120 s) |
| `LLM_NUM_CTX`, `LLM_KEEP_ALIVE` | `16384`, `30m` | context window sent with each request (keep it equal to the chatbot's `REVIEW_NUM_CTX`); how long Ollama keeps the model loaded |
| `LLM_MAX_CODE_CHARS`, `LLM_MAX_FINDINGS` | `12000`, `20` | larger files skip the LLM with a warning; most findings kept per review |
| `MAX_FILE_SIZE_MB` | `1` | largest accepted code size; the request body may be twice as large (JSON escaping), at least 1 MB |
| `RATE_LIMIT_WINDOW_MINUTES`, `RATE_LIMIT_MAX_REQUESTS` | `15`, `100` | each client address may start this many reviews per window; more get `429` |
| `SHUTDOWN_TIMEOUT_MS` | `100000` | how long running reviews may finish after SIGTERM or SIGINT (keep it above `LLM_TIMEOUT_MS`) |
| `READINESS_TIMEOUT_MS` | `3000` | time limit for each check behind `GET /ready` |
| `ALLOWED_EXTENSIONS` | `.py,.js,.java,.ts,.jsx,.tsx` | accepted file extensions |
| `LOG_LEVEL`, `LOG_TO_CONSOLE`, `LOG_TO_FILE`, `LOG_DIRECTORY` | `info`, `true`, `true`, `./logs` | logging |
| `LOG_FORMAT` | `json` in production, otherwise `pretty` | `json` prints one JSON object per line; `pretty` is for a terminal. Log files are always JSON |
| `METRICS_ENABLED` | `true` | serve `GET /metrics`; `false` removes the route |

## Project layout

```
src/
  config/        environment settings
  constants/     language and extension maps, HTTP status codes
  controllers/   request handling for /review
  middlewares/   error handler, CORS, rate limiting, request id, request validation, access log, metrics
  models/        Finding, ReviewRequest, ReviewResponse, Analyzer
  schemas/       what a request to /review must look like (zod)
  routes/        route wiring
  services/
    adapters/    one file per analyzer (ESLint, Ruff, PMD, secrets, LLM) and the LLM's rule cards
    why/         the "why" cards and which finding gets which
    reviewOrchestrator.service.ts
    findingsMerger.service.ts
    reviewSummary.service.ts
    metrics.service.ts   the counters and histograms behind GET /metrics
  utils/         logger, validator, response formatter
eval/            the evaluation: test sets, scoring and `npm run eval` (see eval/README.md)
planning-docs/   design notes for the models and dependencies
scripts/         docker-smoke-test.sh, which checks a built image
.github/workflows/  ci.yml (test, build, publish) and promote.yml (moves `stable` after an approval)
Dockerfile       the image (also docker-compose.yml to run it)
openapi.yaml     the API contract (OpenAPI 3.1)
roadmap.md       phases and current status
```

## Adding an analyzer

Implement the `Analyzer` interface (`name`, `supports`, `analyze`) in
`src/services/adapters/`, add its name to `FindingSource`, and register it in the
orchestrator. See `planning-docs/service-dependency-map.txt`.

## CI

GitHub Actions runs on pull requests and on `master`: install, typecheck, build
and test on Node 20 and 22, plus an informational `npm audit`. A second job builds the Docker
image and smoke-tests it (`scripts/docker-smoke-test.sh`). A third job publishes the image to
`ghcr.io` (see [Published image](#published-image)) after both have passed, only for pushes to
`master` and for version tags, never for a pull request. The build job also type-checks `eval/`
(`npm run typecheck:eval`), and its scoring tests run with the others.

## Evaluation

`eval/` measures how good the findings are on code the service was never tuned on, with two test
sets:
- **Set A:** 15 files written for this, with 23 planted problems and 6 clean files.
- **OWASP Benchmark (Java):** 2,740 servlets, downloaded on demand. Its GPL-2.0 files are never
  committed.

`npm run eval` sends the files to a running service and prints the scores. How to run it, and how
the scoring works, is in [eval/README.md](eval/README.md).

Results from 2026-12-06:
- **Fast run** (linters and the secret scan, no AI): commit `77b75c6`, 0 failed files.
- **AI run** (`qwen2.5-coder:7b`): commit `1ff9384`, 0 of 15 Set A files and 2 of 200 OWASP files
  failed (the AI timed out at 90 seconds), well under the 5% limit.

| Set A | Found (real problems found) | Right (findings that were real) | Wrong on clean files |
|---|---|---|---|
| Linters only | 9 of 23 (39%) | 9 of 9 (100%) | 0 |
| With the AI reviewer | 15 of 23 (65%) | 15 of 23 (65%) | 0 |

| OWASP Benchmark | Found (TPR) | False alarms (FPR) | Score (TPR - FPR) |
|---|---|---|---|
| Linters only, same 200-file sample | 0% | 0% | 0% |
| With the AI reviewer, 200-file sample | 56% | 35% | 20% |
| Linters only, all 2,740 files (for context) | 0% | 0% | 0% |

Without the AI, no OWASP file got a security finding. PMD's 2,272 warnings there were all about
unclosed resources or unused variables. That makes 0% the baseline on any sample, and the AI run
is measured against it. By language, the linters found 5 of 7 planted Python problems, 3 of 8 Java
and 1 of 8 TypeScript.

With the AI reviewer:
- **Set A:** it found 6 problems the linters missed, and nothing on the clean files. With it, 6 of
  7 Python problems were found, 6 of 8 Java and 3 of 8 TypeScript. It missed all three bugs in
  `shiftPlanner.ts` and the weak token and `localStorage` token in `sessionStore.ts`.
- **Strict scoring:** the numbers follow the rules fixed before the run, where a finding must
  match the problem's kind. Three real problems were found but labelled with another kind: the
  `splice` bug as "reliability", and two null problems in `ShippingQuote.java` as "security". Each
  counts as a miss and as a wrong finding. Counting them would give about 18 of 23 found.
- **OWASP:** it did best on weak crypto and weak hashing (67% each) and LDAP injection (39%). It
  flagged every SQL and command injection file, real or safe, so those score 0%. It never flagged
  weak randomness or XPath injection.

## Limitations

The linters are exact; the AI reviewer is a second opinion. The main limits:

- **Linters only know their rules.** ESLint, Ruff and PMD report what their rules cover, reliably, and nothing else. The secret scan can flag an example string that looks like a real key.
- **The AI reviewer is a small model.** `qwen2.5-coder:7b` finds part of the logic bugs, and occasionally reports a problem that isn't there or puts it on a nearby line. It rates most of what it finds "high". Its findings carry `source: "llm"`, so callers can mark them as needing a check.
- **One file at a time.** A review sees only the submitted file: not its imports, the rest of the project or how it runs.
- **Languages:** Java needs PMD (and Java). C, C++ and C# are not reviewed.
- **Speed:** Ollama serves one request at a time. A review with the AI reviewer takes roughly 10 to 40 seconds, longer right after the model loads.

Measured details and smaller gaps are in [roadmap.md](roadmap.md) under "Known gaps".

## Status

ESLint, Ruff, PMD, the secret scan and the optional LLM analyzer are working, with a test suite and CI.
Rate limiting, CORS, graceful shutdown and a readiness check are in place. Logs are JSON lines with a request id, and `GET /metrics` serves Prometheus metrics. The API contract is in [`openapi.yaml`](openapi.yaml). A Docker image and a compose file are included; CI publishes the image for amd64 and arm64, and an approved promotion moves it to `stable`, which Lens servers follow. Still to do: complexity findings, and a decision on C, C++ and C#. See [roadmap.md](roadmap.md).
