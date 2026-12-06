// Shared types for the evaluation (see docs/superpowers/specs/2026-12-06-ai-evaluation-design.md).
import type { Finding } from '../src/models/finding';
import type { ReviewResponse } from '../src/models/review.model';

export type { Finding, ReviewResponse };

// Only these kinds are planted in Set A, so only they count as right or wrong.
// Style and tidiness notes, and info-level asides, are listed, not scored. The secret scan always counts.
export const SCORED_CATEGORIES = ['security', 'bug', 'reliability'] as const;
export type ScoredCategory = (typeof SCORED_CATEGORIES)[number];

export function isScored(f: Finding): boolean {
    if (f.source === 'secrets') return true;
    return f.severity !== 'info' && (SCORED_CATEGORIES as readonly string[]).includes(f.category ?? '');
}

/** One file to send to the review service. */
export interface EvalFile {
    id: string;
    filename: string;
    language: string;
    code: string;
}

export type FileResult = { id: string; ok: true; findings: Finding[] } | { id: string; ok: false; error: string };
