import SwiftUI
import WatchKit

/// Screen 8: today's tasks from every group and your own, tick from the wrist.
struct TodayView: View {
  @EnvironmentObject var store: Store
  @State private var tasks: [DayTask] = []
  @State private var loading = true
  @State private var error: String?

  var body: some View {
    List {
      if loading && tasks.isEmpty {
        ProgressView()
      } else if let error, tasks.isEmpty {
        Text(error).font(.footnote).foregroundStyle(Brand.muted)
      } else if tasks.isEmpty {
        Text("Nothing due today 🎉").font(.footnote).foregroundStyle(Brand.muted)
      }
      ForEach($tasks) { $task in
        Button {
          let done = !task.done
          task.done = done
          WKInterfaceDevice.current().play(done ? .success : .click)
          let snapshot = task
          Task {
            do { try await store.setDone(snapshot, done) } catch { task.done = !done }
          }
        } label: {
          HStack(spacing: 10) {
            Image(systemName: task.done ? "checkmark.circle.fill" : "circle")
              .foregroundStyle(task.done ? Brand.green : Brand.muted)
              .font(.title3)
            VStack(alignment: .leading, spacing: 1) {
              Text(task.title).font(.headline).strikethrough(task.done).lineLimit(2)
              Text(task.subtitle).font(.caption2).foregroundStyle(Brand.muted)
            }
          }
          .opacity(task.done ? 0.55 : 1)
        }
      }
    }
    .navigationTitle("Today")
    .task { await load() }
  }

  private func load() async {
    loading = true
    defer { loading = false }
    do { tasks = try await store.today() } catch { self.error = error.localizedDescription }
  }
}
