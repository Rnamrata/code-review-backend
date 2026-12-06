// An even sample of OWASP cases: the same share from each (category, real or safe) group,
// picked with a seeded shuffle so a seed always gives the same files.
import { CATEGORIES, OwaspCase } from './data';

// mulberry32: a small, well-known seeded PRNG (no dependency needed).
function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffle<T>(items: T[], random: () => number): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

export function sampleCases(cases: OwaspCase[], size: number | 'all', seed: number): OwaspCase[] {
    if (size === 'all' || size >= cases.length) return [...cases].sort((a, b) => a.name.localeCompare(b.name));
    const random = mulberry32(seed);
    const groups = CATEGORIES.flatMap((category) =>
        [true, false].map((real) => shuffle(cases.filter((c) => c.category === category && c.real === real), random))
    ).filter((group) => group.length > 0);

    const perGroup = Math.floor(size / groups.length);
    const picked = groups.flatMap((group) => group.slice(0, perGroup));
    // The remainder comes from the largest groups first, one each, in turn.
    const leftovers = groups.map((group) => group.slice(perGroup)).sort((a, b) => b.length - a.length);
    for (let round = 0; picked.length < size && leftovers.some((group) => group.length > round); round++) {
        for (const group of leftovers) {
            if (picked.length >= size) break;
            if (group.length > round) picked.push(group[round]);
        }
    }
    return picked.sort((a, b) => a.name.localeCompare(b.name));
}
