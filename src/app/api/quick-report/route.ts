import { getDayCards } from "@/lib/day";
import { getDb } from "@/lib/db";
import { publish } from "@/lib/realtime";
import { OFFLINE_GRACE_MS, submitReading, type ReportChoice } from "@/lib/reading";
import { ALL_BOOKS_ID, parseBookLogs, toPages, WEEK_DAYS } from "@/lib/rules";
import { verifyQuickToken } from "@/lib/token";

export async function POST(req: Request) {
  // bookId + bookChoice: tek eser (kilit ekranı kartındaki eser butonları); toggle: aynı seçim geri alınır
  const body = (await req.json().catch(() => null)) as { token?: string; choice?: ReportChoice; pages?: number; at?: string; bookId?: string; bookChoice?: string; toggle?: boolean; stack?: boolean } | null;
  // Haftalık sabit kart: stack her basışta ekler, "erase" (Sil) son okumayı siler
  const erase = (body?.choice as string) === "erase";
  if (!body?.token || !body.choice || (!erase && !["all", "min", "none", "pages", "kefaret"].includes(body.choice))) {
    return Response.json({ error: "Geçersiz istek" }, { status: 400 });
  }
  const t = await verifyQuickToken(body.token, body.at ? OFFLINE_GRACE_MS : 0);
  if (!t) return Response.json({ error: "Bildirimin süresi dolmuş" }, { status: 401 });
  try {
    // Bildirim butonuna internetsiz basıldıysa işlem anı ile gelir
    const at = body.at ? new Date(body.at) : undefined;
    const bookChoice = body.bookChoice === "read" || body.bookChoice === "min" || body.bookChoice === "none" ? body.bookChoice : undefined;
    // Eski telefonların "Tüm eserler" satırı: seçim tüm eserlere uygulanır
    const allRow = body.bookId === ALL_BOOKS_ID && !!bookChoice;
    const choice: ReportChoice = allRow ? (bookChoice === "read" ? "all" : bookChoice!) : erase ? "all" : body.choice;
    const res = await submitReading(
      t.userId,
      t.groupId,
      {
        choice,
        pages: body.pages,
        ...(!allRow && body.bookId && bookChoice ? { bookId: String(body.bookId), bookChoice } : {}),
        toggle: body.toggle === true,
        stack: body.stack === true,
        erase,
        ...(at && !isNaN(at.getTime()) ? { at, dayKey: t.dayKey } : {}),
      },
      t.dayKey,
    );
    const { log, rules } = res;
    await publish(t.groupId, { type: "refresh", reason: "day" });
    // Kart güncellensin: eser bazında okunan sayfa, kefaret ve grubun günlük durumu (üstteki çubuk)
    const counts = await dayCounts(t.groupId, t.dayKey, t.userId).catch(() => null);
    const day = counts?.day;
    const week = counts?.week ? { week: counts.week } : {};
    // Haftalık grupta hesap gününden önce sabit kart bugünün okumasını gösterir: günlük hedefler ve bugün eklenen miktar
    const today = "day" in res && res.day?.books ? res.day.books : null;
    if (today && log) {
      const logged = parseBookLogs(log.books);
      const books = logged.map((b, i) => ({ id: b.id, title: b.title, target: Math.round(b.target / WEEK_DAYS), min: Math.round(b.min / WEEK_DAYS), pages: today[i]?.pages ?? null, ...(b.bab ? { bab: true } : {}) }));
      const sum = books.reduce((s, b) => s + toPages(b.pages ?? 0, b.bab), 0);
      return Response.json({ ok: true, pages: sum, required: rules.daily.target, unit: rules.readUnit, books: [...books, ...(allRow ? [{ id: ALL_BOOKS_ID, pages: books.every((b) => b.pages == null) ? null : sum }] : [])], kefaret: 0, ...(day ? { day } : {}), ...week });
    }
    return Response.json({ ok: true, pages: log?.pages ?? 0, required: rules.targetPages, unit: rules.readUnit, books: [...((log?.books as { id: string; pages: number | null }[] | null) ?? []), ...(allRow && log ? [{ id: ALL_BOOKS_ID, pages: log.pages }] : [])], kefaret: log?.kefaret ?? 0, ...(day ? { day } : {}), ...week });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

/** Grubun o günkü durumu: kefaret / okudu / alt sınır / okumadı / bekleyen kişi sayısı */
async function dayCounts(groupId: string, dayKey: string, userId: string) {
  const group = await getDb().group.findUnique({
    where: { id: groupId },
    include: { teams: true, members: { where: { status: "ACTIVE" }, include: { user: { select: { id: true, name: true, imageUrl: true } } } } },
  });
  if (!group) return null;
  const { members, ...g } = group;
  const card = (await getDayCards(g, members, [dayKey], userId))[dayKey];
  const kef = card.read.filter((p) => p.kefaret).length;
  return { day: { kef, read: card.read.length - kef, min: card.min.length, none: card.none.length, pending: card.pending.length }, week: card.weekly?.sticky };
}
