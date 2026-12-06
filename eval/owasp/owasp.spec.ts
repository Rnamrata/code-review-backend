import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileResult, Finding } from '../types';
import { CATEGORIES, EXPECTED_FILE, OWASP_COMMIT, OwaspCase, loadOwasp, parseExpected, stripCategory } from './data';
import { sampleCases } from './sample';
import { flags, scoreOwasp } from './score';

describe('parseExpected', () => {
    it('reads one case per line and skips the header', () => {
        const csv = '# test name, category, real vulnerability, cwe, Benchmark version: 1.2, 2016-06-1\nBenchmarkTest00001,pathtraver,true,22\n\n';
        expect(parseExpected(csv)).toEqual([{ name: 'BenchmarkTest00001', category: 'pathtraver', real: true, cwe: 22 }]);
    });
});

describe('stripCategory', () => {
    it('removes the category from the servlet URL', () =>
        expect(stripCategory('@WebServlet(value = "/sqli-03/BenchmarkTest01234")')).toBe('@WebServlet(value = "/test/BenchmarkTest01234")'));
    it('removes it from the dispatcher path', () =>
        expect(stripCategory('request.getRequestDispatcher("/xss-00/BenchmarkTest00002.html");')).toBe('request.getRequestDispatcher("/test/BenchmarkTest00002.html");'));
    it('removes the category label from the printed error message', () =>
        expect(stripCategory('System.out.println("Problem executing cmdi - TestCase");')).toBe('System.out.println("Problem executing test - TestCase");'));
    it('removes the hash and crypto labels from printed error messages', () => {
        expect(stripCategory('System.out.println("Problem executing hash - TestCase");')).toBe('System.out.println("Problem executing test - TestCase");');
        expect(stripCategory('"Problem executing crypto - TestCase"')).toBe('"Problem executing test - TestCase"');
    });
    it('leaves the category word alone elsewhere', () => expect(stripCategory('String sqliHelper = "x";')).toBe('String sqliHelper = "x";'));
    it('keeps the number of lines', () => {
        const code = 'a\n@WebServlet(value = "/cmdi-01/BenchmarkTest00003")\nb\n';
        expect(stripCategory(code).split('\n')).toHaveLength(code.split('\n').length);
    });
});

describe('loadOwasp', () => {
    const header = '# test name, category, real vulnerability, cwe\nBenchmarkTest00001,pathtraver,true,22\n';
    it('tells the user to download the data when it is missing', () => {
        const empty = mkdtempSync(path.join(tmpdir(), 'owasp-'));
        expect(() => loadOwasp(empty)).toThrow(/npm run eval:fetch-owasp/);
    });
    it('refuses a download from another commit', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'owasp-'));
        writeFileSync(path.join(dir, EXPECTED_FILE), header);
        mkdirSync(path.join(dir, 'testcode'));
        writeFileSync(path.join(dir, 'testcode', 'BenchmarkTest00001.java'), 'class A {}');
        writeFileSync(path.join(dir, 'COMMIT'), 'abc\n');
        expect(() => loadOwasp(dir)).toThrow(/npm run eval:fetch-owasp/);
    });
    it('refuses a download with test files missing', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'owasp-'));
        writeFileSync(path.join(dir, EXPECTED_FILE), header);
        writeFileSync(path.join(dir, 'COMMIT'), `${OWASP_COMMIT}\n`);
        expect(() => loadOwasp(dir)).toThrow(/npm run eval:fetch-owasp/);
    });
    it('loads a complete download', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'owasp-'));
        writeFileSync(path.join(dir, EXPECTED_FILE), header);
        mkdirSync(path.join(dir, 'testcode'));
        writeFileSync(path.join(dir, 'testcode', 'BenchmarkTest00001.java'), 'class A {}');
        writeFileSync(path.join(dir, 'COMMIT'), `${OWASP_COMMIT}\n`);
        expect(loadOwasp(dir).cases).toHaveLength(1);
    });
});

const allCases = (): OwaspCase[] =>
    CATEGORIES.flatMap((category, c) =>
        [true, false].flatMap((real) =>
            Array.from({ length: 20 }, (_, i) => ({ name: `T${c}-${real ? 'r' : 's'}-${i}`, category, real, cwe: 1 }))
        )
    );

