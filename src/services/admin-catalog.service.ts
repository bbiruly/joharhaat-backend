import { Prisma, ProductLifecycleStatus } from '../generated/prisma/client.js';
import { storePolicy } from '../config/store.js';
import { prisma } from '../db/prisma.js';
import { ApiError } from '../utils/api-error.js';
import { auditRow, logAudit, writeAudit } from '../utils/audit-log.js';
import { adminAccess } from './admin.service.js';
import { adminProductEditable, assertPublishable, catalogStateChange, requireHouseVendor, type CatalogAction } from './admin-catalog.rules.js';
import { objectStorage } from './storage.service.js';
import { createProductFor, updateProductFor, updateStockFor, type ProductInput, type ProductUpdateInput } from './vendor.service.js';

/**
 * The Kolhan catalog, managed by operations from the admin panel.
 *
 * Products belong to the house vendor, so checkout, stock reservations and
 * fulfilment treat them exactly like any vendor's. The difference is the
 * workflow: there is no review queue (the operator is the approver), a
 * product is published directly, and edits do not unpublish it. Publishing
 * requires a variant, a photo and the HSN/GST classification checkout needs.
 */

interface TaxInput { taxHsnCode?: string | null; gstRate?: number | null }
export type CatalogProductInput = Omit<ProductInput, 'submitForReview'> & TaxInput & { publish?: boolean };
export type CatalogProductUpdateInput = Omit<ProductUpdateInput, 'submitForReview'> & TaxInput;

const include = {
  variants: { orderBy: { price: 'asc' as const } },
  media: { orderBy: { sortOrder: 'asc' as const } },
  category: { include: { brand: { select: { id: true, name: true, slug: true } } } },
};

function taxState(input: TaxInput) {
  return {
    taxHsnCode: input.taxHsnCode?.trim() || null,
    gstRate: input.gstRate === null || input.gstRate === undefined ? null : new Prisma.Decimal(input.gstRate),
  };
}

/**
 * What a create or update request would leave on the product. A field the
 * request leaves out keeps its stored value, so `stored` fills those gaps
 * when an edit is checked against the publishing rules.
 */
function publishable(input: CatalogProductInput | CatalogProductUpdateInput, stored?: Awaited<ReturnType<typeof catalogProduct>>) {
  const pick = <K extends 'manufacturerName' | 'manufacturerAddress' | 'countryOfOrigin' | 'customerCare'>(key: K) => (input[key] === undefined ? stored?.[key] ?? null : input[key]);
  const storedVariant = (id: string | undefined) => stored?.variants.find((variant) => variant.id === id);
  return {
    variantCount: input.variants.length,
    mediaCount: input.media?.length ?? 0,
    taxHsnCode: input.taxHsnCode?.trim() || null,
    gstRate: input.gstRate ?? null,
    declarations: {
      manufacturerName: pick('manufacturerName'),
      manufacturerAddress: pick('manufacturerAddress'),
      countryOfOrigin: pick('countryOfOrigin'),
      customerCare: pick('customerCare'),
      variants: input.variants.map((variant) => {
        const previous = storedVariant('id' in variant ? variant.id : undefined);
        return {
          netQuantity: variant.netQuantity === undefined ? previous?.netQuantity ?? null : variant.netQuantity,
          mrp: variant.mrp === undefined ? previous?.mrp ?? null : variant.mrp,
        };
      }),
    },
  };
}

export async function catalogProducts(userId: string) {
  await adminAccess(userId, 'moderation:manage');
  const vendorId = requireHouseVendor(storePolicy);
  return prisma.product.findMany({ where: { vendorId }, include, orderBy: { updatedAt: 'desc' } });
}

export async function catalogProduct(userId: string, id: string) {
  await adminAccess(userId, 'moderation:manage');
  const vendorId = requireHouseVendor(storePolicy);
  const product = await prisma.product.findFirst({ where: { id, vendorId }, include });
  if (!product) throw new ApiError(404, 'Product was not found.', 'PRODUCT_NOT_FOUND');
  return product;
}

