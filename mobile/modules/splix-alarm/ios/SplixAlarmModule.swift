import ExpoModulesCore
import Foundation
import UIKit
#if canImport(AlarmKit)
import AlarmKit
import AppIntents
import CryptoKit
import SwiftUI
#endif

/**
 * Reminder alarms on iOS: the same JavaScript API as the Android module
 * (see ../index.js), backed by AlarmKit, so a reminder rings like a Clock
 * alarm with the app closed, the phone locked, on silent or in a Focus.
 *
 * AlarmKit exists from iOS 26. Below that `isSupported` is false and index.js
 * hands the reminder code no module, so reminders fall back to notifications.
 *
 * Incoming group calls (showIncomingCall and friends, the same API as on
 * Android) work on every iOS version: CallKit's call screen, woken by VoIP
 * pushes (CallCenter.swift, VoipPush.swift). index.js hands them to the app
 * as SplixCalls.
 */
public class SplixAlarmModule: Module {
  private var callListener: Int?

  private func notifyJsOfCall(_ type: String, _ call: IncomingCall, _ reason: String?) {
    sendEvent("onCallEvent", ["type": type, "reason": reason, "call": call.dictionary])
  }

  public func definition() -> ModuleDefinition {
    Name("SplixAlarm")

    Events("onAlarmEvent", "onCallEvent")

    OnCreate {
      self.callListener = CallCenter.shared.addListener { [weak self] type, call, reason in
        self?.notifyJsOfCall(type, call, reason)
      }
      VoipPush.shared.onToken = { [weak self] token in
        self?.sendEvent("onCallEvent", ["type": "voipToken", "token": token])
      }
    }

    OnDestroy {
      if let id = self.callListener { CallCenter.shared.removeListener(id) }
      self.callListener = nil
      VoipPush.shared.onToken = nil
    }

    Constant("isSupported") { SplixAlarmModule.isSupported }

    // { alarmKit, alarmKitCanAsk }: whether reminders may ring as alarms, and
    // whether iOS will still show its "Allow alarms?" popup.
    Function("getPermissions") { () -> [String: Any] in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        let state = AlarmManager.shared.authorizationState
        return ["alarmKit": state == .authorized, "alarmKitCanAsk": state == .notDetermined]
      }
      #endif
      return ["alarmKit": false, "alarmKitCanAsk": false]
    }

