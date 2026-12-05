import AVFoundation
import CallKit
import CryptoKit
import Foundation
import UIKit
import UserNotifications

/**
 * Group calls that ring on an iPhone like a phone call: the iPhone's own call
 * screen (CallKit), also on the lock screen and with the app swiped away.
 *
 * The iPhone side of what CallCenter.kt, CallActivity.kt and CallReceiver.kt
 * do on Android, with the same rules: a call rings for 45 seconds and then
 * counts as missed; a call never rings over one already in progress (a quiet
 * notice instead); the same ring arriving twice (VoIP push and the app's own
 * connection) rings once; "the call is over" stops it and leaves a missed-call
 * notice; Decline stops it and leaves nothing.
 *
 * Where it comes from: a VoIP push (VoipPush.swift) wakes the app, even one
 * that was swiped away, and hands the server's data to handlePush. While the
 * app is open, JavaScript also passes on the ring from the socket
 * (ringFromApp). Apple's rule for VoIP pushes: each must report a call to
 * CallKit before the push handler returns, unless the app is in front or
 * already has a call of its own (ringing or answered). Otherwise iOS ends the
 * app and, after a few times, stops sending it VoIP pushes. So a push that
 * should not ring (already handled, signed out, busy) still shows a call when
 * the rule demands it, and ends it at once (settle).
 *
 * Answer: CallKit shows the call as answered, and the answer is kept for the
 * app (takeAnswered), which joins the group's Stream call through the same
 * JavaScript as on Android once it is in front: at once when Daizo was open,
 * otherwise when the person opens it (from the lock screen, the Daizo button on
 * the call screen, after unlocking). CallKit's call is ended as the app takes
 * the answer: from then on the call is the app's, as one started in the app is.
 * An answer the app does not take within two minutes is dropped, as on Android.
 *
 * Everything here runs on the main thread: PushKit's and CallKit's queues are
 * the main queue, and calls from JavaScript are moved there.
 */
final class CallCenter: NSObject, CXProviderDelegate {
  static let shared = CallCenter()

  // Events, for JavaScript (the same as Android's).
  static let ringingEvent = "ringing"
  static let stoppedEvent = "stopped"
  static let openEvent = "open"

  // Why the ringing stopped.
  static let reasonAnswered = "answered"
  static let reasonDeclined = "declined"
  static let reasonTimeout = "timeout"
  static let reasonEnded = "ended"
  static let reasonJoined = "joined"
  static let reasonSignedOut = "signedOut"
  // iOS did not show it: a Focus or Do Not Disturb, or the caller is blocked.
  static let reasonNotShown = "notShown"

  // An accepted call is joined by JavaScript once the app is in front. Long
  // enough to unlock the phone and open the app; short enough that the app
  // never joins a call because of a button pressed a while ago.
  static let answerValidMs: Int64 = 2 * 60_000

  private lazy var provider: CXProvider = {
    let provider = CXProvider(configuration: CallCenter.configuration())
    provider.setDelegate(self, queue: nil)
    return provider
  }()

  private let callObserver = CXCallObserver()

  // The call ringing now, and its CallKit call.
  private var current: IncomingCall?
  private var currentUUID: UUID?
  // Answered here, until the app takes it to join.
  private var answered: IncomingCall?
  private var answeredUUID: UUID?
  // Calls shown only because Apple's rule wanted one, ended straight away.
  private var placeholders = Set<UUID>()
  // The group whose call the person is in, as JavaScript last said.
  private var inCallGroupId: String?

  private var ringTimeout: DispatchWorkItem?
  private var answerTimeout: DispatchWorkItem?
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  // What is ringing, for any thread (JavaScript asks from its own), and who listens.
  private let lock = NSLock()
  private var ringingSnapshot: IncomingCall?
  private var listeners: [Int: (String, IncomingCall, String?) -> Void] = [:]
  private var nextListenerId = 0