describe('sampleCases', () => {
    it('returns the requested size', () => expect(sampleCases(allCases(), 200, 1)).toHaveLength(200));
    it('takes at least 9 from every category and answer', () => {
        const picked = sampleCases(allCases(), 200, 1);
        for (const category of CATEGORIES) {
            for (const real of [true, false]) {
                expect(picked.filter((c) => c.category === category && c.real === real).length).toBeGreaterThanOrEqual(9);
            }
        }
    });
    it('picks the same files for the same seed', () =>
        expect(sampleCases(allCases(), 200, 1).map((c) => c.name)).toEqual(sampleCases(allCases(), 200, 1).map((c) => c.name)));
    it('picks different files for another seed', () =>
        expect(sampleCases(allCases(), 200, 2).map((c) => c.name)).not.toEqual(sampleCases(allCases(), 200, 1).map((c) => c.name)));
    it('returns everything for all', () => expect(sampleCases(allCases(), 'all', 1)).toHaveLength(440));
});

const finding = (extra: Partial<Finding>): Finding => ({ file: 'X.java', line: 50, message: 'something', severity: 'high', ...extra });

describe('flags', () => {
    const sqlCard = finding({ category: 'security', why: { id: 'sql-injection' } as Finding['why'] });
    it('flags a security finding with the category card', () => expect(flags(sqlCard, 'sqli')).toBe(true));
    it('does not flag it for another category', () => expect(flags(sqlCard, 'pathtraver')).toBe(false));
    it('flags on keywords when the category has no card', () =>
        expect(flags(finding({ category: 'security', message: 'LDAP filter built from input' }), 'ldapi')).toBe(true));
    it('does not flag a finding that is not about security', () =>
        expect(flags(finding({ category: 'bug', message: 'SQL query result never closed' }), 'sqli')).toBe(false));
    it('flags a secret-scan finding on keywords', () =>
        expect(flags(finding({ source: 'secrets', message: 'hard-coded encryption key for a DES cipher' }), 'crypto')).toBe(true));
});

describe('scoreOwasp', () => {
    const cases: OwaspCase[] = [
        { name: 'A', category: 'sqli', real: true, cwe: 89 },
        { name: 'B', category: 'sqli', real: true, cwe: 89 },
        { name: 'C', category: 'sqli', real: false, cwe: 89 },
        { name: 'D', category: 'sqli', real: false, cwe: 89 },
        { name: 'E', category: 'xss', real: true, cwe: 79 }
    ];
    const hit = finding({ category: 'security', message: 'SQL built from input', source: 'llm' });
    const results: FileResult[] = [
        { id: 'A', ok: true, findings: [hit] },
        { id: 'B', ok: true, findings: [] },
        { id: 'C', ok: true, findings: [hit] },
        { id: 'D', ok: true, findings: [] },
        { id: 'E', ok: false, error: 'timeout' }
    ];

    it('computes TPR, FPR and their difference per category', () => {
        const sqli = scoreOwasp(cases, results).categories.find((c) => c.category === 'sqli');
        expect(sqli).toMatchObject({ tp: 1, fn: 1, fp: 1, tn: 1, tpr: 0.5, fpr: 0.5, score: 0 });
    });
    it('leaves out failed files and averages only categories that have cases', () => {
        const s = scoreOwasp(cases, results);
        expect(s.categories.map((c) => c.category)).toEqual(['sqli']);
        expect(s.overall).toEqual({ tpr: 0.5, fpr: 0.5, score: 0 });
    });
    it('keeps the finding that flagged each file', () => expect(scoreOwasp(cases, results).flaggedBy.A).toEqual(hit));
    it('scores one source on its own', () => {
        const s = scoreOwasp(cases, results, (f) => f.source === 'pmd');
        expect(s.categories[0]).toMatchObject({ tp: 0, fp: 0 });
    });
    it('scores every source but the LLM together', () => {
        const linterHit = finding({ category: 'security', message: 'SQL built from input', source: 'pmd' });
        const mixed: FileResult[] = [
            { id: 'A', ok: true, findings: [hit, linterHit] },
            { id: 'B', ok: true, findings: [hit] },
            { id: 'C', ok: true, findings: [] },
            { id: 'D', ok: true, findings: [] }
        ];
        expect(scoreOwasp(cases, mixed, (f) => f.source !== 'llm').categories[0]).toMatchObject({ tp: 1, fn: 1, fp: 0, tn: 2 });
    });
});
