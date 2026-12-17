import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertBrandHierarchy,
  brandProductWhere,
  brandSlug,
  publicBrandCategorySelect,
} from '../src/services/brand.rules.js';
import { productSearchQuerySchema } from '../src/schemas/product-search.schema.js';
import { ApiError } from '../src/utils/api-error.js';

function codeOf(run: () => void): string | undefined {
  try { run(); } catch (error) { return error instanceof ApiError ? error.code : 'NOT_API_ERROR'; }
  return undefined;
}

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('brand slugs', () => {
  it('turns brand names into URL slugs', () => {
    expect(brandSlug('Fuzz Beauty Bar')).toBe('fuzz-beauty-bar');
    expect(brandSlug('Safai+')).toBe('safai');
  });
  it('refuses a name with no letters or numbers', () => {
    expect(codeOf(() => brandSlug('+++'))).toBe('BRAND_SLUG_INVALID');
  });
});

describe('brand hierarchy', () => {
  it('accepts a top-level brand', () => {
    expect(codeOf(() => assertBrandHierarchy({ id: 'kolhan', parentId: null, parent: null, childCount: 2 }))).toBeUndefined();
  });
  it('accepts a sub-brand under a top-level brand', () => {
    expect(codeOf(() => assertBrandHierarchy({ id: 'fuzz', parentId: 'kolhan', parent: { parentId: null }, childCount: 0 }))).toBeUndefined();
    expect(codeOf(() => assertBrandHierarchy({ parentId: 'kolhan', parent: { parentId: null }, childCount: 0 }))).toBeUndefined();
  });
  it('refuses a brand as its own parent', () => {
    expect(codeOf(() => assertBrandHierarchy({ id: 'fuzz', parentId: 'fuzz', parent: { parentId: null }, childCount: 0 }))).toBe('BRAND_PARENT_INVALID');
  });
  it('refuses a parent that does not exist', () => {
    expect(codeOf(() => assertBrandHierarchy({ parentId: 'missing', parent: null, childCount: 0 }))).toBe('BRAND_PARENT_INVALID');
  });
  it('allows only one level: a sub-brand cannot be a parent', () => {
    expect(codeOf(() => assertBrandHierarchy({ parentId: 'fuzz', parent: { parentId: 'kolhan' }, childCount: 0 }))).toBe('BRAND_PARENT_INVALID');
  });
  it('refuses moving a brand that has sub-brands under another brand', () => {
    expect(codeOf(() => assertBrandHierarchy({ id: 'kolhan', parentId: 'other', parent: { parentId: null }, childCount: 2 }))).toBe('BRAND_PARENT_INVALID');
  });
});

describe('brand product filter', () => {
  it('matches products in the brand or in any of its sub-brands', () => {
    expect(brandProductWhere('kolhan')).toEqual({
      category: { brand: { isActive: true, OR: [{ slug: 'kolhan' }, { parent: { slug: 'kolhan' } }] } },
    });
  });
  it('is accepted by public search as a slug only', () => {
    expect(productSearchQuerySchema.parse({ brand: 'fuzz-beauty-bar' }).brand).toBe('fuzz-beauty-bar');
    expect(() => productSearchQuerySchema.parse({ brand: 'Fuzz Beauty Bar' })).toThrow();
  });
  it('exposes the brand on every public category relation', () => {
    expect(publicBrandCategorySelect).toEqual({
      id: true,
      name: true,
      slug: true,
      brand: { select: { id: true, slug: true, name: true, nameHi: true } },
    });
  });
});

describe('brands are wired through the API', () => {
  it('public search applies the brand filter and returns the brand', () => {
    const search = source('src/services/product-search.service.ts');
    expect(search).toContain('input.brand ? [brandProductWhere(input.brand)]');
    expect(search).toContain('category: { select: publicBrandCategorySelect }');
  });
  it('product detail returns the brand', () => {
    expect(source('src/controllers/catalog.controller.ts')).toContain('category: { select: publicBrandCategorySelect }');
  });
  it('exposes public and admin brand routes, admin routes behind ADMIN', () => {
    const routes = source('src/routes/api.ts');
    expect(routes).toContain("apiRouter.get('/brands', asyncHandler(catalogController.brands))");
    expect(routes).toContain("apiRouter.get('/brands/:slug', asyncHandler(catalogController.brand))");
    for (const route of ["get('/admin/brands'", "post('/admin/brands'", "put('/admin/brands/:id'", "patch('/admin/brands/:id/active'"]) {
      const line = routes.split('\n').find((item) => item.includes(route));
      expect(line).toBeTruthy();
      expect(line).toContain('authorize(UserRole.ADMIN)');
    }
  });
  it('every admin brand function checks permission and audits through the registry', () => {
    const service = source('src/services/brand.service.ts');
    for (const fn of ['adminBrands', 'createBrand', 'updateBrand', 'setBrandActive']) {
      const start = service.indexOf(`export async function ${fn}(`);
      expect(start).toBeGreaterThan(-1);
      const body = service.slice(start, service.indexOf('\n}', start));
      expect(body).toContain("await adminAccess(userId, 'moderation:manage')");
      if (fn !== 'adminBrands') expect(body).toContain("event: 'BRAND_");
    }
  });
  it('a category can be assigned to an existing brand', () => {
    expect(source('src/schemas/category.schema.ts')).toContain('brandId: z.string().trim().min(1).nullable().optional()');
    expect(source('src/routes/api.ts')).toContain("import { categoryInput } from '../schemas/category.schema.js';");
    const categories = source('src/services/admin-category.service.ts');
    expect(categories.match(/await assertBrandExists\(input\.brandId\)/g)?.length).toBe(2);
  });
});
