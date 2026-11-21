import { ApiError } from '../utils/api-error.js';

/**
 * Brand rules, kept free of Prisma calls so they can be tested directly.
 *
 * Kolhan is the parent brand and Fuzz Beauty Bar and Safai+ are its
 * sub-brands. The hierarchy is one level deep: a parent brand has no parent,
 * and a sub-brand has no children. Products take their brand from their
 * category, so assigning a category to a brand brands every product in it.
 */

export function brandSlug(name: string): string {
  const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  if (!slug) throw new ApiError(422, 'Brand name must contain letters or numbers.', 'BRAND_SLUG_INVALID');
  return slug;
}

export interface BrandHierarchyInput {
  /** The brand being saved; absent when creating. */
  id?: string;
  parentId: string | null;
  /** The loaded parent row, or null when `parentId` matched nothing. */
  parent: { parentId: string | null } | null;
  /** How many sub-brands the brand being saved already has. */
  childCount: number;
}

export function assertBrandHierarchy(input: BrandHierarchyInput): void {
  if (input.parentId === null) return;
  const invalid = (message: string) => new ApiError(422, message, 'BRAND_PARENT_INVALID');
  if (input.id && input.parentId === input.id) throw invalid('A brand cannot be its own parent.');
  if (!input.parent) throw invalid('The parent brand was not found.');
  if (input.parent.parentId !== null) throw invalid('A sub-brand cannot have its own sub-brands.');
  if (input.childCount > 0) throw invalid('A brand with sub-brands cannot be placed under another brand.');
}

/** Products whose category belongs to the brand or to one of its sub-brands. */
export function brandProductWhere(slug: string) {
  return {
    category: { brand: { isActive: true, OR: [{ slug }, { parent: { slug } }] } },
  };
}

/** Category fields the storefront needs on every product, including its brand. */
export const publicBrandCategorySelect = {
  id: true,
  name: true,
  slug: true,
  brand: { select: { id: true, slug: true, name: true, nameHi: true } },
} as const;
