import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, VerificationStatus } from '../src/generated/prisma/client.js';
import { chooseHouseVendor, houseVendorCreateInput, setEnvLine, type VendorSummary } from '../src/services/house-vendor.rules.js';

/**
 * Give Kolhan its house vendor and save its id as HOUSE_VENDOR_ID in .env.
 *
 *   pnpm store:house-vendor
 *       Uses the verified vendor named "Kolhan", if there is exactly one.
 *
 *   KOLHAN_MSME_NUMBER=UDYAM-JH-20-1234567 ADMIN_EMAIL=you@example.com pnpm store:house-vendor
 *       Creates it if it does not exist yet: a verified vendor named "Kolhan",
 *       owned by that admin account (whose role is left as it is), in West
 *       Singhbhum unless KOLHAN_DISTRICT says otherwise.
 *
 *   VENDOR_ID=<id> pnpm store:house-vendor
 *       Uses a specific verified vendor instead.
 *
 * Restart the API afterwards so it reads the new value.
 */
const connectionString = process.env.DIRECT_URL;
if (!connectionString) throw new Error('DIRECT_URL is required.');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const listOf = (vendors: VendorSummary[]) =>
  vendors.map((v) => `  ${v.id}  ${v.verificationStatus.padEnd(8)}  ${v.businessName}`).join('\n') || '  (no vendors yet)';

async function createKolhanVendor(): Promise<VendorSummary> {
  const input = houseVendorCreateInput({
    KOLHAN_MSME_NUMBER: process.env.KOLHAN_MSME_NUMBER,
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    KOLHAN_DISTRICT: process.env.KOLHAN_DISTRICT,
    KOLHAN_MSME_CERTIFICATE_URL: process.env.KOLHAN_MSME_CERTIFICATE_URL,
  });
  const owner = await prisma.user.findUnique({ where: { email: input.ownerEmail }, include: { vendor: true } });
  if (!owner) throw new Error(`No account uses ${input.ownerEmail}. Create the admin first with pnpm admin:create.`);
  if (owner.vendor) throw new Error(`${input.ownerEmail} already owns the vendor "${owner.vendor.businessName}" (${owner.vendor.id}). Use VENDOR_ID=${owner.vendor.id} if that is Kolhan.`);
  const msmeHolder = await prisma.vendor.findUnique({ where: { msmeNumber: input.msmeNumber } });
  if (msmeHolder) throw new Error(`${input.msmeNumber} already belongs to the vendor "${msmeHolder.businessName}" (${msmeHolder.id}). Use VENDOR_ID=${msmeHolder.id} if that is Kolhan.`);
  return prisma.vendor.create({
    data: {
      ownerId: owner.id,
      businessName: 'Kolhan',
      district: input.district,
      region: input.region,
      msmeNumber: input.msmeNumber,
      msmeCertificateUrl: input.certificateUrl,
      verificationStatus: VerificationStatus.VERIFIED,
    },
    select: { id: true, businessName: true, verificationStatus: true },
  });
}

async function main() {
  const vendors = await prisma.vendor.findMany({
    select: { id: true, businessName: true, verificationStatus: true },
    orderBy: { createdAt: 'asc' },
  });
  const choice = chooseHouseVendor(vendors, process.env.VENDOR_ID);

  let vendor: VendorSummary;
  let created = false;
  if (choice.ok) vendor = choice.vendor;
  else if (choice.reason === 'NONE' && process.env.KOLHAN_MSME_NUMBER) {
    vendor = await createKolhanVendor();
    created = true;
  } else {
    const why = {
      NOT_FOUND: `No vendor has the id ${process.env.VENDOR_ID}.`,
      NOT_VERIFIED: 'That vendor is not verified yet. Verify it under Admin → Vendor KYC first.',
      NONE: 'There is no verified vendor named "Kolhan" yet. To create it, run:\n\n  KOLHAN_MSME_NUMBER=<Kolhan’s Udyam number> ADMIN_EMAIL=<your admin email> pnpm store:house-vendor',
      SEVERAL: 'More than one verified vendor is named "Kolhan". Pick one with VENDOR_ID=<id>.',
    }[choice.reason];
    console.error(`\n${why}\n\nVendors now:\n${listOf(vendors)}\n`);
    process.exitCode = 1;
    return;
  }

  const path = new URL('../.env', import.meta.url);
  writeFileSync(path, setEnvLine(readFileSync(path, 'utf8'), 'HOUSE_VENDOR_ID', vendor.id));
  console.info(`\n${created ? 'Created the verified vendor' : 'Using the verified vendor'} "${vendor.businessName}".`);
  console.info(`HOUSE_VENDOR_ID=${vendor.id} saved to .env.`);
  console.info('Restart the API (stop pnpm dev and start it again) so it takes effect.\n');
}

main()
  .catch((error: unknown) => {
    console.error(`\n${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
