# Evaluation

How good are the review service's findings on code it was never tuned on? This folder holds two
test sets and a script that sends them to a running service and scores the answers. The design
is in [docs/superpowers/specs/2026-12-06-ai-evaluation-design.md](../docs/superpowers/specs/2026-12-06-ai-evaluation-design.md).

- **Set A** (`setA/`): 15 small files written for this evaluation: 5 Python, 5 TypeScript, 5 Java.
  - 9 files have 23 planted problems, both security problems and bugs.
  - 6 files are clean.
  - The answer key is `setA/expected.json`.
- **OWASP Benchmark** (Java): 2,740 servlets. Each is either a real vulnerability or a look-alike
  that is safe. It is downloaded on demand at a pinned commit.

## Two rules

1. **No tuning to the test sets.** Once the Set A answer key is committed, no prompt, rule card or
   analyzer setting may change because of a Set A or OWASP result. If a result suggests a change,
   check the change on other code, and don't use these sets as proof of the fix. A test set
   that the service was tuned on measures nothing.
2. **No OWASP files in git.** OWASP Benchmark is GPL-2.0. `npm run eval:fetch-owasp` puts it in
   `eval/owasp/data/`, which is git-ignored. Never commit that folder or copy files out of it.

## Running it

Start the service yourself; the script doesn't start it. Raise the rate limit, which is 100
reviews in 15 minutes by default.

**Fast run** (the linters and the secret scan, without the AI). It reviews Set A and all 2,740
OWASP files in about 35 minutes. PMD starts Java afresh for each file, so it does about 80 files a
minute. Run only one evaluation at a time: two runs share the service and write the same results
file. Start the service, then run the evaluation from a second terminal:

```bash
LLM_ENABLED=false RATE_LIMIT_MAX_REQUESTS=100000 npm run dev
```

```bash
npm run eval:fetch-owasp
```

```bash
npm run eval -- --set all --owasp-sample all --label fast
```

**Full run** (with the AI reviewer). It reviews Set A and an even sample of 200 OWASP files. It
took about an hour on a MacBook with `qwen2.5-coder:7b`, and Ollama is busy for that time.

```bash
LLM_ENABLED=true RATE_LIMIT_MAX_REQUESTS=100000 npm run dev
```

```bash
npm run eval -- --set all --label llm
```

**With Docker:** use this repo's own `docker-compose.yml`, which publishes port 4000. Lens's
compose file doesn't publish the review service's port.

```bash
REVIEW_LLM_ENABLED=true REVIEW_RATE_LIMIT_MAX_REQUESTS=100000 docker compose up --build
```

| Flag | Default | Meaning |
|---|---|---|
| `--url` | `http://localhost:4000` | The running review service |
| `--set` | `a` | `a`, `owasp` or `all` |
| `--owasp-sample` | `200` | How many OWASP files, or `all` |
| `--seed` | `1` | Picks the sample; the same seed gives the same files |
| `--label` | `fast` or `llm` | Names the results file |

The script checks `GET /ready` first. It notes whether the AI is on and which model it uses.
Then it sends the files one at a time and prints its progress.

At the end it writes `eval/results/<date>-<label>.json`. That file holds every finding, every
match, the findings that matched nothing, and the scores. It also prints a Markdown summary,
ready to paste into the main README. Results files stay on your machine (`eval/results/` is
git-ignored); the README tables are the record.

## How it scores

**Failures.** A review that fails is retried once, and if it fails again it is left out. An
answer that carries any warning also counts as a failure. The service warns only when an analyzer
timed out, crashed or could not run (for example Ollama unreachable, or PMD missing). Such an
answer lacks that analyzer's findings, and scoring it would count "did not run" as "found
nothing". The summary says a set is not trustworthy if more than 5% of its files failed; each set
is judged on its own.

**Set A.** A finding matches a planted problem when all three hold:
- it is in the same file;
- it is within 2 lines;
- it has one of the problem's why-cards, or the problem's category.

From the matches the script reports:
- **Found:** the share of planted problems that were found.
- **Right:** the share of findings that were real problems. A second finding on a problem
  already found counts as a duplicate, not as wrong.
- **Wrong findings on clean files:** a count, shown separately.

Only security, bug and reliability findings, and the secret scan, are scored. Style notes and
info-level asides are counted but not scored.

**OWASP.** A file is flagged when a security finding of its category comes back: a matching
why-card, or a keyword in the message (see `RULES` in `owasp/score.ts`).
- **TPR:** the share of real vulnerabilities that were flagged.
- **FPR:** the share of safe files that were flagged.
- **Score = TPR − FPR**, from −100% to +100%. 0 is no better than guessing. This is the score
  OWASP's own scorecards use. The overall score is the average of the 11 categories.

Before a file is sent, the script removes two labels that give away its category:
- the category in its URL, such as `/sqli-03/`;
- the category in "Problem executing cmdi / hash / crypto" messages.

Line numbers don't change.

**Per source.** The service merges findings that hit the same problem, and the linter's finding
wins. So `source: llm` scores show what the AI adds beyond the linters, not how well the AI does
on its own. With the AI on, the summary also scores **all but llm** on the same files: what the
linters and the secret scan alone found. Compare the AI run with that row, not with the fast
run on all 2,740 files.

## Known limits

- The fast analyzers have almost no Java injection rules: PMD's security rules here are only
  `HardCodedCryptoKey` and `InsecureCryptoIv`. Without the AI, the OWASP score is near 0 in most
  categories. That is the baseline the AI is measured against.
- 200 files means about 18 per category. A category score can move by about ±10 points by
  chance alone. The overall score is steadier.
- Keyword matching can count a loosely worded finding as the right kind. The results file keeps
  the finding that flagged each OWASP file, so this can be checked.
- The XSS servlets turn off the browser's XSS filter (`X-XSS-Protection: 0`). That is real code
  OWASP put there on purpose, so it stays. It may lead a reviewer to flag XSS on safe files too,
  which raises their false-positive rate.
- Set A was written by the same team that tunes the service. It is held out, not independent.
