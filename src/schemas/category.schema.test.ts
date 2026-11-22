import { describe, expect, it } from 'vitest';
import { categoryInput } from './category.schema.js';

const base = { name: 'Face Wash', displayOrder: 70, isFeatured: false, brandId: 'kolhan-brand-kolhan' };

describe('admin category input', () => {
  it('accepts a blank Hindi name or description as "none", as both admin forms send them', () => {
    const parsed = categoryInput.parse({ ...base, nameHi: '', description: '', descriptionHi: '' });
    expect(parsed.nameHi).toBe('');
    expect(categoryInput.parse({ ...base, nameHi: '   ' }).nameHi).toBe('');
  });

  it('still rejects a one-letter Hindi name and an over-long one', () => {
    expect(categoryInput.safeParse({ ...base, nameHi: 'क' }).success).toBe(false);
    expect(categoryInput.safeParse({ ...base, nameHi: 'क'.repeat(101) }).success).toBe(false);
    expect(categoryInput.parse({ ...base, nameHi: 'फ़ेस वॉश' }).nameHi).toBe('फ़ेस वॉश');
  });

  it('keeps the other rules: name 2–100, order 0–10000, no unknown fields', () => {
    expect(categoryInput.safeParse({ ...base, name: 'F' }).success).toBe(false);
    expect(categoryInput.safeParse({ ...base, displayOrder: 10_001 }).success).toBe(false);
    expect(categoryInput.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(categoryInput.safeParse({ ...base, brandId: null }).success).toBe(true);
  });
});