    // Shows iOS's "Allow alarms?" popup (once); resolves to whether it is allowed.
    AsyncFunction("requestAuthorization") { () async -> Bool in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        let state = try? await AlarmManager.shared.requestAuthorization()
        return state == .authorized
      }
      #endif
      return false
    }

    // Every kind lands on the app's own page in Settings: that is where iOS
    // keeps the Alarms and Notifications switches.
    Function("openSettings") { (_: String) in
      DispatchQueue.main.async {
        if let url = URL(string: UIApplication.openSettingsURLString) {
          UIApplication.shared.open(url)
        }
      }
    }

    AsyncFunction("sync") { (alarms: [[String: Any]]) async -> [String] in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { return await AlarmBridge.sync(alarms) }
      #endif
      return []
    }

    AsyncFunction("upsert") { (alarm: [String: Any]) async -> Bool in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { return await AlarmBridge.upsert(alarm) }
      #endif
      return false
    }

    AsyncFunction("remove") { (id: String) in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { AlarmBridge.remove(id) }
      #endif
    }

    // Signing out: nothing may ring for the next person, calls included.
    AsyncFunction("clear") {
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { AlarmBridge.clear() }
      #endif
      CallCenter.shared.signedOut()
    }

    Function("getScheduled") { () -> [[String: Any]] in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { return AlarmBridge.scheduled() }
      #endif
      return []
    }

    Function("getRinging") { () -> [String: Any]? in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { return AlarmBridge.ringing() }
      #endif
      return nil
    }

    AsyncFunction("stopRinging") {
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { AlarmBridge.stopRinging() }
      #endif
    }

    // iOS draws the ringing alarm itself (lock screen, Dynamic Island).
    AsyncFunction("showRinging") {}

    // "Open" on the ringing alarm (OpenDaizoReminderIntent) leaves the reminder
    // id behind; handed to the app once, with what was saved for that alarm.
    Function("takeOpen") { () -> [String: Any]? in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { return AlarmBridge.takeOpen() }
      #endif
      return nil
    }

    // MARK: Incoming group calls

    // Someone is signed in: their groups' calls may ring here (and VoIP pushes are asked for).
    Function("setSignedIn") {
      CallCenter.shared.signedIn()
    }

    // iOS only: signing out, for builds where clear() is not reached (below iOS 26).
    Function("setSignedOut") {
      CallCenter.shared.signedOut()
    }

    // A ring over the app's own connection. The same ring arriving by push as well rings once.
    AsyncFunction("showIncomingCall") { (call: [String: Any]) -> Bool in
      guard let parsed = IncomingCall.from(call) else { return false }
      CallCenter.shared.ringFromApp(parsed)
      return true
    }

    AsyncFunction("endIncomingCall") { (groupId: String, at: Double) in
      if ServerId.isValid(groupId) { CallCenter.shared.endFromApp(groupId: groupId, at: Int64(at)) }
    }

    Function("getIncomingCall") { () -> [String: Any]? in
      CallCenter.shared.ringingNow()?.dictionary
    }

    // iOS shows the call screen itself: there is nothing to bring forward.
    AsyncFunction("showRingingCall") { () -> Bool in
      false
    }

    // The call the person answered on the call screen, to join; once.
    Function("takeAnsweredCall") { () -> [String: Any]? in
      CallCenter.shared.takeAnswered()?.dictionary
    }

    // A tapped "Missed call" notice reaches the app as an ordinary notification.
    Function("takeCallOpen") { () -> [String: Any]? in
      nil
    }

    Function("setActiveCall") { (groupId: String?) in
      CallCenter.shared.setInCall(groupId)
    }

    // iOS only: this phone's VoIP push token, for the server; waits up to 10 s
    // for Apple to hand it out. Null when there is none (no network, or the
    // build has no push entitlement).
    AsyncFunction("getVoipToken") { (promise: Promise) in
      VoipPush.shared.waitForToken(timeout: 10) { token in promise.resolve(token) }
    }

    OnStartObserving("onAlarmEvent") {
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        AlarmBridge.observe { [weak self] event in
          self?.sendEvent("onAlarmEvent", event)
        }
      }
      #endif
    }

    OnStopObserving("onAlarmEvent") {
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) { AlarmBridge.stopObserving() }
      #endif
    }
  }

  static var isSupported: Bool {
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *) { return true }
    #endif
    return false
  }
}

#if canImport(AlarmKit)

@available(iOS 26.0, *)
struct DaizoAlarmMetadata: AlarmMetadata {}

/**
 * The "Open" button on a ringing Daizo alarm: stops it, notes which reminder
 * it was, and brings the app forward, where the branded reminder screen shows.
 */
@available(iOS 26.0, *)
struct OpenDaizoReminderIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Open reminder in Daizo"
  static var openAppWhenRun = true
  static var isDiscoverable = false

  @Parameter(title: "Reminder")
  var reminderId: String

  init() { reminderId = "" }
  init(reminderId: String) { self.reminderId = reminderId }

  func perform() async throws -> some IntentResult {
    UserDefaults.standard.set(reminderId, forKey: AlarmBridge.openKey)
    try? AlarmManager.shared.stop(id: AlarmBridge.uuid(for: reminderId))
    return .result()
  }
}

/**
 * The phone's alarms, keyed by reminder id. AlarmKit names alarms by UUID, so
 * each reminder id maps to a fixed UUID, and what the app passed for it is kept
 * in UserDefaults to answer getScheduled / getRinging and to skip rescheduling
 * an alarm that has not changed.
 */
@available(iOS 26.0, *)
enum AlarmBridge {
  private static let storeKey = "daizo.reminderAlarms"
  static let openKey = "daizo.reminderAlarms.open"
  private static let environmentKey = "daizo.reminderAlarms.environment"

