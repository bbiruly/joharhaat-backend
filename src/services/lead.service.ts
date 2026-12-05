import { AdminNotificationCategory, AdminNotificationSeverity, Prisma, type LeadActivityType, type LeadSource, type LeadStage } from '../generated/prisma/client.js';
import { prisma } from '../db/prisma.js';
import { ApiError } from '../utils/api-error.js';
import { money } from '../utils/money.js';
import { auditRow, logAudit, writeAudit } from '../utils/audit-log.js';
import { adminAccess } from './admin.service.js';
import { createAdminNotification } from './admin-notification.service.js';
import {
  CLOSED_LEAD_STAGES,
  LEAD_COLUMN_LIMIT,
  LEAD_POSITION_STEP,
  LEAD_STAGES,
  assertLeadContact,
  assertLeadVersion,
  boardWhere,
  leadStageChange,
  normalizeMobile,
  positionBetween,
  splitContact,
  websiteEnquiryNote,
  type BoardQuery,
} from './lead.rules.js';

/**
 * The sales-lead pipeline behind the admin Kanban board.
 *
 * Every admin function checks `leads:manage` itself (CONTRIBUTING §4) and every
 * change is audited. The public `submitWebsiteLead` is the one entry without a
 * signed-in user: it only ever adds to the NEW column.
 */

const leadSelect = {
  id: true, businessName: true, contactPerson: true, mobile: true, email: true, city: true,
  source: true, stage: true, position: true, products: true, quantityNote: true, expectedValue: true,
  nextFollowUpAt: true, lostReason: true, closedAt: true, version: true, createdAt: true, updatedAt: true,
  owner: { select: { id: true, name: true } },
} satisfies Prisma.LeadSelect;

type LeadRow = Prisma.LeadGetPayload<{ select: typeof leadSelect }>;

/** Decimals leave as strings so the browser never does money arithmetic on a float. */
const toCard = (lead: LeadRow) => ({ ...lead, expectedValue: lead.expectedValue ? money(lead.expectedValue).toFixed(2) : null });

const auditState = (lead: { stage: LeadStage; ownerId?: string | null; owner?: { id: string } | null; expectedValue: Prisma.Decimal | null; nextFollowUpAt: Date | null; businessName: string }) => ({
  businessName: lead.businessName,
  stage: lead.stage,
  ownerId: lead.ownerId ?? lead.owner?.id ?? null,
  expectedValue: lead.expectedValue ? money(lead.expectedValue).toFixed(2) : null,
  nextFollowUpAt: lead.nextFollowUpAt?.toISOString() ?? null,
});

async function assertOwner(ownerId: string | null | undefined) {
  if (!ownerId) return;
  const member = await prisma.adminMembership.findFirst({ where: { userId: ownerId, isActive: true, user: { isActive: true } }, select: { id: true } });
  if (!member) throw new ApiError(422, 'Pick an active admin team member as the owner.', 'LEAD_OWNER_INVALID');
}

async function findLead(id: string) {
  const lead = await prisma.lead.findUnique({ where: { id }, select: { ...leadSelect, ownerId: true } });
  if (!lead) throw new ApiError(404, 'That lead was not found.', 'LEAD_NOT_FOUND');
  return lead;
}

async function topOfColumn(stage: LeadStage) {
  const first = await prisma.lead.findFirst({ where: { stage }, orderBy: { position: 'asc' }, select: { position: true } });
  return first ? first.position - LEAD_POSITION_STEP : 0;
}

