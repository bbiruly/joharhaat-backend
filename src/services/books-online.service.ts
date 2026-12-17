import { BooksAccountType, BooksEntryStatus, BooksSalesChannel, FulfillmentStatus, PaymentIntentStatus, PaymentStatus, Prisma, StockMovementType } from '../generated/prisma/client.js';
import { storePolicy } from '../config/store.js';
import { codeOf } from '../config/status-codes.js';
import { prisma } from '../db/prisma.js';
import { ApiError } from '../utils/api-error.js';
import { logAudit } from '../utils/audit-log.js';
import { adminAccess } from './admin.service.js';
import { requireHouseVendor } from './admin-catalog.rules.js';
import { assertOpenDate, requireSettings } from './books.service.js';
import { assertBalancedJournal } from './books-rules.js';
import { allocateFefo, dispatchJournal, istDay, ONLINE_ACCOUNT_CODES, saleJournal, type OnlineAccountIds } from './books-online.rules.js';

/**
 * Posting Kolhan's online orders into Kolhan Books.
 *
 * Deliberately not part of checkout, payment or shipping: a missing stock
 * item or a closed period must never stop a customer paying or a parcel
 * shipping. Finance runs the sync from Books instead. The preview shows what
 * would be posted and what is blocked (with the reason); the sync posts each
 * order or consignment in its own transaction under the books lock, so one
 * problem does not hold up the rest, and every entry has a deterministic
 * reference, so nothing is ever posted twice.
 *
 * - Paid order → sale entry (ONL-SALE-<order>), matched to its Razorpay
 *   payment for the cash-flow reconciliation.
 * - Shipped / delivered / returned consignment → stock out of the
 *   earliest-expiring batches and cost of goods sold (ONL-DSP-<tracking>).
 * - Returned to origin → stock back into the same batches, cost reversed
 *   (ONL-RTN-<tracking>).
 * - Refunded order → the sale entry is reversed (ONL-REF-<order>). A partial
 *   refund is reported for a manual entry.
 *
 * Stock items are matched to product variants by SKU, ignoring letter case.
 */

const FINANCE = 'payouts:manage' as const;
const LIMIT = 100;
type Tx = Prisma.TransactionClient;

export interface OnlineBooksIssue { kind: 'sale' | 'dispatch' | 'return' | 'refund'; reference: string; code: string; message: string }

const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const decimal = (value: Prisma.Decimal | null | undefined) => value ?? new Prisma.Decimal(0);

async function onlineAccounts(client: Tx | typeof prisma, createClearing: boolean): Promise<OnlineAccountIds> {
  const codes = Object.values(ONLINE_ACCOUNT_CODES);
  const found = await client.booksAccount.findMany({ where: { code: { in: codes }, isActive: true }, select: { id: true, code: true } });
  const byCode = new Map(found.map((account) => [account.code, account.id]));
  if (!byCode.has(ONLINE_ACCOUNT_CODES.clearing) && createClearing) {
    const clearing = await client.booksAccount.upsert({
      where: { code: ONLINE_ACCOUNT_CODES.clearing },
      update: {},
      create: { code: ONLINE_ACCOUNT_CODES.clearing, name: 'Payment gateway clearing', type: BooksAccountType.ASSET, isSystem: true, isCashAccount: true },
    });
    byCode.set(clearing.code, clearing.id);
  }
  const missing = codes.filter((code) => code !== ONLINE_ACCOUNT_CODES.clearing && !byCode.has(code));
  if (missing.length) throw new ApiError(409, `Books accounts ${missing.join(', ')} are missing or inactive.`, 'BOOKS_ONLINE_ACCOUNTS_MISSING', { missing });
  const id = (code: string) => byCode.get(code) ?? `pending:${code}`;
  return { clearing: id(ONLINE_ACCOUNT_CODES.clearing), sales: id(ONLINE_ACCOUNT_CODES.sales), otherIncome: id(ONLINE_ACCOUNT_CODES.otherIncome), tax: id(ONLINE_ACCOUNT_CODES.tax), cogs: id(ONLINE_ACCOUNT_CODES.cogs), inventory: id(ONLINE_ACCOUNT_CODES.inventory) };
}

