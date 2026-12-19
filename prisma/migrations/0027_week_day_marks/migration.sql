-- Haftalık: hesap gününden önce butonlarla işaretlenen günler ve eserlere eklenen günlük miktarlar
ALTER TABLE "ReadingLog" ADD COLUMN "dayMarks" JSONB;
