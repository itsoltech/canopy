package app.canopy.headerblur

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CanopyHeaderBlurModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CanopyHeaderBlur")

    View(ChatBlurTarget::class) {
      Name("ChatBlurTarget")
      Prop("blurHeight") { view: ChatBlurTarget, height: Float -> view.setBlurHeight(height) }
    }
  }
}