  private static func configuration() -> CXProviderConfiguration {
    let configuration = CXProviderConfiguration()
    configuration.supportsVideo = true
    configuration.maximumCallGroups = 1
    configuration.maximumCallsPerCallGroup = 1
    configuration.supportedHandleTypes = [.generic]
    // A group call in the Phone app's Recents would lead nowhere.
    configuration.includesCallsInRecents = false
    return configuration
  }

  /// Ready for calls: made at launch, before PushKit hands over any push.
  func prepare() {
    runOnMain { _ = self.provider }
  }

  // MARK: Listeners (JavaScript)

  func addListener(_ listener: @escaping (String, IncomingCall, String?) -> Void) -> Int {
    lock.lock()
    defer { lock.unlock() }
    nextListenerId += 1
    listeners[nextListenerId] = listener
    return nextListenerId
  }

  func removeListener(_ id: Int) {
    lock.lock()
    listeners.removeValue(forKey: id)
    lock.unlock()
  }

  private func emit(_ type: String, _ call: IncomingCall, _ reason: String? = nil) {
    lock.lock()
    let all = Array(listeners.values)
    lock.unlock()
    for listener in all { listener(type, call, reason) }
  }

  private func publish(_ call: IncomingCall?) {
    lock.lock()
    ringingSnapshot = call
    lock.unlock()
  }

  /// The call ringing now, if any. Any thread.
  func ringingNow() -> IncomingCall? {
    lock.lock()
    defer { lock.unlock() }
    return ringingSnapshot
  }

  // MARK: A ring arrives

  /**
   * A VoIP push, on the main thread, from PushKit's handler. `completion` is
   * PushKit's: called once CallKit has taken the call, or at once when no call
   * has to be shown.
   */
  func handlePush(_ payload: [AnyHashable: Any], completion: @escaping () -> Void) {
    // Decided before anything changes: the rule is about the moment the push arrived.
    let mustShowCall = mustReportCall()
    switch CallSignal.from(payload) {
    case .ring(let call)?:
      onRing(call, mustShowCall: mustShowCall, completion: completion)
    case let .end(groupId, at)?:
      onEnd(groupId: groupId, at: at)
      settle(mustShowCall, nil, completion)
    case nil:
      // Not a call this version understands: still shown, as Apple requires.
      settle(mustShowCall, nil, completion)
    }
  }

  /// A ring over the app's own connection (the socket), while it is open. Any thread.
  func ringFromApp(_ call: IncomingCall) {
    runOnMain { self.onRing(call, mustShowCall: false, completion: nil) }
  }

  /// The call is over, over the app's own connection. Any thread.
  func endFromApp(groupId: String, at: Int64) {
    runOnMain { self.onEnd(groupId: groupId, at: at) }
  }

  /**
   * Apple's rule for a VoIP push: it must show a call, unless the app is in
   * front or already has a call of its own going (ringing or answered).
   */
  private func mustReportCall() -> Bool {
    if UIApplication.shared.applicationState == .active { return false }
    return currentUUID == nil && answeredUUID == nil
  }

  private func onRing(_ call: IncomingCall, mustShowCall: Bool, completion: (() -> Void)?) {
    let store = CallStore.shared
    let now = currentMillis()
    let seenAt = store.seenAt(call.groupId)
    let answer = CallRules.decide(
      call: call,
      now: now,
      seenAt: seenAt,
      endedAt: store.endedAt(call.groupId),
      signedOut: store.signedOut,
      inCallGroupId: inCallGroupId,
      ringing: current,
      phoneBusy: isPhoneBusy()
    )
    if !store.signedOut && call.at > seenAt { store.setSeen(call.groupId, call.at) }

    switch answer {
    case .ring:
      startRinging(call, completion: completion)
    case .missed:
      CallNotices.showMissed(call)
      settle(mustShowCall, call, completion)
    case .waiting:
      CallNotices.showWaiting(call)
      settle(mustShowCall, call, completion)
    case .ignore:
      // Signed out included: no group name from the last account on screen.
      settle(mustShowCall, nil, completion)
    }
  }

