import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertHouseFulfillment, shippingSeller } from '../src/services/admin-fulfillment.rules.js';
import type { StorePolicy } from '../src/services/store-policy.js';
import { ApiError } from '../src/utils/api-error.js';

function codeOf(run: () => void): string | undefined {
  try { run(); } catch (error) { return error instanceof ApiError ? error.code : 'NOT_API_ERROR'; }
  return undefined;
}
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const brand: StorePolicy = { mode: 'SINGLE_BRAND', houseVendorId: 'vendor_kolhan' };

describe('admin fulfillment scope', () => {
  it('lets operations fulfil the house vendor’s consignments', () => {
    expect(codeOf(() => assertHouseFulfillment(brand, 'vendor_kolhan'))).toBeUndefined();
  });
  it('refuses another vendor’s consignment', () => {
    expect(codeOf(() => assertHouseFulfillment(brand, 'vendor_old_shg'))).toBe('NOT_HOUSE_ORDER');
  });
  it('needs the house vendor to be configured', () => {
    expect(codeOf(() => assertHouseFulfillment({ mode: 'SINGLE_BRAND', houseVendorId: null }, 'vendor_kolhan'))).toBe('HOUSE_VENDOR_NOT_CONFIGURED');
  });
  it('is not available in a marketplace, where vendors fulfil their own orders', () => {
    expect(codeOf(() => assertHouseFulfillment({ mode: 'MARKETPLACE', houseVendorId: 'vendor_kolhan' }, 'vendor_kolhan'))).toBe('ADMIN_FULFILLMENT_UNAVAILABLE');
  });
});

describe('shipping label seller', () => {
  it('uses the configured legal seller details', () => {
    expect(shippingSeller({ SELLER_LEGAL_NAME: 'Kolhan Pvt Ltd', SELLER_GSTIN: '20ABCDE1234F1Z5', SELLER_ADDRESS: 'Jamshedpur' }, 'Kolhan')).toEqual({ name: 'Kolhan Pvt Ltd', gstin: '20ABCDE1234F1Z5', address: 'Jamshedpur' });
  });
  it('falls back to the vendor name and leaves unknown details empty, never invented', () => {
    expect(shippingSeller({}, 'Kolhan')).toEqual({ name: 'Kolhan', gstin: null, address: null });
    expect(shippingSeller({ SELLER_LEGAL_NAME: '  ', SELLER_GSTIN: '' }, 'Kolhan')).toEqual({ name: 'Kolhan', gstin: null, address: null });
  });
});

describe('admin fulfillment wiring', () => {
  const service = () => source('src/services/admin-fulfillment.service.ts');
  const bodyOf = (text: string, name: string) => {
    const start = text.indexOf(`export async function ${name}(`);
    expect(start).toBeGreaterThan(-1);
    return text.slice(start, text.indexOf('\n}', start));
  };
  it('checks permission, then house scope, before changing the consignment', () => {
    const body = bodyOf(service(), 'fulfillOrder');
    const access = body.indexOf("await adminAccess(userId, 'orders:manage')");
    const scope = body.indexOf('assertHouseFulfillment(storePolicy, target.vendorId)');
    const transition = body.indexOf('transitionVendorOrderFor(');
    expect(access).toBeGreaterThan(-1);
    expect(scope).toBeGreaterThan(access);
    expect(transition).toBeGreaterThan(scope);
  });
  it('audits every fulfillment change inside the transition transaction', () => {
    const body = bodyOf(service(), 'fulfillOrder');
    expect(body).toContain("auditRow({ event: 'ORDER_FULFILLMENT_UPDATED'");
    expect(body).toContain("logAudit({ event: 'ORDER_FULFILLMENT_UPDATED'");
  });
  it('the shipping label is permission- and house-scoped too', () => {
    const body = bodyOf(service(), 'houseShippingLabel');
    expect(body).toContain("await adminAccess(userId, 'orders:manage')");
    expect(body).toContain('assertHouseFulfillment(storePolicy, target.vendorId)');
  });
  it('vendors and operations share one transition rule', () => {
    const vendor = source('src/services/vendor.service.ts');
    expect(bodyOf(vendor, 'transitionOrder')).toContain("transitionVendorOrderFor(vendor.id, userId, id, status, shipment, 'Updated by vendor.')");
    expect(bodyOf(vendor, 'transitionVendorOrderFor')).toContain('assertVendorOrderTransition(');
  });
  it('exposes admin routes behind the ADMIN role', () => {
    const routes = source('src/routes/api.ts').split('\n');
    for (const route of ["post('/admin/orders/:id/fulfillment'", "get('/admin/orders/:id/shipping-label'"]) {
      const line = routes.find((item) => item.includes(route));
      expect(line).toBeTruthy();
      expect(line).toContain('authorize(UserRole.ADMIN)');
    }
    expect(routes.find((item) => item.includes("post('/admin/orders/:id/fulfillment'"))).toContain("z.enum(['PACKED','SHIPPED','DELIVERED','RTO','CANCELLED'])");
  });
});
