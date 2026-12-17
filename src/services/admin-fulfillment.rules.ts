import { ApiError } from '../utils/api-error.js';
import type { StorePolicy } from './store-policy.js';

/**
 * Who may fulfil a consignment from the admin panel.
 *
 * In the Kolhan single-brand store the operations team packs and ships the
 * house vendor's consignments from /admin/orders, so nobody has to sign in to
 * the vendor workspace to run the business. A marketplace keeps fulfilment
 * with each vendor, and a consignment that belongs to any other (legacy)
 * vendor is never moved by Kolhan operations.
 */
export function assertHouseFulfillment(policy: StorePolicy, vendorId: string): void {
  if (policy.mode !== 'SINGLE_BRAND') {
    throw new ApiError(409, 'Vendors fulfil their own orders in a marketplace.', 'ADMIN_FULFILLMENT_UNAVAILABLE');
  }
  if (!policy.houseVendorId) {
    throw new ApiError(409, 'Set HOUSE_VENDOR_ID before fulfilling orders from the admin panel.', 'HOUSE_VENDOR_NOT_CONFIGURED');
  }
  if (vendorId !== policy.houseVendorId) {
    throw new ApiError(409, 'This consignment belongs to another vendor.', 'NOT_HOUSE_ORDER');
  }
}

export interface SellerConfig {
  SELLER_LEGAL_NAME?: string | undefined;
  SELLER_GSTIN?: string | undefined;
  SELLER_ADDRESS?: string | undefined;
}

/** Seller block on the shipping label. Unknown details stay empty rather than invented. */
export function shippingSeller(config: SellerConfig, vendorName: string) {
  const value = (raw: string | undefined) => raw?.trim() || null;
  return {
    name: value(config.SELLER_LEGAL_NAME) ?? vendorName,
    gstin: value(config.SELLER_GSTIN),
    address: value(config.SELLER_ADDRESS),
  };
}