async function alreadyPosted(tx: Tx, reference: string) {
  return tx.booksEntry.findUnique({ where: { reference }, select: { id: true } });
}

const lineData = (line: { accountId: string; debit: string | number; credit: string | number; itemId?: string | undefined; cashFlowActivity?: 'OPERATING' | 'INVESTING' | 'FINANCING' | 'TRANSFER' | null | undefined; cashFlowParticular?: string | null | undefined }) => ({
  accountId: line.accountId,
  debit: new Prisma.Decimal(line.debit),
  credit: new Prisma.Decimal(line.credit),
  itemId: line.itemId ?? null,
  cashFlowActivity: line.cashFlowActivity ?? null,
  cashFlowParticular: line.cashFlowParticular ?? null,
});

/* --------------------------------------------------------------- planning */

async function plan(houseVendorId: string) {
  const settings = await requireSettings();
  const startDay = settings.startDate.toISOString().slice(0, 10);
  const posted = await prisma.booksEntry.findMany({ where: { reference: { startsWith: 'ONL-' } }, select: { reference: true, status: true } });
  const postedRefs = new Set(posted.map((entry) => entry.reference));
  const saleStatus = new Map(posted.filter((entry) => entry.reference.startsWith('ONL-SALE-')).map((entry) => [entry.reference.slice('ONL-SALE-'.length), entry.status]));

  const orders = await prisma.order.findMany({
    where: {
      paymentStatus: { in: [PaymentStatus.PAID, PaymentStatus.REFUNDED, PaymentStatus.PARTIALLY_REFUNDED] },
      vendorOrders: { some: {}, every: { vendorId: houseVendorId } },
    },
    include: { paymentIntents: { where: { status: PaymentIntentStatus.SUCCEEDED }, orderBy: { verifiedAt: 'desc' }, take: 1 } },
    orderBy: { createdAt: 'asc' },
  });
  const consignments = await prisma.vendorOrder.findMany({
    where: { vendorId: houseVendorId, status: { in: [FulfillmentStatus.SHIPPED, FulfillmentStatus.DELIVERED, FulfillmentStatus.RTO] } },
    include: { items: true, order: { select: { orderNumber: true } }, statusLogs: { where: { status: { in: [FulfillmentStatus.SHIPPED, FulfillmentStatus.RTO] } }, orderBy: { createdAt: 'asc' } } },
    orderBy: { createdAt: 'asc' },
  });

  const beforeStart: string[] = [];
  const sales = [], refunds = [], dispatches = [], returns = [];
  const issues: OnlineBooksIssue[] = [];
  for (const order of orders) {
    const intent = order.paymentIntents[0];
    const day = istDay(intent?.verifiedAt ?? order.createdAt);
    const status = saleStatus.get(order.orderNumber);
    if (day < startDay) { beforeStart.push(order.orderNumber); continue; }
    if (!status) sales.push({ order, intent, day });
    if (order.paymentStatus === PaymentStatus.REFUNDED && status !== BooksEntryStatus.REVERSED && !postedRefs.has(`ONL-REF-${order.orderNumber}`)) refunds.push({ order, day: istDay(order.updatedAt) });
    if (order.paymentStatus === PaymentStatus.PARTIALLY_REFUNDED) issues.push({ kind: 'refund', reference: order.orderNumber, code: 'BOOKS_PARTIAL_REFUND_MANUAL', message: 'Partially refunded: record the refund as a manual journal entry.' });
  }
  for (const consignment of consignments) {
    const shippedAt = consignment.statusLogs.find((log) => log.status === FulfillmentStatus.SHIPPED)?.createdAt ?? consignment.updatedAt;
    const day = istDay(shippedAt);
    if (day < startDay) { beforeStart.push(consignment.trackingId); continue; }
    if (!postedRefs.has(`ONL-DSP-${consignment.trackingId}`)) dispatches.push({ consignment, day });
    if (consignment.status === FulfillmentStatus.RTO && !postedRefs.has(`ONL-RTN-${consignment.trackingId}`)) {
      const rtoAt = consignment.statusLogs.find((log) => log.status === FulfillmentStatus.RTO)?.createdAt ?? consignment.updatedAt;
      returns.push({ consignment, day: istDay(rtoAt) });
    }
  }
  return { sales: sales.slice(0, LIMIT), refunds: refunds.slice(0, LIMIT), dispatches: dispatches.slice(0, LIMIT), returns: returns.slice(0, LIMIT), issues, beforeStart, startDay };
}

