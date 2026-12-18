import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import {
  HERO_SLIDE_LIMIT, assertAutoplayMs, assertHeroImageKey, assertHeroSlideCanPublish, assertReorderIds,
  heroHiddenReason, toPublicHeroSlide,
} from '../src/services/hero-slide.policy.js';
import { validateUpload } from '../src/services/storage.service.js';

const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const serviceSource = source('../src/services/hero-slide.service.ts');
const routesSource = source('../src/routes/api.ts');
const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (error) {
    return (error as { code?: string }).code;
  }
};

const now = new Date('2026-12-18T10:00:00Z');
const live = { status: 'PUBLISHED' as const, startsAt: null, endsAt: null, productLive: true, imageUrl: 'https://cdn.test/public/hero/a.webp' };
const publishable = { productLive: true, imageUrl: 'https://cdn.test/x.webp', imageAltText: 'Bottle', startsAt: null, endsAt: null, otherPublishedCount: 0 };

describe('hero slide visibility', () => {
  it('shows only published, in-window slides of live products with an image', () => {
    expect(heroHiddenReason(live, now)).toBeNull();
    expect(heroHiddenReason({ ...live, status: 'DRAFT' }, now)).toBe('DRAFT');
    expect(heroHiddenReason({ ...live, status: 'ARCHIVED' }, now)).toBe('ARCHIVED');
    expect(heroHiddenReason({ ...live, productLive: false }, now)).toBe('PRODUCT_NOT_LIVE');
    expect(heroHiddenReason({ ...live, imageUrl: null }, now)).toBe('NO_IMAGE');
    expect(heroHiddenReason({ ...live, startsAt: new Date('2026-12-19T00:00:00Z') }, now)).toBe('NOT_STARTED');
    expect(heroHiddenReason({ ...live, endsAt: now }, now)).toBe('ENDED');
    expect(heroHiddenReason({ ...live, startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: new Date('2026-12-31T00:00:00Z') }, now)).toBeNull();
  });
});

describe('hero slide publishing', () => {
  it('refuses a product that is not live, a missing image or alt text, a bad schedule and the 11th slide', () => {
    expect(codeOf(() => assertHeroSlideCanPublish(publishable))).toBeNull();
    expect(codeOf(() => assertHeroSlideCanPublish({ ...publishable, productLive: false }))).toBe('HERO_SLIDE_PRODUCT_NOT_LIVE');
    expect(codeOf(() => assertHeroSlideCanPublish({ ...publishable, imageUrl: null }))).toBe('HERO_SLIDE_IMAGE_REQUIRED');
    expect(codeOf(() => assertHeroSlideCanPublish({ ...publishable, imageAltText: ' ' }))).toBe('HERO_SLIDE_ALT_REQUIRED');
    expect(codeOf(() => assertHeroSlideCanPublish({ ...publishable, startsAt: now, endsAt: now }))).toBe('HERO_SLIDE_SCHEDULE_INVALID');
    expect(codeOf(() => assertHeroSlideCanPublish({ ...publishable, otherPublishedCount: HERO_SLIDE_LIMIT }))).toBe('HERO_SLIDE_LIMIT');
    expect(codeOf(() => assertHeroSlideCanPublish({ ...publishable, otherPublishedCount: HERO_SLIDE_LIMIT - 1 }))).toBeNull();
  });

  it('accepts only hero PNG/WebP keys and uploads up to 2 MB', () => {
    expect(codeOf(() => assertHeroImageKey(null))).toBeNull();
    expect(codeOf(() => assertHeroImageKey('public/hero/0f1e2d3c-aaaa-bbbb-cccc-1234567890ab.webp'))).toBeNull();
    expect(codeOf(() => assertHeroImageKey('public/product/0f1e2d3c.webp'))).toBe('INVALID_OBJECT_KEY');
    expect(codeOf(() => assertHeroImageKey('public/hero/0f1e2d3c.jpg'))).toBe('INVALID_OBJECT_KEY');
    expect(codeOf(() => validateUpload({ category: 'hero', mimeType: 'image/png', size: 1_500_000 }))).toBeNull();
    expect(codeOf(() => validateUpload({ category: 'hero', mimeType: 'image/jpeg', size: 1_000 }))).toBe('INVALID_UPLOAD');
    expect(codeOf(() => validateUpload({ category: 'hero', mimeType: 'image/webp', size: 2_000_001 }))).toBe('INVALID_UPLOAD');
  });

  it('keeps autoplay between 3 and 15 seconds and reorders only the full list', () => {
    expect(codeOf(() => assertAutoplayMs(6000))).toBeNull();
    expect(codeOf(() => assertAutoplayMs(2999))).toBe('HERO_AUTOPLAY_INVALID');
    expect(codeOf(() => assertAutoplayMs(15001))).toBe('HERO_AUTOPLAY_INVALID');
    expect(codeOf(() => assertReorderIds(['b', 'a'], ['a', 'b']))).toBeNull();
    expect(codeOf(() => assertReorderIds(['a'], ['a', 'b']))).toBe('HERO_SLIDE_REORDER_MISMATCH');
    expect(codeOf(() => assertReorderIds(['a', 'a'], ['a', 'b']))).toBe('HERO_SLIDE_REORDER_MISMATCH');
    expect(codeOf(() => assertReorderIds(['a', 'c'], ['a', 'b']))).toBe('HERO_SLIDE_REORDER_MISMATCH');
  });
});

