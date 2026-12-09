// Ezan vakitleri: Diyanet İşleri Başkanlığı'nın il / ilçe bazındaki namaz vakitleri.
// Veri, Diyanet vakitlerini hesapsız sunan ezanvakti.emushaf.net üzerinden gelir; sunucuda önbelleklenir
// (yer listeleri haftada, vakitler 6 saatte bir tazelenir). Kaynak değişirse yalnızca bu dosya değişir.
import "server-only";

const BASE = "https://ezanvakti.emushaf.net";
const DAY = 86_400;

export type Place = { id: string; name: string };
export type PrayerKey = "imsak" | "gunes" | "ogle" | "ikindi" | "aksam" | "yatsi";
/** Bir günün vakitleri: tarih (YYYY-MM-DD), yerel saatler (SS:DD) ve yerin UTC farkı (saat) */
export type PrayerDay = { date: string; hijri: string; tz: number } & Record<PrayerKey, string>;

const ID = /^\d{1,7}$/;

async function get<T>(path: string, revalidate: number): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { next: { revalidate }, headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Vakit bilgisi alınamadı (${res.status})`);
  return (await res.json()) as T;
}

/** "ADANA" → "Adana", "AFYONKARAHİSAR" → "Afyonkarahisar" */
const title = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .split(/(\s+|-)/)
    .map((w) => (w.trim() && w !== "-" ? w.charAt(0).toLocaleUpperCase("tr-TR") + w.slice(1) : w))
    .join("");

/** Alfabetik (Türkçe) */
const byName = (list: Place[]) => list.sort((a, b) => a.name.localeCompare(b.name, "tr"));

export async function countries(): Promise<Place[]> {
  const rows = await get<{ UlkeAdi: string; UlkeID: string }[]>("/ulkeler", 7 * DAY);
  return byName(rows.map((r) => ({ id: r.UlkeID, name: title(r.UlkeAdi) })));
}

export async function cities(countryId: string): Promise<Place[]> {
  if (!ID.test(countryId)) throw new Error("Geçersiz ülke");
  const rows = await get<{ SehirAdi: string; SehirID: string }[]>(`/sehirler/${countryId}`, 7 * DAY);
  return rows.map((r) => ({ id: r.SehirID, name: title(r.SehirAdi) }));
}

export async function districts(cityId: string): Promise<Place[]> {
  if (!ID.test(cityId)) throw new Error("Geçersiz il");
  const rows = await get<{ IlceAdi: string; IlceID: string }[]>(`/ilceler/${cityId}`, 7 * DAY);
  return byName(rows.map((r) => ({ id: r.IlceID, name: title(r.IlceAdi) })));
}

type RawDay = {
  MiladiTarihKisa: string; // 03.12.2026
  HicriTarihUzun: string;
  GreenwichOrtalamaZamani: number;
  Imsak: string;
  Gunes: string;
  Ogle: string;
  Ikindi: string;
  Aksam: string;
  Yatsi: string;
};

/** İlçenin önümüzdeki ~30 günlük vakitleri (bugünden itibaren) */
export async function prayerTimes(districtId: string): Promise<PrayerDay[]> {
  if (!ID.test(districtId)) throw new Error("Geçersiz ilçe");
  const rows = await get<RawDay[]>(`/vakitler/${districtId}`, 6 * 3600);
  return rows.map((r) => {
    const [d, m, y] = r.MiladiTarihKisa.split(".");
    return {
      date: `${y}-${m}-${d}`,
      hijri: r.HicriTarihUzun,
      tz: Number(r.GreenwichOrtalamaZamani) || 3,
      imsak: r.Imsak,
      gunes: r.Gunes,
      ogle: r.Ogle,
      ikindi: r.Ikindi,
      aksam: r.Aksam,
      yatsi: r.Yatsi,
    };
  });
}
