Pod::Spec.new do |s|
  s.name = 'CanopySpeakerphone'
  s.version = '1.0.0'
  s.summary = 'Temporary speakerphone routing for WebRTC calls'
  s.license = 'UNLICENSED'
  s.author = 'Canopy'
  s.homepage = 'https://github.com/itsoltech/canopy'
  s.platforms = { :ios => '16.4' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'JitsiWebRTC'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
