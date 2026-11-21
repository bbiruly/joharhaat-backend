import { FulfillmentStatus } from '../generated/prisma/client.js';
import { storePolicy } from '../config/store.js';
import { prisma } from '../db/prisma.js';
import { ApiError } from '../utils/api-error.js';
import { auditRow, logAudit } from '../utils/audit-log.js';
import { adminAccess } from './admin.service.js';
import { assertHouseFulfillment } from './admin-fulfillment.rules.js';
import { shippingLabelFor, transitionVendorOrderFor } from './vendor.service.js';

async function houseConsignment(id: string) {
  const target = await prisma.vendorOrder.findUnique({ where: { id }, select: { vendorId: true, vendor: { select: { id: true, businessName: true } } } });
  if (!target) throw new ApiError(404, 'Vendor order was not found.', 'VENDOR_ORDER_NOT_FOUND');
  return target;
}

/**
 * Kolhan operations pack, ship and deliver the house vendor's consignments
 * from the admin panel, through the same state machine vendors use: payment
 * must be confirmed before packing and a carrier and tracking reference are
 * required before shipping.
 */
export async function fulfillOrder(userId: string, requestId: string | undefined, id: string, status: FulfillmentStatus, shipment: { carrierName?: string; carrierTrackingId?: string }) {
  await adminAccess(userId, 'orders:manage');
  const target = await houseConsignment(id);
  assertHouseFulfillment(storePolicy, target.vendorId);
  const updated = await transitionVendorOrderFor(target.vendorId, userId, id, status, shipment, 'Updated by Kolhan operations.', async (tx, change) => {
    await tx.adminAuditLog.create({ data: auditRow({ event: 'ORDER_FULFILLMENT_UPDATED', actorId: userId, entityType: 'VendorOrder', entityId: id, requestId, permission: 'orders:manage', previousState: { status: change.previous }, nextState: { status: change.next, ...(status === FulfillmentStatus.SHIPPED ? { carrierName: shipment.carrierName?.trim() ?? null, carrierTrackingId: shipment.carrierTrackingId?.trim() ?? null } : {}) } }) });
  });
  logAudit({ event: 'ORDER_FULFILLMENT_UPDATED', actorId: userId, entityType: 'VendorOrder', entityId: id, requestId });
  return updated;
}

export async function houseShippingLabel(userId: string, id: string) {
  await adminAccess(userId, 'orders:manage');
  const target = await houseConsignment(id);
  assertHouseFulfillment(storePolicy, target.vendorId);
  return shippingLabelFor(target.vendor, id);
}
