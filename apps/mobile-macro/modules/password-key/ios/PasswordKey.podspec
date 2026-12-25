Pod::Spec.new do |s|
  s.name           = 'PasswordKey'
  s.version        = '1.0.0'
  s.summary        = 'PBKDF2 for backups with a password'
  s.author         = 'MacroTracker'
  s.homepage       = 'https://github.com/saching13/macrotracker-server'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
