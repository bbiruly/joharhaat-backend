import { ApiError } from '../utils/api-error.js';

/**
 * Packaged-goods declarations for Kolhan products.
 *
 * An Indian e-commerce listing for a pre-packaged product has to show the
 * declarations printed on the pack: manufacturer or packer name and address,
 * country of origin, consumer-care details, net quantity and MRP. These rules
 * keep a product from going live without them, and keep the selling price at
 * or below MRP. Confirm the exact list with a compliance adviser; this is the
 * floor the store enforces, not legal advice.
 */

export function assertVariantPricing(variants: readonly { sku: string; price: number; mrp?: number | null | undefined }[]): void {
  for (const variant of variants) {
    if (variant.mrp !== null && variant.mrp !== undefined && variant.price > variant.mrp) {
      throw new ApiError(422, `The selling price of ${variant.sku.trim().toUpperCase()} is above its MRP.`, 'PRICE_ABOVE_MRP');
    }
  }
}

export interface DeclarationInput {
  manufacturerName?: string | null | undefined;
  manufacturerAddress?: string | null | undefined;
  countryOfOrigin?: string | null | undefined;
  customerCare?: string | null | undefined;
  variants: readonly { netQuantity?: string | null | undefined; mrp?: number | string | null | undefined | { toString(): string } }[];
}

const blank = (value: unknown) => value === null || value === undefined || String(value).trim() === '';

export function missingDeclarations(input: DeclarationInput): string[] {
  const missing: string[] = [];
  for (const field of ['manufacturerName', 'manufacturerAddress', 'countryOfOrigin', 'customerCare'] as const) {
    if (blank(input[field])) missing.push(field);
  }
  if (input.variants.some((variant) => blank(variant.netQuantity))) missing.push('variants.netQuantity');
  if (input.variants.some((variant) => blank(variant.mrp))) missing.push('variants.mrp');
  return missing;
}

export function assertDeclarations(input: DeclarationInput): void {
  const missing = missingDeclarations(input);
  if (missing.length) {
    throw new ApiError(422, 'Add the packaged-goods declarations before publishing.', 'PRODUCT_DECLARATIONS_REQUIRED', { missing });
  }
}
