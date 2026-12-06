// The Markdown summary printed after a run, ready to paste into the README.
import { ReadyInfo } from './client';
import { OwaspScore } from './owasp/score';
import { Counts, SetAScore } from './setA/score';

export interface RunMeta {
    date: string;
    label: string;
    url: string;
    commit: string | null;
    ready: ReadyInfo;
    sample: number | 'all';
    seed: number;
    /** Failures per test set, each judged on its own. */
    sets: { name: string; errors: number; total: number }[];
}

export const MAX_ERROR_RATE = 0.05;

export function errorRateTooHigh(errors: number, total: number): boolean {
    return total > 0 && errors / total > MAX_ERROR_RATE;
}

const pct = (value: number): string => `${Math.round(value * 100)}%`;
const share = (top: number, bottom: number): string => `${top} of ${bottom} (${bottom === 0 ? '-' : pct(top / bottom)})`;
const setARow = (name: string, c: Counts): string => `| ${name} | ${share(c.found, c.expected)} | ${share(c.right, c.scoredFindings)} |`;

function setATable(s: SetAScore): string[] {
    return [
        '### Set A (held-out files)',
        '',
        '| | Found (real problems found) | Right (findings that were real) |',
        '|---|---|---|',
        setARow('Overall', s.overall),
        ...Object.entries(s.byLanguage).map(([language, c]) => setARow(language, c)),
        ...Object.entries(s.bySource).map(([source, c]) => setARow(`source: ${source}`, c)),
        '',
        `Wrong findings on clean files: ${s.wrongOnClean}. Style notes (not scored): ${s.styleNotes.length}. Duplicates: ${s.overall.duplicates}.`,
        ''
    ];
}

function owaspTable(title: string, s: OwaspScore): string[] {
    return [
        `### ${title}`,
        '',
        '| Category | Found (TPR) | False alarms (FPR) | Score (TPR - FPR) |',
        '|---|---|---|---|',
        ...s.categories.map((c) => `| ${c.category} | ${pct(c.tpr)} | ${pct(c.fpr)} | ${pct(c.score)} |`),
        `| **Overall** | ${pct(s.overall.tpr)} | ${pct(s.overall.fpr)} | **${pct(s.overall.score)}** |`,
        ''
    ];
}

export function renderMarkdown(meta: RunMeta, setA?: SetAScore, owasp?: { all: OwaspScore; bySource: Record<string, OwaspScore> }): string {
    const model = meta.ready.llmEnabled ? `LLM on (${meta.ready.llmModel ?? 'model unknown'})` : 'LLM off';
    const lines = [
        `## Evaluation run "${meta.label}", ${meta.date}`,
        '',
        `Commit ${meta.commit ?? 'unknown'}, ${model}, ${meta.sample === 'all' ? 'all' : meta.sample} OWASP files (seed ${meta.seed}). ` +
            meta.sets.map((s) => `${s.name}: ${s.errors} of ${s.total} files failed and are left out.`).join(' '),
        ''
    ];
    for (const s of meta.sets.filter((set) => errorRateTooHigh(set.errors, set.total))) {
        lines.push(`**Not trustworthy (${s.name}):** more than ${pct(MAX_ERROR_RATE)} of its files failed. Check the service and run again.`, '');
    }
    if (setA) lines.push(...setATable(setA));
    if (owasp) {
        lines.push(...owaspTable('OWASP Benchmark (Java)', owasp.all));
        for (const [source, score] of Object.entries(owasp.bySource)) lines.push(...owaspTable(`OWASP, source: ${source} only`, score));
    }
    return lines.join('\n');
}
