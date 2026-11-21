import { prisma } from '../db/prisma.js';
import { ApiError } from '../utils/api-error.js';
import { writeAudit } from '../utils/audit-log.js';
import { adminAccess } from './admin.service.js';
import { assertBrandHierarchy, brandSlug } from './brand.rules.js';

export interface BrandInput {
  name: string;
  nameHi?: string;
  description?: string;
  descriptionHi?: string;
  parentId?: string | null;
  displayOrder: number;
}

const clean = (value: string | undefined) => value?.trim() || null;
const publicBrandSelect = { id: true, slug: true, name: true, nameHi: true, description: true, descriptionHi: true, parentId: true, displayOrder: true } as const;
const order = [{ displayOrder: 'asc' as const }, { name: 'asc' as const }];

/* ------------------------------------------------------------- storefront */

export function listPublicBrands() {
  return prisma.brand.findMany({ where: { isActive: true }, orderBy: order, select: publicBrandSelect });
}

export async function publicBrand(slug: string) {
  const brand = await prisma.brand.findFirst({
    where: { slug, isActive: true },
    select: {
      ...publicBrandSelect,
      parent: { select: { slug: true, name: true, nameHi: true, isActive: true } },
      children: { where: { isActive: true }, orderBy: order, select: publicBrandSelect },
      categories: { where: { isActive: true }, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }], select: { id: true, slug: true, name: true, nameHi: true } },
    },
  });
  if (!brand) throw new ApiError(404, 'Brand was not found.', 'BRAND_NOT_FOUND');
  const { parent, ...rest } = brand;
  // An inactive parent is hidden from the storefront, so it is not linked.
  return { ...rest, parent: parent?.isActive ? { slug: parent.slug, name: parent.name, nameHi: parent.nameHi } : null };
}

/* ------------------------------------------------------------------ admin */

export async function assertBrandExists(brandId: string | null | undefined): Promise<void> {
  if (!brandId) return;
  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { id: true } });
  if (!brand) throw new ApiError(422, 'The selected brand was not found.', 'BRAND_NOT_FOUND');
}

async function hierarchyFor(id: string | undefined, parentId: string | null) {
  const [parent, childCount] = await Promise.all([
    parentId ? prisma.brand.findUnique({ where: { id: parentId }, select: { parentId: true } }) : Promise.resolve(null),
    id ? prisma.brand.count({ where: { parentId: id } }) : Promise.resolve(0),
  ]);
  assertBrandHierarchy({ ...(id ? { id } : {}), parentId, parent, childCount });
}

async function assertUnique(slug: string, name: string, exceptId?: string) {
  const duplicate = await prisma.brand.findFirst({
    where: { ...(exceptId ? { id: { not: exceptId } } : {}), OR: [{ slug }, { name: { equals: name.trim(), mode: 'insensitive' } }] },
    select: { id: true },
  });
  if (duplicate) throw new ApiError(409, 'A brand with this name already exists.', 'BRAND_EXISTS');
}

export async function adminBrands(userId: string) {
  await adminAccess(userId, 'moderation:manage');
  return prisma.brand.findMany({
    orderBy: order,
    include: { parent: { select: { id: true, name: true } }, _count: { select: { categories: true, children: true } } },
  });
}

export async function createBrand(userId: string, requestId: string | undefined, input: BrandInput) {
  await adminAccess(userId, 'moderation:manage');
  const slug = brandSlug(input.name);
  const parentId = input.parentId ?? null;
  await assertUnique(slug, input.name);
  await hierarchyFor(undefined, parentId);
  const brand = await prisma.brand.create({
    data: { slug, name: input.name.trim(), nameHi: clean(input.nameHi), description: clean(input.description), descriptionHi: clean(input.descriptionHi), parentId, displayOrder: input.displayOrder },
  });
  await writeAudit(prisma, { event: 'BRAND_CREATED', actorId: userId, entityType: 'Brand', entityId: brand.id, requestId, permission: 'moderation:manage', nextState: { slug: brand.slug, name: brand.name, parentId: brand.parentId } });
  return brand;
}

export async function updateBrand(userId: string, id: string, requestId: string | undefined, input: BrandInput) {
  await adminAccess(userId, 'moderation:manage');
  const previous = await prisma.brand.findUnique({ where: { id } });
  if (!previous) throw new ApiError(404, 'Brand was not found.', 'BRAND_NOT_FOUND');
  const slug = brandSlug(input.name);
  const parentId = input.parentId === undefined ? previous.parentId : input.parentId;
  await assertUnique(slug, input.name, id);
  await hierarchyFor(id, parentId);
  const brand = await prisma.brand.update({
    where: { id },
    data: { slug, name: input.name.trim(), nameHi: clean(input.nameHi), description: clean(input.description), descriptionHi: clean(input.descriptionHi), parentId, displayOrder: input.displayOrder },
  });
  await writeAudit(prisma, { event: 'BRAND_UPDATED', actorId: userId, entityType: 'Brand', entityId: id, requestId, permission: 'moderation:manage', previousState: { slug: previous.slug, name: previous.name, parentId: previous.parentId }, nextState: { slug: brand.slug, name: brand.name, parentId: brand.parentId } });
  return brand;
}

export async function setBrandActive(userId: string, id: string, requestId: string | undefined, isActive: boolean) {
  await adminAccess(userId, 'moderation:manage');
  const previous = await prisma.brand.findUnique({ where: { id } });
  if (!previous) throw new ApiError(404, 'Brand was not found.', 'BRAND_NOT_FOUND');
  const brand = await prisma.brand.update({ where: { id }, data: { isActive } });
  await writeAudit(prisma, { event: 'BRAND_UPDATED', actorId: userId, entityType: 'Brand', entityId: id, requestId, permission: 'moderation:manage', previousState: { isActive: previous.isActive }, nextState: { isActive } });
  return brand;
}
