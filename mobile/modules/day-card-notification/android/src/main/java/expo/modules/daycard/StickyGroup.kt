package expo.modules.daycard

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Sabit kartları (ezan, bugünün kartı, kronometre, kaza) tek bildirimde birleştirir (ayardan açılır, varsayılan kapalı).
 * Kapalı hâlde kartlar sayfa sayfa gösterilir (‹ › ile geçilir, sıra: ezan → gün → kronometre → kaza; 30 sn sonra ilk karta döner);
 * bildirim açılınca (dokununca ya da aşağı çekince) en çok 4 kart alt alta, butonlarıyla birlikte görünür.
 * Birleşik modda kartlar kendi bildirimlerini göstermez, yalnızca bu bildirimi yeniler.
 */
object StickyGroup {
  private const val PREFS = "okuma_sticky"
  private const val CHANNEL = "sabit_kartlar"
  const val SUMMARY_ID = 6990
  const val ACTION_PAGE = "expo.modules.daycard.STICKY_PAGE"
  const val ACTION_REFRESH = "expo.modules.daycard.STICKY_REFRESH"
  const val ACTION_RESET = "expo.modules.daycard.STICKY_RESET"
  const val ACTION_TURN = "expo.modules.daycard.WEEK_TURN"
  const val ACTION_WIDGETS = "expo.modules.daycard.WIDGETS_REFRESH"
  /** Ok ile kart değiştirildikten bu kadar sonra ilk karta (varsayılan) dönülür */
  private const val RESET_MS = 30_000L
  private const val MAX_LIST = 4

  /** Bir sayfa: kartın kapalı hâli (her çizimde yeniden kurulur) */
  class Page(
    val key: String,
    val label: String,
    val title: String,
    val color: Int,
    val deadline: Long = 0L,
    /** Açık (alt alta) hâlde gösterilecek geniş görünüm; yoksa kapalı hâli (ezan: günün tüm vakitleri) */
    val big: (() -> RemoteViews)? = null,
    /** Açık hâlde karta dokununca uygulamada açılacak yer */
    val open: String = "okumatakip://",
    /** Açık hâldeki etiketi (yoksa label) */
    val listLabel: String? = null,
    val view: () -> RemoteViews,
  )

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun isCombined(context: Context) = prefs(context).getBoolean("combined", false)

  /** Ayar değişince tüm kartlar yeniden çizilir (ayrı bildirimler ↔ tek bildirim) */
  fun setCombined(context: Context, on: Boolean) {
    // Açılışta ilk sayfa ezan vakti
    prefs(context).edit().putBoolean("combined", on).remove("page").apply()
    val nm = NotificationManagerCompat.from(context)
    for (id in DayCardRenderer.ids(context)) {
      nm.cancel(DayCardRenderer.notificationId(id))
      DayCardRenderer.load(context, id)?.let { runCatching { DayCardRenderer.render(context, it, silent = true) } }
    }
    nm.cancel(KazaCard.NOTIFICATION_ID)
    KazaCard.load(context)?.let { runCatching { KazaCard.render(context, it) } }
    nm.cancel(ChronoCard.NOTIFICATION_ID)
    if (ChronoCard.isEnabled(context)) runCatching { ChronoCard.render(context) }
    nm.cancel(EzanCard.NOTIFICATION_ID)
    runCatching { EzanCard.refresh(context) }
    refresh(context)
  }

  private fun pages(context: Context): List<Page> {
    val list = ArrayList<Page>()
    runCatching { EzanCard.page(context) }.getOrNull()?.let { list.add(it) }
    list.addAll(runCatching { DayCardRenderer.pages(context) }.getOrDefault(emptyList()))
    runCatching { ChronoCard.page(context) }.getOrNull()?.let { list.add(it) }
    runCatching { KazaCard.page(context) }.getOrNull()?.let { list.add(it) }
    return list
  }

