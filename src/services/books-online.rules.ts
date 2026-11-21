import { ApiError } from '../utils/api-error.js';
import { amountInPaise, type JournalLineInput } from './books-rules.js';

/**
 * How Kolhan's online orders land in Kolhan Books.
 *
 * A paid order is one sale entry: the amount Razorpay collected goes into a
 * payment-gateway clearing account (a cash account, moved to the bank with a
 * transfer entry when Razorpay settles), split into sales income, GST payable
 * and delivery income. Shipping a consignment is a separate entry that moves
 * the cost of the stock shipped from inventory to cost of goods sold, taking
 * the earliest-expiring batch first. These functions are pure so the
 * accounting can be tested on its own.
 */

export const ONLINE_ACCOUNT_CODES = {
  clearing: '1020',
  sales: '4000',
  otherIncome: '4100',
  tax: '2100',
  cogs: '5000',
  inventory: '1200',
} as const;

export type OnlineAccountIds = Record<keyof typeof ONLINE_ACCOUNT_CODES, string>;

function rupees(paise: bigint): string {
  const sign = paise < 0n ? '-' : '';
  const value = paise < 0n ? -paise : paise;
  return `${sign}${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}

/** Order total = (merchandise − discount, tax-inclusive) + delivery + delivery GST; `tax` includes delivery GST. */
export function saleJournal(amounts: { total: string; tax: string; delivery: string }, accounts: OnlineAccountIds): JournalLineInput[] {
  const total = amountInPaise(amounts.total);
  const tax = amountInPaise(amounts.tax);
  const delivery = amountInPaise(amounts.delivery);
  const sales = total - tax - delivery;
  if (total <= 0n || sales < 0n) {
    throw new ApiError(422, 'The order total does not cover its tax and delivery.', 'BOOKS_ONLINE_AMOUNTS_INVALID');
  }
  const lines: JournalLineInput[] = [
    { accountId: accounts.clearing, debit: rupees(total), credit: '0', cashFlowActivity: 'OPERATING', cashFlowParticular: 'Online sales receipts' },
  ];
  if (sales > 0n) lines.push({ accountId: accounts.sales, debit: '0', credit: rupees(sales) });
  if (tax > 0n) lines.push({ accountId: accounts.tax, debit: '0', credit: rupees(tax) });
  if (delivery > 0n) lines.push({ accountId: accounts.otherIncome, debit: '0', credit: rupees(delivery) });
  return lines;
}

export interface FefoBatch {
  id: string;
  quantityOnHand: number;
  expiresAt: Date | null;
  createdAt: Date;
  unitCost: string | null;
}

export function allocateFefo(quantity: number, batches: readonly FefoBatch[]) {
  const ordered = batches
    .filter((batch) => batch.quantityOnHand > 0)
    .sort((a, b) => {
      if (a.expiresAt && b.expiresAt && a.expiresAt.getTime() !== b.expiresAt.getTime()) return a.expiresAt.getTime() - b.expiresAt.getTime();
      if (a.expiresAt && !b.expiresAt) return -1;
      if (!a.expiresAt && b.expiresAt) return 1;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });
  const allocations: { batchId: string; quantity: number; unitCost: string | null }[] = [];
  let remaining = quantity;
  for (const batch of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.quantityOnHand);
    allocations.push({ batchId: batch.id, quantity: take, unitCost: batch.unitCost });
    remaining -= take;
  }
  return { allocations, shortage: Math.max(0, remaining), missingCost: allocations.some((item) => item.unitCost === null) };
}

/** Cost of the stock shipped, moved from inventory to COGS, one pair of lines per stock item. */
export function dispatchJournal(costs: readonly { itemId: string; cost: string }[], accounts: OnlineAccountIds): JournalLineInput[] {
  return costs.flatMap(({ itemId, cost }) => [
    { accountId: accounts.cogs, debit: cost, credit: '0', itemId },
    { accountId: accounts.inventory, debit: '0', credit: cost, itemId },
  ]);
}

/** The calendar day in India, which is the day the books record. */
export function istDay(date: Date): string {
  return new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
