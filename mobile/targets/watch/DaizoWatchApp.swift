import SwiftUI

@main
struct DaizoWatchApp: App {
  @StateObject private var store = Store.shared

  var body: some Scene {
    WindowGroup {
      NavigationStack {
        if store.signedIn {
          GroupsView()
        } else {
          SignedOutView()
        }
      }
      .environmentObject(store)
      .tint(Brand.green)
    }
  }
}

enum Brand {
  static let green = Color(red: 0, green: 0.898, blue: 0.627)
  static let blue = Color(red: 0.29, green: 0.55, blue: 1)
  static let gradient = LinearGradient(colors: [blue, green], startPoint: .leading, endPoint: .trailing)
  static let card = Color(white: 0.09)
  static let muted = Color(white: 0.56)
}

struct SignedOutView: View {
  @EnvironmentObject var store: Store
  var body: some View {
    VStack(spacing: 10) {
      Image(systemName: "iphone")
        .font(.system(size: 34))
        .foregroundStyle(Brand.green)
      Text("Open Daizo on your iPhone")
        .font(.headline)
        .multilineTextAlignment(.center)
      Text("Your watch signs in with your phone.")
        .font(.footnote)
        .foregroundStyle(Brand.muted)
        .multilineTextAlignment(.center)
    }
    .padding()
    .onAppear { store.askPhone() }
  }
}
