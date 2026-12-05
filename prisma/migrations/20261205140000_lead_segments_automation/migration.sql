-- CreateEnum
CREATE TYPE "LeadSegment" AS ENUM ('B2B', 'B2C');

-- CreateEnum
CREATE TYPE "LeadPartnerType" AS ENUM ('DISTRIBUTOR', 'RETAILER', 'BULK_BUYER', 'INSTITUTION');

-- AlterEnum
ALTER TYPE "LeadSource" ADD VALUE 'WEBSITE_PARTNER';
ALTER TYPE "LeadSource" ADD VALUE 'WEBSITE_CALLBACK';
ALTER TYPE "LeadSource" ADD VALUE 'ABANDONED_CART';

-- AlterEnum
ALTER TYPE "LeadActivityType" ADD VALUE 'CART_ABANDONED';
ALTER TYPE "LeadActivityType" ADD VALUE 'ORDER_PAID';

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "cart_id" TEXT,
ADD COLUMN     "partner_type" "LeadPartnerType",
ADD COLUMN     "segment" "LeadSegment" NOT NULL DEFAULT 'B2B';

-- CreateIndex
CREATE UNIQUE INDEX "leads_cart_id_key" ON "leads"("cart_id");

-- CreateIndex
CREATE INDEX "leads_segment_stage_idx" ON "leads"("segment", "stage");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
