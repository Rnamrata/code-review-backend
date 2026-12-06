export interface Page<T> {
    items: T[];
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    hasNext: boolean;
    hasPrevious: boolean;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export function clampPageSize(requested: number | undefined): number {
    if (requested === undefined || !Number.isFinite(requested)) return DEFAULT_PAGE_SIZE;
    return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(requested)));
}

export function paginate<T>(all: readonly T[], page: number, requestedSize?: number): Page<T> {
    const pageSize = clampPageSize(requestedSize);
    const totalItems = all.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const current = Math.min(totalPages, Math.max(1, Math.floor(page) || 1));
    const start = (current - 1) * pageSize;
    return {
        items: all.slice(start, start + pageSize),
        page: current,
        pageSize,
        totalItems,
        totalPages,
        hasNext: current < totalPages,
        hasPrevious: current > 1
    };
}

export function pageNumbers(current: number, totalPages: number, around = 2): number[] {
    const first = Math.max(1, current - around);
    const last = Math.min(totalPages, current + around);
    const numbers: number[] = [];
    for (let n = first; n <= last; n++) numbers.push(n);
    return numbers;
}

export function parsePageQuery(query: Record<string, string | undefined>): { page: number; size: number } {
    const page = Number.parseInt(query.page ?? '1', 10);
    const size = Number.parseInt(query.size ?? String(DEFAULT_PAGE_SIZE), 10);
    return { page: Number.isNaN(page) ? 1 : page, size: clampPageSize(Number.isNaN(size) ? undefined : size) };
}
