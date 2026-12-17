import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertVariantPricing, missingDeclarations, assertDeclarations } from '../src/services/product-declarations.rules.js';
import { assertPublishable } from '../src/services/admin-catalog.rules.js';
import { ApiError } from '../src/utils/api-error.js';

function caught(run: () => unknown): ApiError | undefined {
  try { run(); } catch (error) { if (error instanceof ApiError) return error; throw error; }
  return undefined;
}
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const declared = {
  manufacturerName: 'Kolhan Pvt Ltd',
  manufacturerAddress: 'Jamshedpur, Jharkhand',
  countryOfOrigin: 'India',
  customerCare: 'care@kolhan.example, +91 90000 00000',
  variants: [{ netQuantity: '100 g', mrp: 150 }],
};

describe('variant pricing', () => {
  it('accepts a selling price at or below MRP, or no MRP yet', () => {
    expect(caught(() => assertVariantPricing([{ sku: 'A', price: 120, mrp: 150 }, { sku: 'B', price: 150, mrp: 150 }, { sku: 'C', price: 99 }]))).toBeUndefined();
  });
  it('refuses a selling price above MRP, naming the SKU', () => {
    const error = caught(() => assertVariantPricing([{ sku: 'fbb-100', price: 160, mrp: 150 }]));
    expect(error?.code).toBe('PRICE_ABOVE_MRP');
    expect(error?.message).toContain('FBB-100');
  });
});

describe('mandatory declarations', () => {
  it('lists nothing for a fully declared product', () => {
    expect(missingDeclarations(declared)).toEqual([]);
  });
  it('lists every missing product declaration', () => {
    expect(missingDeclarations({ ...declared, manufacturerName: ' ', countryOfOrigin: null, customerCare: undefined })).toEqual(['manufacturerName', 'countryOfOrigin', 'customerCare']);
  });
  it('needs net quantity and MRP on every variant', () => {
    expect(missingDeclarations({ ...declared, variants: [{ netQuantity: '100 g', mrp: 150 }, { netQuantity: '', mrp: null }] })).toEqual(['variants.netQuantity', 'variants.mrp']);
  });
  it('refuses publication with the missing list in the error', () => {
    const error = caught(() => assertDeclarations({ ...declared, manufacturerAddress: null }));
    expect(error?.code).toBe('PRODUCT_DECLARATIONS_REQUIRED');
    expect(error?.details).toEqual({ missing: ['manufacturerAddress'] });
  });
});

describe('publishing a Kolhan product', () => {
  const ready = { variantCount: 1, mediaCount: 1, taxHsnCode: '34011110', gstRate: 18, declarations: declared };
  it('requires the declarations as well as photos and tax', () => {
    expect(caught(() => assertPublishable(ready))).toBeUndefined();
    expect(caught(() => assertPublishable({ ...ready, declarations: { ...declared, variants: [{ netQuantity: null, mrp: 150 }] } }))?.code).toBe('PRODUCT_DECLARATIONS_REQUIRED');
  });
});

describe('declarations are stored and validated on every save', () => {
  const vendor = source('src/services/vendor.service.ts');
  const bodyOf = (name: string) => {
    const start = vendor.indexOf(`export async function ${name}(`);
    return vendor.slice(start, vendor.indexOf('\n}', start));
  };
  it('create and update check MRP against the selling price', () => {
    expect(bodyOf('createProductFor')).toContain('assertVariantPricing(input.variants)');
    expect(bodyOf('updateProductFor')).toContain('assertVariantPricing(input.variants)');
  });
  it('create and update persist the declarations', () => {
    for (const name of ['createProductFor', 'updateProductFor']) {
      const body = bodyOf(name);
      expect(body).toContain('...declarationData(input)');
      expect(body).toContain('variantDeclarationData(');
    }
    const fields = vendor.slice(vendor.indexOf('const declarationFields'), vendor.indexOf('\n', vendor.indexOf('const declarationFields')));
    for (const field of ['ingredients', 'howToUse', 'safetyWarnings', 'shelfLife', 'countryOfOrigin', 'manufacturerName', 'manufacturerAddress', 'customerCare']) expect(fields).toContain(`'${field}'`);
    const variantFields = vendor.slice(vendor.indexOf('function variantDeclarationData'), vendor.indexOf('\n}', vendor.indexOf('function variantDeclarationData')));
    expect(variantFields).toContain('mrp:');
    expect(variantFields).toContain('netQuantity:');
  });
  it('the shared product schema accepts the declarations', () => {
    const routes = source('src/routes/api.ts');
    expect(routes).toContain('mrp: z.number().positive().max(1_000_000).nullable().optional()');
    expect(routes).toContain('netQuantity: z.string().trim().min(1).max(40).nullable().optional()');
    expect(routes).toContain('manufacturerAddress: z.string().trim().max(400).nullable().optional()');
  });
});
