// Mobil uygulamanın (APK) cihazda yerel bildirim planlaması için kullandığı uç nokta.
import { auth } from "@clerk/nextjs/server";
import { getDb } from "@/lib/db";
import { formatAmount, logPages, parseBookLogs, rulesFor, scorePages } from "@/lib/rules";
import { DAY, DAY_NAMES, MIN, currentPeriod, daysLeftInWeek, isWeekly, minuteToTime, periodFor, shiftPeriodKey, type Period } from "@/lib/schedule";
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
    const cur = currentPeriod(now, g);
    // Haftalıkta bu hafta ve gelecek hafta
    const count = isWeekly(g) ? 2 : days;
    const logs = await db.readingLog.findMany({
      where: { groupId: g.id, userId, dayKey: { in: Array.from({ length: count }, (_, i) => shiftPeriodKey(cur.dayKey, i, g)) } },
    });
    // Haftalıkta kısmi bildirim "bildirdi" sayılmaz: hatırlatmalar hedef okunana kadar sürer
    const r = rulesFor(g, m);
    const reported = new Set(logs.filter((l) => !isWeekly(g) || l.kefaret > 0 || scorePages(l) >= l.requiredPages).map((l) => l.dayKey));
    const periods = [];
    for (let i = 0; i < count; i++) {
      const p = periodFor(shiftPeriodKey(cur.dayKey, i, g), g);
      if (p.deadline <= now) continue;
      periods.push({
        dayKey: p.dayKey,
        start: p.start.toISOString(),
        deadline: p.deadline.toISOString(),
        reported: reported.has(p.dayKey),
        // Token üretilemese de (APP_SECRET eksik) bildirimler planlansın; butonlar o zaman uygulamayı açar
        token: await signQuickToken(userId, g.id, p.dayKey, p.deadline).catch(() => ""),
      });
    }
    const weekLog = logs.find((l) => l.dayKey === cur.dayKey);
    result.push({
      groupId: g.id,
      name: g.name,
      dailyPages: r.targetPages,
      // Saat hesabında dailyPages / minPages dakikadır
      unit: r.readUnit,
      minPages: r.minPages,
      books: r.books.map((b) => b.title),
      reminderHours: g.reminderHours,
      // Haftalık grup: her gün günlük hedef hatırlatması (hesap gününe kalan gün ve haftanın toplamıyla)
      ...(isWeekly(g)
        ? { weekly: { weekDay: g.weekDay, deadline: periodFor(cur.dayKey, g).deadline.toISOString(), daily: r.daily.target, pagesSoFar: weekLog ? logPages(parseBookLogs(weekLog.books)) || weekLog.pages : 0, reminders: weeklyReminders(g, r, cur, weekLog ? logPages(parseBookLogs(weekLog.books)) || weekLog.pages : 0, now, !!weekLog && scorePages(weekLog) >= weekLog.requiredPages) } }
        : {}),
      eligibleFrom: m.joinedAt.toISOString(),
      periods,
    });
  }
  return Response.json({ groups: result });
}

type WeeklyGroup = Parameters<typeof periodFor>[1] & { id: string; name: string; weekDay: number };

/**
 * Haftalık grupta hafta boyunca her gün, son bildirim saatinden `reminderHours` (yoksa 2) saat önce:
 * "Bugünkü günlük hedefin 10 sf · hesap gününe 3 gün kaldı · haftalık toplam 70 sf (şu ana kadar 20 sf)".
 * Hedef okunduysa hatırlatma yok.
 */
function weeklyReminders(g: WeeklyGroup, r: ReturnType<typeof rulesFor>, p: Period, soFar: number, now: Date, done: boolean) {
  // Her eser kendi hedefinde değilse hatırlatma sürer (bir eserin fazlası diğerini kapatmaz)
  if (done) return [];
  const hours = g.reminderHours > 0 ? g.reminderHours : 2;
  const out: { id: string; at: string; title: string; body: string }[] = [];
  const f = (n: number) => formatAmount(n, r.readUnit);
  for (let i = 6; i >= 0; i--) {
    const at = new Date(p.deadline.getTime() - i * DAY - hours * 60 * MIN);
    if (at <= now || at < p.start) continue;
    const left = daysLeftInWeek(at, p, g.tzOffset);
    const when = left === 0 ? `Hesap bugün ${minuteToTime(g.deadlineMinute)}` : `${DAY_NAMES[g.weekDay]} hesabına ${left} gün kaldı`;
    out.push({
      id: `wrem-${g.id}-${p.dayKey}-${i}`,
      at: at.toISOString(),
      title: left === 0 ? `⏳ ${g.name}: haftalık hesap bugün` : `📚 ${g.name}: günlük hedefin ${f(r.daily.target)}`,
      body: `${when}. Haftalık hedef toplam ${f(r.targetPages)}, şu ana kadar ${f(soFar)} girdin — okuduklarını haftalık karta ekle.`,
    });
  }
  return out;
}
