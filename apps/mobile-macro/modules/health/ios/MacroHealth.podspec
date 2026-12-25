Pod::Spec.new do |s|
  s.name           = 'MacroHealth'
  s.version        = '1.0.0'
  s.summary        = 'Weigh-ins and meals in Apple Health'
  s.author         = 'MacroTracker'
  s.homepage       = 'https://github.com/saching13/macrotracker-server'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'HealthKit'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
