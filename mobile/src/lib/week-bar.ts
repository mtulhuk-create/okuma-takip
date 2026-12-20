// Haftalık çubuğun telefonda anında hesaplanması: sunucudaki (src/lib/rules.ts weekBar, src/lib/day.ts memberWeekBar)
// formülün aynısı. Haftalık kartta − / + basılınca kişinin kendi parçası ve listedeki yeri beklemeden güncellenir;
// sunucu kaydı arkadan teyit eder.
import { useSyncExternalStore } from "react";
import { toPages, type DayCard, type DayPerson } from "./types";

export type WeekBarDay = { pages: number | null; none?: boolean };
export function weekBar(o: { days: WeekBarDay[]; total: number; target: number; min: number; closed: boolean; full: boolean; atMin?: boolean }): string {
  const n = o.days.length;
  if (o.full) return "g".repeat(n);
  const T = o.target, M = Math.min(o.min, o.target);
  const eps = 1e-6;
  const val = new Array<number>(n).fill(0);
  const none = o.days.map((d) => !!d.none);
  const marked = o.days.map((d) => d.pages != null && !d.none);
  // Yükseltme / düşürme seçenekleri (değer farkı)
  const ups = (v: number) => (v === 0 ? [T, M] : v === M && T > M ? [T - M] : []);
  const up = (v: number, c: number) => (v === 0 ? (c === T ? T : M) : T);
  // 1) İşaretler ve fazlanın sonraki günlere taşınması
  let carry = 0;
  for (let i = 0; i < n; i++) {
    if (none[i]) continue;
    const avail = (o.days[i].pages ?? 0) + carry;
    if (T > 0 && avail + eps >= T) { val[i] = T; carry = avail - T; }
    else if (M > 0 && avail + eps >= M) { val[i] = M; carry = avail - M; }
    else carry = avail;
  }
  // Haftayı aşan fazla: önceki günler (sondan başa)
  for (let changed = true; changed && carry > eps; ) {
    changed = false;
    for (let i = n - 1; i >= 0 && carry > eps; i--) {
      if (none[i]) continue;
      const c = ups(val[i]).find((x) => x > 0 && x <= carry + eps);
      if (c != null) { val[i] = up(val[i], c); carry -= c; changed = true; }
    }
  }
  // 2) Okunan toplamla uzlaştırma. Sıra: hesap günü, diğer boşluklar, işaretli günler
  const last = n - 1;
  const blanks = Array.from({ length: last }, (_, i) => i).filter((i) => !marked[i] && !none[i]);
  const marks = Array.from({ length: last }, (_, i) => i).filter((i) => marked[i]);
  const addOrder = [...(none[last] ? [] : [last]), ...blanks, ...marks];
  const removeOrder = [...(none[last] ? [] : [last]), ...[...blanks].reverse(), ...[...marks].reverse()];
  let V = val.reduce((s, v) => s + v, 0);
  for (const d of removeOrder) {
    while (V > o.total + eps && val[d] > 0) {
      const opts = val[d] === T && T > M && M > 0 ? [T - M, T] : [val[d]];
      const c = opts.find((x) => V - x <= o.total + eps) ?? opts[opts.length - 1];
      val[d] = val[d] - c < eps ? 0 : val[d] - c;
      V -= c;
    }
  }
  // Önce boşluklar alt sınıra (turuncu), kalan olursa sırayla hedefe (yeşil)
  for (const d of addOrder) {
    if (val[d] === 0 && M > 0 && M <= o.total - V + eps) { val[d] = M; V += M; }
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const d of addOrder) {
      const c = ups(val[d]).find((x) => x > 0 && x <= o.total - V + eps);
      if (c != null) { val[d] = up(val[d], c); V += c; changed = true; }
    }
  }
  // Haftalık alt sınıra ulaşıldıysa (her eser kendi alt sınırında) boş gün kalmaz
  if (o.atMin) for (let i = 0; i < n; i++) if (!none[i] && val[i] === 0) val[i] = M || T;
  return val.map((v) => (v >= T - eps && T > 0 ? "g" : v > 0 ? "o" : o.closed ? "r" : ".")).join("");
}

