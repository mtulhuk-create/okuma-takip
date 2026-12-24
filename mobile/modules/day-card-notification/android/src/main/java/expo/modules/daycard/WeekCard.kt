package expo.modules.daycard

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.text.SpannableString
import android.text.style.StyleSpan
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Haftalık grubun sabit kartı ve widget parçaları. Veri sunucuda hazırlanır (src/lib/sticky.ts); "bugün" ve
 * hesap gününe kalan gün telefonda gün sınırlarından (ends) bulunur: gece yarısı uygulama açılmadan da doğru kalır.
 */
object WeekCard {
  private const val READ = 0xFF10B981.toInt()
  private const val MIN = 0xFFF59E0B.toInt()
  private const val NONE = 0xFFF43F5E.toInt()
  private const val TRACK = 0x40808080
  private val DAYS = intArrayOf(R.id.wd_0, R.id.wd_1, R.id.wd_2, R.id.wd_3, R.id.wd_4, R.id.wd_5, R.id.wd_6)

  fun of(p: JSONObject): JSONObject? = p.optJSONObject("week")

  private fun ends(w: JSONObject): LongArray = w.optJSONArray("ends")?.let { a -> LongArray(a.length()) { a.optLong(it) } } ?: LongArray(0)

  /** Bugünün haftadaki sırası (0 ilk gün, 6 hesap günü) */
  fun today(w: JSONObject, now: Long = System.currentTimeMillis()): Int = ends(w).count { it <= now }.coerceIn(0, 6)

  private fun unit(p: JSONObject) = p.optString("unit", "PAGES")

  fun daysText(w: JSONObject): String {
    val left = 6 - today(w)
    return if (left == 0) "hesap bugün" else "${w.optString("dayName")} hesabına $left gün"
  }

  /** "Günlük 30 sf · bu hafta 60/210 sf · Cuma hesabına 1 gün" */
  private fun summary(p: JSONObject, w: JSONObject): String {
    val u = unit(p)
    return "Günlük ${DayCardRenderer.amount(w.optInt("daily"), u)} · bu hafta ${progress(w.optInt("pages"), w.optInt("target"), u)} · ${daysText(w)}"
  }

  /** Tek bildirimin açık hâlinde kartın üstündeki etiket */
  fun label(p: JSONObject, w: JSONObject) = "Haftalık kart · ${progress(w.optInt("pages"), w.optInt("target"), unit(p))} · ${daysText(w)}"

  private fun progress(n: Int, of: Int, unit: String) = if (unit == "MINUTES") "${DayCardRenderer.amount(n, unit)} / ${DayCardRenderer.amount(of, unit)}" else "$n/${DayCardRenderer.amount(of, unit)}"

  /** 7 gün bölümü; her bölümde kişilerin o günkü parçası sabit sırayla (uygulamadaki çubuğun aynısı) */
  private fun barBitmap(w: JSONObject): Bitmap {
    val bars = w.optJSONArray("bars") ?: JSONArray()
    val n = maxOf(1, bars.length())
    val width = 700
    val height = 20
    val gap = 6f
    val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val paint = Paint()
    val day = (width - gap * 6) / 7f
    for (d in 0 until 7) {
      val x = d * (day + gap)
      paint.color = TRACK
      c.drawRect(x, 0f, x + day, height.toFloat(), paint)
      val part = day / n
      for (i in 0 until bars.length()) {
        paint.color = when (bars.optString(i).getOrNull(d)) {
          'g' -> READ
          'o' -> MIN
          'r' -> NONE
          else -> continue
        }
        // Kişiler arasında ince boşluk (çok kişide kalkar)
        val line = if (i > 0 && part > 6f) 1.5f else 0f
        c.drawRect(x + i * part + line, 0f, x + (i + 1) * part, height.toFloat(), paint)
      }
    }
    return bmp
  }

