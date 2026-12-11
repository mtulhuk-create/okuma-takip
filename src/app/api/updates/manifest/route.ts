// Uygulamanın sessiz güncellemeleri (expo-updates protokolü, Expo hesabı olmadan).
// Güncelleme dosyaları sitenin kendisinde durur: public/ota/android/<sürüm>/ (bundle, varlıklar ve manifest.json).
// Bu adres o manifest'i protokolün istediği biçimde döndürür. Yayınlama: mobile/scripts/publish-ota.mjs
type Manifest = { id: string; createdAt: string; runtimeVersion: string };

function noUpdate() {
  return new Response(null, { status: 204, headers: { "expo-protocol-version": "1", "expo-sfv-version": "0", "cache-control": "private, max-age=0" } });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const runtime = req.headers.get("expo-runtime-version") ?? url.searchParams.get("runtime-version") ?? "";
  const platform = req.headers.get("expo-platform") ?? url.searchParams.get("platform") ?? "";
  if (platform !== "android" || !/^\d{1,3}(\.\d{1,4}){0,3}$/.test(runtime)) return noUpdate();
  let manifest: Manifest;
  try {
    const res = await fetch(`${url.origin}/ota/android/${runtime}/manifest.json`, { cache: "no-store" });
    if (!res.ok) return noUpdate();
    manifest = (await res.json()) as Manifest;
  } catch {
    return noUpdate();
  }
  if (manifest.runtimeVersion !== runtime || req.headers.get("expo-current-update-id") === manifest.id) return noUpdate();
  const boundary = `okuma-${manifest.id}`;
  const part = (name: string, body: unknown) =>
    `--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${JSON.stringify(body)}\r\n`;
  const body = part("manifest", manifest) + part("extensions", { assetRequestHeaders: {} }) + `--${boundary}--\r\n`;
  return new Response(body, {
    headers: {
      "content-type": `multipart/mixed; boundary=${boundary}`,
      "expo-protocol-version": "1",
      "expo-sfv-version": "0",
      "cache-control": "private, max-age=0",
    },
  });
}
