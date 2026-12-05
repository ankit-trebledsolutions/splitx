import ExpoModulesCore
import Foundation
import PushKit
import UIKit

/**
 * The VoIP push channel: how a ring reaches an iPhone whose app is in the
 * background or was swiped away. The server sends these straight to Apple
 * (backend/src/services/voipPush.service.js) to the token kept here, which
 * JavaScript registers with the server after sign-in.
 *
 * PushKit must be set up while the app launches (SplixCallAppDelegate below):
 * a VoIP push that wakes the app is handed over only to a registry that exists
 * by then. Every push goes to CallCenter, which shows it as a call, as Apple
 * requires.
 */
final class VoipPush: NSObject, PKPushRegistryDelegate {
  static let shared = VoipPush()

  private static let tokenKey = "daizo.calls.voipToken"

  private var registry: PKPushRegistry?
  private var waiting: [(String?) -> Void] = []

  // Told when Apple hands out a new token, so JavaScript can register it again.
  var onToken: ((String) -> Void)?

  /// The token Apple gave this phone for VoIP pushes, if it has one yet. Any thread.
  var token: String? {
    UserDefaults.standard.string(forKey: VoipPush.tokenKey)
  }

  /// Asks Apple for VoIP pushes (again). Any thread.
  func start() {
    runOnMain {
      CallCenter.shared.prepare()
      guard self.registry == nil else { return }
      let registry = PKPushRegistry(queue: .main)
      registry.delegate = self
      registry.desiredPushTypes = [.voIP]
      self.registry = registry
    }
  }

  /// No more VoIP pushes to this phone (signed out). Any thread.
  func stop() {
    runOnMain {
      self.registry?.desiredPushTypes = []
      self.registry?.delegate = nil
      self.registry = nil
      UserDefaults.standard.removeObject(forKey: VoipPush.tokenKey)
      self.deliver(nil)
    }
  }

  /**
   * The token, waiting up to `timeout` seconds for Apple to hand it out the
   * first time; nil when it does not come (no network, or the app has no push
   * entitlement). Any thread; `done` runs on the main thread.
   */
  func waitForToken(timeout: TimeInterval, _ done: @escaping (String?) -> Void) {
    runOnMain {
      if let token = self.token {
        done(token)
        return
      }
      if self.registry == nil { self.start() }
      var answered = false
      let answer: (String?) -> Void = { token in
        guard !answered else { return }
        answered = true
        done(token)
      }
      self.waiting.append(answer)
      DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { answer(self.token) }
    }
  }

  private func deliver(_ token: String?) {
    let all = waiting
    waiting.removeAll()
    for answer in all { answer(token) }
  }

  // MARK: PKPushRegistryDelegate

  func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
    guard type == .voIP else { return }
    let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
    let changed = token != self.token
    UserDefaults.standard.set(token, forKey: VoipPush.tokenKey)
    deliver(token)
    if changed { onToken?(token) }
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    guard type == .voIP else { return }
    // The server hears from Apple that the old token is gone, and drops it.
    UserDefaults.standard.removeObject(forKey: VoipPush.tokenKey)
  }

  func pushRegistry(
    _ registry: PKPushRegistry,
    didReceiveIncomingPushWith payload: PKPushPayload,
    for type: PKPushType,
    completion: @escaping () -> Void
  ) {
    guard type == .voIP else {
      completion()
      return
    }
    CallCenter.shared.handlePush(payload.dictionaryPayload, completion: completion)
  }
}

/**
 * Sets up calls while the app launches, before any VoIP push is handed over:
 * also when a push is what launched it, in the background, where the app's
 * JavaScript does not start. Listed in expo-module.config.json.
 */
public class SplixCallAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Signed out: no calls, and no VoIP pushes asked for, until someone signs in.
    if !CallStore.shared.signedOut { VoipPush.shared.start() }
    return true
  }
}
