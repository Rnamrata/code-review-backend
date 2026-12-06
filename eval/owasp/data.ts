// OWASP Benchmark (Java) data: the answer key and the test files, downloaded by fetch.ts.
// The files are GPL-2.0, so they live only in the git-ignored data/ folder.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const OWASP_COMMIT = 'cf1a3e951c25e07dee587d5d6f5474f22f81928c';
export const OWASP_DATA_DIR = path.join(__dirname, 'data');
export const EXPECTED_FILE = 'expectedresults-1.2.csv';

export const CATEGORIES = ['cmdi', 'crypto', 'hash', 'ldapi', 'pathtraver', 'securecookie', 'sqli', 'trustbound', 'weakrand', 'xpathi', 'xss'] as const;
export type OwaspCategory = (typeof CATEGORIES)[number];

export interface OwaspCase {
    name: string;
    category: OwaspCategory;
    real: boolean;
    cwe: number;
}

const isCategory = (value: string): value is OwaspCategory => (CATEGORIES as readonly string[]).includes(value);

export function parseExpected(csv: string): OwaspCase[] {
    return csv
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'))
        .map((line) => {
            const [name, category, real, cwe] = line.split(',').map((part) => part.trim());
            if (!isCategory(category)) throw new Error(`Unknown OWASP category "${category}" in line: ${line}`);
            return { name, category, real: real === 'true', cwe: Number(cwe) };
        });
}

// Each servlet's URL names its category ("/sqli-03/BenchmarkTest01234"), and the cmdi, hash and crypto
// servlets print "Problem executing <category> - ...": labels that would hand the reviewer the category.
// Only those patterns are replaced, so line numbers stay the same. Real code (such as the
// X-XSS-Protection header the XSS servlets set) is left alone: every tool scored on OWASP sees it.
const CATEGORY_IN_URL = new RegExp(`/(?:${CATEGORIES.join('|')})-\\d{2}/`, 'g');
const CATEGORY_IN_MESSAGE = /Problem executing (?:cmdi|hash|crypto)\b/g;

export function stripCategory(code: string): string {
    return code.replace(CATEGORY_IN_URL, '/test/').replace(CATEGORY_IN_MESSAGE, 'Problem executing test');
}

export function loadOwasp(dir: string = OWASP_DATA_DIR): { cases: OwaspCase[]; codeFor(name: string): string } {
    const expectedPath = path.join(dir, EXPECTED_FILE);
    const commitPath = path.join(dir, 'COMMIT');
    const complete =
        existsSync(expectedPath) &&
        existsSync(path.join(dir, 'testcode')) &&
        existsSync(commitPath) &&
        readFileSync(commitPath, 'utf8').trim() === OWASP_COMMIT;
    if (!complete) {
        throw new Error(`OWASP Benchmark data (commit ${OWASP_COMMIT.slice(0, 7)}) not found or incomplete in ${dir}: run npm run eval:fetch-owasp first`);
    }
    const cases = parseExpected(readFileSync(expectedPath, 'utf8'));
    const missing = cases.filter((c) => !existsSync(path.join(dir, 'testcode', `${c.name}.java`)));
    if (missing.length > 0) {
        throw new Error(`OWASP Benchmark data in ${dir} is missing ${missing.length} test files: run npm run eval:fetch-owasp first`);
    }
    return {
        cases,
        codeFor: (name) => readFileSync(path.join(dir, 'testcode', `${name}.java`), 'utf8')
    };
}
