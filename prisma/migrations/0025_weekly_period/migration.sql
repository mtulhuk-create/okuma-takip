-- Haftalık hesap dönemi
CREATE TYPE "PeriodType" AS ENUM ('DAILY', 'WEEKLY');
ALTER TABLE "Group" ADD COLUMN "periodType" "PeriodType" NOT NULL DEFAULT 'DAILY';
ALTER TABLE "Group" ADD COLUMN "weekDay" INTEGER NOT NULL DEFAULT 5;
