-- CreateEnum
CREATE TYPE "LeadStage" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('WEBSITE_HOSPITALITY', 'WHATSAPP', 'PHONE', 'EMAIL', 'REFERRAL', 'WALK_IN', 'INFLUENCER', 'OTHER');

-- CreateEnum
CREATE TYPE "LeadActivityType" AS ENUM ('CREATED', 'NOTE', 'CALL', 'STAGE_CHANGED', 'UPDATED', 'ENQUIRY_REPEATED');

-- AlterEnum
ALTER TYPE "AdminNotificationCategory" ADD VALUE 'LEAD';

-- CreateTable
CREATE TABLE "leads" (
    "id" TEXT NOT NULL,
    "business_name" VARCHAR(160) NOT NULL,
    "contact_person" VARCHAR(120) NOT NULL,
    "mobile" VARCHAR(32),
    "email" VARCHAR(255),
    "city" VARCHAR(120),
    "source" "LeadSource" NOT NULL,
    "stage" "LeadStage" NOT NULL DEFAULT 'NEW',
    "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "products" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "quantity_note" VARCHAR(200),
    "expected_value" DECIMAL(12,2),
    "owner_id" TEXT,
    "next_follow_up_at" TIMESTAMP(3),
    "lost_reason" VARCHAR(500),
    "closed_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_activities" (
    "id" TEXT NOT NULL,
    "lead_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "type" "LeadActivityType" NOT NULL,
    "body" VARCHAR(2000),
    "from_stage" "LeadStage",
    "to_stage" "LeadStage",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leads_stage_position_idx" ON "leads"("stage", "position");

-- CreateIndex
CREATE INDEX "leads_owner_id_stage_idx" ON "leads"("owner_id", "stage");

-- CreateIndex
CREATE INDEX "leads_next_follow_up_at_idx" ON "leads"("next_follow_up_at");

-- CreateIndex
CREATE INDEX "leads_mobile_idx" ON "leads"("mobile");

-- CreateIndex
CREATE INDEX "leads_email_idx" ON "leads"("email");

-- CreateIndex
CREATE INDEX "lead_activities_lead_id_created_at_idx" ON "lead_activities"("lead_id", "created_at");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A role with rows in role_permissions uses exactly those rows; a role with
-- none falls back to the default matrix in admin.service.ts, which already
-- includes leads:manage for OPERATIONS and MARKETING. So add the row only to
-- roles that were customised — inserting it into an empty role would replace
-- that role's whole default set with this one permission.
INSERT INTO "role_permissions" ("id", "role", "permission", "created_at", "updated_at")
SELECT 'leads-manage-' || lower(r."role"::text), r."role", 'leads:manage', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "role" FROM "role_permissions" WHERE "role" IN ('OPERATIONS', 'MARKETING')) AS r
ON CONFLICT DO NOTHING;
