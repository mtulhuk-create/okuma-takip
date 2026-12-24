// Kilit ekranında duran özel tasarımlı gün kartı bildirimi (yalnızca Android, tam sürüm).
// Butonlar okumayı JS açılmadan doğrudan sunucuya bildirir.
import { requireOptionalNativeModule } from "expo-modules-core";

/** Kart satırı: eser ve yanındaki küçük butonlar (kefaret · okudum · alt sınır · okumadım) */
export type DayCardBook = { id: string; title: string; target: number; min: number; pages: number | null; kefPages?: number; /** miktarlar bab (5 bab = 1 sayfa) */ bab?: boolean };
/** Haftalık kart (sunucudan hazır gelir, src/lib/sticky.ts): "bugün" telefonda ends ile bulunur */
export type StickyWeek = {
  range: string;
  dayName: string;
  bars: string[];
  labels: string[];
  ends: number[];
  pages: number;
  target: number;
  daily: number;
  dailyMin: number;
  restAll: number;
  restMin: number;
  erase: number;
  today: "all" | "min" | "none" | null;
  todayIdx: number;
  kef?: number;
  kefOn?: boolean;
  books: { t: string; p: number; g: number; m: number; d: number; bab?: boolean }[];
};
export type DayCardPayload = {
  id: string;
  dayKey: string;
  token: string;
  apiUrl: string;
  title: string;
  subtitle: string;
  deadline: number;
  done: number;
  total: number;
  kefCount: number;
  /** Gün çubuğu bölümleri (kişi sayısı) */
  seg: { kef: number; read: number; min: number; none: number; pending: number };
  books: DayCardBook[];
  /** Widget'taki isimler: ad ve durum (kef / read / min / none / pending) */
  people?: { n: string; s: string }[];
  /** Süren kefaret okuması varsa kefaret butonu görünür */
  plan: boolean;
  /** Bugün kefaret okuması bildirildi */
  kefaretOn: boolean;
  /** Butonların sağ alt çentiğinde yazılan ceza (TL; 0 ise gösterilmez) */
  fineMin: number;
  fineNone: number;
  kefaretLine: string | null;
  /** Okuma hesabı: saat hesabında target/min/pages dakika */
  unit?: "PAGES" | "MINUTES";
  /** Haftalık grup: kart haftalık çizilir (3.3.0+) */
  week?: StickyWeek;
};

type Native = {
  show(json: string): void;
  schedule?(json: string): void;
  hide(id: string): void;
  hideAll(): void;
  showKaza?(json: string): void;
  hideKaza?(): void;
  getAppIcon?(): string;
  showChrono?(): void;
  hideChrono?(): void;
  configureInbox?(apiUrl: string, token: string, enabled: boolean): void;
  setInboxAfter?(iso: string): void;
  showMessages?(json: string, skipGroupId: string): void;
  setOpenChat?(groupId: string): void;
  setPushActive?(on: boolean): void;
  getPushToken?(): Promise<string>;
  dismissMessages?(groupId: string): void;
  setAppIcon?(name: string): void;
  setEzanData?(json: string): void;
  setEzanCard?(on: boolean): void;
  setStickyCombined?(on: boolean): void;
  getStickyCombined?(): boolean;
  setDayNotify?(on: boolean): void;
  installUpdate?(url: string, version: string): Promise<"ready" | "permission">;
  addListener?(event: "onUpdateProgress", fn: (e: { received: number; total: number }) => void): { remove(): void };
  setKazaNotify?(on: boolean): void;
};
const native = requireOptionalNativeModule<Native>("DayCardNotification");

export const dayCardNotificationAvailable = !!native;
export function showDayCardNotification(p: DayCardPayload) {
  native?.show(JSON.stringify(p));
}
/** Sonraki okuma günlerinin kartları: gün başında sistem alarmıyla, uygulama açılmadan gösterilir */
export function scheduleDayCardNotifications(items: (DayCardPayload & { start: number })[]) {
  native?.schedule?.(JSON.stringify(items));
}
/** Aynı plan tekrar gönderilmesin diye dışarıdan JSON metniyle de çağrılabilir */
export function scheduleDayCardNotificationsJson(json: string) {
  native?.schedule?.(json);
}
export function hideDayCardNotification(id: string) {
  native?.hide(id);
}
export function hideAllDayCardNotifications() {
  native?.hideAll();
}

