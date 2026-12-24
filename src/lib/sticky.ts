import { after } from "next/server";
import { getDb } from "./db";
import { fcmEnabled, pushData } from "./fcm";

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
