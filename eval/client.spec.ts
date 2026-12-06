import { describe, expect, it, vi } from 'vitest';
import { checkReady, reviewFile } from './client';
import { EvalFile } from './types';

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const readyBody = (ollamaDetail: string, ready = true) => ({
    ready,
    checks: { ruff: { ok: true, detail: 'ruff 0.17.0' }, pmd: { ok: true, detail: 'PMD 7.29.0' }, ollama: { ok: ready, detail: ollamaDetail } }
});
const review = (warnings: unknown[] = []) => ({ findings: [{ file: 'a.py', line: 1, message: 'm', severity: 'low' }], warnings, summary: {} });
const file: EvalFile = { id: 'a.py', filename: 'a.py', language: 'python', code: 'print(1)\n' };

describe('checkReady', () => {
    it('refuses a service that answers 503', async () => {
        const fetchFn = vi.fn(async () => json(503, readyBody('Ollama is unreachable', false)));
        await expect(checkReady('http://x', fetchFn as typeof fetch)).rejects.toThrow(/not ready at http:\/\/x/);
    });
    it('refuses a service that cannot be reached', async () => {
        const fetchFn = vi.fn(async () => { throw new TypeError('fetch failed'); });
        await expect(checkReady('http://x', fetchFn as typeof fetch)).rejects.toThrow(/not ready/);
    });
    it('reads the model when the LLM is on', async () => {
        const fetchFn = vi.fn(async () => json(200, readyBody('model qwen2.5-coder:7b is installed')));
        await expect(checkReady('http://x', fetchFn as typeof fetch)).resolves.toMatchObject({ llmEnabled: true, llmModel: 'qwen2.5-coder:7b' });
    });
    it('sees that the LLM is off', async () => {
        const fetchFn = vi.fn(async () => json(200, readyBody('not used (LLM_ENABLED is false)')));
        await expect(checkReady('http://x', fetchFn as typeof fetch)).resolves.toMatchObject({ llmEnabled: false, llmModel: null });
    });
});

describe('reviewFile', () => {
    it('retries once after a failed request', async () => {
        const fetchFn = vi.fn().mockResolvedValueOnce(json(500, {})).mockResolvedValueOnce(json(200, review()));
        const result = await reviewFile('http://x', file, { fetchFn });
        expect(result.ok).toBe(true);
        expect(fetchFn).toHaveBeenCalledTimes(2);
    });
    it('gives up after two failed requests', async () => {
        const fetchFn = vi.fn(async () => json(500, {}));
        const result = await reviewFile('http://x', file, { fetchFn: fetchFn as typeof fetch });
        expect(result).toMatchObject({ id: 'a.py', ok: false });
    });
    it('treats an LLM warning as a failure', async () => {
        const fetchFn = vi.fn(async () => json(200, review([{ source: 'llm', message: 'LLM timed out' }])));
        const result = await reviewFile('http://x', file, { fetchFn: fetchFn as typeof fetch });
        expect(result.ok).toBe(false);
        expect(result.ok === false && result.error).toMatch(/llm/i);
        expect(fetchFn).toHaveBeenCalledTimes(2);
    });
    it('treats a failed fast analyzer as a failure', async () => {
        const fetchFn = vi.fn(async () => json(200, review([{ source: 'pmd', message: 'PMD timed out' }])));
        const result = await reviewFile('http://x', file, { fetchFn: fetchFn as typeof fetch });
        expect(result.ok).toBe(false);
        expect(result.ok === false && result.error).toMatch(/pmd/);
    });
    it('treats a review no analyzer ran on as a failure', async () => {
        const fetchFn = vi.fn(async () => json(200, review([{ source: 'orchestrator', message: 'No analyzers support this language' }])));
        const result = await reviewFile('http://x', file, { fetchFn: fetchFn as typeof fetch });
        expect(result.ok).toBe(false);
    });
    it('sends exactly filename, language and code to /review', async () => {
        const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json(200, review()));
        await reviewFile('http://x', file, { fetchFn: fetchFn as typeof fetch });
        const [url, init] = fetchFn.mock.calls[0];
        expect(url).toBe('http://x/review');
        expect(JSON.parse(String(init?.body))).toEqual({ filename: 'a.py', language: 'python', code: 'print(1)\n' });
    });
});
