import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { HeroSlideStatus, PrismaClient } from '../src/generated/prisma/client.js';

/**
 * Put the six products the homepage hero shipped with into the admin-managed
 * carousel, published, so the site looks the same the day this goes live.
 * Safe to run again: a product that already has a slide is skipped.
 *
 *   ADMIN_EMAIL=you@example.com pnpm hero:seed
 *
 * Slides use each product's cover photo until a cut-out is uploaded from the
 * admin page.
 */
const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error('Set DIRECT_URL or DATABASE_URL.');
const adminEmail = process.env.ADMIN_EMAIL;
if (!adminEmail) throw new Error('Set ADMIN_EMAIL to the admin account that owns these slides.');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const slides = [
  { name: 'Kolhan Anti-Dust Face Wash', backdropWordEn: 'Face Wash' },
  { name: 'Kolhan Clay Shampoo', backdropWordEn: 'Shampoo' },
  { name: 'Kolhan Body Lotion', backdropWordEn: 'Body Lotion' },
  { name: 'Kolhan Deep Moisture Cream', backdropWordEn: 'Moisture Cream' },
  { name: 'Kolhan Phenyl', backdropWordEn: 'Phenyl' },
  { name: 'Kolhan Toilet Cleaner', backdropWordEn: 'Toilet Cleaner' },
];

try {
  const admin = await prisma.user.findUnique({ where: { email: adminEmail }, select: { id: true } });
  if (!admin) throw new Error(`No user with email ${adminEmail}.`);
  for (const [index, slide] of slides.entries()) {
    const product = await prisma.product.findFirst({ where: { name: slide.name }, select: { id: true } });
    if (!product) {
      console.warn(`Skipped: no product named "${slide.name}".`);
      continue;
    }
    const existing = await prisma.heroSlide.findFirst({ where: { productId: product.id, status: { not: HeroSlideStatus.ARCHIVED } }, select: { id: true } });
    if (existing) {
      console.log(`Exists: ${slide.name}`);
      continue;
    }
    await prisma.heroSlide.create({
      data: {
        productId: product.id,
        backdropWordEn: slide.backdropWordEn,
        displayOrder: index,
        status: HeroSlideStatus.PUBLISHED,
        publishedAt: new Date(),
        publishedById: admin.id,
        createdById: admin.id,
        updatedById: admin.id,
      },
    });
    console.log(`Created: ${slide.name}`);
  }
} finally {
  await prisma.$disconnect();
}
