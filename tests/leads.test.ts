import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, permissionMatrix } from '../src/services/admin.service.js';
import { STATUS_CODES } from '../src/config/status-codes.js';
import {
  CLOSED_LEAD_STAGES,
  LEAD_STAGES,
  assertLeadVersion,
  boardWhere,
  leadStageChange,
  normalizeMobile,
  positionBetween,
  splitContact,
  websiteEnquiryNote,
} from '../src/services/lead.rules.js';

const codeOf = (fn: () => unknown) => {
  try { fn(); } catch (error) { return (error as { code?: string }).code; }
  return undefined;
};

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('lead pipeline permission', () => {
  it('is a registered permission, given by default to operations and marketing only', async () => {
    expect(ALL_PERMISSIONS).toContain('leads:manage');
    const defaults = source('src/services/admin.service.ts');
    expect(defaults).toMatch(/OPERATIONS: \[[^\]]*'leads:manage'/);
    expect(defaults).toMatch(/MARKETING: \[[^\]]*'leads:manage'/);
    expect(defaults).not.toMatch(/FINANCE: \[[^\]]*'leads:manage'/);
    expect(defaults).not.toMatch(/MODERATOR: \[[^\]]*'leads:manage'/);
    expect(typeof permissionMatrix).toBe('function');
  });

  it('lets the permission matrix route accept every permission, including leads:manage', () => {
    const routes = source('src/routes/api.ts');
    const line = routes.split('\n').find((row) => row.includes("apiRouter.put('/admin/permissions'"))!;
    expect(line).toContain("'leads:manage'");
    const max = Number(/\.max\((\d+)\)/.exec(line)![1]);
    expect(max).toBeGreaterThanOrEqual(ALL_PERMISSIONS.length);
  });

  it('gates every admin lead operation in the service, not just the route', () => {
    const service = source('src/services/lead.service.ts');
    const exported = [...service.matchAll(/export async function (\w+)\(userId/g)].map((match) => match[1]);
    expect(exported.length).toBeGreaterThanOrEqual(6);
    for (const name of exported) {
      const body = service.slice(service.indexOf(`export async function ${name}(`));
      const firstLines = body.split('\n').slice(0, 3).join('\n');
      expect(firstLines).toContain("adminAccess(userId, 'leads:manage')");
    }
  });

  it('registers auditable lead events with stable codes', () => {
    for (const event of ['LEAD_CREATED', 'LEAD_UPDATED', 'LEAD_STAGE_CHANGED', 'LEAD_NOTE_ADDED'] as const)
      expect(STATUS_CODES[event].code).toMatch(/^A\d{3}$/);
  });
});

describe('lead card placement', () => {
  it('starts an empty column at zero', () => {
    expect(positionBetween(null, null)).toBe(0);
  });

  it('puts a card above the first one, below the last one, or halfway between two', () => {
    expect(positionBetween(null, 10)).toBeLessThan(10);
    expect(positionBetween(10, null)).toBeGreaterThan(10);
    expect(positionBetween(10, 11)).toBe(10.5);
  });

  it('refuses neighbours that are out of order', () => {
    expect(codeOf(() => positionBetween(5, 5))).toBe('LEAD_POSITION_INVALID');
    expect(codeOf(() => positionBetween(6, 5))).toBe('LEAD_POSITION_INVALID');
  });
});

describe('lead stage changes', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  const open = { stage: 'CONTACTED' as const, closedAt: null, lostReason: null };

  it('closes a lead when it is won', () => {
    expect(leadStageChange(open, 'WON', undefined, now)).toEqual({ stage: 'WON', closedAt: now, lostReason: null });
  });

  it('requires a reason before a lead is marked lost', () => {
    expect(codeOf(() => leadStageChange(open, 'LOST', undefined, now))).toBe('LEAD_LOST_REASON_REQUIRED');
    expect(codeOf(() => leadStageChange(open, 'LOST', '  ', now))).toBe('LEAD_LOST_REASON_REQUIRED');
    expect(leadStageChange(open, 'LOST', ' Chose a cheaper supplier ', now)).toEqual({ stage: 'LOST', closedAt: now, lostReason: 'Chose a cheaper supplier' });
  });

  it('reopens a closed lead and clears the close details', () => {
    const lost = { stage: 'LOST' as const, closedAt: now, lostReason: 'No budget' };
    expect(leadStageChange(lost, 'QUALIFIED', undefined, now)).toEqual({ stage: 'QUALIFIED', closedAt: null, lostReason: null });
  });

  it('keeps the original close time when a closed lead is only reordered', () => {
    const earlier = new Date('2026-11-01T00:00:00Z');
    const won = { stage: 'WON' as const, closedAt: earlier, lostReason: null };
    expect(leadStageChange(won, 'WON', undefined, now)).toEqual({ stage: 'WON', closedAt: earlier, lostReason: null });
  });

  it('lists the stages in board order with WON and LOST last', () => {
    expect(LEAD_STAGES).toEqual(['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST']);
    expect(CLOSED_LEAD_STAGES).toEqual(['WON', 'LOST']);
  });
});

describe('lead version check', () => {
  it('rejects a change made against a stale card', () => {
    expect(codeOf(() => assertLeadVersion(3, 2))).toBe('LEAD_VERSION_CONFLICT');
    expect(codeOf(() => assertLeadVersion(3, 3))).toBeUndefined();
  });
});

describe('website enquiry contact', () => {
  it('reads an email address as an email, lower-cased', () => {
    expect(splitContact(' Sales@Hotel.IN ')).toEqual({ email: 'sales@hotel.in', mobile: null });
  });

  it('reads anything else as a phone number with the Indian prefix dropped', () => {
    expect(splitContact('+91 98765 43210')).toEqual({ email: null, mobile: '9876543210' });
    expect(normalizeMobile('098765-43210')).toBe('9876543210');
    expect(normalizeMobile('9876543210')).toBe('9876543210');
  });

  it('writes what the visitor asked for into the timeline', () => {
    const note = websiteEnquiryNote({ products: ['miniSoap', 'dentalKit'], quantity: '500 rooms / month' });
    expect(note).toContain('miniSoap');
    expect(note).toContain('dentalKit');
    expect(note).toContain('500 rooms / month');
  });
});

describe('board filters', () => {
  const now = new Date('2026-12-05T00:00:00Z');

  it('shows closed leads only from the recent window, open leads always', () => {
    const where = boardWhere({}, now);
    expect(where.AND).toContainEqual({
      OR: [
        { stage: { notIn: ['WON', 'LOST'] } },
        { closedAt: { gte: new Date('2026-09-06T00:00:00Z') } },
      ],
    });
  });

  it('filters by owner, unassigned, source and search text', () => {
    expect(boardWhere({ ownerId: 'u1' }, now).AND).toContainEqual({ ownerId: 'u1' });
    expect(boardWhere({ ownerId: 'unassigned' }, now).AND).toContainEqual({ ownerId: null });
    expect(boardWhere({ source: 'WHATSAPP' }, now).AND).toContainEqual({ source: 'WHATSAPP' });
    const search = boardWhere({ q: 'taj' }, now).AND as unknown[];
    expect(JSON.stringify(search)).toContain('"businessName":{"contains":"taj","mode":"insensitive"}');
  });
});
