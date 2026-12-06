import { describe, expect, it } from 'vitest';
import { Finding, isScored } from './types';

const finding = (extra: Partial<Finding>): Finding => ({ file: 'a.py', line: 1, message: 'm', severity: 'medium', ...extra });

describe('isScored', () => {
    it('counts security findings', () => expect(isScored(finding({ category: 'security' }))).toBe(true));
    it('counts reliability findings', () => expect(isScored(finding({ category: 'reliability' }))).toBe(true));
    it('does not count maintainability findings', () => expect(isScored(finding({ category: 'maintainability' }))).toBe(false));
    it('counts secret-scan findings without a category', () => expect(isScored(finding({ source: 'secrets' }))).toBe(true));
    it('does not count an info-level security finding', () => expect(isScored(finding({ category: 'security', severity: 'info' }))).toBe(false));
    it('counts an info-level secret-scan finding', () => expect(isScored(finding({ source: 'secrets', severity: 'info' }))).toBe(true));
    it('does not count a finding with no category and no source', () => expect(isScored(finding({}))).toBe(false));
});
