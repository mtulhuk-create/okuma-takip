import { toPages, WEEK_DAYS, type BookLog, type DayChoice, type DayMark, type WeekOp } from "./rules";

/**
 * Haftalık kartın butonları (Okudum / Alt sınır / Geri al). Saf hesap: girilen kayıtları değiştirmez.
 * add: her basış bir günlük miktarı ekler (hesap günü hedefe / alt sınıra kalan fark).
 * erase: okumaları sondan başa gün gün siler; o gün alt sınırsa alt sınır, tamsa tam kadar. İşareti olmayan
 *   (elle girilmiş) sayfalar günlük hedef kadar silinir.
 * undo: bugünkü son işlemi (ekleme ya da silme) geri alır.
 * toggle: eski davranış (sabit bildirim kartı / eski sürümler): bugünkü ekleme değişir, aynı seçim tekrar = geri al.
 */
export type WeekPress =
  | { op: "undo" }
  | { op: "erase" }
  | { op: "add" | "toggle"; want: DayChoice; bookId?: string; canUndo?: boolean };
type Entry = NonNullable<DayMark["h"]>[number];

const empty = (): DayMark => ({ c: "mix", add: {}, bc: {}, h: [], u: [] });
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

/** Günün son basışını çıkarır; eserin seçimi kalan son basışa döner */
function popEntry(m: DayMark): Entry | undefined {
  const e = m.h?.pop();
  if (!e) return undefined;
  for (const [id, n] of Object.entries(e.add)) {
    const left = (m.add[id] ?? 0) - n;
    if (left > 0) m.add[id] = left;
    else delete m.add[id];
    const prev = [...m.h!].reverse().find((x) => x.add[id])?.c;
    if (prev) m.bc[id] = prev;
    else delete m.bc[id];
  }
  return e;
}

export function applyWeekPress(input: { books: BookLog[]; marks: Record<string, DayMark>; localDay: string; lastDay: boolean; press: WeekPress }) {
  const { localDay, lastDay, press } = input;
  let books = input.books.map((b) => ({ ...b }));
  const marks = structuredClone(input.marks);
  const m = (marks[localDay] ??= empty());
  m.h ??= [];
  const u: WeekOp[] = (m.u ??= []);
  /** Sayfaları düşer; gerçekten düşen miktarı verir (0'ın altına inmez) */
  const take = (want: Record<string, number>) => {
    const got: Record<string, number> = {};
    books = books.map((b) => {
      const n = Math.min(b.pages ?? 0, want[b.id] ?? 0);
      if (n <= 0) return b;
      got[b.id] = n;
      return { ...b, pages: (b.pages ?? 0) - n };
    });
    return got;
  };
  // Bir eserin bugünkü eklemesini tamamen çıkar (basış geçmişinden de)
  const clear = (b: BookLog): BookLog => {
    const cur = Math.max(0, (b.pages ?? 0) - (m.add[b.id] ?? 0));
    delete m.add[b.id];
    for (const e of m.h!) delete e.add[b.id];
    return { ...b, pages: b.pages == null ? null : cur };
  };

  if (press.op === "undo") {
    const last = u.pop();
    if (last?.t === "add") {
      const e = popEntry(m);
      if (e) take(e.add);
    } else if (last?.t === "erase") {
      books = books.map((b) => (last.sub[b.id] ? { ...b, pages: (b.pages ?? 0) + last.sub[b.id] } : b));
      if (last.day && last.e) {
        const d = (marks[last.day] ??= empty());
        (d.h ??= []).push(last.e);
        for (const [id, n] of Object.entries(last.e.add)) {
          d.add[id] = (d.add[id] ?? 0) + n;
          d.bc[id] = last.e.c;
        }
      }
    }
  } else if (press.op === "erase") {
    let done = false;
    for (const day of Object.keys(marks).filter((k) => k <= localDay).sort().reverse()) {
      while (!done && marks[day].h?.length) {
        const e = popEntry(marks[day])!;
        const sub = take(e.add);
        // Sayfası zaten kalmamış (elle azaltılmış) işaret sessizce düşer, bir öncekine geçilir
        if (sum(sub) > 0) {
          u.push({ t: "erase", day, e, sub });
          done = true;
        }
      }
      if (done) break;
    }
    if (!done) {
      const sub = take(Object.fromEntries(books.map((b) => [b.id, Math.max(1, Math.round(b.target / WEEK_DAYS))])));
      if (sum(sub) > 0) u.push({ t: "erase", sub });
    }
  } else {
    const { want } = press;
    const ids = press.bookId ? [press.bookId] : books.map((b) => b.id);
    const addOf = (b: BookLog, cur: number) => {
      const goal = want === "all" ? b.target : b.min;
      return lastDay ? Math.max(0, goal - cur) : Math.round(goal / WEEK_DAYS);
    };
    const entry: Entry = { c: want, add: {} };
    if (want === "none") {
      // Okumadım (eski sürümler / sabit kart): bugünkü eklemeler çıkar, "bugün okumadım" işaretlenir; tekrar basınca kalkar
      const off = ids.every((id) => m.bc[id] === "none");
      books = books.map((b) => {
        if (!ids.includes(b.id)) return b;
        if (off) delete m.bc[b.id];
        else m.bc[b.id] = "none";
        return clear(b);
      });
    } else if (press.op === "add") {
      books = books.map((b) => {
        if (!ids.includes(b.id)) return b;
        if (m.bc[b.id] === "none") delete m.bc[b.id];
        const cur = b.pages ?? 0;
        const add = addOf(b, cur);
        if (add <= 0) return b;
        m.add[b.id] = (m.add[b.id] ?? 0) + add;
        m.bc[b.id] = want;
        entry.add[b.id] = add;
        return { ...b, pages: cur + add };
      });
    } else {
      const undo = !!press.canUndo && ids.every((id) => m.bc[id] === want);
      books = books.map((b) => {
        if (!ids.includes(b.id)) return b;
        const nb = clear(b);
        delete m.bc[b.id];
        if (undo) return nb;
        const cur = nb.pages ?? 0;
        const add = addOf(b, cur);
        m.add[b.id] = add;
        m.bc[b.id] = want;
        if (add > 0) entry.add[b.id] = add;
        return { ...b, pages: cur + add };
      });
    }
    if (Object.keys(entry.add).length) {
      m.h.push(entry);
      u.push({ t: "add" });
    }
    m.h = m.h.filter((e) => Object.keys(e.add).length);
    // Eski yol bugünkü basışları yeniden yazar: işlem listesi kalan basışlardan kurulur
    if (press.op === "toggle") m.u = m.h.map(() => ({ t: "add" as const }));
  }
  for (const [day, x] of Object.entries(marks)) {
    const choices = books.map((b) => x.bc[b.id]);
    x.c = choices.length && choices.every((c) => c && c === choices[0]) ? choices[0] : "mix";
    if (!Object.keys(x.bc).length && !(day === localDay && x.u?.length)) delete marks[day];
  }
  return { books, marks };
}

/** Geri al'ın şimdi sileceği miktar (sayfa / dakika) */
export function nextErase(books: BookLog[], marks: Record<string, DayMark>, localDay: string) {
  const total = (l: BookLog[]) => l.reduce((s, b) => s + toPages(b.pages ?? 0, b.bab), 0);
  return total(books) - total(applyWeekPress({ books, marks, localDay, lastDay: false, press: { op: "erase" } }).books);
}