/** Kişinin 7 günlük çubuğu (eser eser; gün yeşil = tüm eserler günlük hedefinde) */
function myWeekBar(books: { id: string; target: number; min: number; pages: number | null }[], marks: Record<string, (number | null)[]> | undefined, closed: boolean) {
  const full = books.length > 0 && books.every((b) => (b.pages ?? 0) >= b.target);
  const perBook = books.map((b) => {
    const pages = b.pages ?? 0;
    const days = Array.from({ length: 7 }, (_, d) => {
      const v = marks?.[b.id]?.[d];
      return v == null ? { pages: null } : v < 0 ? { pages: null, none: true } : { pages: v };
    });
    return weekBar({ days, total: pages, target: b.target / 7, min: b.min / 7, closed: false, full: b.target > 0 && pages >= b.target, atMin: b.min > 0 && pages >= b.min });
  });
  return Array.from({ length: 7 }, (_, d) => {
    if (full || perBook.every((x) => x[d] === "g")) return "g";
    if (perBook.every((x) => x[d] === "g" || x[d] === "o")) return "o";
    return closed ? "r" : ".";
  }).join("");
}

/** Ekrandaki (henüz kaydedilmemiş / kaydı süren) değerlerle kartın kendi kısmı: çubuktaki parça ve listedeki yer */
export function applyLocalWeek(card: DayCard, vals: Record<string, number> | null | undefined): DayCard {
  const me = card.me;
  if (!vals || !card.weekly || !me || !card.open || me.kefaret) return card;
  if (me.books.every((b) => (vals[b.id] ?? b.pages ?? 0) === (b.pages ?? 0))) return card;
  const books = me.books.map((b) => ({ ...b, pages: vals[b.id] ?? b.pages ?? 0 }));
  const total = books.reduce((s, b) => s + toPages(b.pages ?? 0, b.bab), 0);
  const out: DayCard = { ...card, me: { ...me, books, pages: total } };
  if (card.weekBar && card.weekBarMe != null && card.weekBarMe < card.weekBar.length) {
    out.weekBar = card.weekBar.map((s, i) => (i === card.weekBarMe ? myWeekBar(books, card.weekly?.marks, false) : s));
  }
  // Listedeki yer: tam okuyan Okudu, her eseri alt sınırında Alt sınır, değilse bekleniyor (hafta sürüyor)
  if (card.meId && !card.simple) {
    const all = [...card.read, ...card.min, ...card.none, ...card.pending];
    const p = all.find((x) => x.id === card.meId);
    if (p) {
      const next: DayPerson = { ...p, pages: total };
      const cat = books.every((b) => (b.pages ?? 0) >= b.target) ? "read" : books.every((b) => (b.pages ?? 0) >= b.min) ? "min" : "pending";
      const drop = (l: DayPerson[]) => l.filter((x) => x.id !== card.meId);
      Object.assign(out, { read: drop(card.read), min: drop(card.min), none: drop(card.none), pending: drop(card.pending) });
      out[cat] = [...out[cat], next];
    }
  }
  return out;
}

// Haftalık kartın ekrandaki değerleri (grup:gün → eser başına miktar); kart parçaları buradan anında beslenir
const local = new Map<string, Record<string, number>>();
const listeners = new Set<() => void>();
export function setLocalWeek(key: string, vals: Record<string, number> | null) {
  if (vals) local.set(key, vals);
  else local.delete(key);
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
/** Kartın ekrandaki değerlerle güncellenmiş hâli (haftalık değilse aynısı) */
export function useLocalCard(card: DayCard, groupId: string): DayCard {
  const vals = useSyncExternalStore(subscribe, () => local.get(`${groupId}:${card.dayKey}`));
  return card.weekly ? applyLocalWeek(card, vals) : card;
}
