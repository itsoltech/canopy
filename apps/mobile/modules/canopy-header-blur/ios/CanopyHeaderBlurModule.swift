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
  // The weaker band reaches the clear edge. Both bands overlap behind the status bar.
  private let bands = [
    HeaderBlurBand(intensity: 0.10, heightFraction: 1),
    HeaderBlurBand(intensity: 0.20, heightFraction: 0.72),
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
        resizeHeaderSurface(band, frame: frame, fadeStart: 0.55)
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
    resetMaterial()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    if let previousTraitCollection, previousTraitCollection.userInterfaceStyle != traitCollection.userInterfaceStyle {
      resetMaterial()
    }
  }

  private func resetMaterial() {
    animator?.stopAnimation(true)
    animator = nil
    effect = nil
    guard window != nil else { return }

    // UIKit can mount the header with animations disabled, which applies the full material
    // immediately. Start scrubbing after the mounting transaction has returned.
    DispatchQueue.main.async { [weak self] in
      self?.installMaterial()
    }
  }

  private func installMaterial() {
    guard window != nil, animator == nil else { return }

    let material = UIBlurEffect(style: .systemUltraThinMaterial)
    let animator = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak self] in
      self?.effect = material
    }
    animator.scrubsLinearly = true
    animator.pauseAnimation()
    animator.fractionComplete = intensity
    self.animator = animator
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
