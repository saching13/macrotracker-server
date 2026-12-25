package expo.modules.widget

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WidgetModule : Module() {
  @Volatile private var tapped = false

  override fun definition() = ModuleDefinition {
    Name("DayWidget")
    Events("onTap")

    // One at a time and in order, so nothing written before signing out lands after it.
    AsyncFunction("show") { snapshot: String? ->
      val context = requireNotNull(appContext.reactContext)
      Snapshot.save(context, snapshot)
      DayWidget.drawAll(context)
    }

    Function("takeTap") {
      // The tap that started the app is in the intent its activity began with.
      val activity = appContext.currentActivity
      val started = activity != null && isTap(activity.intent)
      if (started) activity!!.intent = Intent(Intent.ACTION_MAIN)
      (tapped || started).also { tapped = false }
    }

    OnNewIntent { intent ->
      if (isTap(intent)) {
        tapped = true
        sendEvent("onTap")
      }
    }

    // Opened again after it was closed, with the JavaScript still running.
    OnActivityEntersForeground {
      if (isTap(appContext.currentActivity?.intent)) sendEvent("onTap")
    }
  }

  /** From the list of recent apps, Android repeats the intent an app was once started with. */
  private fun isTap(intent: Intent?) =
    intent?.action == DayWidget.OPEN_DIARY && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
}
