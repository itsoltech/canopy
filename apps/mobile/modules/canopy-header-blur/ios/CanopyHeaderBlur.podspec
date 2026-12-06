Pod::Spec.new do |s|
  s.name           = 'CanopyHeaderBlur'
  s.version        = '1.0.0'
  s.summary        = 'Fading backdrop blur for the bot chat header'
  s.license        = 'UNLICENSED'
  s.author         = 'Canopy'
  s.homepage       = 'https://github.com/canopy'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
