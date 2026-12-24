import { WEEK_DAYS, type BookLog, type DayChoice, type DayMark } from "./rules";

/**
 * Haftalık grupta gün işaretinin haftalık kayda işlenmesi. Saf hesap: girilen kayıtları değiştirmez.
 * - Gün kartı (hafta içi): seçim o günün okumasıdır; eserlere günlük hedef / alt sınır kadar eklenir.
 * - Haftalık kart (son gün, lastDay): Okudum her eseri haftalık hedefine, Alt sınır haftalık alt sınırına tamamlar.
 * - Okumadım: bugünkü ekleme çıkar; önceki günlerin okuması silinmez.
 * Bugünkü seçim değişirse önceki ekleme çıkar; canUndo ile aynı seçime tekrar basmak işareti kaldırır.
 * set: elle giriş. Son gün haftanın toplamı, gün kartında o günün okuması.
 */
export type WeekPress = { want: DayChoice; bookId?: string; canUndo?: boolean } | { set: Record<string, number> };

export function applyWeekPress(input: { books: BookLog[]; marks: Record<string, DayMark>; localDay: string; lastDay: boolean; press: WeekPress }) {
  const { localDay, lastDay, press } = input;
  const marks = structuredClone(input.marks);
  let books: BookLog[];
  if ("set" in press && lastDay) {
    // Elle girilen toplam esas alınır: bugünkü buton işareti düşer (Okudum yeniden kalanı tamamlar)
    delete marks[localDay];
    books = input.books.map((b) => (press.set[b.id] == null ? b : { ...b, pages: press.set[b.id] }));
  } else {
    const m = (marks[localDay] ??= { c: "mix", add: {}, bc: {} });
    const undo = !("set" in press) && !!press.canUndo && input.books.every((b) => (press.bookId && press.bookId !== b.id) || m.bc[b.id] === press.want);
    books = input.books.map((b) => {
      if ("set" in press ? press.set[b.id] == null : press.bookId && press.bookId !== b.id) return b;
      const cur = Math.max(0, (b.pages ?? 0) - (m.add[b.id] ?? 0));
      delete m.add[b.id];
      delete m.bc[b.id];
      if (undo) return { ...b, pages: cur };
      let add: number;
      let c: DayChoice;
      if ("set" in press) {
        add = press.set[b.id];
        c = add >= b.target / WEEK_DAYS ? "all" : add > 0 ? "min" : "none";
      } else {
        c = press.want;
        const goal = c === "all" ? b.target : c === "min" ? b.min : 0;
        add = lastDay ? Math.max(0, goal - cur) : Math.round(goal / WEEK_DAYS);
      }
      if (add > 0) m.add[b.id] = add;
      m.bc[b.id] = c;
      return { ...b, pages: cur + add };
    });
    const choices = books.map((b) => m.bc[b.id]);
    m.c = choices.every((c) => c && c === choices[0]) ? choices[0] : "mix";
    if (!Object.keys(m.bc).length) delete marks[localDay];
  }
  return { books, marks };
}
