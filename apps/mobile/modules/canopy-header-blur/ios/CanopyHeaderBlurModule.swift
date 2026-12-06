import ExpoModulesCore
import UIKit

public class CanopyHeaderBlurModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CanopyHeaderBlur")

    View(CanopyHeaderBlurView.self) {
      Prop("dark") { (view: CanopyHeaderBlurView, dark: Bool) in
        view.overrideUserInterfaceStyle = dark ? .dark : .light
      }
    }
  }
}

public class CanopyHeaderBlurView: ExpoView {
  private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    addSubview(blur)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    guard blur.frame != bounds else { return }
    blur.frame = bounds

    // UIKit copies the mask into its effect layers. Supply a freshly sized mask on each resize.
    let mask = UIView(frame: blur.bounds)
    let gradient = CAGradientLayer()
    gradient.frame = mask.bounds
    gradient.colors = [1.0, 0.94, 0.55, 0.14, 0.0].map { UIColor(white: 1, alpha: $0).cgColor }
    gradient.locations = [0, 0.35, 0.63, 0.85, 1]
    mask.layer.addSublayer(gradient)
    blur.mask = mask
  }
}