/** Admins who can own a lead — the people the board's owner picker offers. */
async function owners() {
  const members = await prisma.adminMembership.findMany({
    where: { isActive: true, user: { isActive: true } },
    select: { user: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return members.map((member) => member.user);
}

export async function leadBoard(userId: string, query: BoardQuery) {
  await adminAccess(userId, 'leads:manage');
  const where = boardWhere(query, new Date());
  // groupBy is run with Promise.all, not $transaction: Prisma loses groupBy's
  // result typing inside an interactive transaction (CONTRIBUTING §5).
  const [cards, totals, team] = await Promise.all([
    Promise.all(LEAD_STAGES.map((stage) => prisma.lead.findMany({ where: { AND: [where, { stage }] }, select: leadSelect, orderBy: [{ position: 'asc' }, { createdAt: 'desc' }], take: LEAD_COLUMN_LIMIT }))),
    prisma.lead.groupBy({ by: ['stage'], where, _count: { _all: true }, _sum: { expectedValue: true } }),
    owners(),
  ]);
  const columns = LEAD_STAGES.map((stage, index) => {
    const total = totals.find((row) => row.stage === stage);
    return {
      stage,
      count: total?._count._all ?? 0,
      totalValue: money(total?._sum.expectedValue ?? 0).toFixed(2),
      items: cards[index]!.map(toCard),
    };
  });
  return { columns, owners: team, columnLimit: LEAD_COLUMN_LIMIT };
}

export async function leadDetail(userId: string, id: string) {
  await adminAccess(userId, 'leads:manage');
  const lead = await findLead(id);
  const activities = await prisma.leadActivity.findMany({
    where: { leadId: id },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { id: true, type: true, body: true, fromStage: true, toStage: true, createdAt: true, actor: { select: { id: true, name: true } } },
  });
  return { ...toCard(lead), activities };
}

export interface LeadInput {
  businessName: string;
  contactPerson: string;
  mobile?: string | null | undefined;
  email?: string | null | undefined;
  city?: string | null | undefined;
  source: LeadSource;
  products?: string[] | undefined;
  quantityNote?: string | null | undefined;
  expectedValue?: number | null | undefined;
  ownerId?: string | null | undefined;
  nextFollowUpAt?: string | null | undefined;
}

const leadData = (input: LeadInput) => ({
  businessName: input.businessName.trim(),
  contactPerson: input.contactPerson.trim(),
  mobile: input.mobile?.trim() ? normalizeMobile(input.mobile) : null,
  email: input.email?.trim() ? input.email.trim().toLowerCase() : null,
  city: input.city?.trim() || null,
  source: input.source,
  products: (input.products ?? []).map((item) => item.trim()).filter(Boolean),
  quantityNote: input.quantityNote?.trim() || null,
  expectedValue: input.expectedValue === null || input.expectedValue === undefined ? null : money(input.expectedValue),
  ownerId: input.ownerId || null,
  nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
});

export async function createLead(userId: string, requestId: string | undefined, input: LeadInput) {
  await adminAccess(userId, 'leads:manage');
  const data = leadData(input);
  assertLeadContact(data.mobile, data.email);
  await assertOwner(data.ownerId);
  const position = await topOfColumn('NEW');
  const lead = await prisma.$transaction(async (tx) => {
    const created = await tx.lead.create({ data: { ...data, stage: 'NEW', position, createdById: userId }, select: leadSelect });
    await tx.leadActivity.create({ data: { leadId: created.id, actorId: userId, type: 'CREATED', toStage: 'NEW' } });
    await tx.adminAuditLog.create({ data: auditRow({ event: 'LEAD_CREATED', actorId: userId, entityType: 'Lead', entityId: created.id, requestId, permission: 'leads:manage', nextState: auditState(created) }) });
    return created;
  });
  logAudit({ event: 'LEAD_CREATED', actorId: userId, entityType: 'Lead', entityId: lead.id, requestId });
  return toCard(lead);
}

export async function updateLead(userId: string, requestId: string | undefined, id: string, input: LeadInput & { expectedVersion: number }) {
  await adminAccess(userId, 'leads:manage');
  const before = await findLead(id);
  assertLeadVersion(before.version, input.expectedVersion);
  const data = leadData(input);
  assertLeadContact(data.mobile, data.email);
  if (data.ownerId !== before.ownerId) await assertOwner(data.ownerId);
  const lead = await prisma.$transaction(async (tx) => {
    // The version in the WHERE makes the check and the write one step, so two
    // operators saving the same card cannot both win.
    const { count } = await tx.lead.updateMany({ where: { id, version: input.expectedVersion }, data: { ...data, version: { increment: 1 } } });
    if (count === 0) assertLeadVersion(before.version + 1, input.expectedVersion);
    const updated = await tx.lead.findUniqueOrThrow({ where: { id }, select: leadSelect });
    await tx.leadActivity.create({ data: { leadId: id, actorId: userId, type: 'UPDATED' } });
    await tx.adminAuditLog.create({ data: auditRow({ event: 'LEAD_UPDATED', actorId: userId, entityType: 'Lead', entityId: id, requestId, permission: 'leads:manage', previousState: auditState(before), nextState: auditState(updated) }) });
    return updated;
  });
  logAudit({ event: 'LEAD_UPDATED', actorId: userId, entityType: 'Lead', entityId: id, requestId });
  return toCard(lead);
}

export interface MoveInput {
  stage: LeadStage;
  /** Card the moved card should sit directly above; null puts it at the bottom. */
  beforeId: string | null;
  expectedVersion: number;
  lostReason?: string | undefined;
}

export async function moveLead(userId: string, requestId: string | undefined, id: string, input: MoveInput) {
  await adminAccess(userId, 'leads:manage');
  const before = await findLead(id);
  assertLeadVersion(before.version, input.expectedVersion);
  if (input.beforeId === id) throw new ApiError(422, 'A card cannot be placed next to itself.', 'LEAD_POSITION_INVALID');

  let below: number | null = null;
  if (input.beforeId) {
    const anchor = await prisma.lead.findUnique({ where: { id: input.beforeId }, select: { stage: true, position: true } });
    if (!anchor || anchor.stage !== input.stage)
      throw new ApiError(422, 'The board changed while you were dragging. Reload it and try again.', 'LEAD_POSITION_INVALID');
    below = anchor.position;
  }
  const aboveRow = await prisma.lead.findFirst({
    where: { stage: input.stage, id: { not: id }, ...(below === null ? {} : { position: { lt: below } }) },
    orderBy: { position: 'desc' },
    select: { position: true },
  });
  const position = positionBetween(aboveRow?.position ?? null, below);
  const change = leadStageChange(before, input.stage, input.lostReason, new Date());
  const stageChanged = before.stage !== input.stage;

  const lead = await prisma.$transaction(async (tx) => {
    const { count } = await tx.lead.updateMany({ where: { id, version: input.expectedVersion }, data: { ...change, position, version: { increment: 1 } } });
    if (count === 0) assertLeadVersion(before.version + 1, input.expectedVersion);
    const updated = await tx.lead.findUniqueOrThrow({ where: { id }, select: leadSelect });
    if (stageChanged) {
      await tx.leadActivity.create({ data: { leadId: id, actorId: userId, type: 'STAGE_CHANGED', fromStage: before.stage, toStage: input.stage, body: change.lostReason } });
      await tx.adminAuditLog.create({ data: auditRow({ event: 'LEAD_STAGE_CHANGED', actorId: userId, entityType: 'Lead', entityId: id, requestId, permission: 'leads:manage', previousState: { stage: before.stage }, nextState: { stage: updated.stage, lostReason: updated.lostReason } }) });
    }
    return updated;
  });
  if (stageChanged) logAudit({ event: 'LEAD_STAGE_CHANGED', actorId: userId, entityType: 'Lead', entityId: id, requestId });
  return toCard(lead);
}

export async function addLeadActivity(userId: string, requestId: string | undefined, id: string, input: { type: Extract<LeadActivityType, 'NOTE' | 'CALL'>; body: string }) {
  await adminAccess(userId, 'leads:manage');
  await findLead(id);
  const activity = await prisma.leadActivity.create({
    data: { leadId: id, actorId: userId, type: input.type, body: input.body.trim() },
    select: { id: true, type: true, body: true, fromStage: true, toStage: true, createdAt: true, actor: { select: { id: true, name: true } } },
  });
  await writeAudit(prisma, { event: 'LEAD_NOTE_ADDED', actorId: userId, entityType: 'Lead', entityId: id, requestId, permission: 'leads:manage', metadata: { activityId: activity.id, type: input.type } });
  return activity;
}

export interface WebsiteEnquiry {
  businessName: string;
  contactPerson: string;
  contact: string;
  products: string[];
  quantity: string;
}

/**
 * Hospitality bulk-quote form → NEW column. A second enquiry from the same
 * phone or email while an earlier one is still open is added to that lead's
 * timeline rather than opening another card. The response is the same either
 * way, so the form cannot be used to learn who has asked before.
 */
export async function submitWebsiteLead(input: WebsiteEnquiry) {
  const contact = splitContact(input.contact);
  assertLeadContact(contact.mobile, contact.email);
  const note = websiteEnquiryNote(input);
  const existing = await prisma.lead.findFirst({
    where: {
      stage: { notIn: [...CLOSED_LEAD_STAGES] },
      ...(contact.email ? { email: contact.email } : { mobile: contact.mobile }),
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (existing) {
    await prisma.leadActivity.create({ data: { leadId: existing.id, type: 'ENQUIRY_REPEATED', body: `${input.businessName.trim()} · ${input.contactPerson.trim()}\n${note}` } });
    return { received: true };
  }
  const position = await topOfColumn('NEW');
  const lead = await prisma.$transaction(async (tx) => {
    const created = await tx.lead.create({
      data: {
        businessName: input.businessName.trim(), contactPerson: input.contactPerson.trim(), ...contact,
        source: 'WEBSITE_HOSPITALITY', stage: 'NEW', position, products: input.products, quantityNote: input.quantity.trim(),
      },
      select: { id: true, businessName: true },
    });
    await tx.leadActivity.create({ data: { leadId: created.id, type: 'CREATED', toStage: 'NEW', body: note } });
    return created;
  });
  await createAdminNotification({
    severity: AdminNotificationSeverity.INFO,
    category: AdminNotificationCategory.LEAD,
    title: 'New bulk quote request',
    message: `${lead.businessName} asked for a hospitality quote from the website.`,
    actionHref: '/admin/leads',
    entityType: 'Lead',
    entityId: lead.id,
  });
  return { received: true };
}
