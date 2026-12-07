Pod::Spec.new do |s|
  s.name           = 'DaizoWatch'
  s.version        = '1.0.0'
  s.summary        = 'Hands the Apple Watch app what it needs (sign-in, groups) over WatchConnectivity.'
  s.author         = 'Treble D'
  s.homepage       = 'https://daizo.app'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'WatchConnectivity'
  s.source_files   = '**/*.swift'
end
