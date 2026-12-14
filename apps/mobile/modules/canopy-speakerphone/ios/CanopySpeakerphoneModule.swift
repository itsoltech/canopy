import AVFoundation
import ExpoModulesCore
import WebRTC

public final class CanopySpeakerphoneModule: Module {
  private let queue = DispatchQueue(label: "app.canopy.speakerphone")
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("CanopySpeakerphone")
    Events("onSpeakerLost")

    AsyncFunction("setEnabled") { (enabled: Bool) in
      try self.setEnabled(enabled)
    }.runOnQueue(queue)

    OnDestroy {
      self.queue.async {
        try? self.setEnabled(false)
        self.stopObservingRoute()
      }
    }
  }

  // WebRTC owns the category, mode and activation. Only request a temporary route.
  private func setEnabled(_ enabled: Bool) throws {
    guard enabled != (observer != nil) else { return }
    let audio = RTCAudioSession.sharedInstance()
    audio.lockForConfiguration()
    defer { audio.unlockForConfiguration() }
    try audio.overrideOutputAudioPort(enabled ? .speaker : .none)
    if enabled {
      observer = NotificationCenter.default.addObserver(
        forName: AVAudioSession.routeChangeNotification, object: audio.session, queue: nil
      ) { [weak self] _ in
        self?.queue.async { [weak self] in self?.checkRoute() }
      }
    } else {
      stopObservingRoute()
    }
  }

  // iOS drops the override on a route change. Respect a newly connected headset.
  private func checkRoute() {
    guard observer != nil,
          !AVAudioSession.sharedInstance().currentRoute.outputs.contains(where: { $0.portType == .builtInSpeaker })
    else { return }
    stopObservingRoute()
    sendEvent("onSpeakerLost")
  }

  private func stopObservingRoute() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
  }
}
