import type { LeadPartnerType, LeadSegment, LeadSource, LeadStage, PaymentStatus, Prisma } from '../generated/prisma/client.js';
import { ApiError } from '../utils/api-error.js';
import { money, sumMoney, type DecimalInput } from '../utils/money.js';

/**
 * Decisions behind the sales-lead Kanban board, kept free of the database so
 * they can be tested directly. `lead.service.ts` owns the queries and calls
 * these for every rule.
 */

/** Board columns, left to right. WON and LOST close a lead. */
export const LEAD_STAGES = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] as const satisfies readonly LeadStage[];
export const CLOSED_LEAD_STAGES = ['WON', 'LOST'] as const satisfies readonly LeadStage[];
export const LEAD_SOURCES = ['WEBSITE_HOSPITALITY', 'WEBSITE_PARTNER', 'WEBSITE_CALLBACK', 'ABANDONED_CART', 'WHATSAPP', 'PHONE', 'EMAIL', 'REFERRAL', 'WALK_IN', 'INFLUENCER', 'OTHER'] as const satisfies readonly LeadSource[];
export const LEAD_SEGMENTS = ['B2B', 'B2C'] as const satisfies readonly LeadSegment[];
export const LEAD_PARTNER_TYPES = ['DISTRIBUTOR', 'RETAILER', 'BULK_BUYER', 'INSTITUTION'] as const satisfies readonly LeadPartnerType[];

/** Closed leads drop off the board after this many days; open ones never do. */
export const CLOSED_LEAD_WINDOW_DAYS = 90;
/** Gap left between cards so most moves rewrite a single row. */
export const LEAD_POSITION_STEP = 1024;
/** Most cards one column returns. Counts and totals still cover every lead. */
export const LEAD_COLUMN_LIMIT = 200;

export const isClosedStage = (stage: LeadStage) => (CLOSED_LEAD_STAGES as readonly LeadStage[]).includes(stage);

/**
 * Position for a card dropped between `above` and `below` (either may be
 * missing at the top or bottom of a column). Floats halve the gap each time,
 * which leaves room for about fifty drops into the same slot before precision
 * runs out — far beyond how a sales board is used.
 */
export function positionBetween(above: number | null, below: number | null): number {
  if (above === null && below === null) return 0;
  if (above === null) return below! - LEAD_POSITION_STEP;
  if (below === null) return above + LEAD_POSITION_STEP;
  if (!(above < below)) throw new ApiError(422, 'Those cards are not next to each other. Reload the board and try again.', 'LEAD_POSITION_INVALID');
  const middle = (above + below) / 2;
  if (!(middle > above && middle < below)) throw new ApiError(422, 'That spot is full. Reload the board and try again.', 'LEAD_POSITION_INVALID');
  return middle;
}

export interface LeadCloseState {
  stage: LeadStage;
  closedAt: Date | null;
  lostReason: string | null;
}

/**
 * The stage, close time and lost reason a lead ends up with after a move.
 * LOST needs a reason; moving back to an open stage reopens the lead.
 */
export function leadStageChange(current: LeadCloseState, to: LeadStage, lostReason: string | undefined, now: Date): LeadCloseState {
  if (to === 'LOST') {
    const reason = lostReason?.trim() ?? '';
    if (reason.length < 3 || reason.length > 500)
      throw new ApiError(422, 'Say why the lead was lost (3 to 500 characters).', 'LEAD_LOST_REASON_REQUIRED');
    return { stage: to, closedAt: current.stage === 'LOST' && current.closedAt ? current.closedAt : now, lostReason: reason };
  }
  if (to === 'WON')
    return { stage: to, closedAt: current.stage === 'WON' && current.closedAt ? current.closedAt : now, lostReason: null };
  return { stage: to, closedAt: null, lostReason: null };
}

export function assertLeadVersion(current: number, expected: number) {
  if (current !== expected)
    throw new ApiError(409, 'Someone else changed this lead. Reload the board to see the latest.', 'LEAD_VERSION_CONFLICT');
}

export function assertLeadContact(mobile: string | null | undefined, email: string | null | undefined) {
  if (!mobile?.trim() && !email?.trim())
    throw new ApiError(422, 'Add a mobile number or an email address for the lead.', 'LEAD_CONTACT_REQUIRED');
}