type Plan = Awaited<ReturnType<typeof plan>>;

/* ---------------------------------------------------------------- posting */

async function postSale(userId: string, accounts: OnlineAccountIds, item: Plan['sales'][number]) {
  const { order, intent, day } = item;
  const reference = `ONL-SALE-${order.orderNumber}`;
  const paymentRef = intent?.providerPaymentId ?? intent?.id ?? order.orderNumber;
  return prisma.$transaction(async (tx) => {
    const settings = await requireSettings(tx);
    await assertOpenDate(tx, dayDate(day), settings.startDate);
    if (await alreadyPosted(tx, reference)) return false;
    const tax = decimal(order.cgst).plus(decimal(order.sgst)).plus(decimal(order.igst));
    const lines = saleJournal({ total: order.totalPayable.toFixed(2), tax: tax.toFixed(2), delivery: order.courierCharge.toFixed(2) }, accounts);
    assertBalancedJournal(lines);
    await tx.booksEntry.create({ data: {
      reference, documentNumber: order.orderNumber, source: 'ONLINE_SALE', sourceReference: paymentRef, channel: BooksSalesChannel.DIRECT,
      memo: `Online order ${order.orderNumber}`, occurredAt: dayDate(day), status: BooksEntryStatus.POSTED, postedAt: new Date(), createdById: userId,
      lines: { create: lines.map(lineData) },
    } });
    return true;
  });
}

async function postRefund(userId: string, item: Plan['refunds'][number]) {
  const { order, day } = item;
  const reference = `ONL-REF-${order.orderNumber}`;
  return prisma.$transaction(async (tx) => {
    const settings = await requireSettings(tx);
    await assertOpenDate(tx, dayDate(day), settings.startDate);
    if (await alreadyPosted(tx, reference)) return false;
    const sale = await tx.booksEntry.findUnique({ where: { reference: `ONL-SALE-${order.orderNumber}` }, include: { lines: true } });
    if (!sale || sale.status !== BooksEntryStatus.POSTED) throw new ApiError(409, 'Post the sale before its refund.', 'BOOKS_SALE_NOT_POSTED');
    await tx.booksEntry.create({ data: {
      reference, documentNumber: order.orderNumber, source: 'ONLINE_REFUND', sourceReference: sale.sourceReference, channel: BooksSalesChannel.DIRECT,
      memo: `Refund of online order ${order.orderNumber}`, occurredAt: dayDate(day), status: BooksEntryStatus.POSTED, postedAt: new Date(), createdById: userId, reversalOfId: sale.id,
      lines: { create: sale.lines.map((line) => ({ accountId: line.accountId, debit: line.credit, credit: line.debit, itemId: line.itemId, cashFlowActivity: line.cashFlowActivity, cashFlowParticular: line.cashFlowParticular ? `Refund: ${line.cashFlowParticular}` : null })) },
    } });
    await tx.booksEntry.update({ where: { id: sale.id }, data: { status: BooksEntryStatus.REVERSED } });
    return true;
  });
}

