import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { publicStoreConfig } from '../src/services/store-policy.js';

describe('public store configuration', () => {
  it('tells the web app the mode, the store name and whether the house vendor is set, and nothing else', () => {
    expect(publicStoreConfig({ mode: 'SINGLE_BRAND', houseVendorId: 'vendor_kolhan' }, 'Kolhan')).toEqual({ mode: 'SINGLE_BRAND', name: 'Kolhan', houseVendorConfigured: true });
    expect(publicStoreConfig({ mode: 'MARKETPLACE', houseVendorId: null }, 'JoharHaat')).toEqual({ mode: 'MARKETPLACE', name: 'JoharHaat', houseVendorConfigured: false });
  });
  it('is served publicly at /store', () => {
    expect(readFileSync(new URL('../src/routes/api.ts', import.meta.url), 'utf8')).toContain("apiRouter.get('/store', asyncHandler(catalogController.store));");
  });
});
