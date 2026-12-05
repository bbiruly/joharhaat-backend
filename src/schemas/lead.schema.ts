import { z } from 'zod';
import { LEAD_PARTNER_TYPES, LEAD_SEGMENTS, LEAD_SOURCES, LEAD_STAGES } from '../services/lead.rules.js';

/** The hospitality bulk-quote form. Sent before `kind` existed, so it may omit it. */
const hospitalityInput = z
  .object({
    kind: z.literal('hospitality').optional(),
    businessName: z.string().trim().min(2).max(160),
    contactPerson: z.string().trim().min(2).max(120),
    /** One field on the form: a phone number or an email address. */
    contact: z.string().trim().min(5).max(255),
    /** Item keys from the website's hospitality collection. */
    products: z.array(z.string().trim().regex(/^[A-Za-z][A-Za-z0-9]{1,39}$/)).min(1).max(12),
    quantity: z.string().trim().min(1).max(200),
  })
  .strict();

/** "Become a Kolhan partner" — distributors, retailers, bulk and institutional buyers. */
const partnerInput = z
  .object({
    kind: z.literal('partner'),
    partnerType: z.enum(LEAD_PARTNER_TYPES),
    businessName: z.string().trim().min(2).max(160),
    contactPerson: z.string().trim().min(2).max(120),
    contact: z.string().trim().min(5).max(255),
    city: z.string().trim().min(2).max(120),
    requirement: z.string().trim().min(2).max(1000),
  })
  .strict();

/** "Call me back" on a product page — one shopper and a mobile number. */
const callbackInput = z
  .object({
    kind: z.literal('callback'),
    name: z.string().trim().min(2).max(120),
    mobile: z.string().trim().regex(/^[+\d\s()-]{10,20}$/).refine((value) => /^[6-9]\d{9}$/.test(value.replace(/\D/g, '').slice(-10)), 'Enter a 10-digit Indian mobile number.'),
    productId: z.string().trim().min(1).max(64).optional(),
    message: z.string().trim().max(500).optional(),
  })
  .strict();

/** Body of POST /leads — any of the public website forms. */
export const websiteLeadInput = z.union([hospitalityInput, partnerInput, callbackInput]);

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Body of POST /admin/leads (and PUT, with expectedVersion). */
export const leadInput = z
  .object({
    businessName: z.string().trim().min(2).max(160),
    contactPerson: z.string().trim().min(2).max(120),
    mobile: z.string().trim().regex(/^[+\d\s()-]{0,20}$/).nullable().optional(),
    email: z.union([z.email(), z.literal('')]).nullable().optional(),
    city: optionalText(120),
    source: z.enum(LEAD_SOURCES),
    segment: z.enum(LEAD_SEGMENTS).optional(),
    partnerType: z.enum(LEAD_PARTNER_TYPES).nullable().optional(),
    products: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    quantityNote: optionalText(200),
    expectedValue: z.number().finite().min(0).max(1_000_000_000).nullable().optional(),
    ownerId: z.string().min(1).nullable().optional(),
    nextFollowUpAt: z.iso.datetime().nullable().optional(),
  })
  .strict();

export const leadMoveInput = z
  .object({
    stage: z.enum(LEAD_STAGES),
    beforeId: z.string().min(1).nullable(),
    expectedVersion: z.number().int().nonnegative(),
    lostReason: z.string().trim().max(500).optional(),
  })
  .strict();

export const leadActivityInput = z
  .object({ type: z.enum(['NOTE', 'CALL']), body: z.string().trim().min(2).max(2000) })
  .strict();

export const leadBoardQuery = z.object({
  q: z.string().trim().max(120).optional(),
  ownerId: z.string().min(1).max(64).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  segment: z.enum(LEAD_SEGMENTS).optional(),
});
