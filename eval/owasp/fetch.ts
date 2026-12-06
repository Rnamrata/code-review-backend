// npm run eval:fetch-owasp
// Downloads OWASP Benchmark (Java) at a pinned commit into eval/owasp/data/ (git-ignored: the files
// are GPL-2.0 and must not be committed). Keeps only the answer key and the test servlets.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EXPECTED_FILE, OWASP_COMMIT, OWASP_DATA_DIR } from './data';

const TARBALL_URL = `https://codeload.github.com/OWASP-Benchmark/BenchmarkJava/tar.gz/${OWASP_COMMIT}`;
const TOP = `BenchmarkJava-${OWASP_COMMIT}`;
const TESTCODE = `${TOP}/src/main/java/org/owasp/benchmark/testcode`;
const COMMIT_FILE = path.join(OWASP_DATA_DIR, 'COMMIT');

async function main(): Promise<void> {
    if (existsSync(COMMIT_FILE) && readFileSync(COMMIT_FILE, 'utf8').trim() === OWASP_COMMIT) {
        console.log(`OWASP Benchmark ${OWASP_COMMIT.slice(0, 7)} is already downloaded in ${OWASP_DATA_DIR}`);
        return;
    }

    const work = mkdtempSync(path.join(tmpdir(), 'owasp-benchmark-'));
    try {
        console.log(`Downloading OWASP Benchmark ${OWASP_COMMIT.slice(0, 7)} ...`);
        const response = await fetch(TARBALL_URL);
        if (!response.ok) throw new Error(`Download failed: HTTP ${response.status} from ${TARBALL_URL}`);
        const tarball = path.join(work, 'benchmark.tar.gz');
        writeFileSync(tarball, Buffer.from(await response.arrayBuffer()));

        // GNU tar needs --wildcards for patterns; bsdtar (macOS) matches patterns by default and rejects the flag.
        const gnu = execFileSync('tar', ['--version'], { encoding: 'utf8' }).includes('GNU');
        const extracted = path.join(work, 'out');
        mkdirSync(extracted);
        execFileSync('tar', ['-xzf', tarball, '-C', extracted, ...(gnu ? ['--wildcards'] : []), `${TOP}/${EXPECTED_FILE}`, `${TESTCODE}/*.java`]);

        rmSync(OWASP_DATA_DIR, { recursive: true, force: true });
        mkdirSync(OWASP_DATA_DIR, { recursive: true });
        cpSync(path.join(extracted, TOP, EXPECTED_FILE), path.join(OWASP_DATA_DIR, EXPECTED_FILE));
        cpSync(path.join(extracted, TESTCODE), path.join(OWASP_DATA_DIR, 'testcode'), { recursive: true });
        writeFileSync(COMMIT_FILE, `${OWASP_COMMIT}\n`);

        const count = readdirSync(path.join(OWASP_DATA_DIR, 'testcode')).filter((name) => name.endsWith('.java')).length;
        console.log(`Saved ${count} test files and the answer key in ${OWASP_DATA_DIR}`);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

main().catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
});
