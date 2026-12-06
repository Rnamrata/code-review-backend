// npm run eval -- [--url http://localhost:4000] [--set a|owasp|all] [--owasp-sample 200|all] [--seed 1] [--label name]
// Sends the test sets to a running review service and prints the scores. See eval/README.md.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { checkReady, reviewFile } from './client';
import { loadOwasp, stripCategory } from './owasp/data';
import { sampleCases } from './owasp/sample';
import { OwaspScore, scoreOwasp } from './owasp/score';
import { RunMeta, renderMarkdown } from './report';
import { Expected, SetAFile, scoreSetA } from './setA/score';
import { EvalFile, FileResult } from './types';

const SET_A_DIR = path.join(__dirname, 'setA');
const RESULTS_DIR = path.join(__dirname, 'results');
const OWASP_SOURCES = ['pmd', 'secrets', 'llm'];

function parseOptions() {
    const { values } = parseArgs({
        options: {
            url: { type: 'string', default: 'http://localhost:4000' },
            set: { type: 'string', default: 'a' },
            'owasp-sample': { type: 'string', default: '200' },
            seed: { type: 'string', default: '1' },
            label: { type: 'string' }
        }
    });
    const set = values.set;
    if (set !== 'a' && set !== 'owasp' && set !== 'all') throw new Error(`--set must be a, owasp or all (got "${set}")`);
    const rawSample = values['owasp-sample'];
    const sample: number | 'all' = rawSample === 'all' ? 'all' : Number(rawSample);
    if (sample !== 'all' && (!Number.isInteger(sample) || sample <= 0)) throw new Error(`--owasp-sample must be a positive whole number or all (got "${rawSample}")`);
    const seed = Number(values.seed);
    if (!Number.isInteger(seed)) throw new Error(`--seed must be a whole number (got "${values.seed}")`);
    return { url: values.url.replace(/\/+$/, ''), set, sample, seed, label: values.label };
}

function gitCommit(): string | null {
    try {
        return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        return null;
    }
}

async function sendAll(url: string, files: EvalFile[], name: string): Promise<FileResult[]> {
    const results: FileResult[] = [];
    const started = Date.now();
    for (const file of files) {
        results.push(await reviewFile(url, file));
        if (results.length % 10 === 0 || results.length === files.length) {
            const errors = results.filter((r) => !r.ok).length;
            const minutes = ((Date.now() - started) / 60000).toFixed(1);
            console.error(`${name}: ${results.length}/${files.length} done, ${errors} errors, ${minutes} min`);
        }
    }
    return results;
}

async function main(): Promise<void> {
    const options = parseOptions();
    const wantsOwasp = options.set === 'owasp' || options.set === 'all';
    // Load the OWASP data first, so a missing download stops the run before anything is sent.
    const owasp = wantsOwasp ? loadOwasp() : undefined;
    const ready = await checkReady(options.url);
    const label = options.label ?? (ready.llmEnabled ? 'llm' : 'fast');
    console.error(`Review service ready at ${options.url}: ${ready.llmEnabled ? `LLM on (${ready.llmModel ?? 'model unknown'})` : 'LLM off'}`);

    const output: Record<string, unknown> = {};
    const sets: RunMeta['sets'] = [];
    const tally = (name: string, results: FileResult[]) => sets.push({ name, errors: results.filter((r) => !r.ok).length, total: results.length });
    let setAScore;
    let owaspScores;

    if (options.set === 'a' || options.set === 'all') {
        const key = JSON.parse(readFileSync(path.join(SET_A_DIR, 'expected.json'), 'utf8')) as { files: SetAFile[]; expected: Expected[] };
        const files: EvalFile[] = key.files.map((f) => ({
            id: f.file,
            filename: f.file,
            language: f.language,
            code: readFileSync(path.join(SET_A_DIR, 'files', f.file), 'utf8')
        }));
        const results = await sendAll(options.url, files, 'Set A');
        setAScore = scoreSetA(key.files, key.expected, results);
        tally('Set A', results);
        output.setA = { results, score: setAScore };
    }

    if (owasp) {
        const cases = sampleCases(owasp.cases, options.sample, options.seed);
        const files: EvalFile[] = cases.map((c) => ({ id: c.name, filename: `${c.name}.java`, language: 'java', code: stripCategory(owasp.codeFor(c.name)) }));
        const results = await sendAll(options.url, files, 'OWASP');
        // Per-source tables only for analyzers that answered at all (no "llm" table when the LLM is off).
        const answered = OWASP_SOURCES.filter((source) => results.some((r) => r.ok && r.findings.some((f) => f.source === source)));
        const bySource: Record<string, OwaspScore> = Object.fromEntries(
            answered.map((source) => [source, scoreOwasp(cases, results, (f) => f.source === source)])
        );
        // With the LLM on, the linters' findings on the same files are the fair baseline for the LLM run
        // (the service merges findings and the linter's wins, so this equals a run with the LLM off).
        if (ready.llmEnabled) bySource['all but llm'] = scoreOwasp(cases, results, (f) => f.source !== 'llm');
        owaspScores = { all: scoreOwasp(cases, results), bySource };
        tally('OWASP', results);
        output.owasp = { cases: cases.map((c) => c.name), results, score: owaspScores };
    }

    const date = new Date().toISOString().slice(0, 10);
    const meta: RunMeta = {
        date,
        label,
        url: options.url,
        commit: gitCommit(),
        ready,
        sample: options.sample,
        seed: options.seed,
        sets
    };
    mkdirSync(RESULTS_DIR, { recursive: true });
    const resultsFile = path.join(RESULTS_DIR, `${date}-${label}.json`);
    writeFileSync(resultsFile, JSON.stringify({ meta, ...output }, null, 2) + '\n');

    console.log(renderMarkdown(meta, setAScore, owaspScores));
    console.error(`Results written to ${path.relative(process.cwd(), resultsFile)}`);
}

main().catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
});
