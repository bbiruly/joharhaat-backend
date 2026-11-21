import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertVendorOnboardingOpen,
  assertVendorPayoutsEnabled,
  isSellableVendor,
  isVendorOnboardingOpen,
  platformCommissionRate,
  resolveStorePolicy,
  sellableVendorWhere,
  type StorePolicy,
} from '../src/services/store-policy.js';
import { buildPublicCatalogProductWhere } from '../src/services/product-search.service.js';
import { ApiError } from '../src/utils/api-error.js';

const marketplace: StorePolicy = { mode: 'MARKETPLACE', houseVendorId: null };
const brandBootstrap: StorePolicy = { mode: 'SINGLE_BRAND', houseVendorId: null };
const brand: StorePolicy = { mode: 'SINGLE_BRAND', houseVendorId: 'vendor_kolhan' };

function codeOf(run: () => void): string | undefined {
  try { run(); } catch (error) { return error instanceof ApiError ? error.code : 'NOT_API_ERROR'; }
  return undefined;
}

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('store policy resolution', () => {
  it('treats a blank house vendor id as not configured', () => {
    expect(resolveStorePolicy({ STORE_MODE: 'SINGLE_BRAND', HOUSE_VENDOR_ID: '  ' })).toEqual(brandBootstrap);
  });
  it('keeps a configured house vendor id', () => {
    expect(resolveStorePolicy({ STORE_MODE: 'SINGLE_BRAND', HOUSE_VENDOR_ID: ' vendor_kolhan ' })).toEqual(brand);
  });
});

describe('platform commission', () => {
  it('is zero for a single-brand store whatever is configured', () => {
    expect(platformCommissionRate(brand, 0.1)).toBe(0);
    expect(platformCommissionRate(brandBootstrap, 0.1)).toBe(0);
  });
  it('keeps the configured rate for a marketplace', () => {
    expect(platformCommissionRate(marketplace, 0.1)).toBe(0.1);
  });
});

describe('vendor onboarding', () => {
  it('stays open in a marketplace', () => {
    expect(isVendorOnboardingOpen(marketplace)).toBe(true);
    expect(codeOf(() => assertVendorOnboardingOpen(marketplace))).toBeUndefined();
  });
  it('stays open in a single-brand store until the house vendor exists', () => {
    expect(isVendorOnboardingOpen(brandBootstrap)).toBe(true);
  });
  it('closes once the house vendor is configured', () => {
    expect(codeOf(() => assertVendorOnboardingOpen(brand))).toBe('VENDOR_ONBOARDING_CLOSED');
  });
});

describe('vendor payout requests', () => {
  it('are refused in a single-brand store', () => {
    expect(codeOf(() => assertVendorPayoutsEnabled(brand))).toBe('VENDOR_PAYOUTS_DISABLED');
    expect(codeOf(() => assertVendorPayoutsEnabled(brandBootstrap))).toBe('VENDOR_PAYOUTS_DISABLED');
  });
  it('remain available in a marketplace', () => {
    expect(codeOf(() => assertVendorPayoutsEnabled(marketplace))).toBeUndefined();
  });
});

describe('sellable vendors', () => {
  it('limits a configured single-brand store to the house vendor', () => {
    expect(sellableVendorWhere(brand)).toEqual({ verificationStatus: 'VERIFIED', id: 'vendor_kolhan' });
    expect(isSellableVendor(brand, { id: 'vendor_kolhan', verificationStatus: 'VERIFIED' })).toBe(true);
    expect(isSellableVendor(brand, { id: 'vendor_old_shg', verificationStatus: 'VERIFIED' })).toBe(false);
  });
  it('never sells from an unverified vendor', () => {
    expect(isSellableVendor(brand, { id: 'vendor_kolhan', verificationStatus: 'HOLD' })).toBe(false);
    expect(isSellableVendor(marketplace, { id: 'any', verificationStatus: 'PENDING' })).toBe(false);
  });
  it('accepts any verified vendor until a house vendor is configured', () => {
    expect(sellableVendorWhere(brandBootstrap)).toEqual({ verificationStatus: 'VERIFIED' });
    expect(isSellableVendor(brandBootstrap, { id: 'any', verificationStatus: 'VERIFIED' })).toBe(true);
  });
  it('is applied to public catalog search', () => {
    expect(buildPublicCatalogProductWhere({ isActive: true }, brand).vendor).toEqual({ verificationStatus: 'VERIFIED', id: 'vendor_kolhan' });
  });
});

describe('single-brand rules are enforced where customers and vendors act', () => {
  it('product detail, cart, quote and checkout use the shared sellable-vendor rule', () => {
    expect(source('src/controllers/catalog.controller.ts')).toContain('sellableVendorWhere(storePolicy)');
    expect(source('src/services/customer.service.ts')).toContain('isSellableVendor(storePolicy, variant.product.vendor)');
    const checkout = source('src/services/checkout.service.ts');
    expect(checkout.match(/isSellableVendor\(storePolicy, variant\.product\.vendor\)/g)?.length).toBe(2);
    expect(checkout).not.toContain('vendor.verificationStatus !== VerificationStatus.VERIFIED');
  });
  it('checkout records commission through the store policy', () => {
    const checkout = source('src/services/checkout.service.ts');
    expect(checkout).toContain('platformCommissionRate(storePolicy, env.ADMIN_COMMISSION_RATE)');
    expect(checkout).not.toContain('group.gmv.mul(env.ADMIN_COMMISSION_RATE)');
  });
  it('vendor applications are refused before any lookup once onboarding is closed', () => {
    const vendor = source('src/services/vendor.service.ts');
    const start = vendor.indexOf('export async function submitApplication');
    const body = vendor.slice(start, vendor.indexOf('\n}', start));
    expect(body.indexOf('assertVendorOnboardingOpen(storePolicy)')).toBeGreaterThan(-1);
    expect(body.indexOf('assertVendorOnboardingOpen(storePolicy)')).toBeLessThan(body.indexOf('prisma.'));
  });
  it('approving an application is refused once onboarding is closed', () => {
    const admin = source('src/services/admin.service.ts');
    const start = admin.indexOf('export async function moderate(');
    const body = admin.slice(start, admin.indexOf('prisma.$transaction', start));
    expect(body).toContain('if (status === ModerationStatus.APPROVED) assertVendorOnboardingOpen(storePolicy);');
  });
  it('payout requests are refused before the vendor is loaded', () => {
    const vendor = source('src/services/vendor.service.ts');
    const start = vendor.indexOf('export async function requestPayout');
    const body = vendor.slice(start, vendor.indexOf('\n}', start));
    expect(body.indexOf('assertVendorPayoutsEnabled(storePolicy)')).toBeGreaterThan(-1);
    expect(body.indexOf('assertVendorPayoutsEnabled(storePolicy)')).toBeLessThan(body.indexOf('vendorFor('));
  });
});
