-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "mrp" DECIMAL(12,2),
ADD COLUMN     "net_quantity" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "country_of_origin" TEXT,
ADD COLUMN     "customer_care" TEXT,
ADD COLUMN     "how_to_use" TEXT,
ADD COLUMN     "ingredients" TEXT,
ADD COLUMN     "manufacturer_address" TEXT,
ADD COLUMN     "manufacturer_name" TEXT,
ADD COLUMN     "safety_warnings" TEXT,
ADD COLUMN     "shelf_life" TEXT;
