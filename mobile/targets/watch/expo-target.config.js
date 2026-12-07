/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'watch',
  name: 'DaizoWatch',
  displayName: 'Daizo',
  icon: '../../assets/icon.png',
  deploymentTarget: '10.0',
  bundleIdentifier: '.watchkitapp',
  colors: {
    $accent: '#00E5A0',
  },
  frameworks: ['SwiftUI', 'WatchConnectivity', 'AVFoundation'],
});