  /** Eserin haftalık ilerlemesi: hesap gününden önce kırmızı yok */
  private fun progressBitmap(pages: Int, target: Int, min: Int, last: Boolean): Bitmap {
    val bmp = Bitmap.createBitmap(200, 12, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val paint = Paint()
    paint.color = TRACK
    c.drawRect(0f, 0f, 200f, 12f, paint)
    paint.color = if (pages >= target) READ else if (pages >= min) MIN else if (last) NONE else 0xFF8A8580.toInt()
    if (target > 0) c.drawRect(0f, 0f, 200f * minOf(1f, pages / target.toFloat()), 12f, paint)
    return bmp
  }

  /** Çubuk ve (varsa) gün adları: bugün kalın ve vurgulu */
  fun fillBar(context: Context, v: RemoteViews, w: JSONObject, days: Boolean) {
    v.setImageViewBitmap(R.id.week_bar, barBitmap(w))
    v.setViewVisibility(R.id.week_bar, View.VISIBLE)
    if (!days) return
    v.setViewVisibility(R.id.week_days, View.VISIBLE)
    val today = today(w)
    val labels = w.optJSONArray("labels") ?: return
    for ((i, id) in DAYS.withIndex()) {
      val t = labels.optString(i)
      if (i == today) {
        v.setTextViewText(id, SpannableString(t).apply { setSpan(StyleSpan(Typeface.BOLD), 0, t.length, 0) })
        v.setTextColor(id, ContextCompat.getColor(context, R.color.okuma_primary))
      } else v.setTextViewText(id, t)
    }
  }

  class Button(val key: String, val choice: String, val amount: String?, val on: Boolean)

  /** Uygulamadaki butonlar: (Kefaret) Okudum, Alt sınır, Sil; hesap günü hedefe / alt sınıra kalan yazar */
  fun buttons(p: JSONObject, w: JSONObject): List<Button> {
    val u = unit(p)
    val idx = today(w)
    val last = idx == 6
    val f = { n: Int, sign: String -> if (n > 0) sign + DayCardRenderer.amount(n, u, short = true) else null }
    val kef = w.optBoolean("kefOn")
    val sel = if (kef || w.isNull("today") || w.optInt("todayIdx", -1) != idx) null else w.optString("today")
    return listOfNotNull(
      if (w.has("kef") && !w.isNull("kef")) Button("kefaret", "kefaret", f(w.optInt("kef"), ""), kef) else null,
      Button("read", "all", f(if (last) w.optInt("restAll") else w.optInt("daily"), "+"), sel == "all"),
      Button("min", "min", f(if (last) w.optInt("restMin") else w.optInt("dailyMin"), "+"), sel == "min"),
      Button("none", "erase", f(w.optInt("erase"), "-"), false),
    )
  }

  fun click(context: Context, id: String, choice: String): PendingIntent {
    val i = Intent(context, DayCardReceiver::class.java).apply {
      action = DayCardReceiver.ACTION
      putExtra("id", id)
      putExtra("choice", choice)
      putExtra("week", true)
      data = Uri.parse("okumatakip://weekcard/$id/$choice")
    }
    return PendingIntent.getBroadcast(context, ("week$id$choice").hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** Kapalı hâl: solda ad ve çubuk, sağda butonlar */
  fun small(context: Context, p: JSONObject, w: JSONObject): RemoteViews {
    val v = RemoteViews(context.packageName, R.layout.okuma_day_card_small)
    v.setTextViewText(R.id.title, p.optString("title"))
    v.setViewVisibility(R.id.bar_box, View.GONE)
    fillBar(context, v, w, days = false)
    v.setTextViewText(R.id.count, count(p))
    v.removeAllViews(R.id.books)
    v.addView(R.id.books, buttonRow(context, p, w, wide = false))
    return v
  }

  fun big(context: Context, p: JSONObject, w: JSONObject): RemoteViews {
    val v = RemoteViews(context.packageName, R.layout.okuma_week_card_big)
    v.setTextViewText(R.id.title, "${p.optString("title")} · ${w.optString("range")}")
    v.setTextViewText(R.id.count, count(p))
    fillBar(context, v, w, days = true)
    v.setTextViewText(R.id.subtitle, summary(p, w))
    val line = p.optString("kefaretLine").takeIf { it.isNotEmpty() && it != "null" }
    v.setViewVisibility(R.id.kefaret_line, if (line != null) View.VISIBLE else View.GONE)
    if (line != null) v.setTextViewText(R.id.kefaret_line, line)
    v.removeAllViews(R.id.week_books)
    val books = w.optJSONArray("books") ?: JSONArray()
    val last = today(w) == 6
    // Açık bildirimin yüksekliği sınırlı: en çok 4 eser, kalanlar toplamda
    for (i in 0 until minOf(4, books.length())) {
      val b = books.optJSONObject(i) ?: continue
      val u = if (b.optBoolean("bab")) "BAB" else unit(p)
      val row = RemoteViews(context.packageName, R.layout.okuma_week_book)
      row.setTextViewText(R.id.wb_title, b.optString("t"))
      row.setTextViewText(R.id.wb_daily, "günlük ${DayCardRenderer.amount(b.optInt("d"), u)}")
      row.setImageViewBitmap(R.id.wb_bar, progressBitmap(b.optInt("p"), b.optInt("g"), b.optInt("m"), last))
      row.setTextViewText(R.id.wb_amount, progress(b.optInt("p"), b.optInt("g"), u))
      v.addView(R.id.week_books, row)
    }
    v.removeAllViews(R.id.books)
    v.addView(R.id.books, buttonRow(context, p, w, wide = true))
    return v
  }

  private fun count(p: JSONObject): String {
    val s = DayCardRenderer.segments(p)
    return "${s.getValue("kef") + s.getValue("read") + s.getValue("min")}/${s.values.sum()}"
  }

  private class Ids(val cell: Int, val button: Int, val icon: Int, val label: Int, val notch: Int, val chip: Int, val chipOn: Int, val iconOff: Int, val iconOn: Int, val color: Int)
  private val IDS = mapOf(
    "kefaret" to Ids(R.id.c_kefaret, R.id.b_kefaret, R.id.i_kefaret, R.id.l_kefaret, R.id.n_kefaret, R.drawable.okuma_chip_kefaret, R.drawable.okuma_chip_kefaret_on, R.drawable.okuma_ic_kefaret, R.drawable.okuma_ic_kefaret_on, R.color.okuma_kefaret),
    "read" to Ids(R.id.c_read, R.id.b_read, R.id.i_read, R.id.l_read, R.id.n_read, R.drawable.okuma_chip_read, R.drawable.okuma_chip_read_on, R.drawable.okuma_ic_read, R.drawable.okuma_ic_read_on, R.color.okuma_read),
    "min" to Ids(R.id.c_min, R.id.b_min, R.id.i_min, R.id.l_min, R.id.n_min, R.drawable.okuma_chip_min, R.drawable.okuma_chip_min_on, R.drawable.okuma_ic_min, R.drawable.okuma_ic_min_on, R.color.okuma_min),
    // Sil: Okumadım'ın yerinde, miktarı alt çentikte
    "none" to Ids(R.id.c_none, R.id.b_none, R.id.i_none, R.id.l_none, R.id.f_none, R.drawable.okuma_chip_none, R.drawable.okuma_chip_none_on, R.drawable.okuma_ic_erase, R.drawable.okuma_ic_erase_on, R.color.okuma_none),
  )

  private fun buttonRow(context: Context, p: JSONObject, w: JSONObject, wide: Boolean): RemoteViews {
    val row = RemoteViews(context.packageName, if (wide) R.layout.okuma_book_row else R.layout.okuma_book_chips)
    if (wide) {
      row.setViewVisibility(R.id.book_title, View.GONE)
      row.setViewVisibility(R.id.book_info, View.GONE)
    }
    val list = buttons(p, w)
    for ((key, ids) in IDS) {
      val b = list.firstOrNull { it.key == key }
      row.setViewVisibility(ids.cell, if (b != null) View.VISIBLE else View.GONE)
      if (b == null) continue
      row.setInt(ids.button, "setBackgroundResource", if (b.on) ids.chipOn else ids.chip)
      val icon = if (b.on) ids.iconOn else ids.iconOff
      if (wide) {
        row.setImageViewResource(ids.icon, icon)
        row.setViewVisibility(ids.icon, if (list.size > 3) View.GONE else View.VISIBLE)
        row.setTextColor(ids.label, if (b.on) Color.WHITE else ContextCompat.getColor(context, ids.color))
        if (key == "none") row.setTextViewText(ids.label, "Sil")
      } else row.setImageViewResource(ids.button, icon)
      if (key == "none") row.setContentDescription(ids.button, "Son okumayı sil")
      row.setViewVisibility(ids.notch, if (b.amount != null) View.VISIBLE else View.GONE)
      if (b.amount != null) row.setTextViewText(ids.notch, b.amount)
      row.setOnClickPendingIntent(ids.button, click(context, p.getString("id"), b.choice))
    }
    if (list.any { it.key == "min" }) row.setViewVisibility(R.id.f_min, View.GONE)
    return row
  }

  /** Okuma günü değişince (gece yarısı) kart ve widget yeniden çizilir: vurgulu gün, kalan gün, seçili buton */
  fun arm(context: Context) {
    val now = System.currentTimeMillis()
    val next = DayCardRenderer.ids(context).mapNotNull { DayCardRenderer.load(context, it) }.mapNotNull { of(it) }.flatMap { ends(it).toList() }.filter { it > now }.minOrNull()
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pi = PendingIntent.getBroadcast(context, "week-turn".hashCode(), Intent(context, StickyReceiver::class.java).setAction(StickyGroup.ACTION_TURN), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    am.cancel(pi)
    if (next != null) runCatching { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next + 1000, pi) }
  }

  fun turn(context: Context) {
    for (id in DayCardRenderer.ids(context)) {
      val p = DayCardRenderer.load(context, id) ?: continue
      if (of(p) != null) runCatching { DayCardRenderer.render(context, p, silent = true) }
    }
  }
}
