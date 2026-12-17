import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Prisma } from '../src/generated/prisma/client.js';
import { publicStoreConfig } from '../src/services/store-policy.js';

describe('public store configuration', () => {
  it('tells the web app the mode, the store name, whether the house vendor is set and the free-delivery threshold, and nothing else', () => {
    expect(publicStoreConfig({ mode: 'SINGLE_BRAND', houseVendorId: 'vendor_kolhan' }, 'Kolhan', null)).toEqual({ mode: 'SINGLE_BRAND', name: 'Kolhan', houseVendorConfigured: true, freeDeliveryThreshold: null });
    expect(publicStoreConfig({ mode: 'MARKETPLACE', houseVendorId: null }, 'JoharHaat', null)).toEqual({ mode: 'MARKETPLACE', name: 'JoharHaat', houseVendorConfigured: false, freeDeliveryThreshold: null });
  });
  it('publishes the free-delivery threshold only when delivery rates are switched on', () => {
    const policy = { mode: 'SINGLE_BRAND', houseVendorId: 'vendor_kolhan' } as const;
    // Checkout charges nothing below the threshold only once PIN pricing is on;
    // before that delivery is not configured, so there is no promise to make.
    expect(publicStoreConfig(policy, 'Kolhan', { isPinPricingEnabled: true, freeDeliveryThreshold: new Prisma.Decimal('999') }).freeDeliveryThreshold).toBe('999.00');
    expect(publicStoreConfig(policy, 'Kolhan', { isPinPricingEnabled: false, freeDeliveryThreshold: new Prisma.Decimal('999') }).freeDeliveryThreshold).toBeNull();
  });
  it('reads the delivery settings when serving /store', () => {
    const controller = readFileSync(new URL('../src/controllers/catalog.controller.ts', import.meta.url), 'utf8');
    expect(controller).toContain("prisma.deliverySettings.findUnique({ where: { id: 'default' } })");
  });
  it('is served publicly at /store', () => {
    expect(readFileSync(new URL('../src/routes/api.ts', import.meta.url), 'utf8')).toContain("apiRouter.get('/store', asyncHandler(catalogController.store));");
  });
});
