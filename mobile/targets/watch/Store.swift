import Foundation
import WatchConnectivity

struct WatchGroup: Identifiable, Hashable {
  let id: String
  let name: String
  let emoji: String
  let members: Int
  static let justMe = WatchGroup(id: "", name: "Just me", emoji: "🙋", members: 1)
  var isJustMe: Bool { id.isEmpty }
}

struct Draft: Identifiable, Hashable {
  let id: String
  let kind: String
  let title: String
  let lines: [String]
  let minutes: Int?
}

struct DayTask: Identifiable, Hashable {
  let id: String
  let title: String
  let subtitle: String
  var done: Bool
}

struct Answer {
  var transcript: String
  var drafts: [Draft]
  var spoken: String?
  var question: String?
}

enum DaizoError: LocalizedError {
  case notReady, needCredits, tooLong, signedOut, server(String)
  var errorDescription: String? {
    switch self {
    case .notReady: return "Tell Daizo is almost ready. It works as soon as the server update is live."
    case .needCredits: return "You've used today's free commands. Add credits on your iPhone."
    case .tooLong: return "That was too long. Try a shorter sentence."
    case .signedOut: return "Open Daizo on your iPhone to sign in."
    case .server(let message): return message
    }
  }
}

/// Everything the watch knows: the session the phone handed over (token, API
/// address, groups), and the calls it makes to the Daizo server directly.
@MainActor
final class Store: NSObject, ObservableObject, WCSessionDelegate {
  static let shared = Store()

  @Published private(set) var token: String?
  @Published private(set) var apiBase: String?
  @Published private(set) var userName = ""
  @Published private(set) var groups: [WatchGroup] = []

  var signedIn: Bool { token != nil && apiBase != nil }
  private let defaults = UserDefaults.standard
  private let key = "daizo.watch.context"

  override init() {
    super.init()
    if let saved = defaults.dictionary(forKey: key) { apply(saved) }
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
  }

  private func apply(_ context: [String: Any]) {
    token = context["token"] as? String
    apiBase = context["apiBase"] as? String
    userName = context["userName"] as? String ?? ""
    let raw = context["groups"] as? [[String: Any]] ?? []
    groups = raw.compactMap { item in
      guard let id = item["id"] as? String else { return nil }
      return WatchGroup(
        id: id,
        name: item["name"] as? String ?? "Group",
        emoji: item["emoji"] as? String ?? "👥",
        members: item["members"] as? Int ?? 0
      )
    }
  }

  private func receive(_ context: [String: Any]) {
    if context["token"] == nil {
      defaults.removeObject(forKey: key)
    } else {
      defaults.set(context, forKey: key)
    }
    apply(context)
  }

  /// Asks the phone for the current session (when it's reachable).
  func askPhone() {
    let session = WCSession.default
    guard session.activationState == .activated, session.isReachable else { return }
    session.sendMessage(["want": "context"], replyHandler: { reply in
      Task { @MainActor in if !reply.isEmpty { self.receive(reply) } }
    }, errorHandler: nil)
  }

  // MARK: WCSessionDelegate

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    let context = session.receivedApplicationContext
    Task { @MainActor in
      if !context.isEmpty { self.receive(context) } else { self.askPhone() }
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
    Task { @MainActor in self.receive(context) }
  }

  // MARK: Server

  private func request(_ path: String, method: String = "GET", query: [URLQueryItem] = [], json: [String: Any]? = nil, body: Data? = nil, contentType: String? = nil) async throws -> [String: Any] {
    guard let token, let apiBase, var components = URLComponents(string: apiBase + path) else { throw DaizoError.signedOut }
    if !query.isEmpty { components.queryItems = query }
    guard let url = components.url else { throw DaizoError.signedOut }
    var request = URLRequest(url: url, timeoutInterval: 45)
    request.httpMethod = method
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    if let json {
      request.httpBody = try JSONSerialization.data(withJSONObject: json)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    } else if let body {
      request.httpBody = body
      request.setValue(contentType, forHTTPHeaderField: "Content-Type")
    }
    let (data, response) = try await URLSession.shared.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    switch status {
    case 200..<300: return object["data"] as? [String: Any] ?? [:]
    case 401: throw DaizoError.signedOut
    case 402: throw DaizoError.needCredits
    case 404: throw DaizoError.notReady
    case 413: throw DaizoError.tooLong
    default:
      if (object["code"] as? String) == "NEED_CREDITS" { throw DaizoError.needCredits }
      throw DaizoError.server(object["message"] as? String ?? "Something went wrong. Try again.")
    }
  }