  /**
   * A push that rings nothing. When Apple's rule still wants a call shown,
   * one is reported and ended straight away; iOS shows it for a moment at most.
   */
  private func settle(_ mustShowCall: Bool, _ call: IncomingCall?, _ completion: (() -> Void)?) {
    guard mustShowCall else {
      completion?()
      return
    }
    let uuid = UUID()
    placeholders.insert(uuid)
    provider.reportNewIncomingCall(with: uuid, update: update(for: call)) { [weak self] _ in
      runOnMain {
        self?.provider.reportCall(with: uuid, endedAt: nil, reason: .remoteEnded)
        self?.placeholders.remove(uuid)
        completion?()
      }
    }
  }

  private func startRinging(_ call: IncomingCall, completion: (() -> Void)?) {
    let uuid = call.uuid
    current = call
    currentUUID = uuid
    publish(call)
    // What was missed from this group before is about to be answered, or missed again.
    CallNotices.cancelMissed(call.groupId)
    beginBackgroundTask()
    scheduleRingTimeout(for: call)

    provider.reportNewIncomingCall(with: uuid, update: update(for: call)) { [weak self] error in
      runOnMain {
        if let error = error { self?.notShown(call, error: error) }
        completion?()
      }
    }
    emit(CallCenter.ringingEvent, call)
  }

  /**
   * iOS did not show the call: a Focus or Do Not Disturb holds calls back, or
   * the caller is blocked. The person is told quietly instead, as when busy.
   */
  private func notShown(_ call: IncomingCall, error: Error) {
    guard current?.sameRing(as: call) == true else { return }
    // The same ring is already on screen: nothing more to do.
    if (error as? CXErrorCodeIncomingCallError)?.code == .callUUIDAlreadyExists { return }
    clearRinging()
    CallNotices.showWaiting(call)
    emit(CallCenter.stoppedEvent, call, CallCenter.reasonNotShown)
  }

  // MARK: The ringing ends

  private func onEnd(groupId: String, at: Int64) {
    let store = CallStore.shared
    // Remembered, for a ring still on its way: pushes can arrive out of order.
    if at > store.endedAt(groupId) { store.setEnded(groupId, at) }
    if CallRules.endsRing(current, groupId: groupId, at: at) { finish(CallCenter.reasonEnded) }
    // Answered here, but everyone left before the app was opened to join.
    if let call = answered, call.groupId == groupId, at >= call.at {
      store.clearAnswered()
      endAnswered(reason: .remoteEnded)
      CallNotices.showMissed(call)
    }
  }

  /**
   * Stops the ringing. With `expected`, only if that is still the call
   * ringing (a timer that outlived its ring does nothing).
   */
  @discardableResult
  private func finish(_ reason: String, expected: IncomingCall? = nil) -> IncomingCall? {
    guard let call = current, let uuid = currentUUID else { return nil }
    if let expected = expected, !expected.sameRing(as: call) { return nil }
    clearRinging()
    // Not when CallKit itself ended or answered it (Decline, Answer).
    if let ended = CallCenter.endedReason(for: reason) {
      provider.reportCall(with: uuid, endedAt: nil, reason: ended)
    }
    if reason == CallCenter.reasonTimeout || reason == CallCenter.reasonEnded {
      CallNotices.showMissed(call)
    }
    emit(CallCenter.stoppedEvent, call, reason)
    return call
  }

  private static func endedReason(for reason: String) -> CXCallEndedReason? {
    switch reason {
    case reasonTimeout: return .unanswered
    case reasonJoined: return .answeredElsewhere
    case reasonDeclined, reasonAnswered: return nil
    default: return .remoteEnded
    }
  }

  private func clearRinging() {
    current = nil
    currentUUID = nil
    publish(nil)
    ringTimeout?.cancel()
    ringTimeout = nil
    endBackgroundTask()
  }

