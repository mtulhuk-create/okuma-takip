package expo.modules.daycard

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone

/**
 * Ezan vakitleri: bildirim panelinde duran kart (ayardan açılır, varsayılan kapalı) ve ana ekran widget'ı.
 * Uygulama seçili yerin ~30 günlük vakitlerini buraya verir; ikisi de bu kayıttan, uygulama açılmadan çizilir.
 * Geri sayımı sistem sayar (Chronometer); yalnızca vakit girince bir alarm kartı/widget'ı yeniden çizer (pil dostu).
 */
object EzanCard {
  private const val PREFS = "okuma_ezan"
  private const val CHANNEL = "ezan_kart"
  const val NOTIFICATION_ID = 6997
  const val ACTION_TICK = "expo.modules.daycard.EZAN_TICK"
  private const val TEAL = 0xFF0F766E.toInt()

  private val KEYS = listOf("imsak", "gunes", "ogle", "ikindi", "aksam", "yatsi")
  private val LABELS = listOf("İmsak", "Güneş", "Öğle", "İkindi", "Akşam", "Yatsı")
  private val CELL = listOf(R.id.ez_cell_0, R.id.ez_cell_1, R.id.ez_cell_2, R.id.ez_cell_3, R.id.ez_cell_4, R.id.ez_cell_5)
  private val CELL_LBL = listOf(R.id.ez_lbl_0, R.id.ez_lbl_1, R.id.ez_lbl_2, R.id.ez_lbl_3, R.id.ez_lbl_4, R.id.ez_lbl_5)
  private val CELL_TIME = listOf(R.id.ez_time_0, R.id.ez_time_1, R.id.ez_time_2, R.id.ez_time_3, R.id.ez_time_4, R.id.ez_time_5)

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Uygulamadan gelen veri: { place, days: [{date, hijri, tz, imsak..yatsi}] } */
  fun setData(context: Context, json: String) {
    prefs(context).edit().putString("data", json).apply()
    refresh(context)
  }

  fun setCardEnabled(context: Context, on: Boolean) {
    prefs(context).edit().putBoolean("card", on).apply()
    if (on) refresh(context)
    else {
      NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
      StickyGroup.refresh(context)
    }
  }

  private fun cardEnabled(context: Context) = prefs(context).getBoolean("card", false)

  private data class Slot(val index: Int, val t: Long, val day: JSONObject)

