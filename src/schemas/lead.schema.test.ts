import { describe, expect, it } from 'vitest';
import { leadActivityInput, leadBoardQuery, leadInput, leadMoveInput, websiteLeadInput } from './lead.schema.js';

const enquiry = { businessName: 'Hotel Sonar', contactPerson: 'Anita', contact: '9876543210', products: ['miniSoap'], quantity: '300 rooms' };

describe('website lead input', () => {
  it('accepts the hospitality form as the website sends it', () => {
    expect(websiteLeadInput.safeParse(enquiry).success).toBe(true);
  });

  it('refuses extra fields, so a visitor cannot pick the stage, owner or source', () => {
    expect(websiteLeadInput.safeParse({ ...enquiry, stage: 'WON' }).success).toBe(false);
    expect(websiteLeadInput.safeParse({ ...enquiry, source: 'REFERRAL' }).success).toBe(false);
  });

  it('needs at least one product and caps the list', () => {
    expect(websiteLeadInput.safeParse({ ...enquiry, products: [] }).success).toBe(false);
    expect(websiteLeadInput.safeParse({ ...enquiry, products: Array.from({ length: 13 }, () => 'miniSoap') }).success).toBe(false);
  });
});

describe('partner and callback website input', () => {
  const partner = { kind: 'partner', partnerType: 'RETAILER', businessName: 'Gupta Store', contactPerson: 'Amit', contact: '9876543210', city: 'Ranchi', requirement: 'Soaps for my shop' };
  const callback = { kind: 'callback', name: 'Priya', mobile: '9876543210', productId: 'prod_1', message: 'Size?' };

  it('accepts a partner request and a callback request', () => {
    expect(websiteLeadInput.safeParse(partner).success).toBe(true);
    expect(websiteLeadInput.safeParse(callback).success).toBe(true);
    expect(websiteLeadInput.safeParse({ kind: 'callback', name: 'Priya', mobile: '9876543210' }).success).toBe(true);
  });

  it('refuses an unknown partner type and a callback without a usable mobile', () => {
    expect(websiteLeadInput.safeParse({ ...partner, partnerType: 'FRANCHISE' }).success).toBe(false);
    expect(websiteLeadInput.safeParse({ ...callback, mobile: '12345' }).success).toBe(false);
    expect(websiteLeadInput.safeParse({ ...callback, mobile: 'sales@x.in' }).success).toBe(false);
  });

  it('does not let a callback carry partner or hospitality fields', () => {
    expect(websiteLeadInput.safeParse({ ...callback, partnerType: 'RETAILER' }).success).toBe(false);
    expect(websiteLeadInput.safeParse({ ...callback, products: ['miniSoap'] }).success).toBe(false);
  });
});

describe('admin lead input', () => {
  const lead = { businessName: 'Taj Ranchi', contactPerson: 'Ravi', mobile: '9876543210', source: 'PHONE' };

  it('accepts a lead with a source and a contact', () => {
    expect(leadInput.safeParse(lead).success).toBe(true);
  });

  it('refuses an unknown source and a negative expected value', () => {
    expect(leadInput.safeParse({ ...lead, source: 'BILLBOARD' }).success).toBe(false);
    expect(leadInput.safeParse({ ...lead, expectedValue: -1 }).success).toBe(false);
  });

  it('moves only to a known stage with a version', () => {
    expect(leadMoveInput.safeParse({ stage: 'QUALIFIED', beforeId: null, expectedVersion: 0 }).success).toBe(true);
    expect(leadMoveInput.safeParse({ stage: 'DONE', beforeId: null, expectedVersion: 0 }).success).toBe(false);
    expect(leadMoveInput.safeParse({ stage: 'QUALIFIED', beforeId: null }).success).toBe(false);
  });

  it('logs only notes and calls by hand — stage changes come from moves', () => {
    expect(leadActivityInput.safeParse({ type: 'NOTE', body: 'Asked for samples' }).success).toBe(true);
    expect(leadActivityInput.safeParse({ type: 'STAGE_CHANGED', body: 'x' }).success).toBe(false);
  });

  it('filters the board by owner, source and text', () => {
    expect(leadBoardQuery.safeParse({ ownerId: 'unassigned', source: 'WHATSAPP', q: 'taj' }).success).toBe(true);
    expect(leadBoardQuery.safeParse({ source: 'nope' }).success).toBe(false);
    expect(leadBoardQuery.safeParse({ segment: 'B2C' }).success).toBe(true);
    expect(leadBoardQuery.safeParse({ segment: 'B2X' }).success).toBe(false);
  });
});