  /** ‹ › : bir önceki / sonraki karta geçer (başa sarar) */
  fun move(context: Context, delta: Int) {
    val list = pages(context)
    if (list.isEmpty()) return
    val cur = list.indexOfFirst { it.key == prefs(context).getString("page", null) }.coerceAtLeast(0)
    val next = ((cur + delta) % list.size + list.size) % list.size
    prefs(context).edit().putString("page", list[next].key).apply()
    refresh(context)
    // Android bildirim panelinin kapandığını uygulamaya bildirmez: son dokunuştan 30 sn sonra ilk karta dönülür
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pi = resetIntent(context)
    am.cancel(pi)
    val at = System.currentTimeMillis() + RESET_MS
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
      else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    } catch (_: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    }
  }

  /** İlk karta (ezan; kapalıysa sıradaki açık kart) dön */
  fun reset(context: Context) {
    if (prefs(context).getString("page", null) == null) return
    prefs(context).edit().remove("page").apply()
    refresh(context)
  }

  private fun resetIntent(context: Context): PendingIntent {
    val i = Intent(context, StickyReceiver::class.java).setAction(ACTION_RESET)
    return PendingIntent.getBroadcast(context, "sticky-reset".hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** Tek bildirimi yeniden çizer: birleşik mod kapalıysa ya da kart yoksa kaldırır */
  fun refresh(context: Context) {
    val nm = NotificationManagerCompat.from(context)
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    am.cancel(refreshIntent(context))
    if (!isCombined(context)) {
      nm.cancel(SUMMARY_ID)
      return
    }
    val list = pages(context)
    if (list.isEmpty()) {
      nm.cancel(SUMMARY_ID)
      return
    }
    val idx = list.indexOfFirst { it.key == prefs(context).getString("page", null) }.coerceAtLeast(0)
    val page = list[idx]

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val sys = context.getSystemService(NotificationManager::class.java)
      if (sys.getNotificationChannel(CHANNEL) == null) {
        sys.createNotificationChannel(NotificationChannel(CHANNEL, "Sabit kartlar (tek bildirim)", NotificationManager.IMPORTANCE_DEFAULT).apply {
          description = "Açık sabit kartları tek bildirimde sayfa sayfa gösterir"
          setSound(null, null)
          enableVibration(false)
          setShowBadge(false)
        })
      }
    }

    // Kapalı hâl: ‹ [kart] ›
    val small = RemoteViews(context.packageName, R.layout.okuma_sticky_carousel)
    small.removeAllViews(R.id.sg_page)
    small.addView(R.id.sg_page, page.view())
    val many = list.size > 1
    small.setViewVisibility(R.id.sg_prev, if (many) android.view.View.VISIBLE else android.view.View.GONE)
    small.setViewVisibility(R.id.sg_next, if (many) android.view.View.VISIBLE else android.view.View.GONE)
    small.setOnClickPendingIntent(R.id.sg_prev, pageIntent(context, -1))
    small.setOnClickPendingIntent(R.id.sg_next, pageIntent(context, 1))

    // Açık hâl: en çok 4 kart alt alta (gösterilen kart başta değil, sabit sırada)
    val big = RemoteViews(context.packageName, R.layout.okuma_sticky_list)
    big.removeAllViews(R.id.sg_list)
    for ((i, p) in list.take(MAX_LIST).withIndex()) {
      val item = RemoteViews(context.packageName, R.layout.okuma_sticky_item)
      // Kartlar arasında ince çizgi (ilk kartın üstünde yok)
      if (i == 0) item.setViewVisibility(R.id.sg_divider, android.view.View.GONE)
      item.setTextViewText(R.id.sg_label, p.listLabel ?: p.label)
      item.setTextColor(R.id.sg_label, p.color)
      item.removeAllViews(R.id.sg_body)
      item.addView(R.id.sg_body, (p.big ?: p.view)())
      // İlk dokunuş bildirimi açar, açık karta dokununca uygulama o kartın ekranında açılır (butonlar kendi işini yapar)
      CardWidgets.open(context, p.open, 7200 + i)?.let { item.setOnClickPendingIntent(R.id.sg_item, it) }
      big.addView(R.id.sg_list, item)
    }

    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName).takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info
    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(icon)
      .setContentTitle(page.title)
      .setSubText(if (many) "${page.label} · ${idx + 1}/${list.size}" else page.label)
      .setCustomContentView(small)
      .setCustomBigContentView(big)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setColor(page.color)
      .setStyle(NotificationCompat.DecoratedCustomViewStyle())
      // Android 14+ sabit bildirim kaydırılıp kapatılabiliyor: kapatılınca yeniden gösterilir (ayarlardan kapatılabilir)
      .setDeleteIntent(refreshIntent(context))
    // Gün kartında kalan süre başlıkta sayar
    if (page.deadline > 0) builder.setUsesChronometer(true).setChronometerCountDown(true).setWhen(page.deadline).setShowWhen(true)
    else builder.setShowWhen(false)
    // Kapalı bildirime dokunmak uygulamayı açmaz (içerik niyeti yok): bildirim açılıp kartlar alt alta görünür;
    // açık hâlde kartlara dokunmak uygulamayı açar
    try {
      nm.notify(SUMMARY_ID, builder.build())
    } catch (_: SecurityException) {
      // Bildirim izni yok
    }

    // Süresi biten gün kartı tek bildirimden düşsün
    val nextDeadline = list.filter { it.deadline > 0 }.minOfOrNull { it.deadline }
    if (nextDeadline != null) {
      try {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextDeadline + 1000, refreshIntent(context))
      } catch (_: Throwable) {
      }
    }
  }

  private fun pageIntent(context: Context, delta: Int): PendingIntent {
    val i = Intent(context, StickyReceiver::class.java).setAction(ACTION_PAGE).putExtra("delta", delta).setData(Uri.parse("okumatakip://sticky/page/$delta"))
    return PendingIntent.getBroadcast(context, "sticky$delta".hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun refreshIntent(context: Context): PendingIntent {
    val i = Intent(context, StickyReceiver::class.java).setAction(ACTION_REFRESH)
    return PendingIntent.getBroadcast(context, "sticky-refresh".hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}

/** Tek bildirimde sayfa geçişi ve gün kartı süresi dolunca yenileme */
class StickyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      StickyGroup.ACTION_PAGE -> runCatching { StickyGroup.move(context, intent.getIntExtra("delta", 1)) }
      StickyGroup.ACTION_REFRESH -> runCatching { StickyGroup.refresh(context) }
      StickyGroup.ACTION_RESET -> runCatching { StickyGroup.reset(context) }
      StickyGroup.ACTION_TURN -> runCatching { WeekCard.turn(context) }
      StickyGroup.ACTION_WIDGETS -> runCatching { CardWidgets.updateDay(context) }
    }
  }
}
