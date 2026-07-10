-- CreateTable
CREATE TABLE "AppShop" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "platformApiKeyEncrypted" TEXT,
    "installedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uninstalledAt" DATETIME,
    "isActive" BOOLEAN NOT NULL DEFAULT true
);

-- CreateTable
CREATE TABLE "AppSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "affiliateParamName" TEXT NOT NULL DEFAULT 'ref',
    "attributionWindowDays" INTEGER NOT NULL DEFAULT 30,
    "easysellFieldKey" TEXT NOT NULL DEFAULT 'affiliate_id',
    "embedActive" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ProductMapping" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "platformProductId" TEXT NOT NULL,
    "shopifyProductId" TEXT NOT NULL,
    "shopifyVariantId" TEXT NOT NULL,
    "lastSyncedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Attribution" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "shopifyOrderId" TEXT NOT NULL,
    "affiliateId" TEXT NOT NULL,
    "orderTotal" TEXT,
    "currency" TEXT,
    "capturedAt" DATETIME,
    "rawPayloadRef" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "ProductMapping_shop_idx" ON "ProductMapping"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "ProductMapping_shop_platformProductId_key" ON "ProductMapping"("shop", "platformProductId");

-- CreateIndex
CREATE INDEX "Attribution_shop_idx" ON "Attribution"("shop");

-- CreateIndex
CREATE INDEX "Attribution_affiliateId_idx" ON "Attribution"("affiliateId");

-- CreateIndex
CREATE UNIQUE INDEX "Attribution_shop_shopifyOrderId_key" ON "Attribution"("shop", "shopifyOrderId");
