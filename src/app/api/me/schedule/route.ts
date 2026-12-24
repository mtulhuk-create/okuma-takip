// Mobil uygulamanın (APK) cihazda yerel bildirim planlaması için kullandığı uç nokta.
import { auth } from "@clerk/nextjs/server";
import { getDb } from "@/lib/db";
import { weekStart } from "@/lib/sticky";
import { dayRulesFor, rulesFor, scorePages, weekDayLog } from "@/lib/rules";
import { alignKey, cardPeriodFor, currentCardPeriod, isWeekCard, isWeekly, shiftDayKey } from "@/lib/schedule";
import { signQuickToken } from "@/lib/token";

/** ?days=N: kaç okuma günü ileriye planlanacak (tam sürüm 7, Lite 4; varsayılan 4) */
export async function GET(req: Request) {
  const daysParam = Number(new URL(req.url).searchParams.get("days"));
  const days = Number.isFinite(daysParam) && daysParam >= 1 ? Math.min(7, Math.floor(daysParam)) : 4;
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const db = getDb();
  const memberships = await db.groupMember.findMany({
    where: { userId, status: "ACTIVE" },
    include: { group: { include: { teams: true } } },
  });
  const now = new Date();
  const result = [];
  for (const m of memberships) {
    const g = m.group;
    // Haftalık grupta da her gün bir kart: hafta içi sıradan gün kartı, son gün haftalık kart (week: true)
    const cur = currentCardPeriod(now, g);
    const keys = Array.from({ length: days }, (_, i) => shiftDayKey(cur.dayKey, i));
    const logs = await db.readingLog.findMany({ where: { groupId: g.id, userId, dayKey: { in: [...new Set(keys.map((k) => alignKey(k, g)))] } } });
    const r = isWeekly(g) ? dayRulesFor(g, m) : rulesFor(g, m);
    const week = rulesFor(g, m);
    // Haftanın son günü sabit kart uygulama açılmadan açılır: hafta içinde okunanlar ve çubuklar şimdiden verilir
    const lastKey = keys.find((k) => isWeekCard(k, g));
    const start = lastKey ? await weekStart(g, lastKey, userId).catch(() => null) : null;
    const periods = [];
    for (const key of keys) {
      const p = cardPeriodFor(key, g);
      if (p.deadline <= now) continue;
      const log = logs.find((l) => l.dayKey === alignKey(key, g));
      const last = isWeekCard(key, g);
      // Haftalık kartta kısmi okuma "bildirdi" sayılmaz: hatırlatmalar hedef okunana kadar sürer
      const reported = !!log && (last ? log.kefaret > 0 || scorePages(log) >= log.requiredPages : !isWeekly(g) || !!weekDayLog(log, key));
      periods.push({
        dayKey: p.dayKey,
        start: p.start.toISOString(),
        deadline: p.deadline.toISOString(),
        reported,
        ...(last ? { week: true, target: week.targetPages, min: week.minPages, ...(start && key === lastKey ? { card: start } : {}) } : {}),
        // Token üretilemese de (APP_SECRET eksik) bildirimler planlansın; butonlar o zaman uygulamayı açar
        token: await signQuickToken(userId, g.id, p.dayKey, p.deadline).catch(() => ""),
      });
    }
    result.push({
      groupId: g.id,
      name: g.name,
      dailyPages: r.targetPages,
      // Saat hesabında dailyPages / minPages dakikadır
      unit: r.readUnit,
      minPages: r.minPages,
      books: r.books.map((b) => b.title),
      reminderHours: g.reminderHours,
      // Hafta içi kartlarda ceza yazılmaz (hatırlatma metinleri için)
      ...(isWeekly(g) ? { weekGroup: true } : {}),
      eligibleFrom: m.joinedAt.toISOString(),
      periods,
    });
  }
  return Response.json({ groups: result });
}
