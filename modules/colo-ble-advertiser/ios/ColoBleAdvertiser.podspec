Pod::Spec.new do |s|
  s.name           = 'ColoBleAdvertiser'
  s.version        = '1.0.0'
  s.summary        = 'Lightweight BLE Peripheral advertiser for colo'
  s.description    = 'Advertises short-lived ephemeral colo proximity tokens over CoreBluetooth.'
  s.license        = 'MIT'
  s.author         = 'colo'
  s.homepage       = 'https://github.com/oliverangelil/colo'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/oliverangelil/colo.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
