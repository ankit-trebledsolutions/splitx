import AVFoundation

/// Records what the user says to an m4a file, at most 30 seconds.
@MainActor
final class Recorder: NSObject, ObservableObject, AVAudioRecorderDelegate {
  @Published private(set) var recording = false
  @Published private(set) var level: Float = 0
  @Published private(set) var seconds = 0
  private var recorder: AVAudioRecorder?
  private var meter: Timer?

  let url = FileManager.default.temporaryDirectory.appendingPathComponent("tell-daizo.m4a")

  func start() async -> Bool {
    let allowed = await AVAudioApplication.requestRecordPermission()
    guard allowed else { return false }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.record, mode: .default)
      try session.setActive(true)
      try? FileManager.default.removeItem(at: url)
      let settings: [String: Any] = [
        AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
        AVSampleRateKey: 16000,
        AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
      ]
      let recorder = try AVAudioRecorder(url: url, settings: settings)
      recorder.isMeteringEnabled = true
      recorder.delegate = self
      guard recorder.record(forDuration: 30) else { return false }
      self.recorder = recorder
      recording = true
      seconds = 0
      meter = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
        Task { @MainActor in
          guard let self, let recorder = self.recorder else { return }
          recorder.updateMeters()
          self.level = max(0, (recorder.averagePower(forChannel: 0) + 50) / 50)
          self.seconds = Int(recorder.currentTime)
        }
      }
      return true
    } catch {
      return false
    }
  }

  /// Stops and returns the file, or nil if nothing useful was recorded.
  func stop() -> URL? {
    let length = recorder?.currentTime ?? 0
    recorder?.stop()
    finish()
    return length >= 0.6 || FileManager.default.fileExists(atPath: url.path) ? url : nil
  }

  func cancel() {
    recorder?.stop()
    recorder?.deleteRecording()
    finish()
  }

  private func finish() {
    meter?.invalidate()
    meter = nil
    recorder = nil
    recording = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
    Task { @MainActor in if self.recording { self.recording = false; self.meter?.invalidate() } }
  }
}
