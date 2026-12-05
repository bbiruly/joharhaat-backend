import type { LeadSource, LeadStage, Prisma } from '../generated/prisma/client.js';
import { ApiError } from '../utils/api-error.js';

/**
 * Decisions behind the sales-lead Kanban board, kept free of the database so
 * they can be tested directly. `lead.service.ts` owns the queries and calls
 * these for every rule.
 */

/** Board columns, left to right. WON and LOST close a lead. */
export const LEAD_STAGES = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] as const satisfies readonly LeadStage[];
export const CLOSED_LEAD_STAGES = ['WON', 'LOST'] as const satisfies readonly LeadStage[];
export const LEAD_SOURCES = ['WEBSITE_HOSPITALITY', 'WHATSAPP', 'PHONE', 'EMAIL', 'REFERRAL', 'WALK_IN', 'INFLUENCER', 'OTHER'] as const satisfies readonly LeadSource[];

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

export interface BoardQuery {
  q?: string | undefined;
  ownerId?: string | undefined;
  source?: LeadSource | undefined;
}

export function boardWhere(query: BoardQuery, now: Date): Prisma.LeadWhereInput {
  const since = new Date(now.getTime() - CLOSED_LEAD_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const q = query.q?.trim();
  const and: Prisma.LeadWhereInput[] = [
    { OR: [{ stage: { notIn: [...CLOSED_LEAD_STAGES] } }, { closedAt: { gte: since } }] },
  ];
  if (query.ownerId) and.push({ ownerId: query.ownerId === 'unassigned' ? null : query.ownerId });
  if (query.source) and.push({ source: query.source });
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
