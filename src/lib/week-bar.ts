import { dayChoiceOf, parseDayMarks, WEEK_DAYS } from "./rules";
import { shiftDayKey } from "./schedule";

/**
 * Haftalık kartın çubuğu: üye sayısı × 7 parça. Her üyenin 7 parçası haftanın günleridir.
 *   G: yeşil (günlük hedef) · O: turuncu (günlük alt sınır) · E: boş · R: kırmızı (yalnızca hafta bitince)
 *
 * Amaç: parçaların değerlerinin toplamı (yeşil = günlük hedef, turuncu = günlük alt sınır; ekibin kendi
 * değerleri) kişinin haftada okuduğu sayfaya olabildiğince yakın olsun. Tutmuyorsa sırayla:
 *   1) haftanın son gününün (hesap günü) rengi değişir,
 *   2) sonra diğer boş günler,
 *   3) en son kişinin kendi işaretlediği günler (en fazla bir basamak: yeşil ↔ turuncu ↔ boş).
 * Butona bugün basıldıysa bugünün rengi kişinin seçimidir, değişmez.
 * Hafta bitmeden kırmızı yoktur; bitince boş kalan günler (okumadım dahil) kırmızı olur.
 */
export type BarCell = "G" | "O" | "E" | "R";

type Mark = "G" | "O" | "E" | "S"; // S: "okumadım" işaretli gün (boyanmaz)
const CODES = ["E", "O", "G"] as const;

export function recolorWeek(o: { marks: Mark[]; target: number; full: number; min: number; pressed?: number; lastDay?: number; ended?: boolean }): BarCell[] {
  const n = o.marks.length;
  const lastDay = o.lastDay ?? n - 1;
  const pressed = o.pressed ?? -1;
  const val = { E: 0, O: o.min, G: o.full };
  const orig = o.marks.map((m) => (m === "S" ? "E" : m));
  // 1: haftanın son günü (boşsa) · 2: diğer boş günler · 3: kişinin işareti (okumadım dahil)
  const tier = o.marks.map((m, i) => (m === "E" ? (i === lastDay ? 1 : 2) : 3));
  let best: { c: (typeof CODES)[number][]; score: number[] } | null = null;
  const total = 3 ** n;
  for (let mask = 0; mask < total; mask++) {
    const c: (typeof CODES)[number][] = [];
    for (let i = 0, x = mask; i < n; i++, x = Math.floor(x / 3)) c.push(CODES[x % 3]);
    if (pressed >= 0 && c[pressed] !== orig[pressed]) continue;
    let sum = 0, t1 = 0, t2 = 0, t3 = 0, gapGreens = 0, late = 0, ok = true;
    for (let i = 0; i < n; i++) {
      sum += val[c[i]];
      if (c[i] === orig[i]) continue;
      if (tier[i] === 3) {
        if (Math.abs(CODES.indexOf(c[i]) - CODES.indexOf(orig[i] as (typeof CODES)[number])) > 1) { ok = false; break; }
        t3++;
      } else {
        if (c[i] === "G") gapGreens++;
        if (tier[i] === 1) t1++;
        else t2++;
      }
      late += n - 1 - i;
    }
    if (!ok) continue;
    // Sayfaya yakınlık önce; sonra kişinin işaretine dokunmamak, boşluğu yeşille doldurmamak, diğer boşluklar, son gün
    const score = [Math.round(Math.abs(sum - o.target) * 100) / 100, t3, gapGreens, t2, t1, late];
    if (!best || less(score, best.score)) best = { c, score };
  }
  return best!.c.map((k) => (o.ended && k === "E" ? "R" : k));
}

function less(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/**
 * Bir üyenin haftalık çubuktaki 7 parçası. dayKey: haftanın hesap günü; todayKey: bugünün (yerel) okuma günü.
 * pages: haftada okunan toplam (sayfa; saat hesabında dakika); daily: ekibin günlük hedefi ve alt sınırı.
 */
export function weekBar(o: { dayKey: string; todayKey: string; dayMarks: unknown; pages: number; daily: { target: number; min: number }; open: boolean; ended: boolean }): string {
  const marks = parseDayMarks(o.dayMarks);
  const days = Array.from({ length: WEEK_DAYS }, (_, i) => shiftDayKey(o.dayKey, i - (WEEK_DAYS - 1)));
  const m: Mark[] = days.map((d) => {
    const c = dayChoiceOf(marks[d]);
    return c === "all" ? "G" : c === "min" ? "O" : c === "none" ? "S" : "E";
  });
  const t = o.open ? days.indexOf(o.todayKey) : -1;
  const pressed = t >= 0 && (m[t] === "G" || m[t] === "O") ? t : -1;
  return recolorWeek({ marks: m, target: o.pages, full: o.daily.target, min: o.daily.min, pressed, ended: o.ended }).join("");
}