  private func scheduleRingTimeout(for call: IncomingCall) {
    ringTimeout?.cancel()
    let work = DispatchWorkItem { [weak self] in
      _ = self?.finish(CallCenter.reasonTimeout, expected: call)
    }
    ringTimeout = work
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(CallRules.ringMs)), execute: work)
  }

  // Keeps the app running while it rings, as far as iOS allows, so the
  // 45-second timer can end it.
  private func beginBackgroundTask() {
    guard backgroundTask == .invalid else { return }
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Daizo call") { [weak self] in
      self?.endBackgroundTask()
    }
  }

  private func endBackgroundTask() {
    guard backgroundTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }

  // MARK: Answered

  /**
   * The call the person answered, for JavaScript to join; handed over once,
   * and only for a short while after Answer. Any thread. Taking it ends
   * CallKit's call: the app is in front and joins the group's call itself.
   */
  func takeAnswered() -> IncomingCall? {
    let call = CallStore.shared.takeAnswered(now: currentMillis(), validMs: CallCenter.answerValidMs)
    runOnMain { self.endAnswered(reason: .remoteEnded) }
    return call
  }

  private func scheduleAnswerTimeout(for call: IncomingCall) {
    answerTimeout?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self = self, self.answered?.sameRing(as: call) == true else { return }
      // Daizo was never opened to join it: not joined after all.
      CallStore.shared.clearAnswered()
      self.endAnswered(reason: .failed)
      CallNotices.showMissed(call)
    }
    answerTimeout = work
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(CallCenter.answerValidMs)), execute: work)
  }

  private func endAnswered(reason: CXCallEndedReason?) {
    guard let uuid = answeredUUID else { return }
    answered = nil
    answeredUUID = nil
    answerTimeout?.cancel()
    answerTimeout = nil
    if let reason = reason { provider.reportCall(with: uuid, endedAt: nil, reason: reason) }
  }

  // MARK: From JavaScript

  /**
   * Which group's call the person is in (nil for none). A call they joined
   * from inside the app stops ringing; one from another group is announced
   * quietly while this lasts. Any thread.
   */
  func setInCall(_ groupId: String?) {
    runOnMain {
      self.inCallGroupId = groupId
      guard let groupId = groupId else { return }
      CallNotices.cancelMissed(groupId)
      if self.current?.groupId == groupId { self.finish(CallCenter.reasonJoined) }
      if self.answered?.groupId == groupId {
        CallStore.shared.clearAnswered()
        self.endAnswered(reason: .answeredElsewhere)
      }
    }
  }

  /// Someone is signed in: their groups' calls may ring here. Any thread.
  func signedIn() {
    CallStore.shared.signedOut = false
    VoipPush.shared.start()
  }

  /// Signing out: nothing may ring, or stay on screen, for the next person. Any thread.
  func signedOut() {
    runOnMain {
      self.finish(CallCenter.reasonSignedOut)
      self.endAnswered(reason: .remoteEnded)
      self.inCallGroupId = nil
      CallStore.shared.clear()
      CallStore.shared.signedOut = true
      CallNotices.cancelEverything()
      // No more VoIP pushes to this phone until someone signs in again.
      VoipPush.shared.stop()
    }
  }

  // MARK: CXProviderDelegate

  func providerDidReset(_ provider: CXProvider) {
    // CallKit dropped every call: nothing rings or waits here any more.
    if let call = current {
      clearRinging()
      emit(CallCenter.stoppedEvent, call, CallCenter.reasonEnded)
    }
    answered = nil
    answeredUUID = nil
    answerTimeout?.cancel()
    answerTimeout = nil
    placeholders.removeAll()
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard action.callUUID == currentUUID, let call = finish(CallCenter.reasonAnswered) else {
      action.fail()
      return
    }
    answered = call
    answeredUUID = action.callUUID
    CallStore.shared.setAnswered(call, at: currentMillis())
    scheduleAnswerTimeout(for: call)
    action.fulfill()
    // Answered with Daizo in front: the app joins now. Otherwise it does when opened.
    if UIApplication.shared.applicationState == .active {
      emit(CallCenter.openEvent, call)
    }
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    if action.callUUID == currentUUID {
      // Decline: stops, and leaves no "missed" notice (as on Android).
      finish(CallCenter.reasonDeclined)
    } else if action.callUUID == answeredUUID {
      // Hung up after answering, before Daizo was opened: not joined after all.
      CallStore.shared.clearAnswered()
      endAnswered(reason: nil)
    }
    action.fulfill()
  }

  // Mute pressed on CallKit's screen before the app has joined: nothing to mute yet.
  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    action.fulfill()
  }

  // The audio is the app's own once it joins (Stream); nothing is played here.
  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {}

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {}

  // MARK: Helpers

  // On a phone call, or a call in another app: a second ringtone has no place there.
  private func isPhoneBusy() -> Bool {
    var ours = placeholders
    if let uuid = currentUUID { ours.insert(uuid) }
    if let uuid = answeredUUID { ours.insert(uuid) }
    return callObserver.calls.contains { !$0.hasEnded && !ours.contains($0.uuid) }
  }

  // What the call screen says: the group first, as on Android, then who called.
  private func update(for call: IncomingCall?) -> CXCallUpdate {
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: call?.groupName ?? "Daizo")
    update.localizedCallerName = call.map { "\($0.groupName) · \($0.callerName)" } ?? "Daizo"
    update.hasVideo = call?.video == true
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    return update
  }
}

