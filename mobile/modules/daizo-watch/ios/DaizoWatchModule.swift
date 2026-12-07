import ExpoModulesCore
import WatchConnectivity

/// The iPhone side of the Daizo watch app. The watch has no sign-in screen of
/// its own: the phone hands it the session token, the API address and the
/// list of groups through WatchConnectivity's application context, which the
/// system delivers even when the watch app isn't running.
public class DaizoWatchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DaizoWatch")

    OnCreate {
      WatchBridge.shared.activate()
    }

    /// Whether a watch is paired and has the Daizo app installed.
    Function("isWatchAppInstalled") { () -> Bool in
      guard WCSession.isSupported() else { return false }
      let session = WCSession.default
      return session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
    }

    /// context: { token, apiBase, userName, groups: [{ id, name, emoji, next }] }.
    /// Pass {} after sign out: the watch then forgets everything.
    Function("sendContext") { (context: [String: Any]) in
      WatchBridge.shared.send(context)
    }
  }
}

final class WatchBridge: NSObject, WCSessionDelegate {
  static let shared = WatchBridge()
  private var pending: [String: Any]?

  func activate() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    if session.delegate == nil { session.delegate = self }
    if session.activationState != .activated { session.activate() }
  }

  func send(_ context: [String: Any]) {
    guard WCSession.isSupported() else { return }
    activate()
    var payload = context
    // The application context is only delivered when it changes; a stamp
    // makes sure a re-send after the watch app was reinstalled goes through.
    payload["sentAt"] = Date().timeIntervalSince1970
    let session = WCSession.default
    guard session.activationState == .activated else {
      pending = payload
      return
    }
    guard session.isPaired, session.isWatchAppInstalled else { return }
    try? session.updateApplicationContext(payload)
  }

  func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    if state == .activated, let payload = pending {
      pending = nil
      if session.isPaired && session.isWatchAppInstalled {
        try? session.updateApplicationContext(payload)
      }
    }
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  func sessionDidDeactivate(_ session: WCSession) {
    // Switching to another watch: activate again for the new one.
    session.activate()
  }

  /// The watch asks for a fresh copy (first launch, or it lost its context).
  func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    replyHandler(session.applicationContext)
  }
}
