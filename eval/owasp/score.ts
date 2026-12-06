// OWASP scoring: a file is flagged for its category when a security finding of that kind comes back.
// Score = true-positive rate - false-positive rate (Youden), as OWASP's own scorecards do it.
import { FileResult, Finding } from '../types';
import { CATEGORIES, OwaspCase, OwaspCategory } from './data';

export const RULES: Record<OwaspCategory, { cards: string[]; keywords: RegExp }> = {
    cmdi: { cards: ['command-injection'], keywords: /command|exec|process/i },
    crypto: { cards: ['weak-hash'], keywords: /cipher|\bDES\b|ECB|encrypt/i },
    hash: { cards: ['weak-hash'], keywords: /hash|MD5|SHA-?1\b/i },
    ldapi: { cards: [], keywords: /LDAP/i },
    pathtraver: { cards: ['path-traversal'], keywords: /path|traversal|file ?name/i },
    securecookie: { cards: [], keywords: /cookie[\s\S]*secure|secure[\s\S]*cookie/i },
    sqli: { cards: ['sql-injection'], keywords: /SQL|query/i },
    trustbound: { cards: [], keywords: /session attribute|trust boundary/i },
    weakrand: { cards: ['insecure-random'], keywords: /random/i },
    xpathi: { cards: [], keywords: /XPath/i },
    xss: { cards: ['xss-html'], keywords: /XSS|cross-site|HTML|escap/i }
};

export function flags(f: Finding, category: OwaspCategory): boolean {
    const security = f.category === 'security' || f.source === 'secrets';
    if (!security) return false;
    const rule = RULES[category];
    return (f.why !== undefined && rule.cards.includes(f.why.id)) || rule.keywords.test(f.message);
}

export interface CategoryScore {
    category: OwaspCategory;
    tp: number;
    fn: number;
    fp: number;
    tn: number;
    tpr: number;
    fpr: number;
    score: number;
}

export interface OwaspScore {
    categories: CategoryScore[];
    overall: { tpr: number; fpr: number; score: number };
    flaggedBy: Record<string, Finding>;
}

const ratio = (top: number, bottom: number): number => (bottom === 0 ? 0 : top / bottom);
const average = (values: number[]): number => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);

/** `include` limits which findings count, for the per-source and linters-only scores. */
export function scoreOwasp(cases: OwaspCase[], results: FileResult[], include: (f: Finding) => boolean = () => true): OwaspScore {
    const byId = new Map(results.map((r) => [r.id, r]));
    const flaggedBy: Record<string, Finding> = {};
    const tally = new Map<OwaspCategory, CategoryScore>();

    for (const c of cases) {
        const result = byId.get(c.name);
        if (!result || !result.ok) continue;
        const hit = result.findings.find((f) => include(f) && flags(f, c.category));
        if (hit) flaggedBy[c.name] = hit;
        const s = tally.get(c.category) ?? { category: c.category, tp: 0, fn: 0, fp: 0, tn: 0, tpr: 0, fpr: 0, score: 0 };
        if (c.real) hit ? s.tp++ : s.fn++;
        else hit ? s.fp++ : s.tn++;
        tally.set(c.category, s);
    }

    const categories = CATEGORIES.filter((c) => tally.has(c)).map((c) => {
        const s = tally.get(c)!;
        s.tpr = ratio(s.tp, s.tp + s.fn);
        s.fpr = ratio(s.fp, s.fp + s.tn);
        s.score = s.tpr - s.fpr;
        return s;
    });
    return {
        categories,
        overall: { tpr: average(categories.map((c) => c.tpr)), fpr: average(categories.map((c) => c.fpr)), score: average(categories.map((c) => c.score)) },
        flaggedBy
    };
}