  private var timeZone: String { TimeZone.current.identifier }

  func tell(audio: URL, group: WatchGroup) async throws -> Answer {
    let boundary = "daizo-\(UUID().uuidString)"
    var body = Data()
    func field(_ name: String, _ value: String) {
      body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
    }
    if !group.isJustMe { field("groupId", group.id) }
    field("tz", timeZone)
    field("source", "watch")
    body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"tell-daizo.m4a\"\r\nContent-Type: audio/m4a\r\n\r\n".data(using: .utf8)!)
    body.append(try Data(contentsOf: audio))
    body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
    let data = try await request("/assistant/voice", method: "POST", body: body, contentType: "multipart/form-data; boundary=\(boundary)")
    return Self.answer(from: data)
  }

  func commit(_ draft: Draft) async throws {
    _ = try await request("/assistant/commit", method: "POST", json: ["draftId": draft.id, "edits": [String: Any](), "source": "watch"])
  }

  func today() async throws -> [DayTask] {
    let data = try await request("/tasks/my-day", query: [URLQueryItem(name: "tz", value: timeZone)])
    let tasks = data["tasks"] as? [[String: Any]] ?? []
    return tasks.compactMap { task in
      guard let id = task["_id"] as? String else { return nil }
      let group = task["group"] as? [String: Any]
      var parts: [String] = [group?["name"] as? String ?? "Just me"]
      if let due = task["dueAt"] as? String, let date = Self.iso(due) {
        parts.append(date.formatted(date: .omitted, time: .shortened))
      }
      return DayTask(id: id, title: task["title"] as? String ?? "Task", subtitle: parts.joined(separator: " · "), done: (task["status"] as? String) == "done")
    }
  }

  func setDone(_ task: DayTask, _ done: Bool) async throws {
    _ = try await request("/tasks/\(task.id)", method: "PATCH", json: ["status": done ? "done" : "open"])
  }

  // MARK: Parsing

  static func iso(_ text: String) -> Date? {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }

  static func answer(from data: [String: Any]) -> Answer {
    let drafts = (data["drafts"] as? [[String: Any]] ?? []).compactMap { item -> Draft? in
      guard let id = item["draftId"] as? String, let kind = item["kind"] as? String,
            kind != "today", kind != "unknown" else { return nil }
      var lines: [String] = []
      if let people = item["for"] as? [[String: Any]], !people.isEmpty {
        lines.append("For " + people.compactMap { $0["name"] as? String }.joined(separator: ", "))
      }
      if let when = (item["remindAt"] as? String) ?? (item["dueAt"] as? String), let date = iso(when) {
        lines.append(date.formatted(.dateTime.weekday(.abbreviated).hour().minute()))
      }
      if item["alarm"] as? Bool == true { lines.append("Rings as an alarm") }
      if let items = item["items"] as? [[String: Any]], !items.isEmpty {
        lines.append(items.compactMap { $0["title"] as? String }.joined(separator: ", "))
      }
      if let amount = item["amount"] as? Double {
        lines.append("₹" + amount.formatted(.number.precision(.fractionLength(0...2)).locale(Locale(identifier: "en_IN"))))
      }
      let minutes = item["minutes"] as? Int
      if let minutes { lines.append("\(minutes) min timer") }
      let title = (item["title"] as? String) ?? (item["description"] as? String) ?? (item["summary"] as? String) ?? "Done"
      return Draft(id: id, kind: kind, title: title, lines: lines, minutes: minutes)
    }
    return Answer(
      transcript: data["transcript"] as? String ?? "",
      drafts: drafts,
      spoken: data["spoken"] as? String,
      question: data["question"] as? String
    )
  }
}
