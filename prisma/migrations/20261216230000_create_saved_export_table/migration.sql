-- CreateTable
CREATE TABLE "SavedExport" (
    "operationId" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "completedAt" DATETIME NOT NULL,
    "orderCount" INTEGER NOT NULL,
    "rowCount" INTEGER NOT NULL
);

-- CreateIndex
CREATE INDEX "SavedExport_shop_completedAt_idx" ON "SavedExport"("shop", "completedAt");

