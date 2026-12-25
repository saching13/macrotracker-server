package expo.modules.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.widget.RemoteViews
import java.util.Calendar

/** Today's calories and macros on the Home Screen. It only draws what the app wrote (Snapshot). */
class DayWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = draw(context, manager, ids)

  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
    draw(context, manager, intArrayOf(id))

  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      MIDNIGHT, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> drawAll(context)
      else -> super.onReceive(context, intent)
    }
  }

  override fun onDisabled(context: Context) {
    context.getSystemService(AlarmManager::class.java).cancel(midnight(context))
  }

  companion object {
    const val OPEN_DIARY = "expo.modules.widget.OPEN_DIARY"
    private const val MIDNIGHT = "expo.modules.widget.MIDNIGHT"

    fun drawAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context) ?: return
      draw(context, manager, manager.getAppWidgetIds(ComponentName(context, DayWidget::class.java)))
    }

    private fun draw(context: Context, manager: AppWidgetManager, ids: IntArray) {
      if (ids.isEmpty()) return
      val day = Snapshot.today(context)
      for (id in ids) {
        manager.updateAppWidget(id, inEachSize(manager.getAppWidgetOptions(id)) { views(context, day, it) })
      }
      nextAtMidnight(context)
    }

    /** One drawing for each size the Home Screen says the widget can have, such as upright and sideways. */
    private fun inEachSize(options: Bundle, draw: (SizeF) -> RemoteViews): RemoteViews {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        @Suppress("DEPRECATION")
        val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)
        // Android takes at most 16.
        if (!sizes.isNullOrEmpty()) return RemoteViews(sizes.distinct().take(16).associateWith(draw))
      }
      fun side(key: String) = options.getInt(key).let { if (it > 0) it.toFloat() else SMALLEST }
      val upright =
        SizeF(
          side(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
          side(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT),
        )
      val sideways =
        SizeF(
          side(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH),
          side(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT),
        )
      return RemoteViews(draw(sideways), draw(upright))
    }

    private fun views(context: Context, day: Day?, size: SizeF): RemoteViews =
      fill(context, day, size).apply {
        val open =
          context.packageManager.getLaunchIntentForPackage(context.packageName)?.setAction(OPEN_DIARY) ?: return@apply
        setOnClickPendingIntent(android.R.id.background, PendingIntent.getActivity(context, 0, open, FLAGS))
      }

    /** Comes soon after midnight, or when the phone next wakes: never late for whoever is looking. */
    private fun nextAtMidnight(context: Context) {
      val at =
        Calendar.getInstance().apply {
          add(Calendar.DAY_OF_MONTH, 1)
          set(Calendar.HOUR_OF_DAY, 0)
          set(Calendar.MINUTE, 0)
          set(Calendar.SECOND, 1)
          set(Calendar.MILLISECOND, 0)
        }
      context
        .getSystemService(AlarmManager::class.java)
        .setWindow(AlarmManager.RTC, at.timeInMillis, 10 * 60_000L, midnight(context))
    }

    private fun midnight(context: Context): PendingIntent =
      PendingIntent.getBroadcast(context, 0, Intent(context, DayWidget::class.java).setAction(MIDNIGHT), FLAGS)

    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    /** Of res/xml/widget_day.xml, for a Home Screen that doesn't say. */
    private const val SMALLEST = 110f
  }
}
