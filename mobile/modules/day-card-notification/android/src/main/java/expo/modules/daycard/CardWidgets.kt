package expo.modules.daycard

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat

/**
 * Sabit kartların ana ekran (ve destekleyen sürümlerde kilit ekranı) widget'ları: bugünün kartı, namaz kaza, kronometre.
 * Ezan vakti widget'ı EzanCard'dadır. Kartlar bildirimle aynı veriden çizilir; butonlar bildirimdeki gibi
 * uygulama açılmadan çalışır. Kart değişince (buton, uygulama, anlık bildirim) widget'lar da tazelenir.
 */
object CardWidgets {
  private fun ids(context: Context, cls: Class<*>): IntArray =
    runCatching { AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, cls)) }.getOrDefault(IntArray(0))

  /**
   * Bildirim yazı stilleri widget'ta temaya uymayabilir: yazı renkleri açık/koyu temaya göre verilir
   * (Android 12+ renk kaynağı widget'ı gösteren tarafta çözülür, tema değişince de doğru kalır).
   */
  fun tint(context: Context, v: RemoteViews, fg: List<Int>, muted: List<Int>) {
    for ((list, color) in listOf(fg to R.color.okuma_fg, muted to R.color.okuma_muted)) for (id in list) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) v.setColorStateList(id, "setTextColor", color)
      else v.setTextColor(id, ContextCompat.getColor(context, color))
    }
  }

  private fun open(context: Context, uri: String, code: Int): PendingIntent? {
    val i = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse(uri)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    } ?: return null
    return PendingIntent.getActivity(context, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun countdown(v: RemoteViews, id: Int, at: Long, format: String) {
    v.setViewVisibility(id, View.VISIBLE)
    v.setChronometer(id, SystemClock.elapsedRealtime() + (at - System.currentTimeMillis()), format, true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) v.setChronometerCountDown(id, true)
  }

  /** Gün açılınca / kapanınca widget kendini tazeler */
  private fun armDay(context: Context, at: Long) {
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pi = PendingIntent.getBroadcast(context, "widgets-day".hashCode(), Intent(context, StickyReceiver::class.java).setAction(StickyGroup.ACTION_WIDGETS), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    am.cancel(pi)
    runCatching { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at + 1000, pi) }
  }

  fun updateDay(context: Context) {
    val ids = ids(context, DayWidget::class.java)
    if (ids.isEmpty()) return
    runCatching {
      val p = DayCardRenderer.widgetCard(context)
      val v = RemoteViews(context.packageName, R.layout.okuma_day_widget)
      v.removeAllViews(R.id.wg_body)
      if (p == null) {
        // Açık gün yok: sıradaki gün ve açılmasına kalan süre
        v.setViewVisibility(R.id.wg_body, View.GONE)
        v.setViewVisibility(R.id.wg_count, View.GONE)
        v.setViewVisibility(R.id.dw_empty, View.VISIBLE)
        val next = DayCardScheduler.next(context)
        if (next != null) {
          v.setTextViewText(R.id.dw_title, next.optString("title").ifEmpty { "Okuma Takip" })
          v.setTextViewText(R.id.wg_empty, "Şu an açık okuma günü yok. Sıradaki gün:")
          countdown(v, R.id.dw_next, next.optLong("start"), "%s sonra açılır")
          armDay(context, next.optLong("start"))
        } else {
          v.setTextViewText(R.id.dw_title, "Okuma Takip")
          v.setTextViewText(R.id.wg_empty, "Şu an açık okuma günü yok. Uygulamayı açınca kartlar güncellenir.")
          v.setViewVisibility(R.id.dw_next, View.GONE)
        }
        open(context, "okumatakip://", 7101)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
      } else {
        val id = p.optString("id")
        val deadline = p.optLong("deadline")
        v.setViewVisibility(R.id.dw_empty, View.GONE)
        v.setTextViewText(R.id.dw_title, p.optString("title"))
        countdown(v, R.id.wg_count, deadline, "%s")
        v.addView(R.id.wg_body, DayCardRenderer.widgetView(context, p))
        val status = DayCardRenderer.statusOf(id)
        v.setViewVisibility(R.id.dw_status, if (status != null) View.VISIBLE else View.GONE)
        if (status != null) v.setTextViewText(R.id.dw_status, status)
        open(context, "okumatakip://group/$id", 7101)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
        armDay(context, deadline)
      }
      AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
    }
  }

  fun updateKaza(context: Context) {
    val ids = ids(context, KazaWidget::class.java)
    if (ids.isEmpty()) return
    runCatching {
      val p = KazaCard.load(context)
      val v = if (p != null) KazaCard.widgetView(context, p) else RemoteViews(context.packageName, R.layout.okuma_kaza_widget).apply {
        setTextViewText(R.id.k_status, "Kaza takibi kapalı · uygulamada Namaz › Kaza")
        setViewVisibility(R.id.km_make, View.GONE)
        setViewVisibility(R.id.km_add, View.GONE)
      }
      open(context, "okumatakip://kaza?view=kaza", 7102)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
      AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
    }
  }

  fun updateChrono(context: Context) {
    val ids = ids(context, ChronoWidget::class.java)
    if (ids.isEmpty()) return
    runCatching {
      val v = ChronoCard.widgetView(context)
      open(context, "okumatakip://", 7103)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
      AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
    }
  }

  fun updateAll(context: Context) {
    updateDay(context)
    updateKaza(context)
    updateChrono(context)
  }
}

class DayWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    CardWidgets.updateDay(context)
  }
}

class KazaWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    CardWidgets.updateKaza(context)
  }
}

class ChronoWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    CardWidgets.updateChrono(context)
  }
}
