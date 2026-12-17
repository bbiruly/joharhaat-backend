import { JharkhandDistrict } from '../generated/prisma/enums.js';

/**
 * Rules for `pnpm store:house-vendor`, which points HOUSE_VENDOR_ID at the
 * approved Kolhan vendor. Kept pure so they are tested.
 */

export interface VendorSummary {
  id: string;
  businessName: string;
  verificationStatus: string;
}

export type HouseVendorChoice =
  | { ok: true; vendor: VendorSummary }
  | { ok: false; reason: 'NOT_FOUND' | 'NOT_VERIFIED' | 'NONE' | 'SEVERAL'; candidates: VendorSummary[] };

/**
 * With an explicit id, that vendor — if it exists and is verified. Otherwise
 * the one verified vendor whose business name is "Kolhan" (any case); never a
 * guess between several, and never an unverified one.
 */
export function chooseHouseVendor(vendors: readonly VendorSummary[], requestedId?: string): HouseVendorChoice {
  const id = requestedId?.trim();
  if (id) {
    const vendor = vendors.find((item) => item.id === id);
    if (!vendor) return { ok: false, reason: 'NOT_FOUND', candidates: [] };
    if (vendor.verificationStatus !== 'VERIFIED') return { ok: false, reason: 'NOT_VERIFIED', candidates: [vendor] };
    return { ok: true, vendor };
  }
  const named = vendors.filter((item) => item.businessName.trim().toLowerCase() === 'kolhan' && item.verificationStatus === 'VERIFIED');
  if (named.length === 1) return { ok: true, vendor: named[0]! };
  return { ok: false, reason: named.length ? 'SEVERAL' : 'NONE', candidates: named };
}

/**
 * Set `KEY=value` in the text of a .env file: replace the existing line (or a
 * commented-out one), otherwise append it. Every other line is kept as is.
 */
export function setEnvLine(text: string, key: string, value: string): string {
  const lines = text.split('\n');
  const line = `${key}=${value}`;
  const live = lines.findIndex((item) => new RegExp(`^\\s*${key}\\s*=`).test(item));
  const commented = lines.findIndex((item) => new RegExp(`^\\s*#\\s*${key}\\s*=`).test(item));
  const at = live >= 0 ? live : commented;
  if (at >= 0) {
    lines[at] = line;
    return lines.join('\n');
  }
  const body = text.length && !text.endsWith('\n') ? `${text}\n` : text;
  return `${body}${line}\n`;
}

export interface HouseVendorEnv {
  KOLHAN_MSME_NUMBER?: string | undefined;
  ADMIN_EMAIL?: string | undefined;
  KOLHAN_DISTRICT?: string | undefined;
  KOLHAN_MSME_CERTIFICATE_URL?: string | undefined;
}

/**
 * What `pnpm store:house-vendor` needs to create the Kolhan vendor record:
 * the company's real Udyam number (never invented), the admin account that
 * owns the store, and a Jharkhand district (West Singhbhum, the store's
 * address, unless told otherwise). Region and certificate follow the same
 * conventions as approving a vendor application.
 */
export function houseVendorCreateInput(env: HouseVendorEnv) {
  const msme = env.KOLHAN_MSME_NUMBER?.trim().toUpperCase();
  if (!msme) throw new Error('KOLHAN_MSME_NUMBER is required: Kolhan’s Udyam registration number.');
  if (!/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(msme)) throw new Error('KOLHAN_MSME_NUMBER must look like UDYAM-XX-00-0000000.');
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('ADMIN_EMAIL must be the email of the admin account that owns the store.');
  const district = (env.KOLHAN_DISTRICT?.trim() || 'West Singhbhum').toUpperCase().replace(/[\s-]+/g, '_');
  if (!(Object.values(JharkhandDistrict) as string[]).includes(district)) throw new Error(`KOLHAN_DISTRICT must be a Jharkhand district, e.g. West Singhbhum.`);
  return {
    msmeNumber: msme,
    ownerEmail: email,
    district: district as JharkhandDistrict,
    region: district.replaceAll('_', ' '),
    certificateUrl: env.KOLHAN_MSME_CERTIFICATE_URL?.trim() || 'metadata-unavailable',
  };
}
