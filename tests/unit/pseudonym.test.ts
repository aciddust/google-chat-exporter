import { describe, it, expect } from 'vitest';
import { pseudonymFor } from '../../scripts/lib/pseudonym.js';

describe('pseudonymFor', () => {
  it('is deterministic for the same input', () => {
    const a = pseudonymFor('users/114571566793211388513');
    const b = pseudonymFor('users/114571566793211388513');
    expect(a).toBe(b);
  });

  it('produces different pseudonyms for different inputs (smoke check)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      seen.add(pseudonymFor(`users/seed-${i}`));
    }
    // With 50 distinct seeds, we should comfortably get more than a couple of unique outputs.
    expect(seen.size).toBeGreaterThan(20);
  });

  it('returns a non-empty string with two parts', () => {
    const out = pseudonymFor('users/12345');
    expect(out.length).toBeGreaterThan(0);
    const parts = out.split(' ');
    expect(parts.length).toBe(2);
    expect(parts[0]!.length).toBeGreaterThan(0);
    expect(parts[1]!.length).toBeGreaterThan(0);
  });

  it('does not leak the raw seed in the output', () => {
    const seed = 'users/114571566793211388513';
    const out = pseudonymFor(seed);
    expect(out).not.toContain(seed);
    expect(out).not.toContain('114571566793211388513');
  });
});
