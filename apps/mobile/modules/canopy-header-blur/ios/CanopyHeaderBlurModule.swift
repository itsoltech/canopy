import ExpoModulesCore
import UIKit

public class CanopyHeaderBlurModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CanopyHeaderBlur")

    View(CanopyHeaderBlurView.self) {
      Prop("fadeDistance") { (view: CanopyHeaderBlurView, distance: Double) in
        view.fadeDistance = CGFloat(distance)
      }
      Prop("dark") { (view: CanopyHeaderBlurView, dark: Bool) in
        view.overrideUserInterfaceStyle = dark ? .dark : .light
      }
    }
  }
}

public class CanopyHeaderBlurView: ExpoView {
  fileprivate var fadeDistance: CGFloat = 0 {
    didSet {
      titleBlur.mask = nil
      setNeedsLayout()
    }
  }
  private let titleBlur = HeaderMaterialView(intensity: 0.38)
  private let edgeBlur = HeaderMaterialView(intensity: 0.12)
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
      edgeBlur.removeFromSuperview()
      titleBlur.removeFromSuperview()
      addSubview(reducedTransparencySurface)
    } else {
      reducedTransparencySurface.removeFromSuperview()
      addSubview(edgeBlur)
      addSubview(titleBlur)
    }
    setNeedsLayout()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if reducedTransparencySurface.superview != nil {
      resizeHeaderSurface(reducedTransparencySurface, frame: bounds, stops: [0, 0.88, 1])
      return
    }

    // Only the weaker blur extends all the way to the clear edge below the controls.
    let distance = min(max(fadeDistance, 0), bounds.height)
    let (edge, header) = bounds.divided(atDistance: distance, from: .maxYEdge)
    resizeHeaderSurface(edgeBlur, frame: edge, stops: [0, NSNumber(value: 1.0 / 3), 0.5, 1], fadesIn: true)
    var title = bounds
    title.size.height = header.height + distance / 2
    let fadeStart = title.height > 0 ? header.height / title.height : 0
    resizeHeaderSurface(titleBlur, frame: title, stops: [0, NSNumber(value: Double(fadeStart)), 1])
  }
}

private final class HeaderMaterialView: UIVisualEffectView {
  private let intensity: CGFloat
  private var animator: UIViewPropertyAnimator?

  init(intensity: CGFloat) {
    self.intensity = intensity
    super.init(effect: nil)
  }

  required init?(coder: NSCoder) { return nil }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    animator?.stopAnimation(true)
    animator = nil
    effect = nil
    guard window != nil else { return }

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
private func resizeHeaderSurface(_ surface: UIView, frame: CGRect, stops: [NSNumber], fadesIn: Bool = false) {
  guard surface.frame != frame || surface.mask == nil else { return }
  surface.frame = frame
  // UIKit copies masks applied directly to effect views. Reassign after every bounds change.
  let mask = UIView(frame: surface.bounds)
  let gradient = CAGradientLayer()
  gradient.frame = mask.bounds
  let opaque = UIColor.black.cgColor
  let clear = UIColor.clear.cgColor
  gradient.colors = fadesIn ? [clear, opaque, opaque, clear] : [opaque, opaque, clear]
  gradient.locations = stops
  mask.layer.addSublayer(gradient)
  surface.mask = mask
}
