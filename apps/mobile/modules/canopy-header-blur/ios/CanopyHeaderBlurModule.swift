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
  // The weakest band reaches the clear edge. The stronger bands overlap it towards the top.
  private let bands = [
    HeaderBlurBand(intensity: 0.16, heightFraction: 1),
    HeaderBlurBand(intensity: 0.45, heightFraction: 0.78),
    HeaderBlurBand(intensity: 1, heightFraction: 0.56),
  ]
  private let reducedTransparencySurface = UIView()

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    reducedTransparencySurface.backgroundColor = .systemBackground
    NotificationCenter.default.addObserver(
      self, selector: #selector(updateTransparency),
      name: UIAccessibility.reduceTransparencyStatusDidChangeNotification, object: nil
    )
    updateTransparency()
  }

  @objc private func updateTransparency() {
    if UIAccessibility.isReduceTransparencyEnabled {
      for band in bands { band.removeFromSuperview() }
      addSubview(reducedTransparencySurface)
    } else {
      reducedTransparencySurface.removeFromSuperview()
      for band in bands { addSubview(band) }
    }
    setNeedsLayout()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if reducedTransparencySurface.superview != nil {
      resizeHeaderSurface(reducedTransparencySurface, frame: bounds, fadeStart: 0.88)
    } else {
      for band in bands {
        var frame = bounds
        frame.size.height *= band.heightFraction
        resizeHeaderSurface(band, frame: frame, fadeStart: 0.64)
      }
    }
  }
}

private final class HeaderBlurBand: UIVisualEffectView {
  let heightFraction: CGFloat
  private let intensity: CGFloat
  private var animator: UIViewPropertyAnimator?

  init(intensity: CGFloat, heightFraction: CGFloat) {
    self.intensity = intensity
    self.heightFraction = heightFraction
    super.init(effect: nil)
  }

  required init?(coder: NSCoder) { return nil }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    animator?.stopAnimation(true)
    animator = nil
    effect = nil
    guard window != nil else { return }

    let material = UIBlurEffect(style: .systemMaterial)
    if intensity == 1 {
      effect = material
    } else {
      // Scrub the blur itself to a fixed strength, leaving the view at full opacity.
      let animator = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak self] in
        self?.effect = material
      }
      animator.fractionComplete = intensity
      self.animator = animator
    }
  }
}

@MainActor
private func resizeHeaderSurface(_ surface: UIView, frame: CGRect, fadeStart: NSNumber) {
  guard surface.frame != frame else { return }
  surface.frame = frame
  // UIKit copies masks applied directly to effect views. Reassign after every bounds change.
  let mask = UIView(frame: surface.bounds)
  let gradient = CAGradientLayer()
  gradient.frame = mask.bounds
  gradient.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
  gradient.locations = [0, fadeStart, 1]
  mask.layer.addSublayer(gradient)
  surface.mask = mask
}