  private fun timeOf(day: JSONObject, key: String): Long? {
    val d = day.optString("date").split("-").mapNotNull { it.toIntOrNull() }
    val hm = day.optString(key).split(":").mapNotNull { it.toIntOrNull() }
    if (d.size != 3 || hm.size != 2) return null
    val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
      clear()
      set(d[0], d[1] - 1, d[2], hm[0], hm[1], 0)
    }
    return cal.timeInMillis - (day.optDouble("tz", 3.0) * 3_600_000).toLong()
  }

  /** Şu anki ve sıradaki vakit */
  private fun slots(context: Context, now: Long): Triple<String, Slot?, Slot?> {
    val raw = prefs(context).getString("data", null) ?: return Triple("", null, null)
    val data = runCatching { JSONObject(raw) }.getOrNull() ?: return Triple("", null, null)
    val days = data.optJSONArray("days")
    val all = ArrayList<Slot>()
    if (days != null) for (i in 0 until days.length()) {
      val day = days.optJSONObject(i) ?: continue
      KEYS.forEachIndexed { k, key -> timeOf(day, key)?.let { all.add(Slot(k, it, day)) } }
    }
    val i = all.indexOfFirst { it.t > now }
    return Triple(data.optString("place"), if (i > 0) all[i - 1] else null, if (i >= 0) all[i] else null)
  }

  /** Kart, widget'lar ve bir sonraki vakit alarmı */
  fun refresh(context: Context) {
    val now = System.currentTimeMillis()
    val (place, current, next) = slots(context, now)
    runCatching { renderWidgets(context, place, current, next, now) }
    if (cardEnabled(context)) runCatching { renderCard(context, place, current, next, now) }
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    clearAlerts(context, am, current, now)
    val pi = tickIntent(context)
    am.cancel(pi)
    if (next == null || (!cardEnabled(context) && widgetIds(context).isEmpty())) return
    val at = next.t + 1000
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
      else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    } catch (_: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    }
  }

  /** "Vakit girdi" bildirimi bu süre sonra panelden kalkar */
  private const val ALERT_KEEP_MS = 20 * 60_000L

  /**
   * Uygulamanın kurduğu "vakit girdi" bildirimleri (kimlik ezan-<tarih>-<vakit>) panelde birikmesin:
   * girilen vakitten 20 dk sonra o güne kadarki hepsi kaldırılır; süre dolmadıysa o ana alarm kurulur.
   */
  private fun clearAlerts(context: Context, am: AlarmManager, current: Slot?, now: Long) {
    if (current == null) return
    val at = current.t + ALERT_KEEP_MS
    val pi = PendingIntent.getBroadcast(context, "ezan-clear".hashCode(), Intent(context, EzanReceiver::class.java).setAction(ACTION_TICK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    am.cancel(pi)
    if (now < at) {
      runCatching { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) }
      return
    }
    val upTo = current.day.optString("date")
    val days = runCatching { JSONObject(prefs(context).getString("data", null) ?: "{}").optJSONArray("days") }.getOrNull() ?: return
    val ids = (0 until days.length()).map { days.getJSONObject(it).optString("date") }.filter { it.isNotEmpty() && it <= upTo }
      .flatMap { d -> KEYS.map { k -> "ezan-$d-$k" } }
    runCatching { expo.modules.notifications.service.NotificationsService.dismiss(context, ids.toTypedArray()) }
  }

  private fun tickIntent(context: Context): PendingIntent {
    val i = Intent(context, EzanReceiver::class.java).setAction(ACTION_TICK)
    return PendingIntent.getBroadcast(context, "ezan-tick".hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** Dokununca Namaz > Vakitler açılır */
  private fun openIntent(context: Context, code: Int): PendingIntent {
    val i = Intent(Intent.ACTION_VIEW, Uri.parse("okumatakip://kaza?view=vakit")).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return PendingIntent.getActivity(context, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** Ortak içerik: başlık, geri sayım ve günün 6 vakti (sıradaki vaktin günü) */
  private fun fill(v: RemoteViews, place: String, current: Slot?, next: Slot?, now: Long, widget: Boolean, cells: Boolean = true) {
    if (next == null) {
      v.setTextViewText(R.id.ez_title, if (place.isEmpty()) "Ezan vakitleri" else place)
      v.setTextViewText(R.id.ez_sub, if (place.isEmpty()) "Uygulamada Namaz › Vakitler'den yer seç" else "Vakitleri yenilemek için uygulamayı aç")
      v.setViewVisibility(R.id.ez_count, View.GONE)
      if (cells) v.setViewVisibility(R.id.ez_cells, View.GONE)
      return
    }
    val day = next.day
    v.setTextViewText(R.id.ez_title, "${LABELS[next.index]} ${day.optString(KEYS[next.index])}")
    v.setTextViewText(R.id.ez_sub, listOf(place, day.optString("hijri")).filter { it.isNotEmpty() }.joinToString(" · "))
    v.setViewVisibility(R.id.ez_count, View.VISIBLE)
    v.setChronometer(R.id.ez_count, SystemClock.elapsedRealtime() + (next.t - now), null, true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) v.setChronometerCountDown(R.id.ez_count, true)
    if (!cells) return
    v.setViewVisibility(R.id.ez_cells, View.VISIBLE)
    for (k in KEYS.indices) {
      v.setTextViewText(CELL_TIME[k], day.optString(KEYS[k]))
      val isNext = k == next.index
      val isCur = current != null && current.day.optString("date") == day.optString("date") && current.index == k
      v.setInt(CELL[k], "setBackgroundResource", if (isNext) (if (widget) R.drawable.okuma_ezan_cell_w_on else R.drawable.okuma_ezan_cell_on) else 0)
      if (!widget) v.setTextColor(CELL_LBL[k], if (isNext || isCur) TEAL else 0x99808080.toInt())
      else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        // Widget: sıradaki vakit vurgulu (koyu temada açık yeşil), geçmiş vakitler soluk
        v.setColorStateList(CELL_LBL[k], "setTextColor", if (isNext) R.color.ezan_primary else R.color.okuma_muted)
        v.setColorStateList(CELL_TIME[k], "setTextColor", if (isNext) R.color.ezan_primary else R.color.okuma_fg)
      } else {
        v.setTextColor(CELL_LBL[k], if (isNext) TEAL else 0xFF8A8580.toInt())
        v.setTextColor(CELL_TIME[k], if (isNext) TEAL else 0xFF8A8580.toInt())
      }
    }
  }

  /** Tek bildirimdeki sayfası (kart açıksa) */
  fun page(context: Context): StickyGroup.Page? {
    if (!cardEnabled(context)) return null
    val now = System.currentTimeMillis()
    val (place, current, next) = slots(context, now)
    return StickyGroup.Page(
      "ezan", "Ezan vakti", if (next != null) "${LABELS[next.index]} vakti" else "Ezan vakitleri", TEAL,
      open = "okumatakip://kaza?view=vakit",
      // Bildirim açılınca günün 6 vakti de görünür
      big = { RemoteViews(context.packageName, R.layout.okuma_ezan_card).also { fill(it, place, current, next, now, widget = false) } },
    ) {
      RemoteViews(context.packageName, R.layout.okuma_ezan_card_small).also { fill(it, place, current, next, now, widget = false, cells = false) }
    }
  }

  private fun renderCard(context: Context, place: String, current: Slot?, next: Slot?, now: Long) {
    if (StickyGroup.isCombined(context)) {
      NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
      StickyGroup.refresh(context)
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = context.getSystemService(NotificationManager::class.java)
      if (nm.getNotificationChannel(CHANNEL) == null) {
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Ezan vakti kartı", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Bildirim panelinde sıradaki ezan vaktini gösteren kart"
          setSound(null, null)
          enableVibration(false)
          setShowBadge(false)
        })
      }
    }
    val small = RemoteViews(context.packageName, R.layout.okuma_ezan_card_small)
    fill(small, place, current, next, now, widget = false, cells = false)
    val big = RemoteViews(context.packageName, R.layout.okuma_ezan_card)
    fill(big, place, current, next, now, false)
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName).takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info
    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(icon)
      .setContentTitle(if (next != null) "${LABELS[next.index]} vakti" else "Ezan vakitleri")
      .setSubText("Ezan vakti")
      .setCustomContentView(small)
      .setCustomBigContentView(big)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(false)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setColor(TEAL)
      .setStyle(NotificationCompat.DecoratedCustomViewStyle())
      .setContentIntent(openIntent(context, NOTIFICATION_ID))
      // Android 14+ sabit bildirim kaydırılıp kapatılabiliyor: kapatılınca yeniden gösterilir (ayarlardan kapatılabilir)
      .setDeleteIntent(tickIntent(context))
    try {
      NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build())
    } catch (_: SecurityException) {
      // Bildirim izni yok
    }
    StickyGroup.refresh(context)
  }

  private fun widgetIds(context: Context): IntArray =
    runCatching { AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, EzanWidget::class.java)) }.getOrDefault(IntArray(0))

  private fun renderWidgets(context: Context, place: String, current: Slot?, next: Slot?, now: Long) {
    val ids = widgetIds(context)
    if (ids.isEmpty()) return
    val v = RemoteViews(context.packageName, R.layout.okuma_ezan_widget)
    fill(v, place, current, next, now, true)
    v.setTextViewText(R.id.ez_head, if (next != null) "kalan" else "")
    v.setOnClickPendingIntent(R.id.ez_root, openIntent(context, NOTIFICATION_ID + 1))
    AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
  }
}

/** Vakit girince kart ve widget'lar yeniden çizilir */
class EzanReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == EzanCard.ACTION_TICK) runCatching { EzanCard.refresh(context) }
  }
}

/** Ana ekran widget'ı: yer, sıradaki vakit, geri sayım ve günün vakitleri */
class EzanWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    runCatching { EzanCard.refresh(context) }
  }

  override fun onEnabled(context: Context) {
    runCatching { EzanCard.refresh(context) }
  }
}
