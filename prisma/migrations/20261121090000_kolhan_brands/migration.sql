-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "brand_id" TEXT;

-- CreateTable
CREATE TABLE "brands" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_hi" TEXT,
    "description" TEXT,
    "description_hi" TEXT,
    "parent_id" TEXT,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "brands_slug_key" ON "brands"("slug");

-- CreateIndex
CREATE INDEX "brands_is_active_display_order_idx" ON "brands"("is_active", "display_order");

-- CreateIndex
CREATE INDEX "brands_parent_id_idx" ON "brands"("parent_id");

-- CreateIndex
CREATE INDEX "categories_brand_id_idx" ON "categories"("brand_id");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Kolhan is the parent brand. Fuzz Beauty Bar (personal care) and Safai+
-- (home care) are its sub-brands. Descriptions are the About page copy.
INSERT INTO "brands" ("id", "slug", "name", "name_hi", "description", "description_hi", "parent_id", "display_order", "is_active", "created_at", "updated_at")
VALUES
  ('kolhan-brand-kolhan', 'kolhan', 'Kolhan', 'कोल्हान', NULL, NULL, NULL, 0, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('kolhan-brand-fuzz-beauty-bar', 'fuzz-beauty-bar', 'Fuzz Beauty Bar', 'Fuzz Beauty Bar',
   'Through Fuzz Beauty Bar, we aim to make everyday bathing and personal care a more enjoyable experience with thoughtfully developed products.',
   'Fuzz Beauty Bar के ज़रिए हम सोच-समझकर बनाए गए उत्पादों से रोज़ नहाने और व्यक्तिगत देखभाल के अनुभव को और अच्छा बनाना चाहते हैं।',
   'kolhan-brand-kolhan', 10, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('kolhan-brand-safai-plus', 'safai-plus', 'Safai+', 'Safai+',
   'Through Safai+, our focus is on everyday household cleaning solutions designed around practical needs, dependable performance, and accessible value.',
   'Safai+ के ज़रिए हमारा ध्यान रोज़मर्रा की घरेलू सफ़ाई के ऐसे समाधानों पर है जो उपयोगी ज़रूरतों, भरोसेमंद काम और किफ़ायती कीमत को ध्यान में रखकर बनाए गए हों।',
   'kolhan-brand-kolhan', 20, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;

-- The soap categories are Fuzz Beauty Bar's. Gift sets can mix brands, so
-- they sit under Kolhan itself. Legacy marketplace categories stay unbranded.
UPDATE "categories" SET "brand_id" = 'kolhan-brand-fuzz-beauty-bar'
WHERE "slug" IN ('clay-soaps', 'honey-soaps', 'goat-milk-soaps', 'herbal-soaps', 'botanical-soaps', 'handmade-soaps')
  AND "brand_id" IS NULL;

UPDATE "categories" SET "brand_id" = 'kolhan-brand-kolhan'
WHERE "slug" = 'gift-sets' AND "brand_id" IS NULL;