export async function createCatalogProduct(userId: string, requestId: string | undefined, input: CatalogProductInput) {
  await adminAccess(userId, 'moderation:manage');
  const vendorId = requireHouseVendor(storePolicy);
  if (input.publish) assertPublishable(publishable(input));
  const product = await createProductFor(vendorId, input, {
    ...(input.publish
      ? { lifecycleStatus: ProductLifecycleStatus.APPROVED, isPublished: true, reviewedAt: new Date(), reviewerId: userId }
      : { lifecycleStatus: ProductLifecycleStatus.DRAFT, isPublished: false }),
    submittedAt: null,
    ...taxState(input),
  }, userId);
  await writeAudit(prisma, { event: 'CATALOG_PRODUCT_CREATED', actorId: userId, entityType: 'Product', entityId: product.id, requestId, permission: 'moderation:manage', nextState: { name: product.name, isPublished: product.isPublished } });
  return catalogProduct(userId, product.id);
}

export async function updateCatalogProduct(userId: string, requestId: string | undefined, id: string, input: CatalogProductUpdateInput) {
  await adminAccess(userId, 'moderation:manage');
  const vendorId = requireHouseVendor(storePolicy);
  const stored = await catalogProduct(userId, id);
  const product = await updateProductFor(vendorId, id, input, {
    uploaderId: userId,
    confirmExistingMedia: false,
    state: (current) => {
      adminProductEditable(current.lifecycleStatus);
      // A live product must stay sellable after the edit.
      if (current.isPublished) assertPublishable(publishable(input, stored));
      return { lifecycleStatus: current.lifecycleStatus, isPublished: current.isPublished, ...taxState(input) };
    },
  });
  await writeAudit(prisma, { event: 'CATALOG_PRODUCT_UPDATED', actorId: userId, entityType: 'Product', entityId: id, requestId, permission: 'moderation:manage', nextState: { name: product.name, variants: product.variants.length, photos: product.media.length } });
  return catalogProduct(userId, id);
}

export async function changeCatalogProductState(userId: string, requestId: string | undefined, id: string, action: CatalogAction) {
  await adminAccess(userId, 'moderation:manage');
  const vendorId = requireHouseVendor(storePolicy);
  const result = await prisma.$transaction(async (tx) => {
    const product = await tx.product.findFirst({ where: { id, vendorId }, include: { variants: { where: { isActive: true } }, media: true } });
    if (!product) throw new ApiError(404, 'Product was not found.', 'PRODUCT_NOT_FOUND');
    const change = catalogStateChange(action, product.lifecycleStatus);
    if (action === 'publish') {
      assertPublishable({ variantCount: product.variants.length, mediaCount: product.media.length, taxHsnCode: product.taxHsnCode, gstRate: product.gstRate === null ? null : Number(product.gstRate), declarations: product });
    }
    await tx.product.update({ where: { id }, data: { ...change, ...(action === 'publish' ? { reviewedAt: new Date(), reviewerId: userId, moderationReason: null } : {}) } });
    await tx.adminAuditLog.create({ data: auditRow({ event: 'CATALOG_PRODUCT_STATE_CHANGED', actorId: userId, entityType: 'Product', entityId: id, requestId, permission: 'moderation:manage', previousState: { lifecycleStatus: product.lifecycleStatus, isPublished: product.isPublished }, nextState: change }) });
    return change;
  });
  logAudit({ event: 'CATALOG_PRODUCT_STATE_CHANGED', actorId: userId, entityType: 'Product', entityId: id, requestId });
  return { id, ...result };
}

export async function updateCatalogStock(userId: string, requestId: string | undefined, variantId: string, stock: number, expectedVersion?: number) {
  await adminAccess(userId, 'moderation:manage');
  const vendorId = requireHouseVendor(storePolicy);
  const variant = await updateStockFor(vendorId, variantId, stock, expectedVersion);
  await writeAudit(prisma, { event: 'CATALOG_STOCK_UPDATED', actorId: userId, entityType: 'ProductVariant', entityId: variantId, requestId, permission: 'moderation:manage', nextState: { stock: variant.stock, version: variant.version } });
  return variant;
}

export async function presignCatalogUpload(userId: string, input: { fileName: string; mimeType: string; size: number }) {
  await adminAccess(userId, 'moderation:manage');
  requireHouseVendor(storePolicy);
  return objectStorage.createPresignedUpload({ ...input, category: 'product', ownerId: userId });
}