  // The reminder whose "Open" was tapped, once, with what was saved for it.
  static func takeOpen() -> [String: Any]? {
    let defaults = UserDefaults.standard
    guard let id = defaults.string(forKey: openKey), !id.isEmpty else { return nil }
    defaults.removeObject(forKey: openKey)
    var entry = load()[id] ?? [:]
    entry["id"] = id
    return entry
  }
  private static let dayMs = 24.0 * 60 * 60 * 1000
  private static let weekMs = 7.0 * 24 * 60 * 60 * 1000
  private static var observer: Task<Void, Never>?

  // The alarms this app has set. Reading them can fail; treat that as none.
  private static func currentAlarms() -> [Alarm] {
    (try? AlarmManager.shared.alarms) ?? []
  }

  // MARK: Store

  private static func load() -> [String: [String: Any]] {
    UserDefaults.standard.dictionary(forKey: storeKey) as? [String: [String: Any]] ?? [:]
  }

  private static func save(_ store: [String: [String: Any]]) {
    UserDefaults.standard.set(store, forKey: storeKey)
  }

  // A stable UUID for a reminder id (name-based, MD5 / version 3).
  static func uuid(for id: String) -> UUID {
    var bytes = Array(Insecure.MD5.hash(data: Data("daizo-reminder:\(id)".utf8)))
    bytes[6] = (bytes[6] & 0x0F) | 0x30
    bytes[8] = (bytes[8] & 0x3F) | 0x80
    return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                       bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
  }

  private static func number(_ value: Any?) -> Double {
    (value as? NSNumber)?.doubleValue ?? 0
  }

  private static func string(_ value: Any?) -> String? {
    guard let text = value as? String, !text.isEmpty else { return nil }
    return text
  }

  // What is kept per alarm, and what decides whether it needs rescheduling.
  private static func record(_ alarm: [String: Any]) -> [String: Any] {
    var entry: [String: Any] = [
      "id": string(alarm["id"]) ?? "",
      "fireAt": number(alarm["fireAt"]),
      "title": string(alarm["title"]) ?? "Reminder",
      "body": string(alarm["body"]) ?? "",
      "repeatMs": number(alarm["repeatMs"]),
      "repeatUntil": number(alarm["repeatUntil"]),
      // Kept with the alarm, so a new tone in an update re-sets the old alarms.
      "sound": alarmSound,
      // Bumped when what the alarm shows changes (2: group name in the title),
      // so alarms set by an older build are set again.
      "format": 2,
    ]
    if let groupId = string(alarm["groupId"]) { entry["groupId"] = groupId }
    if let groupName = string(alarm["groupName"]) { entry["groupName"] = groupName }
    if let taskId = string(alarm["taskId"]) { entry["taskId"] = taskId }
    return entry
  }

  // The Daizo tone (ios/sounds). Part of the signature, so alarms set with an
  // older tone are set again with this one.
  static let alarmSound = "daizo_alarm_v2.caf"

  private static func signature(_ entry: [String: Any]) -> String {
    "\(entry["format"] ?? "")|\(entry["groupName"] ?? "")|\(entry["sound"] ?? "")|\(number(entry["fireAt"]))|\(number(entry["repeatMs"]))|\(number(entry["repeatUntil"]))|\(entry["title"] ?? "")"
  }

  // MARK: Scheduling

