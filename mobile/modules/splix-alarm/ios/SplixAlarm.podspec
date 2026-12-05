Pod::Spec.new do |s|
  s.name           = 'SplixAlarm'
  s.version        = '1.0.0'
  s.summary        = 'Reminder alarms (AlarmKit, iOS 26+) and incoming group calls (CallKit + PushKit) on iOS.'
  s.author         = 'Treble D'
  s.homepage       = 'https://daizo.app'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'
  s.dependency 'ExpoModulesCore'
  # AlarmKit only exists from iOS 26: weak-link it so older iPhones still launch.
  s.weak_frameworks = 'AlarmKit', 'ActivityKit'
  # Incoming group calls: the iPhone's own call screen, woken by VoIP pushes.
  s.frameworks     = 'CallKit', 'PushKit', 'UserNotifications', 'AVFoundation'
  s.source_files   = '**/*.swift'
  # The Daizo alarm tone, copied into the app bundle so AlarmKit and
  # notifications can play it by name.
  s.resources      = 'sounds/daizo_alarm_v2.caf'
end