// MARK: - A call

/**
 * A group call ringing on this phone (IncomingCall.kt on Android). `at` is
 * when the server sent the ring, in epoch milliseconds: with the group it names
 * the ring, so the same one arriving twice is recognised. `video` is nil when
 * the caller's app did not say what kind of call it started.
 */
struct IncomingCall {
  let groupId: String
  let groupName: String
  let callerName: String
  let callerId: String?
  let video: Bool?
  let at: Int64

  private static let noGroupName = "Group"
  private static let noCallerName = "Someone"

  /// The kind of call, as the person reads it.
  var kind: String {
    switch video {
    case .some(true): return "Group video call"
    case .some(false): return "Group voice call"
    case .none: return "Group call"
    }
  }

  func sameRing(as other: IncomingCall) -> Bool {
    groupId == other.groupId && at == other.at
  }

  /// CallKit's id for this ring: the same ring is always the same call.
  var uuid: UUID { CallIds.uuid(for: "\(groupId):\(at)") }

  /// For JavaScript, and for UserDefaults (which takes no NSNull: absent values are left out).
  var dictionary: [String: Any] {
    var values: [String: Any] = [
      "groupId": groupId,
      "groupName": groupName,
      "callerName": callerName,
      "at": Double(at),
    ]
    if let callerId = callerId { values["callerId"] = callerId }
    if let video = video { values["video"] = video }
    return values
  }

  /**
   * Nil unless it names a group and a time: without those there is nothing to
   * ring for. The group must be a server id (it is where the call leads); a
   * caller id that is not one is left out.
   */
  static func from(_ values: [AnyHashable: Any]) -> IncomingCall? {
    guard let groupId = values["groupId"] as? String, ServerId.isValid(groupId) else { return nil }
    let at = CallIds.millis(values["at"])
    guard at > 0 else { return nil }
    let callerId = values["callerId"] as? String
    return IncomingCall(
      groupId: groupId,
      groupName: text(values["groupName"]) ?? noGroupName,
      callerName: text(values["callerName"]) ?? noCallerName,
      callerId: ServerId.isValid(callerId) ? callerId : nil,
      video: values["video"] as? Bool,
      at: at
    )
  }

  /// From JavaScript or UserDefaults.
  static func from(_ values: [String: Any]) -> IncomingCall? {
    from(Dictionary(uniqueKeysWithValues: values.map { (AnyHashable($0.key), $0.value) }))
  }

  private static func text(_ value: Any?) -> String? {
    guard let text = value as? String, !text.isEmpty else { return nil }
    return text
  }
}

