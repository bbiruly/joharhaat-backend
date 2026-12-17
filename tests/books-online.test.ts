import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allocateFefo, dispatchJournal, istDay, saleJournal, ONLINE_ACCOUNT_CODES } from '../src/services/books-online.rules.js';
import { assertBalancedJournal } from '../src/services/books-rules.js';
import { ApiError } from '../src/utils/api-error.js';

const ids = { clearing: 'acc-1020', sales: 'acc-4000', otherIncome: 'acc-4100', tax: 'acc-2100', cogs: 'acc-5000', inventory: 'acc-1200' };
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('online sale journal', () => {
  const lines = saleJournal({ total: '378.00', tax: '18.00', delivery: '60.00' }, ids);
  it('collects the order total into the payment gateway clearing account as an operating receipt', () => {
    expect(lines[0]).toEqual({ accountId: 'acc-1020', debit: '378.00', credit: '0', cashFlowActivity: 'OPERATING', cashFlowParticular: 'Online sales receipts' });
  });
  it('splits the total into sales, tax payable and delivery income', () => {
    expect(lines.slice(1)).toEqual([
      { accountId: 'acc-4000', debit: '0', credit: '300.00' },
      { accountId: 'acc-2100', debit: '0', credit: '18.00' },
      { accountId: 'acc-4100', debit: '0', credit: '60.00' },
    ]);
    expect(() => assertBalancedJournal(lines)).not.toThrow();
  });
  it('omits zero tax and free delivery lines', () => {
    expect(saleJournal({ total: '120.00', tax: '0.00', delivery: '0.00' }, ids).map((line) => line.accountId)).toEqual(['acc-1020', 'acc-4000']);
  });
  it('refuses amounts that do not add up', () => {
    expect(() => saleJournal({ total: '50.00', tax: '18.00', delivery: '60.00' }, ids)).toThrow();
  });
});

describe('FEFO allocation', () => {
  const batch = (id: string, quantityOnHand: number, expiresAt: string | null, unitCost: string | null = '40.0000', createdAt = '2026-01-01') => ({ id, quantityOnHand, expiresAt: expiresAt ? new Date(expiresAt) : null, unitCost, createdAt: new Date(createdAt) });
  it('takes the earliest-expiring batch first and spills into the next', () => {
    const result = allocateFefo(5, [batch('late', 10, '2027-06-01'), batch('soon', 3, '2026-12-01'), batch('none', 10, null)]);
    expect(result).toEqual({ allocations: [{ batchId: 'soon', quantity: 3, unitCost: '40.0000' }, { batchId: 'late', quantity: 2, unitCost: '40.0000' }], shortage: 0, missingCost: false });
  });
  it('uses batches with no expiry last, oldest first', () => {
    expect(allocateFefo(2, [batch('new', 5, null, '40', '2026-03-01'), batch('old', 5, null, '40', '2026-01-01')]).allocations[0]?.batchId).toBe('old');
  });
  it('reports a shortage instead of going negative', () => {
    expect(allocateFefo(8, [batch('a', 5, null)]).shortage).toBe(3);
  });
  it('flags a batch without a unit cost', () => {
    expect(allocateFefo(1, [batch('a', 5, null, null)]).missingCost).toBe(true);
  });
});

describe('dispatch journal', () => {
  it('moves cost from inventory to cost of goods sold per stock item', () => {
    const lines = dispatchJournal([{ itemId: 'item-clay', cost: '120.00' }, { itemId: 'item-honey', cost: '80.50' }], ids);
    expect(lines).toEqual([
      { accountId: 'acc-5000', debit: '120.00', credit: '0', itemId: 'item-clay' },
      { accountId: 'acc-1200', debit: '0', credit: '120.00', itemId: 'item-clay' },
      { accountId: 'acc-5000', debit: '80.50', credit: '0', itemId: 'item-honey' },
      { accountId: 'acc-1200', debit: '0', credit: '80.50', itemId: 'item-honey' },
    ]);
  });
});

describe('books dates', () => {
  it('books an online order on its Indian calendar day', () => {
    expect(istDay(new Date('2026-11-20T20:00:00Z'))).toBe('2026-11-21');
    expect(istDay(new Date('2026-11-20T10:00:00Z'))).toBe('2026-11-20');
  });
});

describe('online order posting wiring', () => {
  const service = () => source('src/services/books-online.service.ts');
  it('uses the standard Kolhan account codes', () => {
    expect(ONLINE_ACCOUNT_CODES).toEqual({ clearing: '1020', sales: '4000', otherIncome: '4100', tax: '2100', cogs: '5000', inventory: '1200' });
  });
  it('is finance-only and house-scoped', () => {
    for (const name of ['onlineBooksPreview', 'syncOnlineOrders']) {
      const start = service().indexOf(`export async function ${name}(`);
      const body = service().slice(start, service().indexOf('\n}', start));
      expect(body).toContain("await adminAccess(userId, 'payouts:manage')");
      expect(body).toContain('requireHouseVendor(storePolicy)');
    }
  });
  it('posts each order and consignment at most once, inside the books lock', () => {
    const text = service();
    expect(text).toContain("source: 'ONLINE_SALE'");
    expect(text).toContain("source: 'ONLINE_DISPATCH'");
    expect(text).toContain("source: 'ONLINE_RETURN'");
    expect(text.match(/await assertOpenDate\(tx, /g)?.length).toBeGreaterThanOrEqual(3);
    expect(text.match(/alreadyPosted\(tx, /g)?.length).toBeGreaterThanOrEqual(3);
  });
  it('matches sale entries to Razorpay payments for the cash-flow reconciliation', () => {
    expect(service()).toContain('sourceReference: paymentRef');
  });
  it('is reachable from the Books routes behind the ADMIN role', () => {
    const routes = source('src/routes/api.ts').split('\n');
    for (const route of ["get('/admin/books/online-orders'", "post('/admin/books/online-orders/sync'"]) {
      const line = routes.find((item) => item.includes(route));
      expect(line).toBeTruthy();
      expect(line).toContain('authorize(UserRole.ADMIN)');
    }
  });
});
