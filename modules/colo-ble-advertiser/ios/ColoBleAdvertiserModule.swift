import CoreBluetooth
import ExpoModulesCore

private class PeripheralDelegate: NSObject, CBPeripheralManagerDelegate {
  var pendingAdData: [String: Any]?

  func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
    if peripheral.state == .poweredOn, let adData = pendingAdData {
      peripheral.stopAdvertising()
      peripheral.startAdvertising(adData)
    }
  }
}

public class ColoBleAdvertiserModule: Module {
  private let serviceUUID = CBUUID(string: "C010")
  private var peripheralManager: CBPeripheralManager?
  private let delegate = PeripheralDelegate()

  private func hexToBase64Url(_ hex: String) -> String {
    let clean = hex.trimmingCharacters(in: .whitespacesAndNewlines)
    var bytes = [UInt8]()
    bytes.reserveCapacity(clean.count / 2)
    var idx = clean.startIndex
    while idx < clean.endIndex {
      let nextIdx = clean.index(idx, offsetBy: 2, limitedBy: clean.endIndex) ?? clean.endIndex
      if let byte = UInt8(clean[idx..<nextIdx], radix: 16) {
        bytes.append(byte)
      }
      idx = nextIdx
    }
    let data = Data(bytes)
    return data
      .base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  public func definition() -> ModuleDefinition {
    Name("ColoBleAdvertiser")

    AsyncFunction("startAdvertising") { (tokenHex: String) -> Bool in
      let b64url = self.hexToBase64Url(tokenHex)
      let adData: [String: Any] = [
        CBAdvertisementDataServiceUUIDsKey: [self.serviceUUID],
        CBAdvertisementDataLocalNameKey: "c:\(b64url)"
      ]

      self.delegate.pendingAdData = adData

      if self.peripheralManager == nil {
        self.peripheralManager = CBPeripheralManager(delegate: self.delegate, queue: nil)
      }

      if self.peripheralManager?.state == .poweredOn {
        self.peripheralManager?.stopAdvertising()
        self.peripheralManager?.startAdvertising(adData)
      }

      return true
    }

    AsyncFunction("stopAdvertising") {
      self.delegate.pendingAdData = nil
      self.peripheralManager?.stopAdvertising()
    }

    OnDestroy {
      self.delegate.pendingAdData = nil
      self.peripheralManager?.stopAdvertising()
    }
  }
}