/// What the server tells a phone about a call (backend callRing.service).
enum CallSignal {
  case ring(IncomingCall)
  // The call is over: whoever is still ringing for it stops.
  case end(groupId: String, at: Int64)

  /// Nil for a push that is not about a call, or one this version does not understand.
  static func from(_ payload: [AnyHashable: Any]) -> CallSignal? {
    guard payload["type"] as? String == "call" else { return nil }
    switch payload["action"] as? String {
    case "ring":
      return IncomingCall.from(payload).map { CallSignal.ring($0) }
    case "end":
      guard let groupId = payload["groupId"] as? String, ServerId.isValid(groupId) else { return nil }
      let at = CallIds.millis(payload["at"])
      return at > 0 ? CallSignal.end(groupId: groupId, at: at) : nil
    default:
      return nil
    }
  }
}

/// What to do with a ring that has just arrived.
enum RingAnswer {
  case ring, missed, waiting, ignore
}

/// The decisions about a ring: the same as CallRules in IncomingCall.kt.
enum CallRules {
  // How long a call rings before it counts as missed (RING_SECONDS on the server).
  static let ringMs: Int64 = 45_000

  // A ring older than this when it arrives is for a call long over. Far longer
  // than ringMs on purpose: the two times come from different clocks.
  static let staleMs: Int64 = 5 * 60_000

  static func decide(
    call: IncomingCall,
    now: Int64,
    seenAt: Int64,
    endedAt: Int64,
    signedOut: Bool,
    inCallGroupId: String?,
    ringing: IncomingCall?,
    phoneBusy: Bool
  ) -> RingAnswer {
    if signedOut { return .ignore }
    // The same ring by its other route, or an older one arriving late.
    if call.at <= seenAt { return .ignore }
    // Already in this call, or already ringing for it.
    if inCallGroupId == call.groupId { return .ignore }
    if ringing?.groupId == call.groupId { return .ignore }
    // Its "over" got here first, or it is simply old.
    if call.at <= endedAt { return .missed }
    if now - call.at > staleMs { return .missed }
    // Busy with another call: told about this one without ringing over it.
    if inCallGroupId != nil || ringing != nil || phoneBusy { return .waiting }
    return .ring
  }

  /// "The call is over" stops a ring for the same group that is not newer than it.
  static func endsRing(_ ringing: IncomingCall?, groupId: String, at: Int64) -> Bool {
    guard let ringing = ringing else { return false }
    return ringing.groupId == groupId && at >= ringing.at
  }
}

// MARK: - Remembered beyond the process

/**
 * What has to outlive the process (CallStore.kt on Android):
 *
 *  seen.<groupId>   the newest ring handled for that group (when the server sent it)
 *  ended.<groupId>  the newest "the call is over" heard for that group
 *  answered         the call that was accepted, until JavaScript collects it
 *  signedOut        nobody is signed in, so nothing may ring
 */
final class CallStore {
  static let shared = CallStore()

  private let defaults = UserDefaults.standard
  private let prefix = "daizo.calls."

  var signedOut: Bool {
    get { defaults.bool(forKey: prefix + "signedOut") }
    set { defaults.set(newValue, forKey: prefix + "signedOut") }
  }

  func seenAt(_ groupId: String) -> Int64 {
    Int64(defaults.double(forKey: prefix + "seen." + groupId))
  }

  func setSeen(_ groupId: String, _ at: Int64) {
    defaults.set(Double(at), forKey: prefix + "seen." + groupId)
  }

  func endedAt(_ groupId: String) -> Int64 {
    Int64(defaults.double(forKey: prefix + "ended." + groupId))
  }

  func setEnded(_ groupId: String, _ at: Int64) {
    defaults.set(Double(at), forKey: prefix + "ended." + groupId)
  }

  func setAnswered(_ call: IncomingCall, at: Int64) {
    defaults.set(call.dictionary, forKey: prefix + "answered")
    defaults.set(Double(at), forKey: prefix + "answeredAt")
  }

