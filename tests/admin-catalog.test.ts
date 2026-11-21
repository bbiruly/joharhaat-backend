import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  adminProductEditable,
  assertExistingMediaUnchanged,
  assertPublishable,
  catalogStateChange,
  requireHouseVendor,
} from '../src/services/admin-catalog.rules.js';
import { ApiError } from '../src/utils/api-error.js';

function codeOf(run: () => unknown): string | undefined {
  try { run(); } catch (error) { return error instanceof ApiError ? error.code : 'NOT_API_ERROR'; }
  return undefined;
}
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const complete = {
  variantCount: 1, mediaCount: 1, taxHsnCode: '34011110', gstRate: 18,
  declarations: { manufacturerName: 'Kolhan', manufacturerAddress: 'Jamshedpur', countryOfOrigin: 'India', customerCare: 'care@kolhan.example', variants: [{ netQuantity: '100 g', mrp: 150 }] },
};

describe('house catalog scope', () => {
  it('returns the house vendor in a configured single-brand store', () => {
    expect(requireHouseVendor({ mode: 'SINGLE_BRAND', houseVendorId: 'vendor_kolhan' })).toBe('vendor_kolhan');
  });
  it('needs the house vendor to be configured', () => {
    expect(codeOf(() => requireHouseVendor({ mode: 'SINGLE_BRAND', houseVendorId: null }))).toBe('HOUSE_VENDOR_NOT_CONFIGURED');
  });
  it('is not available in a marketplace', () => {
    expect(codeOf(() => requireHouseVendor({ mode: 'MARKETPLACE', houseVendorId: 'vendor_kolhan' }))).toBe('ADMIN_CATALOG_UNAVAILABLE');
  });
});

describe('publishing', () => {
  it('needs a variant and a photo', () => {
    expect(codeOf(() => assertPublishable({ ...complete, variantCount: 0 }))).toBe('PRODUCT_INCOMPLETE');
    expect(codeOf(() => assertPublishable({ ...complete, mediaCount: 0 }))).toBe('PRODUCT_INCOMPLETE');
  });
  it('needs HSN and GST, because checkout refuses a product without them', () => {
    expect(codeOf(() => assertPublishable({ ...complete, taxHsnCode: null }))).toBe('PRODUCT_TAX_REQUIRED');
    expect(codeOf(() => assertPublishable({ ...complete, gstRate: null }))).toBe('PRODUCT_TAX_REQUIRED');
  });
  it('accepts a complete product, including a 0% GST rate', () => {
    expect(codeOf(() => assertPublishable(complete))).toBeUndefined();
    expect(codeOf(() => assertPublishable({ ...complete, gstRate: 0 }))).toBeUndefined();
  });
});

describe('catalog state changes', () => {
  it('publishes as approved and visible', () => {
    expect(catalogStateChange('publish', 'DRAFT')).toEqual({ lifecycleStatus: 'APPROVED', isPublished: true });
    expect(catalogStateChange('publish', 'PENDING_REVIEW')).toEqual({ lifecycleStatus: 'APPROVED', isPublished: true });
  });
  it('unpublishes back to a hidden draft', () => {
    expect(catalogStateChange('unpublish', 'APPROVED')).toEqual({ lifecycleStatus: 'DRAFT', isPublished: false });
  });
  it('archives and never revives an archived product', () => {
    expect(catalogStateChange('archive', 'APPROVED')).toEqual({ lifecycleStatus: 'ARCHIVED', isPublished: false });
    expect(codeOf(() => catalogStateChange('publish', 'ARCHIVED'))).toBe('PRODUCT_NOT_EDITABLE');
  });
  it('lets operations edit anything that is not archived, without sending it back to review', () => {
    expect(codeOf(() => adminProductEditable('APPROVED'))).toBeUndefined();
    expect(codeOf(() => adminProductEditable('SUSPENDED'))).toBeUndefined();
    expect(codeOf(() => adminProductEditable('ARCHIVED'))).toBe('PRODUCT_NOT_EDITABLE');
  });
});

describe('existing photos', () => {
  const existing = new Map([['m1', 'public/product/a.jpg']]);
  it('keep their stored object key', () => {
    expect(codeOf(() => assertExistingMediaUnchanged([{ id: 'm1', objectKey: 'public/product/a.jpg' }, { objectKey: 'public/product/new.jpg' }], existing))).toBeUndefined();
  });
  it('cannot be pointed at another upload', () => {
    expect(codeOf(() => assertExistingMediaUnchanged([{ id: 'm1', objectKey: 'public/product/other.jpg' }], existing))).toBe('PRODUCT_MEDIA_KEY_MISMATCH');
  });
});

describe('admin catalog wiring', () => {
  const service = () => source('src/services/admin-catalog.service.ts');
  const bodyOf = (text: string, name: string) => {
    const start = text.indexOf(`export async function ${name}(`);
    expect(start).toBeGreaterThan(-1);
    return text.slice(start, text.indexOf('\n}', start));
  };
  it('every admin catalog function checks permission first and is house-scoped', () => {
    for (const name of ['catalogProducts', 'catalogProduct', 'createCatalogProduct', 'updateCatalogProduct', 'changeCatalogProductState', 'updateCatalogStock', 'presignCatalogUpload']) {
      const body = bodyOf(service(), name);
      const access = body.indexOf("await adminAccess(userId, 'moderation:manage')");
      expect(access).toBeGreaterThan(-1);
      expect(body.indexOf('requireHouseVendor(storePolicy)')).toBeGreaterThan(access);
    }
  });
  it('writes changes through the audit registry', () => {
    const text = service();
    for (const event of ['CATALOG_PRODUCT_CREATED', 'CATALOG_PRODUCT_UPDATED', 'CATALOG_PRODUCT_STATE_CHANGED', 'CATALOG_STOCK_UPDATED']) expect(text).toContain(`event: '${event}'`);
  });
  it('vendors and operations share the product save logic', () => {
    const vendor = source('src/services/vendor.service.ts');
    expect(bodyOf(vendor, 'createProduct')).toContain('createProductFor(vendor.id, input,');
    expect(bodyOf(vendor, 'updateProduct')).toContain('updateProductFor(vendor.id, id, input,');
    expect(bodyOf(vendor, 'updateStock')).toContain('updateStockFor(vendor.id, variantId, stock, expectedVersion)');
  });
  it('exposes admin catalog routes behind the ADMIN role', () => {
    const routes = source('src/routes/api.ts').split('\n');
    for (const route of ["get('/admin/catalog/products'", "get('/admin/catalog/products/:id'", "post('/admin/catalog/products'", "put('/admin/catalog/products/:id'", "post('/admin/catalog/products/:id/state'", "patch('/admin/catalog/variants/:id/stock'", "post('/admin/catalog/uploads/presign'"]) {
      const line = routes.find((item) => item.includes(route));
      expect(line).toBeTruthy();
      expect(line).toContain('authorize(UserRole.ADMIN)');
    }
  });
});