/** Ten-digit Indian mobile, without +91 / 0 prefixes and separators. */
export function normalizeMobile(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** The website form takes one "phone or email" field. */
export function splitContact(contact: string): { email: string | null; mobile: string | null } {
  const value = contact.trim();
  return looksLikeEmail(value)
    ? { email: value.toLowerCase(), mobile: null }
    : { email: null, mobile: normalizeMobile(value) };
}

/** Timeline text for a website enquiry: what was asked for, in the visitor's words. */
export function websiteEnquiryNote(input: { products: readonly string[]; quantity: string }): string {
  return [`Products: ${input.products.join(', ')}`, `Quantity: ${input.quantity.trim()}`].join('\n');
}

/** The three public website forms that post to `POST /leads`. */
export interface HospitalityEnquiry { kind?: 'hospitality'; businessName: string; contactPerson: string; contact: string; products: string[]; quantity: string }
export interface PartnerEnquiry { kind: 'partner'; partnerType: LeadPartnerType; businessName: string; contactPerson: string; contact: string; city: string; requirement: string }
export interface CallbackEnquiry { kind: 'callback'; name: string; mobile: string; productId?: string | undefined; message?: string | undefined }
export type WebsiteEnquiry = HospitalityEnquiry | PartnerEnquiry | CallbackEnquiry;

export interface LeadDraft {
  segment: LeadSegment;
  source: LeadSource;
  partnerType: LeadPartnerType | null;
  businessName: string;
  contactPerson: string;
  email: string | null;
  mobile: string | null;
  city: string | null;
  products: string[];
  quantityNote: string | null;
  /** First timeline entry: the request in the visitor's words. */
  note: string;
}

/**
 * What a website form becomes on the board. `productName` is the published
 * product a callback was asked from, looked up by the service — never taken
 * from the browser.
 */
export function websiteLeadDraft(input: WebsiteEnquiry, productName?: string): LeadDraft {
  if (input.kind === 'partner')
    return {
      segment: 'B2B', source: 'WEBSITE_PARTNER', partnerType: input.partnerType,
      businessName: input.businessName.trim(), contactPerson: input.contactPerson.trim(), ...splitContact(input.contact),
      city: input.city.trim() || null, products: [], quantityNote: null,
      note: `Partner type: ${input.partnerType}\nRequirement: ${input.requirement.trim()}`,
    };
  if (input.kind === 'callback') {
    const name = input.name.trim();
    return {
      segment: 'B2C', source: 'WEBSITE_CALLBACK', partnerType: null,
      businessName: name, contactPerson: name, email: null, mobile: normalizeMobile(input.mobile),
      city: null, products: productName ? [productName] : [], quantityNote: null,
      note: [productName ? `Product: ${productName}` : 'Asked for a call back', input.message?.trim() ? `Message: ${input.message.trim()}` : ''].filter(Boolean).join('\n'),
    };
  }
  return {
    segment: 'B2B', source: 'WEBSITE_HOSPITALITY', partnerType: null,
    businessName: input.businessName.trim(), contactPerson: input.contactPerson.trim(), ...splitContact(input.contact),
    city: null, products: input.products, quantityNote: input.quantity.trim(),
    note: websiteEnquiryNote(input),
  };
}

/** A signed-in cart with no activity for this long is treated as abandoned. */
export const ABANDONED_CART_AFTER_HOURS = 24;
export const abandonedCartCutoff = (now: Date) => new Date(now.getTime() - ABANDONED_CART_AFTER_HOURS * 60 * 60 * 1000);

export interface AbandonedCartInput {
  id: string;
  customer: { name: string; mobile: string; email: string | null };
  items: { quantity: number; variant: { price: DecimalInput; product: { name: string } } }[];
}

/** The B2C lead opened for an abandoned cart, valued at what is in it. */
export function abandonedCartLead(cart: AbandonedCartInput) {
  const name = cart.customer.name.trim() || cart.customer.mobile;
  const units = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  return {
    segment: 'B2C' as const,
    source: 'ABANDONED_CART' as const,
    cartId: cart.id,
    businessName: name,
    contactPerson: name,
    mobile: normalizeMobile(cart.customer.mobile),
    email: cart.customer.email?.toLowerCase() ?? null,
    products: [...new Set(cart.items.map((item) => item.variant.product.name))],
    quantityNote: `${units} items in cart`,
    expectedValue: sumMoney(cart.items.map((item) => money(money(item.variant.price).mul(item.quantity)))),
  };
}

/** A cart lead is won when the cart's order is actually paid, not merely placed. */
export const cartOrderWon = (paymentStatus: PaymentStatus | undefined) => paymentStatus === 'PAID';

export interface BoardQuery {
  q?: string | undefined;
  ownerId?: string | undefined;
  source?: LeadSource | undefined;
  segment?: LeadSegment | undefined;
}

export function boardWhere(query: BoardQuery, now: Date): Prisma.LeadWhereInput {
  const since = new Date(now.getTime() - CLOSED_LEAD_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const q = query.q?.trim();
  const and: Prisma.LeadWhereInput[] = [
    { OR: [{ stage: { notIn: [...CLOSED_LEAD_STAGES] } }, { closedAt: { gte: since } }] },
  ];
  if (query.ownerId) and.push({ ownerId: query.ownerId === 'unassigned' ? null : query.ownerId });
  if (query.source) and.push({ source: query.source });
  if (query.segment) and.push({ segment: query.segment });
  if (q)
    and.push({
      OR: [
        { businessName: { contains: q, mode: 'insensitive' } },
        { contactPerson: { contains: q, mode: 'insensitive' } },
        { city: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { mobile: { contains: q.replace(/\D/g, '') || q } },
      ],
    });
  return { AND: and };
}
