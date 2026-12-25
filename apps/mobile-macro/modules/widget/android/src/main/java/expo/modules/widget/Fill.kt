package expo.modules.widget

import android.content.Context
import android.graphics.Typeface
import android.text.TextPaint
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews

/*
 * The widget at one size. It can't scroll, and texts grow with the phone's
 * text size, so they're measured here: the calories always show, as large as
 * they fit, then whatever still has room, the most useful first. TalkBack
 * reads all of it at any size.
 */

private const val NUMBER = 34f
private const val TEXT = 13f
/** Texts may be this much smaller to fit, but no less. */
private const val SHRINK = 0.85f
/** The Home Screen may measure a little differently. */
private const val SPARE = 0.97f

private val COLUMN_TITLES = listOf(R.id.widget_column_title_1, R.id.widget_column_title_2, R.id.widget_column_title_3)
private val COLUMN_AMOUNTS = listOf(R.id.widget_column_amount_1, R.id.widget_column_amount_2, R.id.widget_column_amount_3)
private val ROW_TITLES = listOf(R.id.widget_row_title_1, R.id.widget_row_title_2, R.id.widget_row_title_3)
private val ROW_AMOUNTS = listOf(R.id.widget_row_amount_1, R.id.widget_row_amount_2, R.id.widget_row_amount_3)

/** `size` is in dp. */
internal fun fill(context: Context, day: Day?, size: SizeF): RemoteViews {
  val metrics = context.resources.displayMetrics
  fun sp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v, metrics)
  fun dimen(id: Int) = context.resources.getDimension(id)
  val padding = 2 * dimen(R.dimen.widget_padding)
  val width = (size.width * metrics.density - padding) * SPARE
  var room = (size.height * metrics.density - padding) * SPARE

  val views = RemoteViews(context.packageName, R.layout.widget_day)
  fun put(id: Int, text: String, px: Float) {
    views.setTextViewText(id, text)
    views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_PX, px)
    views.setViewVisibility(id, View.VISIBLE)
  }
  /** Whether there's still this much height; then it's taken. */
  fun take(height: Float): Boolean = (height <= room).also { if (it) room -= height }

  val number = day?.number ?: "—"
  val words = day?.words ?: context.getString(R.string.widget_none)
  val text = sp(TEXT)
  val wordsPx = text * fit(width / widthOf(words, text))
  val linePx = heightOf(text)
  /** As large as this fits, up to a number's full size. */
  fun large(line: String, height: Float) =
    sp(NUMBER).let { full ->
      full * minOf(1f, width / widthOf(line, full, bold = true), height / heightOf(full, bold = true)).coerceAtLeast(0.1f)
    }
  val numberPx = large(number, room - heightOf(wordsPx))
  if (numberPx >= wordsPx) {
    put(R.id.widget_number, number, numberPx)
    put(R.id.widget_words, words, wordsPx)
    room -= heightOf(numberPx, bold = true) + heightOf(wordsPx)
  } else {
    // Too low for two lines.
    val line = if (day == null) words else "$number $words"
    val onePx = large(line, room)
    put(R.id.widget_number, line, onePx)
    views.setViewVisibility(R.id.widget_words, View.GONE)
    room -= heightOf(onePx, bold = true)
  }
  views.setContentDescription(
    android.R.id.background,
    "${context.getString(R.string.widget_today)}: ${day?.spoken ?: words}",
  )
  if (day == null) return views

  val percent = day.percent
  if (percent != null && take(dimen(R.dimen.widget_bar_gap) + dimen(R.dimen.widget_bar_height))) {
    views.setProgressBar(R.id.widget_bar, 100, percent, false)
    views.setViewVisibility(R.id.widget_bar, View.VISIBLE)
  }

  // Beside each other where the widget is wide enough, else under each other.
  val above = dimen(R.dimen.widget_macros_gap)
  val gap = dimen(R.dimen.widget_column_gap)
  val inColumns = (width - 2 * gap) / 3 / day.macros.maxOf { (t, a) -> maxOf(widthOf(t, text), widthOf(a, text)) }
  val inRows = (width - gap) / day.macros.maxOf { (t, a) -> widthOf(t, text) + widthOf(a, text) }
  fun macros(group: Int, titles: List<Int>, amounts: List<Int>, scale: Float) {
    views.setViewVisibility(group, View.VISIBLE)
    day.macros.zip(titles.zip(amounts)).forEach { (macro, ids) ->
      put(ids.first, macro.first, text * fit(scale))
      put(ids.second, macro.second, text * fit(scale))
    }
  }
  if (inColumns >= SHRINK && take(above + 2 * linePx)) {
    macros(R.id.widget_columns, COLUMN_TITLES, COLUMN_AMOUNTS, inColumns)
  } else if (inRows >= SHRINK && take(above + 3 * linePx)) {
    macros(R.id.widget_rows, ROW_TITLES, ROW_AMOUNTS, inRows)
  }

  val detail = day.detail
  if (detail != null && width / widthOf(detail, text) >= SHRINK && take(linePx)) {
    put(R.id.widget_detail, detail, text * fit(width / widthOf(detail, text)))
  }
  if (take(linePx)) put(R.id.widget_title, context.getString(R.string.widget_today), text)
  return views
}

private fun fit(scale: Float) = minOf(1f, scale)

private fun paint(px: Float, bold: Boolean) =
  TextPaint().apply {
    textSize = px
    typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
  }

private fun widthOf(text: String, px: Float, bold: Boolean = false) = paint(px, bold).measureText(text)

/** A line's, without the extra room TextView would add (`includeFontPadding`). */
private fun heightOf(px: Float, bold: Boolean = false) = paint(px, bold).fontMetricsInt.run { (descent - ascent).toFloat() }
