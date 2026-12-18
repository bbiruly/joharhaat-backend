import { HeroSlideStatus, ProductLifecycleStatus, type HeroSlideTheme, type Prisma } from '../generated/prisma/client.js';
import { prisma } from '../db/prisma.js';
import { storePolicy } from '../config/store.js';
import { ApiError } from '../utils/api-error.js';
import { writeAudit } from '../utils/audit-log.js';
import { adminAccess } from './admin.service.js';
import { sellableVendorWhere } from './store-policy.js';
import { objectStorage, publicMediaUrl } from './storage.service.js';
import {
  HERO_AUTOPLAY_DEFAULT_MS, HERO_SLIDE_LIMIT, assertAutoplayMs, assertHeroImageKey, assertHeroSchedule,
  assertHeroSlideCanPublish, assertReorderIds, heroHiddenReason, toPublicHeroSlide,
} from './hero-slide.policy.js';

const PERMISSION = 'marketing:manage' as const;
const SETTINGS_ID = 'homepage';

export interface HeroSlideInput {
  productId: string;
  eyebrowEn: string | null;
  eyebrowHi: string | null;
  titleEn: string | null;
  titleHi: string | null;
  backdropWordEn: string | null;
  backdropWordHi: string | null;
  imageObjectKey: string | null;
  imageAltText: string | null;
  theme: HeroSlideTheme;
  startsAt: Date | null;
  endsAt: Date | null;
}

const clean = (value: string | null) => value?.trim() || null;
const liveProductWhere = () => ({ isPublished: true, vendor: sellableVendorWhere(storePolicy) });

const slideInclude = {
  product: {
    select: {
      id: true, slug: true, name: true, minPrice: true,
      category: { select: { name: true, nameHi: true } },
      media: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { url: true, altText: true } },
      variants: { where: { isActive: true }, select: { stock: true } },
    },
  },
} satisfies Prisma.HeroSlideInclude;
type SlideWithProduct = Prisma.HeroSlideGetPayload<{ include: typeof slideInclude }>;

function texts(input: HeroSlideInput) {
  return {
    eyebrowEn: clean(input.eyebrowEn), eyebrowHi: clean(input.eyebrowHi),
    titleEn: clean(input.titleEn), titleHi: clean(input.titleHi),
    backdropWordEn: clean(input.backdropWordEn), backdropWordHi: clean(input.backdropWordHi),
    imageAltText: clean(input.imageAltText),
  };
}

function auditState(value: { productId: string; status: HeroSlideStatus; displayOrder: number; theme: HeroSlideTheme; startsAt: Date | null; endsAt: Date | null; imageObjectKey: string | null }) {
  return { productId: value.productId, status: value.status, displayOrder: value.displayOrder, theme: value.theme, startsAt: value.startsAt?.toISOString() ?? null, endsAt: value.endsAt?.toISOString() ?? null, hasCutout: Boolean(value.imageObjectKey) };
}

/**
 * The shape the admin page reads. It must match `AdminHeroSlideDto` in the
 * website's services/api/admin.ts (merged in website PR #16).
 */
function toAdminHeroSlide(record: SlideWithProduct, productLive: boolean, now: Date) {
  const preview = toPublicHeroSlide(record);
  const hiddenReason = heroHiddenReason({ status: record.status, startsAt: record.startsAt, endsAt: record.endsAt, productLive, imageUrl: preview.image.url }, now);
  const { product, createdById: _c, updatedById: _u, publishedById: _p, createdAt: _a, ...slide } = record;
  return {
    ...slide,
    isLiveNow: hiddenReason === null,
    hiddenReason,
    product: {
      id: product.id,
      name: product.name,
      slug: product.slug,
      isPublished: productLive,
      inStock: preview.product.inStock,
      minPrice: preview.product.minPrice,
      coverUrl: product.media[0]?.url ?? null,
      category: product.category,
    },
  };
}

async function adminViews(records: SlideWithProduct[]) {
  const live = new Set((await prisma.product.findMany({
    where: { id: { in: records.map((record) => record.productId) }, ...liveProductWhere() },
    select: { id: true },
  })).map((product) => product.id));
  const now = new Date();
  return records.map((record) => toAdminHeroSlide(record, live.has(record.productId), now));
}