  /**
   * When AlarmKit should ring it, or nil when there is nothing left to ring.
   * A one-off rings at its date. A weekly one rings every week on that weekday
   * and time, except when its first turn is more than a week away: then only
   * the first turn is set, and the next sync (any app open or reminder push)
   * turns it into the weekly alarm. A daily one is the same on every weekday
   * (first turn more than a day away: only that turn). AlarmKit has no end
   * date, so a repeating alarm past its repeatUntil is dropped by the next
   * sync instead. A monthly one comes as a one-off: the app sends each turn.
   */
  private static func schedule(for entry: [String: Any], now: Date = Date()) -> Alarm.Schedule? {
    let fireAt = Date(timeIntervalSince1970: number(entry["fireAt"]) / 1000)
    let repeatMs = number(entry["repeatMs"])
    let repeatUntil = number(entry["repeatUntil"])

    if repeatMs <= 0 {
      return fireAt > now ? .fixed(fireAt) : nil
    }
    if repeatUntil > 0 && Date(timeIntervalSince1970: repeatUntil / 1000) < now { return nil }
    let daily = abs(repeatMs - dayMs) < 1
    if fireAt.timeIntervalSince(now) * 1000 > (daily ? dayMs : weekMs) { return .fixed(fireAt) }

    let calendar = Calendar.current
    let parts = calendar.dateComponents([.weekday, .hour, .minute], from: fireAt)
    let weekdays: [Locale.Weekday] = [.sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday]
    let weekday = weekdays[((parts.weekday ?? 1) - 1) % 7]
    let time = Alarm.Schedule.Relative.Time(hour: parts.hour ?? 0, minute: parts.minute ?? 0)
    return .relative(.init(time: time, repeats: .weekly(daily ? weekdays : [weekday])))
  }

  // What the ringing alarm says: which group it is from, then what it is for.
  //   "Reminder from Goa Trip: Leave for the airport"  /  "Your reminder: Buy milk"
  private static func headline(_ entry: [String: Any]) -> String {
    let title = string(entry["title"]) ?? "Reminder"
    if let group = string(entry["groupName"]) { return "Reminder from \(group): \(title)" }
    return "Your reminder: \(title)"
  }

  // Brand colours: the gradient's blue and green (#4A8CFF -> #00E5A0).
  static let brandBlue = Color(red: 0.29, green: 0.55, blue: 1.0)
  static let brandGreen = Color(red: 0.0, green: 0.90, blue: 0.63)