/** Namaz kaza kartı: vakit butonlarına basınca uygulama açılmadan "kaza kılındı" bildirir */
export type KazaPayload = {
  token: string;
  apiUrl: string;
  remaining: Record<string, number>;
  today: number;
  goal: number;
  labels: Record<string, string>;
};
export const kazaNotificationAvailable = !!native?.showKaza;
export function showKazaNotification(p: KazaPayload) {
  native?.showKaza?.(JSON.stringify(p));
}
/** Sabit bildirim kapalıyken de kart verisi yerel tarafa gider (widget'lar için); bildirim gösterilmez */
export function setDayCardNotify(on: boolean) {
  try {
    native?.setDayNotify?.(on);
  } catch {}
}
export function setKazaNotify(on: boolean) {
  try {
    native?.setKazaNotify?.(on);
  } catch {}
}
export function hideKazaNotification() {
  native?.hideKaza?.();
}

/** Uygulama simgesi (Android): açık ya da koyu amblem */
export type AppIcon = "light" | "dark";
export const appIconAvailable = !!native?.setAppIcon;
export function getAppIcon(): AppIcon {
  return native?.getAppIcon?.() === "dark" ? "dark" : "light";
}
export function setAppIcon(name: AppIcon) {
  native?.setAppIcon?.(name);
}

/** Uygulama kapalıyken grup mesajı kontrolü: yerel alarm ~15 dakikada bir sunucuya sorar (JS başlatmaz) */
export function configureInboxPoller(apiUrl: string, token: string, enabled: boolean) {
  try {
    native?.configureInbox?.(apiUrl, token, enabled);
  } catch {}
}
/** Bu andan önceki mesajlar görüldü sayılır (yerel kontrol tekrar bildirmesin) */
export function setInboxPollerAfter(iso: string) {
  try {
    native?.setInboxAfter?.(iso);
  } catch {}
}

/**
 * Grup mesajlarını WhatsApp grubu tarzında bildirir (grup adı + "kişi: mesaj" satırları, yeni mesajlar eklenir).
 * Yerel modül yoksa false döner; çağıran basit bildirime düşer.
 */
export function showInboxMessages(messages: unknown[], skipGroupId: string | null) {
  if (!native?.showMessages) return false;
  try {
    native.showMessages(JSON.stringify(messages), skipGroupId ?? "");
    return true;
  } catch {
    return false;
  }
}
export function dismissInboxMessages(groupId: string) {
  try {
    native?.dismissMessages?.(groupId);
  } catch {}
}

/** Ekranda açık olan sohbeti yerel tarafa bildirir (onun anlık mesajları bildirim olmaz) */
export function setNativeOpenChat(groupId: string | null) {
  try {
    native?.setOpenChat?.(groupId ?? "");
  } catch {}
}
/** Anlık bildirim (Firebase) cihaz kaydı; Firebase ayarlı değilse ya da alınamazsa null */
export async function getPushToken() {
  try {
    return (await native?.getPushToken?.()) || null;
  } catch {
    return null;
  }
}

/** Bildirim panelinde kronometre (saat hesabıyla okuyanlar için); gösterir ya da kaldırır */
export function setChronoNotification(on: boolean) {
  try {
    if (on) native?.showChrono?.();
    else native?.hideChrono?.();
  } catch {}
}

/** Anlık bildirim (Firebase) çalışıyorsa yedek mesaj kontrolü seyrekleşir (pil) */
export function setNativePushActive(on: boolean) {
  try {
    native?.setPushActive?.(on);
  } catch {}
}

/** Ezan vakitleri: bildirim panelindeki kalıcı kart ve ana ekran widget'ı bu veriden, uygulama açılmadan çizilir */
export const ezanNativeAvailable = !!native?.setEzanData;
export function setEzanNativeData(json: string) {
  try {
    native?.setEzanData?.(json);
  } catch {}
}
export function setEzanNativeCard(on: boolean) {
  try {
    native?.setEzanCard?.(on);
  } catch {}
}

/** Sabit kartları (bugün, ezan, kaza, kronometre) tek bildirimde birleştirir: kapalıyken özet, açılınca kartlar alt alta */
export const stickyCombineAvailable = !!native?.setStickyCombined;
export function getStickyCombined() {
  try {
    return !!native?.getStickyCombined?.();
  } catch {
    return false;
  }
}
export function setStickyCombined(on: boolean) {
  try {
    native?.setStickyCombined?.(on);
  } catch {}
}

/** Uygulama içi güncelleme (Android): APK indirilir, kurulum ekranı açılır */
export const appUpdaterAvailable = !!native?.installUpdate;
export function installAppUpdate(url: string, version: string, onProgress?: (received: number, total: number) => void) {
  const sub = onProgress ? native?.addListener?.("onUpdateProgress", (e) => onProgress(e.received, e.total)) : undefined;
  return native!.installUpdate!(url, version).finally(() => sub?.remove());
}
