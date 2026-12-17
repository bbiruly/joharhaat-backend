import { ProductLifecycleStatus } from '../generated/prisma/enums.js';
import { ApiError } from '../utils/api-error.js';
import type { StorePolicy } from './store-policy.js';
import { assertDeclarations, type DeclarationInput } from './product-declarations.rules.js';

/**
 * Rules for Kolhan operations managing the house catalog from the admin
 * panel. There is no review queue here: the operator is the approver, so a
 * product is published directly, but only when it can actually be sold.
 */

export function requireHouseVendor(policy: StorePolicy): string {
  if (policy.mode !== 'SINGLE_BRAND') {
    throw new ApiError(409, 'Vendors manage their own products in a marketplace.', 'ADMIN_CATALOG_UNAVAILABLE');
  }
  if (!policy.houseVendorId) {
    throw new ApiError(409, 'Set HOUSE_VENDOR_ID before managing products from the admin panel.', 'HOUSE_VENDOR_NOT_CONFIGURED');
  }
  return policy.houseVendorId;
}

export function assertPublishable(input: { variantCount: number; mediaCount: number; taxHsnCode: string | null; gstRate: number | null; declarations: DeclarationInput }): void {
  if (input.variantCount < 1 || input.mediaCount < 1) {
    throw new ApiError(422, 'A product needs at least one variant and one photo before it is published.', 'PRODUCT_INCOMPLETE');
  }
  // Checkout refuses a product without both, so publishing one would put an
  // item on the shelf that nobody can buy.
  if (!input.taxHsnCode || input.gstRate === null) {
    throw new ApiError(422, 'Add the HSN code and GST rate before publishing.', 'PRODUCT_TAX_REQUIRED');
  }
  assertDeclarations(input.declarations);
}

export type CatalogAction = 'publish' | 'unpublish' | 'archive';

export function adminProductEditable(status: string): void {
  if (status === ProductLifecycleStatus.ARCHIVED) {
    throw new ApiError(409, 'Archived products cannot be edited.', 'PRODUCT_NOT_EDITABLE');
  }
}

export function catalogStateChange(action: CatalogAction, current: string) {
  adminProductEditable(current);
  if (action === 'publish') return { lifecycleStatus: ProductLifecycleStatus.APPROVED, isPublished: true };
  if (action === 'unpublish') return { lifecycleStatus: ProductLifecycleStatus.DRAFT, isPublished: false };
  return { lifecycleStatus: ProductLifecycleStatus.ARCHIVED, isPublished: false };
}

/**
 * Photos already on the product are not re-confirmed against the operator's
 * uploads (the vendor may have uploaded them), so their object key must not
 * change — otherwise a request could attach any stored object by reusing an id.
 */
export function assertExistingMediaUnchanged(submitted: readonly { id?: string; objectKey: string }[], existing: ReadonlyMap<string, string>): void {
  for (const media of submitted) {
    if (media.id && existing.get(media.id) !== media.objectKey) {
      throw new ApiError(422, 'An existing photo cannot be replaced in place. Remove it and upload a new one.', 'PRODUCT_MEDIA_KEY_MISMATCH');
    }
  }
}
