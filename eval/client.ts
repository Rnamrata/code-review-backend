// Talks to a running review service: /ready before a run, then POST /review per file.
import { EvalFile, FileResult, ReviewResponse } from './types';

export interface ReadyInfo {
    llmEnabled: boolean;
    llmModel: string | null;
    raw: unknown;
}

interface ReadyBody {
    ready?: boolean;
    checks?: { ollama?: { detail?: string } };
}

export async function checkReady(url: string, fetchFn: typeof fetch = fetch): Promise<ReadyInfo> {
    let response: Response;
    try {
        response = await fetchFn(`${url}/ready`);
    } catch (error) {
        throw new Error(`Review service not ready at ${url}: ${(error as Error).message}. Is it running?`);
    }
    const body = (await response.json().catch(() => ({}))) as ReadyBody;
    if (response.status !== 200 || body.ready !== true) {
        throw new Error(`Review service not ready at ${url}: ${JSON.stringify(body.checks ?? body)}`);
    }
    // The readiness check says "not used (LLM_ENABLED is false)" or "model <name> is installed".
    const detail = body.checks?.ollama?.detail ?? '';
    const model = /model (\S+) is installed/.exec(detail)?.[1] ?? null;
    return { llmEnabled: !detail.startsWith('not used'), llmModel: model, raw: body };
}

async function reviewOnce(url: string, file: EvalFile, fetchFn: typeof fetch): Promise<FileResult> {
    try {
        const response = await fetchFn(`${url}/review`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ filename: file.filename, language: file.language, code: file.code })
        });
        if (response.status !== 200) return { id: file.id, ok: false, error: `HTTP ${response.status}: ${(await response.text()).slice(0, 200)}` };
        const body = (await response.json()) as ReviewResponse;
        // The service warns only when an analyzer failed, timed out or could not run. Such an answer
        // misses that analyzer's findings, so scoring it would count "did not run" as "found nothing".
        const warning = body.warnings?.[0];
        if (warning) return { id: file.id, ok: false, error: `${warning.source}: ${warning.message}` };
        return { id: file.id, ok: true, findings: body.findings };
    } catch (error) {
        return { id: file.id, ok: false, error: (error as Error).message };
    }
}

/** One retry, then the file is an error and is left out of the score. */
export async function reviewFile(url: string, file: EvalFile, opts: { fetchFn?: typeof fetch } = {}): Promise<FileResult> {
    const fetchFn = opts.fetchFn ?? fetch;
    const first = await reviewOnce(url, file, fetchFn);
    return first.ok ? first : reviewOnce(url, file, fetchFn);
}
