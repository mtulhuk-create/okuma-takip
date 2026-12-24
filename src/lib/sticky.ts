import { after } from "next/server";
import type { Group, Team } from "@prisma/client";
import { getDayCards } from "./day";
import { getDb } from "./db";
import { fcmEnabled, pushData } from "./fcm";
import { cardPeriodFor } from "./schedule";

/**
 * Grubun dönemi ya da saatleri değişti: üyelerin telefonundaki sabit kart ve planlı kartlar eski düzende kalmasın.
 * Eski kart kalkar; uygulama açılınca yenisi kurulur.
 */
export function pushStickyPlan(groupId: string) {
  const run = async () => {
    if (!fcmEnabled()) return;
    const members = await getDb().groupMember.findMany({ where: { groupId, status: "ACTIVE" }, select: { userId: true } });
    if (members.length) await pushData(members.map((m) => m.userId), { type: "plan", groupId, card: "" });
  };
  try {
    after(() => run().catch((e) => console.error("sabit kart planı", e)));
  } catch {
    // İstek dışında çağrıldıysa atlanır
  }
}

async function weekCardOf(g: Group & { teams: Team[] }, dayKey: string, userId: string) {
  const members = await getDb().groupMember.findMany({ where: { groupId: g.id, status: "ACTIVE" }, include: { user: { select: { id: true, name: true, imageUrl: true } } } });
  // Kart daha açılmadıysa açıldığı andaki hâli (kefaret planı açık kartta görünür)
  const start = cardPeriodFor(dayKey, g).start.getTime() + 60_000;
  return (await getDayCards(g, members, [dayKey], userId, new Date(Math.max(Date.now(), start))))[dayKey];
}

/** Haftanın son günü kartının açılıştaki hâli: telefon bunu saklar ve kartı uygulama açılmadan gösterir */
export async function weekStart(g: Group & { teams: Team[] }, dayKey: string, userId: string) {
  const card = await weekCardOf(g, dayKey, userId);
  if (!card?.me) return null;
  const { books, fine, plan } = card.me;
  return { bars: card.weekBar ?? [], me: card.weekBarMe ?? -1, pages: Object.fromEntries(books.map((b) => [b.id, b.pages])), fine, plan };
}

/** Haftanın son günü başladı: hafta içinde bildirimden işaretlenenler de telefondaki haftalık karta işlensin */
export async function pushWeekStart(g: Group & { teams: Team[] }, dayKey: string, userIds: string[]) {
  if (!fcmEnabled()) return;
  await Promise.allSettled(
    userIds.map(async (id) => {
      const card = await weekCardOf(g, dayKey, id);
      if (!card?.me) return;
      const books = card.me.books.map((b) => ({ id: b.id, pages: b.pages }));
      await pushData([id], { type: "reported", groupId: g.id, dayKey, reported: "0", books: JSON.stringify(books), kefaretOn: card.me.kefaret > 0 ? "1" : "0", bars: JSON.stringify(card.weekBar ?? []), today: card.weekly?.today ?? "" });
    }),
  );
}
