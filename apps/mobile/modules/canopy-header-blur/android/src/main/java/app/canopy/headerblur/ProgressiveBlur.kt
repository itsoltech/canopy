package app.canopy.headerblur

import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import androidx.annotation.RequiresApi
import kotlin.math.ceil

@RequiresApi(31)
internal class ProgressiveBlur(private val density: Float) {
  private val content = RenderNode("Chat content")
  private val strip = RenderNode("Header sample").apply { setUseCompositingLayer(true, null) }
  private val layers = listOf(
    Layer(2f, 0.74f, 1f),
    Layer(6f, 0.47f, 0.74f),
    Layer(16f, 0.20f, 0.47f),
  )
  private var extent = 0

  fun draw(canvas: Canvas, width: Int, height: Int, blurHeight: Int, drawChildren: (Canvas) -> Unit) {
    val resized = content.setPosition(0, 0, width, height)
    val recording = content.beginRecording()
    try {
      drawChildren(recording)
    } finally {
      content.endRecording()
    }
    canvas.drawRenderNode(content)

    if (resized || blurHeight != extent || !strip.hasDisplayList()) {
      extent = blurHeight
      prepareStrip(width, height)
    }

    canvas.save()
    canvas.clipRect(0, 0, width, extent)
    canvas.scale(2f, 2f)
    for (layer in layers) canvas.drawRenderNode(layer.node)
    canvas.restore()
  }

  private fun prepareStrip(width: Int, height: Int) {
    // Capture extra rows below the fade so the convolution can see messages approaching its edge.
    val sampleWidth = (width + 1) / 2
    val sampleHeight = ceil(minOf(height.toFloat(), extent + 3f * layers.last().radiusDp * density) / 2f).toInt()
    strip.setPosition(0, 0, sampleWidth, sampleHeight)
    val recording = strip.beginRecording()
    recording.scale(0.5f, 0.5f)
    recording.drawRenderNode(content)
    strip.endRecording()

    for (layer in layers) {
      layer.node.setPosition(0, 0, sampleWidth, sampleHeight)
      layer.node.beginRecording().drawRenderNode(strip)
      layer.node.endRecording()
      val radius = layer.radiusDp * density / 2f
      val blur = RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
      val fade = LinearGradient(
        0f, layer.fadeStart * extent / 2f, 0f, layer.fadeEnd * extent / 2f,
        Color.BLACK, Color.TRANSPARENT, Shader.TileMode.CLAMP,
      )
      layer.node.setRenderEffect(RenderEffect.createBlendModeEffect(blur, RenderEffect.createShaderEffect(fade), BlendMode.DST_IN))
    }
  }

  fun release() {
    for (layer in layers) layer.node.discardDisplayList()
    strip.discardDisplayList()
    content.discardDisplayList()
  }

  private class Layer(val radiusDp: Float, val fadeStart: Float, val fadeEnd: Float) {
    val node = RenderNode("Header blur ${radiusDp}dp")
  }
}