  private static func alert(title: String) -> AlarmPresentation.Alert {
    let text = LocalizedStringResource(stringLiteral: title)
    let open = AlarmButton(text: "Open", textColor: .white, systemImageName: "arrow.up.forward.app")
    if #available(iOS 26.1, *) {
      return AlarmPresentation.Alert(title: text, secondaryButton: open, secondaryButtonBehavior: .custom)
    }
    let stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle")
    return AlarmPresentation.Alert(title: text, stopButton: stop, secondaryButton: open, secondaryButtonBehavior: .custom)
  }

  // The tone also goes into Library/Sounds: iOS looks for named alert sounds
  // there as well as in the app bundle. Copied once per tone.
  private static func installSound() {
    let fm = FileManager.default
    guard let source = Bundle.main.url(forResource: alarmSound, withExtension: nil),
          let library = fm.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
    let folder = library.appendingPathComponent("Sounds", isDirectory: true)
    let target = folder.appendingPathComponent(alarmSound)
    if fm.fileExists(atPath: target.path) { return }
    try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
    try? fm.copyItem(at: source, to: target)
  }

  // Sets one alarm (replacing what was there). True when it is now waiting to ring.
  private static func arm(_ entry: [String: Any]) async -> Bool {
    guard let id = string(entry["id"]), let when = schedule(for: entry) else { return false }
    installSound()
    let alarmId = uuid(for: id)
    try? AlarmManager.shared.cancel(id: alarmId)

    let attributes = AlarmAttributes<DaizoAlarmMetadata>(
      presentation: AlarmPresentation(alert: alert(title: headline(entry))),
      metadata: DaizoAlarmMetadata(),
      tintColor: brandGreen
    )
    do {
      _ = try await AlarmManager.shared.schedule(
        id: alarmId,
        configuration: .alarm(
          schedule: when,
          attributes: attributes,
          secondaryIntent: OpenDaizoReminderIntent(reminderId: id),
          sound: .named(alarmSound)
        )
      )
      return true
    } catch {
      return false
    }
  }

  private static func isWaiting(_ id: String) -> Bool {
    let alarmId = uuid(for: id)
    return currentAlarms().contains { $0.id == alarmId }
  }

  /// Hold exactly these alarms; resolves to the reminder ids now waiting to ring.
  static func sync(_ alarms: [[String: Any]]) async -> [String] {
    guard AlarmManager.shared.authorizationState == .authorized else { return [] }

    let wanted = alarms.map(record).filter { string($0["id"]) != nil }
    let wantedIds = Set(wanted.compactMap { string($0["id"]) })
    var store = load()

    // Drop alarms for reminders that are gone, including any this app set
    // that the store lost track of.
    let keepUuids = Set(wantedIds.map(uuid(for:)))
    for alarm in currentAlarms() where !keepUuids.contains(alarm.id) {
      try? AlarmManager.shared.cancel(id: alarm.id)
    }
    store = store.filter { wantedIds.contains($0.key) }

    // iOS 26.2 bug (FB21273655): alarms set before the phone was updated
    // stay listed as scheduled but never ring. So after any iOS update (or a
    // new Daizo build), every alarm is set again from scratch, once.
    let environment = "\(UIDevice.current.systemVersion)|\(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "")"
    let rearmAll = UserDefaults.standard.string(forKey: environmentKey) != environment

    var waiting: [String] = []
    var allArmed = true
    for entry in wanted {
      guard let id = string(entry["id"]) else { continue }
      let unchanged = store[id].map(signature) == signature(entry)
      if unchanged && isWaiting(id) && !rearmAll {
        waiting.append(id)
        continue
      }
      if await arm(entry) {
        store[id] = entry
        waiting.append(id)
      } else {
        store.removeValue(forKey: id)
        allArmed = false
      }
    }
    save(store)
    if allArmed { UserDefaults.standard.set(environment, forKey: environmentKey) }
    return waiting
  }

  /// Sets or moves one alarm; true when it is now waiting to ring.
  static func upsert(_ alarm: [String: Any]) async -> Bool {
    guard AlarmManager.shared.authorizationState == .authorized else { return false }
    let entry = record(alarm)
    guard let id = string(entry["id"]) else { return false }
    var store = load()
    let armed = await arm(entry)
    if armed { store[id] = entry } else { store.removeValue(forKey: id) }
    save(store)
    return armed
  }

  static func remove(_ id: String) {
    try? AlarmManager.shared.cancel(id: uuid(for: id))
    var store = load()
    store.removeValue(forKey: id)
    save(store)
  }

  /// Signing out: nothing this app set may ring for the next person.
  static func clear() {
    for alarm in currentAlarms() {
      try? AlarmManager.shared.cancel(id: alarm.id)
    }
    save([:])
  }

  // MARK: Reading back

  private static func entry(for alarmId: UUID) -> [String: Any]? {
    load().first { uuid(for: $0.key) == alarmId }?.value
  }

  static func scheduled() -> [[String: Any]] {
    let store = load()
    return currentAlarms().compactMap { alarm in
      store.first { uuid(for: $0.key) == alarm.id }?.value
    }
  }

  static func ringing() -> [String: Any]? {
    guard let alarm = currentAlarms().first(where: { $0.state == .alerting }) else { return nil }
    return entry(for: alarm.id)
  }

  static func stopRinging() {
    for alarm in currentAlarms() where alarm.state == .alerting {
      try? AlarmManager.shared.stop(id: alarm.id)
    }
  }

  // MARK: Events

  /// 'fired' when an alarm starts ringing, 'stopped' when it stops.
  static func observe(_ send: @escaping ([String: Any]) -> Void) {
    observer?.cancel()
    observer = Task {
      var alerting = Set(currentAlarms().filter { $0.state == .alerting }.map(\.id))
      for await alarms in AlarmManager.shared.alarmUpdates {
        if Task.isCancelled { break }
        let now = Set(alarms.filter { $0.state == .alerting }.map(\.id))
        for id in now.subtracting(alerting) {
          send(["type": "fired", "alarm": entry(for: id) ?? [:]])
        }
        for id in alerting.subtracting(now) {
          send(["type": "stopped", "reason": "stopped", "alarm": entry(for: id) ?? [:]])
        }
        alerting = now
      }
    }
  }

  static func stopObserving() {
    observer?.cancel()
    observer = nil
  }
}

#endif
