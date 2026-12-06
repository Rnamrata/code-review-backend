import { describe, expect, it } from 'vitest';
import { RunMeta, errorRateTooHigh, renderMarkdown } from './report';
import { SetAScore } from './setA/score';
import { OwaspScore } from './owasp/score';

const meta = (extra: Partial<RunMeta> = {}): RunMeta => ({
    date: '2026-12-06', label: 'llm', url: 'http://localhost:4000', commit: 'abc1234',
    ready: { llmEnabled: true, llmModel: 'qwen2.5-coder:7b', raw: {} }, sample: 200, seed: 1,
    sets: [{ name: 'Set A', errors: 0, total: 15 }, { name: 'OWASP', errors: 0, total: 200 }], ...extra
});
const counts = { expected: 10, found: 7, scoredFindings: 9, right: 7, duplicates: 1 };
const setA: SetAScore = {
    overall: counts, byLanguage: { python: counts }, bySource: { llm: counts }, wrongOnClean: 2,
    matches: [], unmatched: [], styleNotes: [], recall: 0.7, precision: 7 / 9
};
const owasp: OwaspScore = {
    categories: [{ category: 'sqli', tp: 8, fn: 2, fp: 3, tn: 7, tpr: 0.8, fpr: 0.3, score: 0.5 }],
    overall: { tpr: 0.8, fpr: 0.3, score: 0.5 }, flaggedBy: {}
};

describe('errorRateTooHigh', () => {
    it('accepts 5%', () => expect(errorRateTooHigh(5, 100)).toBe(false));
    it('refuses more than 5%', () => expect(errorRateTooHigh(6, 100)).toBe(true));
});

describe('renderMarkdown', () => {
    const md = renderMarkdown(meta(), setA, { all: owasp, bySource: { llm: owasp } });
    it('shows Set A found, right and wrong on clean', () => {
        expect(md).toMatch(/\| Overall \| 7 of 10 \(70%\) \| 7 of 9 \(78%\) \|/);
        expect(md).toMatch(/Wrong findings on clean files: 2/);
    });
    it('shows one OWASP row per category and an overall row, in whole percents', () => {
        expect(md).toMatch(/\| sqli \| 80% \| 30% \| 50% \|/);
        expect(md).toMatch(/\| \*\*Overall\*\* \| 80% \| 30% \| \*\*50%\*\* \|/);
    });
    it('names the model and the sample size', () => {
        expect(md).toContain('qwen2.5-coder:7b');
        expect(md).toMatch(/200 OWASP files/);
    });
    it('warns when too many files failed', () =>
        expect(renderMarkdown(meta({ sets: [{ name: 'OWASP', errors: 11, total: 200 }] }), setA)).toContain('**Not trustworthy (OWASP):**'));
    it('warns about one set even when the run as a whole is under 5%', () => {
        const md = renderMarkdown(meta({ sets: [{ name: 'Set A', errors: 2, total: 15 }, { name: 'OWASP', errors: 0, total: 200 }] }), setA);
        expect(md).toContain('**Not trustworthy (Set A):**');
        expect(md).not.toContain('Not trustworthy (OWASP)');
    });
    it('does not warn when few files failed', () => expect(md).not.toContain('Not trustworthy'));
});
