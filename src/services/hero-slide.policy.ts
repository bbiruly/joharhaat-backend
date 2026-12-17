import { ApiError } from '../utils/api-error.js';

/** The homepage never shows more than this many hero slides. */
export const HERO_SLIDE_LIMIT = 10;
export const HERO_AUTOPLAY_MIN_MS = 3000;
export const HERO_AUTOPLAY_MAX_MS = 15000;
export const HERO_AUTOPLAY_DEFAULT_MS = 6000;
/** Only keys minted by the hero presign endpoint, PNG or WebP so the cut-out keeps its transparency. */
export const HERO_IMAGE_KEY = /^public\/hero\/[a-f0-9-]+\.(png|webp)$/i;

export type HeroHiddenReason = 'DRAFT' | 'ARCHIVED' | 'PRODUCT_NOT_LIVE' | 'NO_IMAGE' | 'NOT_STARTED' | 'ENDED';

export interface HeroVisibilityInput {
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  startsAt: Date | null;
  endsAt: Date | null;
  productLive: boolean;
  imageUrl: string | null;
}

/** Why a slide is not on the homepage right now, or null when it is. */
export function heroHiddenReason(slide: HeroVisibilityInput, now: Date): HeroHiddenReason | null {
  if (slide.status === 'ARCHIVED') return 'ARCHIVED';
  if (slide.status === 'DRAFT') return 'DRAFT';
  if (!slide.productLive) return 'PRODUCT_NOT_LIVE';
  if (!slide.imageUrl) return 'NO_IMAGE';
  if (slide.startsAt && slide.startsAt > now) return 'NOT_STARTED';
  if (slide.endsAt && slide.endsAt <= now) return 'ENDED';
  return null;
}

export function assertHeroSchedule(startsAt: Date | null, endsAt: Date | null) {
  if (startsAt && endsAt && endsAt <= startsAt)
    throw new ApiError(422, 'The end time must be after the start time.', 'HERO_SLIDE_SCHEDULE_INVALID');
}

export function assertHeroImageKey(key: string | null) {
  if (key && !HERO_IMAGE_KEY.test(key))
    throw new ApiError(422, 'A valid hero image upload is required.', 'INVALID_OBJECT_KEY');
}

export function assertHeroSlideCanPublish(input: {
  productLive: boolean;
  imageUrl: string | null;
  imageAltText: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  /** Published slides other than this one. */
  otherPublishedCount: number;
}) {
  if (!input.productLive)
    throw new ApiError(422, 'This product is not live on the store, so it cannot be shown in the hero.', 'HERO_SLIDE_PRODUCT_NOT_LIVE');
  if (!input.imageUrl)
    throw new ApiError(422, 'Add a hero image or a product photo before publishing.', 'HERO_SLIDE_IMAGE_REQUIRED');
  if (!input.imageAltText?.trim())
    throw new ApiError(422, 'Add alternative text for the hero image.', 'HERO_SLIDE_ALT_REQUIRED');
  assertHeroSchedule(input.startsAt, input.endsAt);
  if (input.otherPublishedCount >= HERO_SLIDE_LIMIT)
    throw new ApiError(422, `At most ${HERO_SLIDE_LIMIT} slides can be live. Unpublish one first.`, 'HERO_SLIDE_LIMIT');
}

export function assertAutoplayMs(value: number) {
  if (!Number.isInteger(value) || value < HERO_AUTOPLAY_MIN_MS || value > HERO_AUTOPLAY_MAX_MS)
    throw new ApiError(422, 'Autoplay must be between 3 and 15 seconds.', 'HERO_AUTOPLAY_INVALID');
}

/** A reorder must name every non-archived slide exactly once. */
export function assertReorderIds(ids: string[], existing: string[]) {
  const wanted = new Set(ids);
  const same = wanted.size === ids.length && wanted.size === existing.length && existing.every((id) => wanted.has(id));
  if (!same)
    throw new ApiError(409, 'The slide list changed. Reload and try again.', 'HERO_SLIDE_REORDER_MISMATCH');
}

export interface HeroSlideRecord {
  id: string;
  theme: string;
  eyebrowEn: string | null;
  eyebrowHi: string | null;
  titleEn: string | null;
  titleHi: string | null;
  backdropWordEn: string | null;
  backdropWordHi: string | null;
  imageUrl: string | null;
  imageAltText: string | null;
  product: {
    id: string;
    slug: string;
    name: string;
    minPrice: { toString(): string };
    category: { name: string; nameHi: string | null };
    media: { url: string; altText: string }[];
    variants: { stock: number }[];
  };
}

const pick = (...values: (string | null | undefined)[]) => values.find((value) => value?.trim())?.trim() ?? '';

/**
 * The public shape (`HeroSlidesDto` in the website's lib/commerce/hero-slides.ts).
 * Empty texts fall back to the product and category; no image falls back to the cover photo.
 */
export function toPublicHeroSlide(record: HeroSlideRecord) {
  const cover = record.product.media[0] ?? null;
  const titleEn = pick(record.titleEn, record.product.name);
  const titleHi = pick(record.titleHi, titleEn);
  const eyebrowEn = pick(record.eyebrowEn, record.product.category.name);
  return {
    id: record.id,
    theme: record.theme,
    eyebrow: { en: eyebrowEn, hi: pick(record.eyebrowHi, record.product.category.nameHi, eyebrowEn) },
    title: { en: titleEn, hi: titleHi },
    backdropWord: { en: pick(record.backdropWordEn, titleEn), hi: pick(record.backdropWordHi, titleHi) },
    image: {
      url: record.imageUrl ?? cover?.url ?? null,
      alt: pick(record.imageAltText, cover?.altText, titleEn),
      isCutout: Boolean(record.imageUrl),
    },
    product: {
      id: record.product.id,
      slug: record.product.slug,
      minPrice: record.product.minPrice.toString(),
      inStock: record.product.variants.some((variant) => variant.stock > 0),
    },
  };
}
