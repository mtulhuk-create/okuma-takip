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
import org.json.JSONArray
import org.json.JSONObject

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

  fun open(context: Context, uri: String, code: Int): PendingIntent? {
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
      if (p == null) {
        // Açık gün yok: sıradaki gün ve açılmasına kalan süre
        v.setViewVisibility(R.id.dw_body, View.GONE)
        v.setViewVisibility(R.id.wg_count, View.GONE)
        v.setViewVisibility(R.id.dw_deadline, View.GONE)
        v.setTextViewText(R.id.dw_kicker, "BUGÜNÜN KARTI")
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
        v.setViewVisibility(R.id.dw_body, View.VISIBLE)
        fillDay(context, v, p)
        countdown(v, R.id.wg_count, deadline, "%s kaldı")
        val status = DayCardRenderer.statusOf(id)
        v.setViewVisibility(R.id.dw_status, if (status != null) View.VISIBLE else View.GONE)
        if (status != null) v.setTextViewText(R.id.dw_status, status)
        open(context, "okumatakip://group/$id", 7101)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
        armDay(context, deadline)
      }
      AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
    }
  }

  /** Durumların renkleri (uygulamadaki gün kartıyla aynı) */
  private val NAME_BG = mapOf("kef" to R.drawable.okuma_w_name_kef, "read" to R.drawable.okuma_w_name_read, "min" to R.drawable.okuma_w_name_min, "none" to R.drawable.okuma_w_name_none, "pending" to R.drawable.okuma_w_name_pending)
  private class DayBtn(val key: String, val box: Int, val label: Int, val amount: Int, val fine: Int, val off: Int, val on: Int, val color: Int)
  private val DAY_BTNS = listOf(
    DayBtn("kefaret", R.id.dwb_kefaret, R.id.dwl_kefaret, R.id.dwa_kefaret, 0, R.drawable.okuma_chip_kefaret, R.drawable.okuma_chip_kefaret_on, R.color.okuma_kefaret),
    DayBtn("read", R.id.dwb_read, R.id.dwl_read, R.id.dwa_read, 0, R.drawable.okuma_chip_read, R.drawable.okuma_chip_read_on, R.color.okuma_read),
    DayBtn("min", R.id.dwb_min, R.id.dwl_min, R.id.dwa_min, R.id.dwf_min, R.drawable.okuma_chip_min, R.drawable.okuma_chip_min_on, R.color.okuma_min),
    DayBtn("none", R.id.dwb_none, R.id.dwl_none, R.id.dwa_none, R.id.dwf_none, R.drawable.okuma_chip_none, R.drawable.okuma_chip_none_on, R.color.okuma_none),
  )
  /** En fazla bu kadar isim (2 satır); fazlası "+n" */
  private const val MAX_NAMES = 10

  /**
   * Gün kartının widget hâli: okuma günü ve tarih, grup, kalan süre ve son bildirim saati; durum çubuğu,
   * isimler (durum renginde), eserler ve tüm eserler için butonlar (seçili olan dolu; ceza ve sayfa altında).
   */
  private fun fillDay(context: Context, v: RemoteViews, p: JSONObject) {
    val id = p.getString("id")
    WeekCard.of(p)?.let { return fillWeek(context, v, p, it) }
    tint(context, v, listOf(R.id.dw_title, R.id.count), listOf(R.id.dw_deadline, R.id.dw_books))
    // Haftalık karttan kalan 7 günlük çubuk gizlenir (widget aynı görünüm üzerinde tazelenir)
    v.setViewVisibility(R.id.week_bar, View.GONE)
    v.setViewVisibility(R.id.week_days, View.GONE)
    v.setViewVisibility(R.id.bar_box, View.VISIBLE)
    // Alt başlık: "12 Aralık Cumartesi · son bildirim 02:00"
    val sub = p.optString("subtitle")
    val day = sub.substringBefore(" · ").trim()
    v.setTextViewText(R.id.dw_kicker, if (day.isNotEmpty()) "OKUMA GÜNÜ · ${day.uppercase(java.util.Locale("tr"))}" else "OKUMA GÜNÜ")
    v.setTextViewText(R.id.dw_title, p.optString("title"))
    val last = sub.substringAfter(" · ", "").trim()
    v.setViewVisibility(R.id.dw_deadline, if (last.isNotEmpty()) View.VISIBLE else View.GONE)
    if (last.isNotEmpty()) v.setTextViewText(R.id.dw_deadline, last.replaceFirstChar { it.uppercase() })

    // Durum çubuğu (katmanlar birikimli) ve "okuyan/toplam"
    val s = DayCardRenderer.segments(p)
    val total = maxOf(s.values.sum(), 1)
    val kef = s.getValue("kef")
    val read = s.getValue("read")
    val atMin = s.getValue("min")
    val none = s.getValue("none")
    v.setTextViewText(R.id.count, "${kef + read + atMin}/${s.values.sum()}")
    v.setProgressBar(R.id.bar_none, total, kef + read + atMin + none, false)
    v.setProgressBar(R.id.bar_min, total, kef + read + atMin, false)
    v.setProgressBar(R.id.bar_read, total, kef + read, false)
    v.setProgressBar(R.id.bar_kef, total, kef, false)

    // İsimler: satır başına en fazla 5; RemoteViews sarmadığından satır satır
    v.removeAllViews(R.id.dw_names)
    val people = p.optJSONArray("people")
    if (people != null && people.length() > 0) {
      val shown = minOf(people.length(), MAX_NAMES)
      var row: RemoteViews? = null
      for (i in 0 until shown) {
        if (i % 5 == 0) {
          row?.let { v.addView(R.id.dw_names, it) }
          row = RemoteViews(context.packageName, R.layout.okuma_w_names_row)
        }
        val o = people.getJSONObject(i)
        val chip = RemoteViews(context.packageName, R.layout.okuma_w_name)
        val more = i == shown - 1 && people.length() > shown
        chip.setTextViewText(R.id.wn_text, if (more) "+${people.length() - shown + 1}" else o.optString("n"))
        chip.setInt(R.id.wn_text, "setBackgroundResource", if (more) R.drawable.okuma_w_name_pending else NAME_BG[o.optString("s")] ?: R.drawable.okuma_w_name_pending)
        tint(context, chip, listOf(R.id.wn_text), emptyList())
        row!!.addView(R.id.wn_row, chip)
      }
      row?.let { v.addView(R.id.dw_names, it) }
      v.setViewVisibility(R.id.dw_names, View.VISIBLE)
    } else v.setViewVisibility(R.id.dw_names, View.GONE)

    // Eserler tek satırda: "Risale 20 sf · Cevşen 25 bab · Kur'an 5 sf"
    val books = p.optJSONArray("books") ?: JSONArray()
    val unit = p.optString("unit", "PAGES")
    val names = (0 until books.length()).map { books.getJSONObject(it) }.filter { it.optString("id") != "*" }
    v.setViewVisibility(R.id.dw_books, if (names.size > 1) View.VISIBLE else View.GONE)
    if (names.size > 1) v.setTextViewText(R.id.dw_books, names.joinToString(" · ") { b -> "${b.optString("title").substringBefore(" (")} ${DayCardRenderer.amount(b.optInt("target"), if (b.optBoolean("bab")) "BAB" else unit, short = true)}" })

    // Tüm eserler için butonlar: toplam hedef / alt sınır (bab sayfaya çevrilmiş), seçili durum
    val all = if (names.size > 1) DayCardRenderer.combined(JSONArray(names)) else names.firstOrNull() ?: JSONObject()
    val bab = names.size == 1 && names[0].optBoolean("bab")
    val u = if (bab) "BAB" else unit
    val target = all.optInt("target")
    val min = all.optInt("min")
    val kefPages = if (all.has("kefPages")) all.optInt("kefPages") else target
    val pages = if (all.isNull("pages") || !all.has("pages")) null else all.optInt("pages")
    val plan = p.optBoolean("plan")
    val state = DayCardRenderer.stateOf(p.optBoolean("kefaretOn"), pages, target, min)
    val fines = mapOf("min" to p.optInt("fineMin"), "none" to p.optInt("fineNone"))
    for (b in DAY_BTNS) {
      if (b.key == "kefaret" && !plan) {
        v.setViewVisibility(b.box, View.GONE)
        continue
      }
      v.setViewVisibility(b.box, View.VISIBLE)
      val on = state == b.key
      v.setInt(b.box, "setBackgroundResource", if (on) b.on else b.off)
      val color = if (on) android.graphics.Color.WHITE else ContextCompat.getColor(context, b.color)
      v.setTextColor(b.label, color)
      v.setTextColor(b.amount, color)
      val amount = when (b.key) {
        "kefaret" -> DayCardRenderer.amount(kefPages, u, short = true)
        "read" -> DayCardRenderer.amount(target, u, short = true)
        "min" -> DayCardRenderer.amount(min, u, short = true)
        else -> null
      }
      val fine = fines[b.key] ?: 0
      // Okumadım'da sayfa yerine ceza; alt sınırda ceza ayrı satırda
      val second = amount ?: if (fine > 0) "-$fine TL" else "0"
      v.setTextViewText(b.amount, second)
      if (b.fine != 0) {
        // Yer varken ceza miktarın yanında; kefaretle dört buton olunca alt satırda
        val show = b.key == "min" && fine > 0 && plan
        if (b.key == "min" && fine > 0 && !plan) v.setTextViewText(b.amount, "$second · -$fine TL")
        v.setViewVisibility(b.fine, if (show) View.VISIBLE else View.GONE)
        if (show) {
          v.setTextViewText(b.fine, "-$fine TL")
          v.setTextColor(b.fine, color)
        }
      }
      val intent = Intent(context, DayCardReceiver::class.java).apply {
        action = DayCardReceiver.ACTION
        putExtra("id", id)
        putExtra("choice", if (b.key == "read") "all" else b.key)
        data = Uri.parse("okumatakip://daywidget/$id/${b.key}")
      }
      v.setOnClickPendingIntent(b.box, PendingIntent.getBroadcast(context, ("w" + id + b.key).hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    }
  }

  /**
   * Haftalık kartın (haftanın son günü) widget hâli: hafta aralığı, 7 günlük çubuk ve gün adları, eserlerin haftalık
   * ilerlemesi ve uygulamadaki butonlar. İsimler yer kalmadığından yazılmaz; çubukta herkesin günleri görünür.
   */
  private fun fillWeek(context: Context, v: RemoteViews, p: JSONObject, w: JSONObject) {
    val id = p.getString("id")
    tint(context, v, listOf(R.id.dw_title, R.id.count), listOf(R.id.dw_deadline, R.id.dw_books))
    v.setTextViewText(R.id.dw_kicker, "HAFTALIK KART · ${w.optString("range").uppercase(java.util.Locale("tr"))}")
    v.setTextViewText(R.id.dw_title, p.optString("title"))
    v.setViewVisibility(R.id.dw_deadline, View.VISIBLE)
    v.setTextViewText(R.id.dw_deadline, p.optString("subtitle").substringAfter(" · ", "").trim().ifEmpty { "hesap bugün" }.replaceFirstChar { it.uppercase() })
    v.setViewVisibility(R.id.bar_box, View.GONE)
    WeekCard.fillBar(context, v, w, days = true)
    val s = DayCardRenderer.segments(p)
    v.setTextViewText(R.id.count, "${s.getValue("kef") + s.getValue("read") + s.getValue("min")}/${s.values.sum()}")
    v.setViewVisibility(R.id.dw_names, View.GONE)
    v.setViewVisibility(R.id.dw_books, View.VISIBLE)
    v.setTextViewText(R.id.dw_books, WeekCard.bookLine(p))
    val list = WeekCard.buttons(p, w)
    for (b in DAY_BTNS) {
      val x = list.firstOrNull { it.key == b.key }
      v.setViewVisibility(b.box, if (x != null) View.VISIBLE else View.GONE)
      if (x == null) continue
      v.setInt(b.box, "setBackgroundResource", if (x.on) b.on else b.off)
      val color = if (x.on) android.graphics.Color.WHITE else ContextCompat.getColor(context, b.color)
      v.setTextColor(b.label, color)
      v.setTextColor(b.amount, color)
      v.setTextViewText(b.amount, x.amount ?: if (x.fine > 0) "-${x.fine} TL" else "0")
      if (b.fine != 0) {
        val show = b.key == "min" && x.fine > 0 && list.size > 3
        if (b.key == "min" && x.fine > 0 && list.size <= 3) v.setTextViewText(b.amount, "${x.amount} · -${x.fine} TL")
        v.setViewVisibility(b.fine, if (show) View.VISIBLE else View.GONE)
        if (show) {
          v.setTextViewText(b.fine, "-${x.fine} TL")
          v.setTextColor(b.fine, color)
        }
      }
      v.setOnClickPendingIntent(b.box, WeekCard.click(context, id, x.choice))
    }
  }

  fun updateKaza(context: Context) {
    val ids = ids(context, KazaWidget::class.java)
    if (ids.isEmpty()) return
    runCatching {
      val p = KazaCard.load(context)
      val v = if (p != null) KazaCard.widgetView(context, p) else RemoteViews(context.packageName, R.layout.okuma_kaza_widget).apply {
        setTextViewText(R.id.kw_total, "–")
        setTextViewText(R.id.kw_sub, "takip kapalı · uygulamada aç")
        setViewVisibility(R.id.kw_mode, View.GONE)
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