describe('hero slide public shape', () => {
  const record = {
    id: 's1', theme: 'FOREST', eyebrowEn: null, eyebrowHi: null, titleEn: null, titleHi: null,
    backdropWordEn: 'Toilet Cleaner', backdropWordHi: null, imageUrl: null, imageAltText: null,
    product: {
      id: 'p1', slug: 'kolhan-toilet-cleaner', name: 'Kolhan Toilet Cleaner', minPrice: { toString: () => '99.00' },
      category: { name: 'Home cleaning', nameHi: 'घर की सफ़ाई' }, media: [{ url: 'https://cdn.test/cover.webp', altText: 'Bottle' }],
      variants: [{ stock: 0 }, { stock: 4 }],
    },
  };

  it('falls back to product, category and cover values', () => {
    const slide = toPublicHeroSlide(record);
    expect(slide.title).toEqual({ en: 'Kolhan Toilet Cleaner', hi: 'Kolhan Toilet Cleaner' });
    expect(slide.eyebrow).toEqual({ en: 'Home cleaning', hi: 'घर की सफ़ाई' });
    expect(slide.backdropWord).toEqual({ en: 'Toilet Cleaner', hi: 'Kolhan Toilet Cleaner' });
    expect(slide.image).toEqual({ url: 'https://cdn.test/cover.webp', alt: 'Bottle', isCutout: false });
    expect(slide.product).toEqual({ id: 'p1', slug: 'kolhan-toilet-cleaner', minPrice: '99.00', inStock: true });
  });

  it('prefers the admin texts and cut-out, and never leaks the object key', () => {
    const slide = toPublicHeroSlide({ ...record, titleEn: 'Toilet Cleaner', titleHi: 'टॉयलेट क्लीनर', imageUrl: 'https://cdn.test/public/hero/a.webp', imageAltText: 'Green bottle', product: { ...record.product, variants: [{ stock: 0 }] } });
    expect(slide.title).toEqual({ en: 'Toilet Cleaner', hi: 'टॉयलेट क्लीनर' });
    expect(slide.image).toEqual({ url: 'https://cdn.test/public/hero/a.webp', alt: 'Green bottle', isCutout: true });
    expect(slide.product.inStock).toBe(false);
    expect(JSON.stringify(slide)).not.toContain('objectKey');
  });
});

describe('hero slide service and routes', () => {
  it('gates every admin function and audits every write', () => {
    const adminFunctions = serviceSource.match(/export async function (?!listPublicHeroSlides)\w+/g) ?? [];
    expect(adminFunctions.length).toBeGreaterThanOrEqual(7);
    expect(serviceSource.match(/adminAccess\(userId, PERMISSION\)/g)?.length).toBeGreaterThanOrEqual(adminFunctions.length);
    for (const event of ['HERO_SLIDE_CREATED', 'HERO_SLIDE_UPDATED', 'HERO_SLIDE_PUBLISHED', 'HERO_SLIDE_UNPUBLISHED', 'HERO_SLIDE_ARCHIVED', 'HERO_SLIDES_REORDERED', 'HERO_CAROUSEL_SETTINGS_UPDATED'])
      expect(serviceSource).toContain(`'${event}'`);
    expect(serviceSource).toContain('objectStorage.confirmUpload(key, userId)');
    expect(serviceSource).toContain('product: liveProductWhere()');
  });

  it('exposes the public list and keeps every admin route behind the admin role', () => {
    expect(routesSource).toContain("apiRouter.get('/hero-slides', asyncHandler(catalogController.heroSlides))");
    const adminRoutes = routesSource.split('\n').filter((line) => /apiRouter\.\w+\('\/admin\/hero-/.test(line));
    expect(adminRoutes.length).toBe(11);
    for (const line of adminRoutes) expect(line).toContain('authorize(UserRole.ADMIN)');
  });
});

describe('hero product picker', () => {
  it('has its own marketing:manage route, registered before the :id routes', () => {
    const route = "apiRouter.get('/admin/hero-slides/products', authenticate, authorize(UserRole.ADMIN)";
    expect(routesSource).toContain(route);
    expect(routesSource.indexOf(route)).toBeLessThan(routesSource.indexOf("apiRouter.put('/admin/hero-slides/:id'"));
    const fn = serviceSource.slice(serviceSource.indexOf('export async function heroProductOptions'));
    expect(fn.slice(0, fn.indexOf('\n}\n'))).toContain('await adminAccess(userId, PERMISSION)');
  });

  it('lists products of every sellable vendor, not only the house catalog', () => {
    const fn = serviceSource.slice(serviceSource.indexOf('export async function heroProductOptions'));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body).toContain('vendor: sellableVendorWhere(storePolicy)');
    expect(body).not.toContain('requireHouseVendor');
    expect(body).toContain("lifecycleStatus: { not: ProductLifecycleStatus.ARCHIVED }");
  });
});
