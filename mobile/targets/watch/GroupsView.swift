import SwiftUI

/// Screen 1: your groups, "Just me" first, each with a mic. Today is one swipe away.
struct GroupsView: View {
  @EnvironmentObject var store: Store

  var body: some View {
    List {
      NavigationLink(value: Route.today) {
        Label("Today", systemImage: "checklist")
          .font(.headline)
          .foregroundStyle(Brand.green)
      }
      ForEach([WatchGroup.justMe] + store.groups) { group in
        NavigationLink(value: Route.tell(group)) {
          HStack(spacing: 10) {
            Text(group.emoji).font(.title3)
            VStack(alignment: .leading, spacing: 1) {
              Text(group.name).font(.headline).lineLimit(1)
              Text(group.isJustMe ? "Only you" : "\(group.members) members")
                .font(.caption2)
                .foregroundStyle(Brand.muted)
            }
            Spacer(minLength: 4)
            Image(systemName: "mic.fill")
              .font(.footnote)
              .foregroundStyle(.black)
              .frame(width: 28, height: 28)
              .background(Brand.gradient, in: Circle())
          }
        }
      }
    }
    .navigationTitle("Daizo")
    .navigationDestination(for: Route.self) { route in
      switch route {
      case .today: TodayView()
      case .tell(let group): TellView(group: group)
      }
    }
  }
}

enum Route: Hashable {
  case today
  case tell(WatchGroup)
}
