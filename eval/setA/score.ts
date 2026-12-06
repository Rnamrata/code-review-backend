// Scores Set A: findings matched against the answer key in expected.json.
import { FileResult, Finding, ScoredCategory, isScored } from '../types';

export const LINE_TOLERANCE = 2;

export interface Expected {
    file: string;
    line: number;
    category: ScoredCategory;
    /** why-card ids that fit this problem; may be empty. */
    cards: string[];
    note: string;
}

export interface SetAFile {
    file: string;
    language: string;
    clean: boolean;
}

export interface Match {
    expected: Expected;
    finding: Finding;
}

export interface Counts {
    expected: number;
    found: number;
    scoredFindings: number;
    right: number;
    duplicates: number;
}

export interface SetAScore {
    overall: Counts;
    byLanguage: Record<string, Counts>;
    bySource: Record<string, Counts>;
    wrongOnClean: number;
    matches: Match[];
    unmatched: Finding[];
    styleNotes: Finding[];
    recall: number;
    precision: number;
}

/** Same file, line within ±2, and the right kind: a listed card or the same category. */
export function matchesExpected(f: Finding, e: Expected): boolean {
    if (f.file !== e.file || Math.abs(f.line - e.line) > LINE_TOLERANCE) return false;
    return (f.why !== undefined && e.cards.includes(f.why.id)) || f.category === e.category;
}

interface SliceResult {
    counts: Counts;
    matches: Match[];
    unmatched: Finding[];
}

// Greedy per file: findings in line order, each takes the nearest problem it fits that is still free.
// A finding that only fits problems already taken is a duplicate: not wrong, not counted again.
function scoreSlice(expected: Expected[], findings: Finding[]): SliceResult {
    const taken = new Set<Expected>();
    const matches: Match[] = [];
    const unmatched: Finding[] = [];
    let duplicates = 0;
    for (const finding of [...findings].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
        const fits = expected.filter((e) => matchesExpected(finding, e));
        const free = fits.filter((e) => !taken.has(e)).sort((a, b) => Math.abs(a.line - finding.line) - Math.abs(b.line - finding.line));
        if (free.length > 0) {
            taken.add(free[0]);
            matches.push({ expected: free[0], finding });
        } else if (fits.length > 0) {
            duplicates++;
        } else {
            unmatched.push(finding);
        }
    }
    return {
        counts: { expected: expected.length, found: matches.length, scoredFindings: findings.length - duplicates, right: matches.length, duplicates },
        matches,
        unmatched
    };
}

const ratio = (top: number, bottom: number): number => (bottom === 0 ? 0 : top / bottom);

export function scoreSetA(files: SetAFile[], expected: Expected[], results: FileResult[]): SetAScore {
    const okFiles = new Set(results.filter((r) => r.ok).map((r) => r.id));
    const findings = results.flatMap((r) => (r.ok ? r.findings : []));
    const scored = findings.filter(isScored);
    const styleNotes = findings.filter((f) => !isScored(f));
    const keyed = expected.filter((e) => okFiles.has(e.file));

    const overall = scoreSlice(keyed, scored);

    const byLanguage: Record<string, Counts> = {};
    for (const language of new Set(files.map((f) => f.language))) {
        const names = new Set(files.filter((f) => f.language === language && okFiles.has(f.file)).map((f) => f.file));
        byLanguage[language] = scoreSlice(keyed.filter((e) => names.has(e.file)), scored.filter((f) => names.has(f.file))).counts;
    }

    const bySource: Record<string, Counts> = {};
    for (const source of new Set(scored.map((f) => f.source ?? 'unknown'))) {
        bySource[source] = scoreSlice(keyed, scored.filter((f) => (f.source ?? 'unknown') === source)).counts;
    }

    const clean = new Set(files.filter((f) => f.clean).map((f) => f.file));
    return {
        overall: overall.counts,
        byLanguage,
        bySource,
        wrongOnClean: overall.unmatched.filter((f) => clean.has(f.file)).length,
        matches: overall.matches,
        unmatched: overall.unmatched,
        styleNotes,
        recall: ratio(overall.counts.found, overall.counts.expected),
        precision: ratio(overall.counts.right, overall.counts.scoredFindings)
    };
}