async function adminView(id: string) {
  const record = await prisma.heroSlide.findUniqueOrThrow({ where: { id }, include: slideInclude });
  return (await adminViews([record]))[0]!;
}

async function resolveImage(key: string | null, previous: { imageObjectKey: string | null; imageUrl: string | null } | null, userId: string) {
  assertHeroImageKey(key);
  if (!key) return { imageObjectKey: null, imageUrl: null };
  if (previous && key === previous.imageObjectKey) return { imageObjectKey: key, imageUrl: previous.imageUrl };
  const upload = await objectStorage.confirmUpload(key, userId);
  return { imageObjectKey: upload.objectKey, imageUrl: publicMediaUrl(upload.objectKey) };
}

async function assertProductFree(productId: string, exceptId?: string) {
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
  if (!product) throw new ApiError(404, 'Product was not found.', 'PRODUCT_NOT_FOUND');
  const clash = await prisma.heroSlide.findFirst({
    where: { productId, status: { not: HeroSlideStatus.ARCHIVED }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw new ApiError(409, 'This product already has a hero slide.', 'HERO_SLIDE_DUPLICATE_PRODUCT');
}

async function findSlide(id: string) {
  const slide = await prisma.heroSlide.findUnique({ where: { id }, include: slideInclude });
  if (!slide || slide.status === HeroSlideStatus.ARCHIVED) throw new ApiError(404, 'Hero slide was not found.', 'HERO_SLIDE_NOT_FOUND');
  return slide;
}

/** Runs the publish rules against the current database state. */
async function assertPublishable(slide: SlideWithProduct) {
  const [productLive, otherPublishedCount] = await Promise.all([
    prisma.product.count({ where: { id: slide.productId, ...liveProductWhere() } }),
    prisma.heroSlide.count({ where: { status: HeroSlideStatus.PUBLISHED, id: { not: slide.id } } }),
  ]);
  const cover = slide.product.media[0] ?? null;
  assertHeroSlideCanPublish({
    productLive: productLive > 0,
    imageUrl: slide.imageUrl ?? cover?.url ?? null,
    imageAltText: slide.imageAltText ?? cover?.altText ?? null,
    startsAt: slide.startsAt,
    endsAt: slide.endsAt,
    otherPublishedCount,
  });
}

function editableFields(slide: SlideWithProduct) {
  const { eyebrowEn, eyebrowHi, titleEn, titleHi, backdropWordEn, backdropWordHi, imageObjectKey, imageUrl, imageAltText, productId, theme, startsAt, endsAt } = slide;
  return { eyebrowEn, eyebrowHi, titleEn, titleHi, backdropWordEn, backdropWordHi, imageObjectKey, imageUrl, imageAltText, productId, theme, startsAt, endsAt };
}

// ---------- public ----------

export async function listPublicHeroSlides(now = new Date()) {
  const settings = await prisma.heroCarouselSettings.findUnique({ where: { id: SETTINGS_ID } });
  const enabled = settings?.enabled ?? true;
  const autoplayMs = settings?.autoplayMs ?? HERO_AUTOPLAY_DEFAULT_MS;
  if (!enabled) return { enabled, autoplayMs, slides: [] };
  const records = await prisma.heroSlide.findMany({
    where: {
      status: HeroSlideStatus.PUBLISHED,
      product: liveProductWhere(),
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
    },
    orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    take: HERO_SLIDE_LIMIT,
    include: slideInclude,
  });
  return { enabled, autoplayMs, slides: records.map(toPublicHeroSlide).filter((slide) => slide.image.url) };
}

// ---------- admin ----------

export async function listAdminHeroSlides(userId: string, includeArchived = false) {
  await adminAccess(userId, PERMISSION);
  const records = await prisma.heroSlide.findMany({
    where: includeArchived ? {} : { status: { not: HeroSlideStatus.ARCHIVED } },
    orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    include: slideInclude,
  });
  return adminViews(records);
}

/** Most products the hero product picker lists at once; the admin narrows with `q`. */
export const HERO_PRODUCT_OPTIONS_LIMIT = 200;

/**
 * Products an admin can put in the carousel: every non-archived product of a
 * sellable vendor, newest first, with what the picker and preview need. It is
 * gated on marketing:manage like the rest of the carousel, so a marketing
 * admin does not need the catalog permission (or a house vendor) to pick one.
 */
export async function heroProductOptions(userId: string, query?: string) {
  await adminAccess(userId, PERMISSION);
  const q = query?.trim();
  const products = await prisma.product.findMany({
    where: {
      lifecycleStatus: { not: ProductLifecycleStatus.ARCHIVED },
      vendor: sellableVendorWhere(storePolicy),
      ...(q
        ? { OR: [
          { name: { contains: q, mode: 'insensitive' as const } },
          { variants: { some: { sku: { contains: q, mode: 'insensitive' as const } } } },
        ] }
        : {}),
    },
    orderBy: { updatedAt: 'desc' },
    take: HERO_PRODUCT_OPTIONS_LIMIT,
    select: {
      id: true, name: true, slug: true, minPrice: true, isPublished: true,
      category: { select: { name: true, nameHi: true } },
      media: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { url: true } },
      variants: { where: { isActive: true }, select: { sku: true, stock: true } },
    },
  });
  return products.map((product) => ({
    id: product.id,
    name: product.name,
    slug: product.slug,
    minPrice: product.minPrice.toString(),
    isPublished: product.isPublished,
    inStock: product.variants.some((variant) => variant.stock > 0),
    coverUrl: product.media[0]?.url ?? null,
    category: product.category,
    skus: product.variants.map((variant) => variant.sku),
  }));
}

export async function presignHeroImage(userId: string, input: { fileName: string; mimeType: string; size: number }) {
  await adminAccess(userId, PERMISSION);
  return objectStorage.createPresignedUpload({ fileName: input.fileName, mimeType: input.mimeType, size: input.size, category: 'hero', ownerId: userId });
}

export async function createHeroSlide(userId: string, requestId: string | undefined, input: HeroSlideInput) {
  await adminAccess(userId, PERMISSION);
  assertHeroSchedule(input.startsAt, input.endsAt);
  await assertProductFree(input.productId);
  const image = await resolveImage(input.imageObjectKey, null, userId);
  const last = await prisma.heroSlide.aggregate({ _max: { displayOrder: true }, where: { status: { not: HeroSlideStatus.ARCHIVED } } });
  const created = await prisma.heroSlide.create({
    data: {
      ...texts(input), ...image,
      productId: input.productId, theme: input.theme, startsAt: input.startsAt, endsAt: input.endsAt,
      displayOrder: (last._max.displayOrder ?? -1) + 1,
      createdById: userId, updatedById: userId,
    },
  });
  await writeAudit(prisma, { event: 'HERO_SLIDE_CREATED', actorId: userId, entityType: 'HeroSlide', entityId: created.id, requestId, permission: PERMISSION, nextState: auditState(created) });
  return adminView(created.id);
}

export async function updateHeroSlide(userId: string, id: string, requestId: string | undefined, input: HeroSlideInput) {
  await adminAccess(userId, PERMISSION);
  const previous = await findSlide(id);
  assertHeroSchedule(input.startsAt, input.endsAt);
  if (input.productId !== previous.productId) await assertProductFree(input.productId, id);
  const image = await resolveImage(input.imageObjectKey, previous, userId);
  const updated = await prisma.heroSlide.update({
    where: { id },
    data: { ...texts(input), ...image, productId: input.productId, theme: input.theme, startsAt: input.startsAt, endsAt: input.endsAt, updatedById: userId },
    include: slideInclude,
  });
  // A live slide must still pass the publish rules after the edit; otherwise undo it.
  if (updated.status === HeroSlideStatus.PUBLISHED) {
    try {
      await assertPublishable(updated);
    } catch (error) {
      await prisma.heroSlide.update({ where: { id }, data: editableFields(previous) });
      throw error;
    }
  }
  await writeAudit(prisma, { event: 'HERO_SLIDE_UPDATED', actorId: userId, entityType: 'HeroSlide', entityId: id, requestId, permission: PERMISSION, previousState: auditState(previous), nextState: auditState(updated) });
  return adminView(id);
}

export async function publishHeroSlide(userId: string, id: string, requestId: string | undefined) {
  await adminAccess(userId, PERMISSION);
  const previous = await findSlide(id);
  if (previous.status === HeroSlideStatus.PUBLISHED) return adminView(id);
  await assertPublishable(previous);
  const updated = await prisma.heroSlide.update({
    where: { id },
    data: { status: HeroSlideStatus.PUBLISHED, publishedAt: new Date(), publishedById: userId, updatedById: userId },
  });
  await writeAudit(prisma, { event: 'HERO_SLIDE_PUBLISHED', actorId: userId, entityType: 'HeroSlide', entityId: id, requestId, permission: PERMISSION, previousState: auditState(previous), nextState: auditState(updated) });
  return adminView(id);
}

async function setStatus(userId: string, id: string, requestId: string | undefined, status: HeroSlideStatus, event: 'HERO_SLIDE_UNPUBLISHED' | 'HERO_SLIDE_ARCHIVED') {
  await adminAccess(userId, PERMISSION);
  const previous = await findSlide(id);
  const updated = await prisma.heroSlide.update({ where: { id }, data: { status, updatedById: userId } });
  await writeAudit(prisma, { event, actorId: userId, entityType: 'HeroSlide', entityId: id, requestId, permission: PERMISSION, previousState: auditState(previous), nextState: auditState(updated) });
  return adminView(id);
}

export const unpublishHeroSlide = (userId: string, id: string, requestId: string | undefined) =>
  setStatus(userId, id, requestId, HeroSlideStatus.DRAFT, 'HERO_SLIDE_UNPUBLISHED');
export const archiveHeroSlide = (userId: string, id: string, requestId: string | undefined) =>
  setStatus(userId, id, requestId, HeroSlideStatus.ARCHIVED, 'HERO_SLIDE_ARCHIVED');

export async function reorderHeroSlides(userId: string, requestId: string | undefined, ids: string[]) {
  await adminAccess(userId, PERMISSION);
  const existing = await prisma.heroSlide.findMany({
    where: { status: { not: HeroSlideStatus.ARCHIVED } },
    orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  assertReorderIds(ids, existing.map((slide) => slide.id));
  await prisma.$transaction(ids.map((id, index) => prisma.heroSlide.update({ where: { id }, data: { displayOrder: index, updatedById: userId } })));
  await writeAudit(prisma, { event: 'HERO_SLIDES_REORDERED', actorId: userId, entityType: 'HeroSlide', entityId: SETTINGS_ID, requestId, permission: PERMISSION, previousState: { order: existing.map((slide) => slide.id) }, nextState: { order: ids } });
  return listAdminHeroSlides(userId);
}

export async function heroCarouselSettingsForAdmin(userId: string) {
  await adminAccess(userId, PERMISSION);
  const value = await prisma.heroCarouselSettings.findUnique({ where: { id: SETTINGS_ID } });
  return value ?? { id: SETTINGS_ID, enabled: true, autoplayMs: HERO_AUTOPLAY_DEFAULT_MS, updatedById: null, updatedAt: null };
}

export async function updateHeroCarouselSettings(userId: string, requestId: string | undefined, input: { enabled: boolean; autoplayMs: number }) {
  await adminAccess(userId, PERMISSION);
  assertAutoplayMs(input.autoplayMs);
  const previous = await prisma.heroCarouselSettings.findUnique({ where: { id: SETTINGS_ID } });
  const saved = await prisma.heroCarouselSettings.upsert({
    where: { id: SETTINGS_ID },
    create: { id: SETTINGS_ID, enabled: input.enabled, autoplayMs: input.autoplayMs, updatedById: userId },
    update: { enabled: input.enabled, autoplayMs: input.autoplayMs, updatedById: userId },
  });
  await writeAudit(prisma, {
    event: 'HERO_CAROUSEL_SETTINGS_UPDATED', actorId: userId, entityType: 'HeroCarouselSettings', entityId: SETTINGS_ID, requestId, permission: PERMISSION,
    ...(previous ? { previousState: { enabled: previous.enabled, autoplayMs: previous.autoplayMs } } : {}),
    nextState: { enabled: saved.enabled, autoplayMs: saved.autoplayMs },
  });
  return saved;
}