  /// Handed over once; an answer older than `validMs` is dropped instead.
  func takeAnswered(now: Int64, validMs: Int64) -> IncomingCall? {
    guard let stored = defaults.dictionary(forKey: prefix + "answered") else { return nil }
    let answeredAt = Int64(defaults.double(forKey: prefix + "answeredAt"))
    clearAnswered()
    guard let call = IncomingCall.from(stored), now - answeredAt >= 0, now - answeredAt <= validMs else { return nil }
    return call
  }

  func clearAnswered() {
    defaults.removeObject(forKey: prefix + "answered")
    defaults.removeObject(forKey: prefix + "answeredAt")
  }

  /// Everything but `signedOut` (and the VoIP token, kept by VoipPush).
  func clear() {
    for key in defaults.dictionaryRepresentation().keys
    where key.hasPrefix(prefix + "seen.") || key.hasPrefix(prefix + "ended.") {
      defaults.removeObject(forKey: key)
    }
    clearAnswered()
  }
}

// MARK: - Notices

/**
 * "Missed group call" and "… started a group call" (while busy), as ordinary
 * notifications. A tap opens the group: the app reads them like any other
 * notification (src/utils/notificationRoute.js, type "call").
 */
enum CallNotices {
  private static let prefix = "daizo.call."

  static func showMissed(_ call: IncomingCall) {
    post(
      prefix + "missed." + call.groupId,
      title: "Missed \(call.kind.lowercased())",
      body: "\(call.groupName) · \(call.callerName) called",
      call: call
    )
  }

  static func showWaiting(_ call: IncomingCall) {
    post(
      prefix + "waiting." + call.groupId,
      title: call.groupName,
      body: "\(call.callerName) started a \(call.kind.lowercased())",
      call: call
    )
  }

  static func cancelMissed(_ groupId: String) {
    let ids = [prefix + "missed." + groupId, prefix + "waiting." + groupId]
    let center = UNUserNotificationCenter.current()
    center.removeDeliveredNotifications(withIdentifiers: ids)
    center.removePendingNotificationRequests(withIdentifiers: ids)
  }

  static func cancelEverything() {
    let center = UNUserNotificationCenter.current()
    let prefix = CallNotices.prefix
    center.getDeliveredNotifications { delivered in
      let ours = delivered.map { $0.request.identifier }.filter { $0.hasPrefix(prefix) }
      center.removeDeliveredNotifications(withIdentifiers: ours)
    }
  }

  private static func post(_ id: String, title: String, body: String, call: IncomingCall) {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = .default
    content.threadIdentifier = "daizo.calls"
    content.userInfo = ["type": "call", "groupId": call.groupId]
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
  }
}

// MARK: - Helpers

/// The ids the server hands out (MongoDB ObjectIds): 24 lowercase hex characters (ServerId.kt).
enum ServerId {
  static func isValid(_ value: String?) -> Bool {
    guard let value = value else { return false }
    return value.range(of: "^[a-f0-9]{24}$", options: .regularExpression) != nil
  }
}

enum CallIds {
  /// A stable UUID for a name (MD5, version 3), as AlarmBridge does for reminders.
  static func uuid(for name: String) -> UUID {
    var bytes = Array(Insecure.MD5.hash(data: Data("daizo-call:\(name)".utf8)))
    bytes[6] = (bytes[6] & 0x0F) | 0x30
    bytes[8] = (bytes[8] & 0x3F) | 0x80
    return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                       bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
  }

  /// Epoch milliseconds from a push (a JSON number) or from JavaScript (a double).
  static func millis(_ value: Any?) -> Int64 {
    if let number = value as? NSNumber { return number.int64Value }
    if let text = value as? String, let number = Int64(text) { return number }
    return 0
  }
}

func currentMillis() -> Int64 {
  Int64(Date().timeIntervalSince1970 * 1000)
}

/// Runs on the main thread: now if already there, otherwise as soon as it is free.
func runOnMain(_ work: @escaping () -> Void) {
  if Thread.isMainThread {
    work()
  } else {
    DispatchQueue.main.async(execute: work)
  }
}
