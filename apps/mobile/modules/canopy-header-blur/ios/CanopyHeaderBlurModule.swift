import ExpoModulesCore
import UIKit

public class CanopyHeaderBlurModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CanopyHeaderBlur")

    View(CanopyHeaderBlurView.self) {
      Prop("dark") { (view: CanopyHeaderBlurView, dark: Bool) in
        let style: UIUserInterfaceStyle = dark ? .dark : .light
        guard view.overrideUserInterfaceStyle != style else { return }
        view.overrideUserInterfaceStyle = style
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
  private var needsMaterialRestore = false
  private var restorePending = false
  private var resetGeneration: UInt64 = 0

  init(intensity: CGFloat, heightFraction: CGFloat) {
    self.intensity = intensity
    self.heightFraction = heightFraction
    super.init(effect: nil)
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(sceneWillDeactivate(_:)),
      name: UIScene.willDeactivateNotification, object: nil
    )
    center.addObserver(
      self, selector: #selector(sceneDidActivate(_:)),
      name: UIScene.didActivateNotification, object: nil
    )
    center.addObserver(
      self, selector: #selector(applicationWillResignActive),
      name: UIApplication.willResignActiveNotification, object: nil
    )
    center.addObserver(
      self, selector: #selector(applicationDidEnterBackground),
      name: UIApplication.didEnterBackgroundNotification, object: nil
    )
    center.addObserver(
      self, selector: #selector(applicationDidBecomeActive),
      name: UIApplication.didBecomeActiveNotification, object: nil
    )
  }

  required init?(coder: NSCoder) { return nil }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    resetGeneration &+= 1
    restorePending = false
    guard window != nil else {
      tearDownMaterial()
      needsMaterialRestore = false
      return
    }
    requestMaterialRestore()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    if let previousTraitCollection, previousTraitCollection.userInterfaceStyle != traitCollection.userInterfaceStyle {
      requestMaterialRestore()
    }
  }

  @objc private func sceneWillDeactivate(_ notification: NSNotification) {
    guard let scene = window?.windowScene, notification.object as? UIScene === scene else { return }
    needsMaterialRestore = true
  }

  @objc private func sceneDidActivate(_ notification: NSNotification) {
    guard let scene = window?.windowScene, notification.object as? UIScene === scene else { return }
    scheduleActivationRestore()
  }

  @objc private func applicationWillResignActive() {
    guard window != nil else { return }
    needsMaterialRestore = true
  }

  @objc private func applicationDidEnterBackground() {
    guard window != nil else { return }
    needsMaterialRestore = true
  }

  @objc private func applicationDidBecomeActive() {
    guard window != nil else { return }
    scheduleActivationRestore()
  }

  private var isForegroundActive: Bool {
    guard let window else { return false }
    if let scene = window.windowScene {
      return scene.activationState == .foregroundActive
    }
    return UIApplication.shared.applicationState == .active
  }

  private func tearDownMaterial() {
    if let animator, animator.state == .active {
      animator.stopAnimation(true)
    }
    animator = nil
    effect = nil
  }

  private func requestMaterialRestore() {
    needsMaterialRestore = true
    guard isForegroundActive else { return }
    beginMaterialRestore(retriesRemaining: 4)
  }

  private func scheduleActivationRestore() {
    if animator == nil {
      needsMaterialRestore = true
    }
    guard window != nil, needsMaterialRestore, !restorePending else { return }
    restorePending = true
    let generation = resetGeneration
    DispatchQueue.main.async { [weak self] in
      guard let self, generation == self.resetGeneration else { return }
      self.restorePending = false
      guard self.window != nil, self.needsMaterialRestore, self.isForegroundActive else { return }
      self.beginMaterialRestore(retriesRemaining: 4)
    }
  }

  private func beginMaterialRestore(retriesRemaining: Int) {
    resetGeneration &+= 1
    restorePending = false
    tearDownMaterial()
    guard window != nil else { return }

    let generation = resetGeneration
    // UIKit can attach or resume the header with animations disabled, which applies the full
    // material immediately. Start scrubbing after the current transaction has returned.
    DispatchQueue.main.async { [weak self] in
      self?.installMaterial(expectedGeneration: generation, retriesRemaining: retriesRemaining)
    }
  }

  private func installMaterial(expectedGeneration: UInt64, retriesRemaining: Int) {
    guard expectedGeneration == resetGeneration,
          window != nil,
          needsMaterialRestore,
          animator == nil,
          isForegroundActive
    else { return }

    guard UIView.areAnimationsEnabled else {
      if retriesRemaining > 0 {
        let generation = resetGeneration
        DispatchQueue.main.async { [weak self] in
          self?.installMaterial(expectedGeneration: generation, retriesRemaining: retriesRemaining - 1)
        }
      }
      return
    }

    needsMaterialRestore = false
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
  guard surface.frame != frame || surface.mask == nil else { return }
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
