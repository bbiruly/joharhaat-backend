import { VerificationStatus } from '../generated/prisma/enums.js';
import { ApiError } from '../utils/api-error.js';

/**
 * How the storefront sells.
 *
 * `SINGLE_BRAND` is Kolhan: one company sells its own brands (Fuzz Beauty Bar,
 * Safai+) through one internal "house" vendor. There is no platform commission,
 * no public seller onboarding and no vendor payout requests, because the money
 * is already the company's own.
 *
 * `MARKETPLACE` keeps the original multi-vendor JoharHaat behaviour.
 *
 * The house vendor is still an ordinary `Vendor` row, so checkout, tax
 * snapshots, fulfilment and influencer commissions keep working unchanged.
 */
export type StoreMode = 'SINGLE_BRAND' | 'MARKETPLACE';

export interface StorePolicy {
  readonly mode: StoreMode;
  /** The vendor that sells on behalf of the brand. Null until configured. */
  readonly houseVendorId: string | null;
}

export function resolveStorePolicy(input: { STORE_MODE: StoreMode; HOUSE_VENDOR_ID?: string | undefined }): StorePolicy {
  const houseVendorId = input.HOUSE_VENDOR_ID?.trim() || null;
  return { mode: input.STORE_MODE, houseVendorId };
}

/** A single-brand store keeps every rupee; commission only exists between a platform and third-party sellers. */
export function platformCommissionRate(policy: StorePolicy, configuredRate: number): number {
  return policy.mode === 'SINGLE_BRAND' ? 0 : configuredRate;
}

/**
 * Vendor onboarding stays open in a single-brand store only until the house
 * vendor is configured. The brand's own vendor account is created through the
 * same application and approval flow, so closing it earlier would make the
 * house vendor impossible to create.
 */
export function isVendorOnboardingOpen(policy: StorePolicy): boolean {
  return policy.mode === 'MARKETPLACE' || policy.houseVendorId === null;
}

export function assertVendorOnboardingOpen(policy: StorePolicy): void {
  if (!isVendorOnboardingOpen(policy)) {
    throw new ApiError(403, 'This store does not accept new sellers.', 'VENDOR_ONBOARDING_CLOSED');
  }
}

export function assertVendorPayoutsEnabled(policy: StorePolicy): void {
  if (policy.mode === 'SINGLE_BRAND') {
    throw new ApiError(403, 'Seller payouts are not used by this store.', 'VENDOR_PAYOUTS_DISABLED');
  }
}

/** Prisma `vendor` filter for anything a customer can see or buy. */
export function sellableVendorWhere(policy: StorePolicy): { verificationStatus: typeof VerificationStatus.VERIFIED; id?: string } {
  return policy.mode === 'SINGLE_BRAND' && policy.houseVendorId
    ? { verificationStatus: VerificationStatus.VERIFIED, id: policy.houseVendorId }
    : { verificationStatus: VerificationStatus.VERIFIED };
}

/** The same rule as `sellableVendorWhere`, for a vendor row already loaded. */
export function isSellableVendor(policy: StorePolicy, vendor: { id: string; verificationStatus: string }): boolean {
  if (vendor.verificationStatus !== VerificationStatus.VERIFIED) return false;
  return !(policy.mode === 'SINGLE_BRAND' && policy.houseVendorId && vendor.id !== policy.houseVendorId);
}

/**
 * What the web app may know about the store: enough to show or hide
 * marketplace-only screens. The house vendor's id is not exposed.
 */
/**
 * What the web app may know about the store. `freeDeliveryThreshold` is the
 * order value from which checkout charges no delivery fee, as a two-decimal
 * string. It is null unless PIN pricing is on: until then checkout cannot
 * quote delivery at all, so the storefront has no free-delivery promise to make.
 */
export function publicStoreConfig(
  policy: StorePolicy,
  name: string,
  delivery: { isPinPricingEnabled: boolean; freeDeliveryThreshold: { toFixed(digits: number): string } } | null,
) {
  return {
    mode: policy.mode,
    name,
    houseVendorConfigured: policy.houseVendorId !== null,
    freeDeliveryThreshold: delivery?.isPinPricingEnabled ? delivery.freeDeliveryThreshold.toFixed(2) : null,
  };
}
