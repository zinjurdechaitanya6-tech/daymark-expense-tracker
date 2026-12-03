CREATE TYPE "CategoryType" AS ENUM ('EXPENSE', 'INCOME');

ALTER TABLE "User" ALTER COLUMN "currency" SET DEFAULT 'INR';
ALTER TABLE "Category" ADD COLUMN "type" "CategoryType" NOT NULL DEFAULT 'EXPENSE';
UPDATE "Category" SET "type" = 'INCOME' WHERE lower("name") = 'income';

CREATE TABLE "Account" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'bank',
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "openingBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Account_userId_idx" ON "Account"("userId");
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Transaction" ADD COLUMN "amountBase" DECIMAL(14,2);
ALTER TABLE "Transaction" ADD COLUMN "baseCurrency" TEXT NOT NULL DEFAULT 'INR';
ALTER TABLE "Transaction" ADD COLUMN "description" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "accountId" TEXT;
UPDATE "Transaction" AS t SET "baseCurrency" = u."currency" FROM "User" AS u WHERE t."userId" = u."id";
UPDATE "Transaction" AS t SET "amountBase" = ROUND(
  t."amount" *
  (CASE u."currency" WHEN 'USD' THEN 1 WHEN 'EUR' THEN 0.92 WHEN 'GBP' THEN 0.79 WHEN 'INR' THEN 83.5 WHEN 'CAD' THEN 1.36 WHEN 'AUD' THEN 1.52 WHEN 'JPY' THEN 149 ELSE 1 END) /
  (CASE t."currency" WHEN 'USD' THEN 1 WHEN 'EUR' THEN 0.92 WHEN 'GBP' THEN 0.79 WHEN 'INR' THEN 83.5 WHEN 'CAD' THEN 1.36 WHEN 'AUD' THEN 1.52 WHEN 'JPY' THEN 149 ELSE 1 END),
  2
) FROM "User" AS u WHERE t."userId" = u."id";
ALTER TABLE "Transaction" ALTER COLUMN "amountBase" SET NOT NULL;
ALTER TABLE "Transaction" ALTER COLUMN "currency" SET DEFAULT 'INR';
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Transaction_accountId_idx" ON "Transaction"("accountId");

ALTER TABLE "Budget" DROP CONSTRAINT "Budget_categoryId_fkey";
DROP INDEX "Budget_userId_categoryId_month_key";
ALTER TABLE "Budget" RENAME COLUMN "month" TO "startOn";
ALTER TABLE "Budget" ALTER COLUMN "categoryId" DROP NOT NULL;
ALTER TABLE "Budget" ALTER COLUMN "currency" SET DEFAULT 'INR';
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
DROP INDEX "Budget_userId_month_idx";
CREATE INDEX "Budget_userId_startOn_idx" ON "Budget"("userId", "startOn");
CREATE INDEX "Budget_categoryId_idx" ON "Budget"("categoryId");

DROP INDEX "RecurringRule_userId_nextDate_idx";
ALTER TABLE "RecurringRule" RENAME COLUMN "nextDate" TO "nextRun";
ALTER TABLE "RecurringRule" RENAME COLUMN "note" TO "description";
ALTER TABLE "RecurringRule" ADD COLUMN "pattern" TEXT NOT NULL DEFAULT 'monthly:1';
ALTER TABLE "RecurringRule" ALTER COLUMN "currency" SET DEFAULT 'INR';
CREATE INDEX "RecurringRule_userId_nextRun_idx" ON "RecurringRule"("userId", "nextRun");