async function postDispatch(userId: string, accounts: OnlineAccountIds, item: Plan['dispatches'][number]) {
  const { consignment, day } = item;
  const reference = `ONL-DSP-${consignment.trackingId}`;
  return prisma.$transaction(async (tx) => {
    const settings = await requireSettings(tx);
    await assertOpenDate(tx, dayDate(day), settings.startDate);
    if (await alreadyPosted(tx, reference)) return false;
    const movements: { itemId: string; batchId: string; quantity: number; unitCost: Prisma.Decimal }[] = [];
    const costs: { itemId: string; cost: string }[] = [];
    for (const line of consignment.items) {
      // Variant SKUs are stored upper-case; a Books item typed in lower case still matches.
      const stockItem = await tx.stockItem.findFirst({ where: { sku: { equals: line.sku, mode: 'insensitive' }, isActive: true } });
      if (!stockItem) throw new ApiError(422, `No active Books stock item has SKU ${line.sku}.`, 'BOOKS_STOCK_ITEM_NOT_LINKED');
      await tx.$queryRaw`SELECT id FROM stock_batches WHERE item_id = ${stockItem.id} FOR UPDATE`;
      const batches = await tx.stockBatch.findMany({ where: { itemId: stockItem.id, quantityOnHand: { gt: 0 } } });
      const allocation = allocateFefo(line.quantity, batches.map((batch) => ({ id: batch.id, quantityOnHand: Number(batch.quantityOnHand), expiresAt: batch.expiresAt, createdAt: batch.createdAt, unitCost: batch.unitCost?.toString() ?? null })));
      if (allocation.shortage > 0) throw new ApiError(409, `${line.sku} is short by ${allocation.shortage} in Books stock.`, 'BOOKS_STOCK_SHORTAGE');
      if (allocation.missingCost) throw new ApiError(422, `A ${line.sku} batch has no unit cost.`, 'BOOKS_STOCK_COST_MISSING');
      let cost = new Prisma.Decimal(0);
      for (const part of allocation.allocations) {
        const unitCost = new Prisma.Decimal(part.unitCost!);
        cost = cost.plus(unitCost.mul(part.quantity));
        movements.push({ itemId: stockItem.id, batchId: part.batchId, quantity: part.quantity, unitCost });
      }
      const existing = costs.find((entry) => entry.itemId === stockItem.id);
      if (existing) existing.cost = new Prisma.Decimal(existing.cost).plus(cost).toFixed(2);
      else costs.push({ itemId: stockItem.id, cost: cost.toFixed(2) });
    }
    const lines = dispatchJournal(costs, accounts);
    assertBalancedJournal(lines);
    const entry = await tx.booksEntry.create({ data: {
      reference, documentNumber: consignment.order.orderNumber, source: 'ONLINE_DISPATCH', sourceReference: consignment.id, channel: BooksSalesChannel.DIRECT,
      memo: `Stock shipped for online order ${consignment.order.orderNumber}`, occurredAt: dayDate(day), status: BooksEntryStatus.POSTED, postedAt: new Date(), createdById: userId,
      lines: { create: lines.map(lineData) },
    } });
    for (const movement of movements) {
      await tx.stockBatch.update({ where: { id: movement.batchId }, data: { quantityOnHand: { decrement: movement.quantity } } });
      await tx.stockMovement.create({ data: { itemId: movement.itemId, batchId: movement.batchId, entryId: entry.id, type: StockMovementType.SALE, quantity: new Prisma.Decimal(-movement.quantity), unitCost: movement.unitCost, reason: `Online order ${consignment.order.orderNumber}`, movedAt: dayDate(day), createdById: userId } });
    }
    return true;
  });
}

async function postReturn(userId: string, item: Plan['returns'][number]) {
  const { consignment, day } = item;
  const reference = `ONL-RTN-${consignment.trackingId}`;
  return prisma.$transaction(async (tx) => {
    const settings = await requireSettings(tx);
    await assertOpenDate(tx, dayDate(day), settings.startDate);
    if (await alreadyPosted(tx, reference)) return false;
    const dispatch = await tx.booksEntry.findUnique({ where: { reference: `ONL-DSP-${consignment.trackingId}` }, include: { lines: true, stockMovements: true } });
    if (!dispatch || dispatch.status !== BooksEntryStatus.POSTED) throw new ApiError(409, 'Post the shipment before its return.', 'BOOKS_DISPATCH_NOT_POSTED');
    const entry = await tx.booksEntry.create({ data: {
      reference, documentNumber: consignment.order.orderNumber, source: 'ONLINE_RETURN', sourceReference: consignment.id, channel: BooksSalesChannel.DIRECT,
      memo: `Returned to origin: online order ${consignment.order.orderNumber}`, occurredAt: dayDate(day), status: BooksEntryStatus.POSTED, postedAt: new Date(), createdById: userId,
      lines: { create: dispatch.lines.map((line) => ({ accountId: line.accountId, debit: line.credit, credit: line.debit, itemId: line.itemId })) },
    } });
    for (const movement of dispatch.stockMovements) {
      const quantity = movement.quantity.abs();
      await tx.$queryRaw`SELECT id FROM stock_batches WHERE id = ${movement.batchId} FOR UPDATE`;
      await tx.stockBatch.update({ where: { id: movement.batchId }, data: { quantityOnHand: { increment: quantity } } });
      await tx.stockMovement.create({ data: { itemId: movement.itemId, batchId: movement.batchId, entryId: entry.id, type: StockMovementType.RETURN, quantity, unitCost: movement.unitCost, reason: `Returned to origin: ${consignment.order.orderNumber}`, movedAt: dayDate(day), createdById: userId } });
    }
    return true;
  });
}

