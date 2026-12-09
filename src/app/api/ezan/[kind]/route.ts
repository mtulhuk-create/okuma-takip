// Ezan vakitleri (herkese açık, oturum gerekmez): yer listeleri ve ilçenin vakitleri.
//   /api/ezan/ulkeler · /api/ezan/sehirler?id=2 · /api/ezan/ilceler?id=539 · /api/ezan/vakitler?id=9541
import { cities, countries, districts, prayerTimes } from "@/lib/ezan";

const HANDLERS: Record<string, (id: string) => Promise<unknown>> = {
  ulkeler: () => countries(),
  sehirler: cities,
  ilceler: districts,
  vakitler: prayerTimes,
};

export async function GET(req: Request, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  const handler = HANDLERS[kind];
  if (!handler) return Response.json({ error: "Bulunamadı" }, { status: 404 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (kind !== "ulkeler" && !/^\d{1,7}$/.test(id)) return Response.json({ error: "Geçersiz yer" }, { status: 400 });
  try {
    const data = await handler(id);
    // Tarayıcı / uygulama da kısa süre önbellekleyebilir
    return Response.json(data, { headers: { "cache-control": "public, max-age=300, s-maxage=3600" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Vakit bilgisi alınamadı" }, { status: 502 });
  }
}
