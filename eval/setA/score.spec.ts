import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILE_EXTENSION_MAP } from '../../src/constants/fileTypes';
import { CARDS_BY_ID } from '../../src/services/why/whyCards';
import { Finding, FileResult, SCORED_CATEGORIES } from '../types';
import { Expected, SetAFile, matchesExpected, scoreSetA } from './score';

const f = (extra: Partial<Finding>): Finding => ({ file: 'a.py', line: 10, message: 'm', severity: 'high', category: 'security', ...extra });
const e = (extra: Partial<Expected>): Expected => ({ file: 'a.py', line: 10, category: 'security', cards: ['sql-injection'], note: 'n', ...extra });
const ok = (id: string, findings: Finding[]): FileResult => ({ id, ok: true, findings });
const files: SetAFile[] = [
    { file: 'a.py', language: 'python', clean: false },
    { file: 'b.ts', language: 'typescript', clean: false },
    { file: 'clean.java', language: 'java', clean: true }
];

describe('matchesExpected', () => {
    it('matches the same file within 2 lines when the card is listed', () =>
        expect(matchesExpected(f({ line: 12, category: 'bug', why: { id: 'sql-injection' } as Finding['why'] }), e({}))).toBe(true));
    it('does not match 3 lines away', () => expect(matchesExpected(f({ line: 13 }), e({}))).toBe(false));
    it('matches on category when there is no card', () => expect(matchesExpected(f({ why: undefined }), e({}))).toBe(true));
    it('does not match another file', () => expect(matchesExpected(f({ file: 'b.ts' }), e({}))).toBe(false));
    it('does not match a different category with a card not in the list', () =>
        expect(matchesExpected(f({ category: 'bug', why: { id: 'off-by-one' } as Finding['why'] }), e({}))).toBe(false));
});

describe('scoreSetA', () => {
    it('counts a second finding on the same problem as a duplicate, not as wrong', () => {
        const s = scoreSetA(files, [e({})], [ok('a.py', [f({}), f({ line: 11 })])]);
        expect(s.overall).toMatchObject({ expected: 1, found: 1, right: 1, duplicates: 1, scoredFindings: 1 });
        expect(s.unmatched).toEqual([]);
        expect(s.precision).toBe(1);
    });

    it('matches one finding to only one of two nearby problems', () => {
        const s = scoreSetA(files, [e({ line: 10 }), e({ line: 11 })], [ok('a.py', [f({ line: 10 })])]);
        expect(s.overall.found).toBe(1);
        expect(s.recall).toBe(0.5);
    });

    it('lists maintainability findings as style notes without changing precision', () => {
        const s = scoreSetA(files, [e({})], [ok('a.py', [f({}), f({ line: 40, category: 'maintainability' })])]);
        expect(s.styleNotes).toHaveLength(1);
        expect(s.precision).toBe(1);
    });

    it('treats a finding with no category, source or why as a style note', () => {
        const bare: Finding = { file: 'a.py', line: 3, message: 'x', severity: 'info' };
        const s = scoreSetA(files, [], [ok('a.py', [bare])]);
        expect(s.styleNotes).toEqual([bare]);
        expect(s.overall.scoredFindings).toBe(0);
    });

    it('counts a scored finding on a clean file as wrong on clean', () => {
        const wrong = f({ file: 'clean.java', line: 5 });
        const s = scoreSetA(files, [], [ok('clean.java', [wrong])]);
        expect(s.wrongOnClean).toBe(1);
        expect(s.unmatched).toEqual([wrong]);
    });

    it('leaves out a file whose review failed, along with its expected problems', () => {
        const s = scoreSetA(files, [e({}), e({ file: 'b.ts', line: 4 })], [
            { id: 'a.py', ok: false, error: 'timeout' },
            ok('b.ts', [f({ file: 'b.ts', line: 4 })])
        ]);
        expect(s.overall.expected).toBe(1);
        expect(s.overall.found).toBe(1);
    });

    it('splits counts by source and by language', () => {
        const s = scoreSetA(files, [e({}), e({ file: 'b.ts', line: 4, category: 'bug', cards: [] })], [
            ok('a.py', [f({ source: 'llm' })]),
            ok('b.ts', [f({ file: 'b.ts', line: 4, category: 'bug', source: 'eslint' })])
        ]);
        expect(s.bySource.llm).toMatchObject({ found: 1, scoredFindings: 1 });
        expect(s.bySource.eslint).toMatchObject({ found: 1, scoredFindings: 1 });
        expect(s.byLanguage.python).toMatchObject({ expected: 1, found: 1 });
        expect(s.byLanguage.typescript).toMatchObject({ expected: 1, found: 1 });
    });

    it('reports precision 0, not NaN, when there are no scored findings', () => {
        const s = scoreSetA(files, [e({})], [ok('a.py', [])]);
        expect(s.precision).toBe(0);
        expect(s.recall).toBe(0);
    });
});

describe('the real Set A answer key', () => {
    const dir = path.join(__dirname);
    const key = JSON.parse(readFileSync(path.join(dir, 'expected.json'), 'utf8')) as { files: SetAFile[]; expected: Expected[] };
    const names = new Set(key.files.map((file) => file.file));

    it('lists files that exist and that the service accepts', () => {
        for (const file of key.files) {
            expect(existsSync(path.join(dir, 'files', file.file)), file.file).toBe(true);
            expect(FILE_EXTENSION_MAP[path.extname(file.file)], file.file).toBe(file.language);
        }
    });

    it('points every expected problem at a listed file and a real line', () => {
        for (const e of key.expected) {
            expect(names.has(e.file), e.file).toBe(true);
            const lines = readFileSync(path.join(dir, 'files', e.file), 'utf8').split('\n').length;
            expect(e.line, `${e.file}:${e.line}`).toBeGreaterThanOrEqual(1);
            expect(e.line, `${e.file}:${e.line}`).toBeLessThanOrEqual(lines);
        }
    });

    it('uses only scored categories and existing why-card ids', () => {
        for (const e of key.expected) {
            expect(SCORED_CATEGORIES, e.note).toContain(e.category);
            for (const card of e.cards) expect(CARDS_BY_ID.has(card), card).toBe(true);
        }
    });

    it('expects nothing in the clean files', () => {
        const clean = new Set(key.files.filter((file) => file.clean).map((file) => file.file));
        expect(key.expected.filter((e) => clean.has(e.file))).toEqual([]);
    });
});