/* ---------------------------------------------------------------- API */

function summary(planned: Plan) {
  return {
    startDate: planned.startDay,
    pending: { sales: planned.sales.length, dispatches: planned.dispatches.length, returns: planned.returns.length, refunds: planned.refunds.length },
    beforeStart: planned.beforeStart.length,
  };
}

export async function onlineBooksPreview(userId: string) {
  await adminAccess(userId, 'payouts:manage');
  const houseVendorId = requireHouseVendor(storePolicy);
  await onlineAccounts(prisma, false);
  const planned = await plan(houseVendorId);
  return {
    ...summary(planned),
    sales: planned.sales.map(({ order, day }) => ({ orderNumber: order.orderNumber, day, total: order.totalPayable.toFixed(2) })),
    dispatches: planned.dispatches.map(({ consignment, day }) => ({ trackingId: consignment.trackingId, orderNumber: consignment.order.orderNumber, day, items: consignment.items.map((item) => ({ sku: item.sku, quantity: item.quantity })) })),
    returns: planned.returns.map(({ consignment, day }) => ({ trackingId: consignment.trackingId, orderNumber: consignment.order.orderNumber, day })),
    refunds: planned.refunds.map(({ order, day }) => ({ orderNumber: order.orderNumber, day })),
    issues: planned.issues,
  };
}

export async function syncOnlineOrders(userId: string, requestId: string | undefined) {
  await adminAccess(userId, 'payouts:manage');
  const houseVendorId = requireHouseVendor(storePolicy);
  const accounts = await onlineAccounts(prisma, true);
  const planned = await plan(houseVendorId);
  const posted = { sales: 0, dispatches: 0, returns: 0, refunds: 0 };
  const issues: OnlineBooksIssue[] = [...planned.issues];
  const attempt = async (kind: OnlineBooksIssue['kind'], reference: string, run: () => Promise<boolean>, counter: keyof typeof posted) => {
    try {
      if (await run()) posted[counter] += 1;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      issues.push({ kind, reference, code: error.code, message: error.message });
    }
  };
  for (const item of planned.sales) await attempt('sale', item.order.orderNumber, () => postSale(userId, accounts, item), 'sales');
  for (const item of planned.dispatches) await attempt('dispatch', item.consignment.trackingId, () => postDispatch(userId, accounts, item), 'dispatches');
  for (const item of planned.returns) await attempt('return', item.consignment.trackingId, () => postReturn(userId, item), 'returns');
  for (const item of planned.refunds) await attempt('refund', item.order.orderNumber, () => postRefund(userId, item), 'refunds');
  await prisma.adminAuditLog.create({ data: { actorId: userId, action: codeOf('BOOKS_ONLINE_ORDERS_POSTED'), entityType: 'BooksEntry', entityId: 'online-orders', requestId: requestId ?? null, permission: FINANCE, metadata: { posted, issues: issues.length } } });
  logAudit({ event: 'BOOKS_ONLINE_ORDERS_POSTED', actorId: userId, entityType: 'BooksEntry', entityId: 'online-orders', requestId });
  return { posted, issues, beforeStart: planned.beforeStart.length };
}
