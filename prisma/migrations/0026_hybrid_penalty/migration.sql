-- Karma ceza: alt sınır cezası + alt sınırın altında okunan sayfa başına indirim
ALTER TYPE "PenaltyMode" ADD VALUE 'HYBRID';
ALTER TABLE "Group" ADD COLUMN "pageDiscount" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Team" ADD COLUMN "pageDiscount" INTEGER NOT NULL DEFAULT 1;
