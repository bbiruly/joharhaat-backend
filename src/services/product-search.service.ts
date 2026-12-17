import { Prisma } from '../generated/prisma/client.js';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { storePolicy } from '../config/store.js';
import { sellableVendorWhere, type StorePolicy } from './store-policy.js';
import { brandProductWhere, publicBrandCategorySelect } from './brand.rules.js';
import type { ProductSearchInput } from '../schemas/product-search.schema.js';
import { pagination } from '../utils/pagination.js';

export type PublicCatalogVariantFilter = Pick<Prisma.ProductVariantWhereInput, 'isActive'> &
  Pick<Prisma.ProductVariantWhereInput, 'price'>;

export function buildPublicCatalogProductWhere(
  matchingVariant: PublicCatalogVariantFilter,
  policy: StorePolicy = storePolicy,
): Prisma.ProductWhereInput {
  return {
    isPublished: true,
    vendor: sellableVendorWhere(policy),
    variants: { some: matchingVariant },
  };
}

export async function searchProducts(input: ProductSearchInput) {
  const { page, pageSize, skip } = pagination(input.page, Math.min(input.pageSize, env.MAX_PAGE_SIZE));
  const price: Prisma.DecimalFilter | undefined = input.minPrice !== undefined || input.maxPrice !== undefined ? {
    ...(input.minPrice !== undefined ? { gte: input.minPrice } : {}),
    ...(input.maxPrice !== undefined ? { lte: input.maxPrice } : {}),
  } : undefined;
  const matchingVariant: PublicCatalogVariantFilter = { isActive: true, ...(price ? { price } : {}) };
  const text = input.q ? {
    OR: [
      { name: { contains: input.q, mode: Prisma.QueryMode.insensitive } },
      { description: { contains: input.q, mode: Prisma.QueryMode.insensitive } },
      { artisanStory: { contains: input.q, mode: Prisma.QueryMode.insensitive } },
      { vendor: { businessName: { contains: input.q, mode: Prisma.QueryMode.insensitive } } },
      { vendor: { shgGroupName: { contains: input.q, mode: Prisma.QueryMode.insensitive } } },
      { category: { name: { contains: input.q, mode: Prisma.QueryMode.insensitive } } },
    ],
  } satisfies Prisma.ProductWhereInput : {};
  const where: Prisma.ProductWhereInput = {
    ...buildPublicCatalogProductWhere(matchingVariant),
    ...(input.category ? { category: { slug: input.category, isActive: true } } : {}),
    ...(input.district ? { district: input.district } : {}),
    ...(input.haatDay ? { weeklyHaatDay: input.haatDay } : {}),
    ...text,
    AND: [...(input.brand ? [brandProductWhere(input.brand)] : [])],
  };
  const orderBy: Prisma.ProductOrderByWithRelationInput = input.sort === 'price_asc' ? { minPrice: 'asc' }
    : input.sort === 'price_desc' ? { minPrice: 'desc' }
      : { createdAt: 'desc' };
  const [totalItems, items] = await prisma.$transaction([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy,
      skip,
      take: pageSize,
      include: {
        category: { select: publicBrandCategorySelect },
        vendor: { select: { id: true, businessName: true, shgGroupName: true, district: true } },
        weeklyHaat: { select: { id: true, name: true, day: true, isLive: true } },
        variants: { where: matchingVariant, orderBy: { price: 'asc' } },
        // Cover first, then the vendor's own ordering. Without this the
        // storefront has no product photos at all and the web app fell back
        // to a hardcoded stock image.
        media: { orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }], select: { id: true, url: true, altText: true, isCover: true, sortOrder: true, width: true, height: true } },
      },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  // One aggregate for the whole page rather than a query per card. Hidden
  // reviews are excluded, so a moderated review stops counting immediately.
  const ratings = items.length
    ? await prisma.review.groupBy({
        by: ['productId'],
        where: { productId: { in: items.map((item) => item.id) }, isHidden: false },
        _avg: { rating: true },
        _count: { _all: true },
      })
    : [];
  const ratingByProduct = new Map(
    ratings.map((row) => [
      row.productId,
      {
        // null, not 0 — a product with no reviews has no rating, and 0 would
        // render as a one-star product.
        average: row._avg.rating === null ? null : Number(row._avg.rating.toFixed(2)),
        count: row._count._all,
      },
    ]),
  );

  return {
    items: items.map((item) => ({
      ...item,
      rating: ratingByProduct.get(item.id) ?? { average: null, count: 0 },
    })),
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize),
  };
}
