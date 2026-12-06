package app.canopy.headerblur

import android.content.Context
import android.graphics.Canvas
import android.os.Build
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.roundToInt

/** Owns the scrollable content. The header controls and portal overlays are siblings above it. */
class ChatBlurTarget(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private var blurHeightPx = 0
  private var blur: ProgressiveBlur? = null

  fun setBlurHeight(dp: Float) {
    val pixels = (dp * resources.displayMetrics.density).roundToInt()
    if (pixels == blurHeightPx) return
    blurHeightPx = pixels
    invalidate()
  }

  override fun dispatchDraw(canvas: Canvas) {
    val extent = minOf(blurHeightPx, height)
    if (Build.VERSION.SDK_INT < 31 || !canvas.isHardwareAccelerated || extent <= 0 || width <= 0) {
      super.dispatchDraw(canvas)
      return
    }

    val renderer = blur ?: ProgressiveBlur(resources.displayMetrics.density).also { blur = it }
    renderer.draw(canvas, width, height, extent) { super.dispatchDraw(it) }
  }

  override fun onDetachedFromWindow() {
    if (Build.VERSION.SDK_INT >= 31) blur?.release()
    blur = null
    super.onDetachedFromWindow()
  }
}
