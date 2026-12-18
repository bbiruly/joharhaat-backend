-- CreateEnum
CREATE TYPE "HeroSlideStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "HeroSlideTheme" AS ENUM ('FOREST', 'CLAY', 'SAND', 'CHARCOAL');

-- CreateTable
CREATE TABLE "hero_slides" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "eyebrow_en" VARCHAR(40),
    "eyebrow_hi" VARCHAR(40),
    "title_en" VARCHAR(70),
    "title_hi" VARCHAR(70),
    "backdrop_word_en" VARCHAR(24),
    "backdrop_word_hi" VARCHAR(24),
    "image_object_key" TEXT,
    "image_url" TEXT,
    "image_alt_text" VARCHAR(200),
    "theme" "HeroSlideTheme" NOT NULL DEFAULT 'FOREST',
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "status" "HeroSlideStatus" NOT NULL DEFAULT 'DRAFT',
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "published_by_id" TEXT,
    "created_by_id" TEXT NOT NULL,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hero_slides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hero_carousel_settings" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "autoplay_ms" INTEGER NOT NULL DEFAULT 6000,
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hero_carousel_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hero_slides_status_display_order_idx" ON "hero_slides"("status", "display_order");

-- CreateIndex
CREATE INDEX "hero_slides_product_id_idx" ON "hero_slides"("product_id");

-- AddForeignKey
ALTER TABLE "hero_slides" ADD CONSTRAINT "hero_slides_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

