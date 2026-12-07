import SwiftUI
import WatchKit

/// Screens 2 to 5: listening, understanding, confirm, saved.
struct TellView: View {
  let group: WatchGroup
  @EnvironmentObject var store: Store
  @StateObject private var recorder = Recorder()
  @Environment(\.dismiss) private var dismiss

  enum Phase { case ready, listening, thinking, result, saved, failed }
  @State private var phase: Phase = .ready
  @State private var answer: Answer?
  @State private var message = ""
  @State private var saving: String?

  private let examples = [
    "\"Aman ko Sunday 10 baje rent yaad dilao\"",
    "\"Doodh aur ande lene hain\"",
    "\"Maine 450 ka khana diya\"",
    "\"Kal subah 6 baje uthana\"",
  ]

  var body: some View {
    ScrollView {
      VStack(spacing: 10) {
        switch phase {
        case .ready, .listening: listening
        case .thinking:
          ProgressView().padding(.top, 30)
          Text("Understanding…").font(.headline)
        case .result: result
        case .saved: saved
        case .failed: failed
        }
      }
      .frame(maxWidth: .infinity)
    }
    .navigationTitle(group.name)
    .task { if phase == .ready { await listen() } }
    .onDisappear { if recorder.recording { recorder.cancel() } }
  }

  private var listening: some View {
    VStack(spacing: 8) {
      Button(action: { Task { await send() } }) {
        Image(systemName: recorder.recording ? "stop.fill" : "mic.fill")
          .font(.system(size: 34, weight: .bold))
          .foregroundStyle(.black)
          .frame(width: 92, height: 92)
          .background(Brand.gradient, in: Circle())
          .scaleEffect(1 + CGFloat(recorder.level) * 0.12)
          .animation(.easeOut(duration: 0.1), value: recorder.level)
      }
      .buttonStyle(.plain)
      .padding(.top, 6)
      Text(recorder.recording ? "Listening  \(recorder.seconds)s" : "Tell Daizo")
        .font(.headline)
      Text(examples[(recorder.seconds / 3) % examples.count])
        .font(.caption2)
        .foregroundStyle(Brand.muted)
        .multilineTextAlignment(.center)
      Text("Tap when you're done")
        .font(.caption2)
        .foregroundStyle(Brand.muted)
    }
  }

  private var result: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let transcript = answer?.transcript, !transcript.isEmpty {
        Text("\"\(transcript)\"").font(.caption2).italic().foregroundStyle(Brand.muted)
      }
      if let note = answer?.question ?? (answer?.drafts.isEmpty == true ? answer?.spoken : nil) {
        Text(note).font(.footnote)
      }
      ForEach(answer?.drafts ?? []) { draft in
        VStack(alignment: .leading, spacing: 4) {
          Text(draft.title).font(.headline)
          ForEach(draft.lines, id: \.self) { line in
            Text(line).font(.caption2).foregroundStyle(Brand.muted)
          }
          Button(saving == draft.id ? "Saving…" : "Set it") { Task { await commit(draft) } }
            .buttonStyle(.borderedProminent)
            .tint(Brand.green)
            .foregroundStyle(.black)
            .disabled(saving != nil)
        }
        .padding(10)
        .background(Brand.card, in: RoundedRectangle(cornerRadius: 16))
      }
      Button("Say it again") { Task { await listen() } }
      Button("Cancel", role: .cancel) { dismiss() }
    }
  }

  private var saved: some View {
    VStack(spacing: 6) {
      Image(systemName: "checkmark.circle.fill")
        .font(.system(size: 52))
        .foregroundStyle(Brand.green)
        .padding(.top, 16)
      Text(message).font(.headline).multilineTextAlignment(.center)
    }
  }

  private var failed: some View {
    VStack(spacing: 8) {
      Image(systemName: "exclamationmark.circle").font(.system(size: 30)).foregroundStyle(Brand.muted)
      Text(message).font(.footnote).multilineTextAlignment(.center)
      Button("Try again") { Task { await listen() } }
        .buttonStyle(.borderedProminent)
        .tint(Brand.green)
        .foregroundStyle(.black)
    }
    .padding(.top, 10)
  }

  // MARK: Steps

  private func listen() async {
    answer = nil
    if await recorder.start() {
      phase = .listening
    } else {
      message = "Allow the microphone for Daizo in the Watch app on your iPhone."
      phase = .failed
    }
  }

  private func send() async {
    guard phase == .listening else { return }
    guard let file = recorder.stop() else {
      message = "Didn't catch that. Try again."
      phase = .failed
      return
    }
    phase = .thinking
    do {
      answer = try await store.tell(audio: file, group: group)
      phase = .result
      WKInterfaceDevice.current().play(.click)
    } catch {
      message = error.localizedDescription
      phase = .failed
      WKInterfaceDevice.current().play(.failure)
    }
    try? FileManager.default.removeItem(at: file)
  }

  private func commit(_ draft: Draft) async {
    saving = draft.id
    defer { saving = nil }
    do {
      try await store.commit(draft)
      WKInterfaceDevice.current().play(.success)
      let rest = (answer?.drafts ?? []).filter { $0.id != draft.id }
      if rest.isEmpty {
        message = savedText(draft)
        phase = .saved
        try? await Task.sleep(for: .seconds(1.6))
        dismiss()
      } else {
        answer?.drafts = rest
      }
    } catch {
      message = error.localizedDescription
      phase = .failed
    }
  }

  private func savedText(_ draft: Draft) -> String {
    if let who = draft.lines.first(where: { $0.hasPrefix("For ") }) {
      return who.replacingOccurrences(of: "For ", with: "") + " will be reminded"
    }
    switch draft.kind {
    case "expense": return "Expense added"
    case "list_items": return "Added to the list"
    case "timer": return "Start the timer on your iPhone"
    default: return "Done"
    }
  }
}
