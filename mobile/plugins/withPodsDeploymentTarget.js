const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

// Xcode 27 refuses pod targets whose iOS deployment target is below 15.0, and
// several pods (GoogleSignIn, PromisesObjC, RNSVG, ...) still declare 9.0-13.4.
// Raise every pod target to the app's minimum after `pod install`.
const MIN_IOS = '15.1';
const MARKER = '# splix: raise pod deployment targets';

module.exports = (config) =>
  withDangerousMod(config, [
    'ios',
    (cfg) => {
      const podfile = path.join(cfg.modRequest.platformProjectRoot, 'Podfile');
      let src = fs.readFileSync(podfile, 'utf8');
      if (!src.includes(MARKER)) {
        src = src.replace(
          /post_install do \|installer\|\n/,
          `post_install do |installer|
    ${MARKER}
    installer.pods_project.targets.each do |t|
      t.build_configurations.each do |bc|
        if bc.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < ${MIN_IOS}
          bc.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${MIN_IOS}'
        end
      end
    end
`
        );
        fs.writeFileSync(podfile, src);
      }
      return cfg;
    },
  ]);
