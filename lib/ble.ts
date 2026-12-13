import { PermissionsAndroid, Platform } from 'react-native';

import {
  isBleAdvertiserAvailable,
  startBleAdvertising,
  stopBleAdvertising,
} from '@/modules/colo-ble-advertiser';

export const COLO_BLE_SERVICE_UUID = '0000c010-0000-1000-8000-00805f9b34fb';

export { isBleAdvertiserAvailable, startBleAdvertising, stopBleAdvertising };

export type DiscoveredBlePeer = {
  id: string;
  name: string;
  rssi: number;
  coloToken: string | null;
};

type BleManagerLike = {
  startDeviceScan: (
    uuids: string[] | null,
    options: Record<string, unknown> | null,
    listener: (
      error: { message: string } | null,
      device: {
        id: string;
        name?: string | null;
        localName?: string | null;
        rssi?: number | null;
        serviceUUIDs?: string[] | null;
        serviceData?: Record<string, string> | null;
      } | null
    ) => void
  ) => void;
  stopDeviceScan: () => void;
  destroy: () => void;
};

let cachedManager: BleManagerLike | null = null;
let bleLoadAttempted = false;

function getBleManager(): BleManagerLike | null {
  if (Platform.OS === 'web') return null;
  if (bleLoadAttempted) return cachedManager;
  bleLoadAttempted = true;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const blePlx = require('react-native-ble-plx');
    if (blePlx?.BleManager) {
      cachedManager = new blePlx.BleManager() as BleManagerLike;
    }
  } catch {
    cachedManager = null;
  }

  return cachedManager;
}

const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decodes standard base64 or base64url into lowercase hex string. */
function base64ToHex(input: string): string | null {
  try {
    const clean = input
      .trim()
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .replace(/=+$/, '');

    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;

    for (let i = 0; i < clean.length; i++) {
      const val = B64_CHARS.indexOf(clean[i]);
      if (val === -1) return null;
      buffer = (buffer << 6) | val;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xff);
      }
    }

    if (bytes.length !== 16) return null;
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

export function isNativeBleAvailable(): boolean {
  return getBleManager() !== null;
}

export async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'ios') return true;

  const apiLevel = Number(Platform.Version);
  if (apiLevel >= 31) {
    const results = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    ]);
    return (
      results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] ===
        PermissionsAndroid.RESULTS.GRANTED &&
      results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] ===
        PermissionsAndroid.RESULTS.GRANTED &&
      results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE] ===
        PermissionsAndroid.RESULTS.GRANTED
    );
  }

  const fine = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
  );
  return fine === PermissionsAndroid.RESULTS.GRANTED;
}

/**
 * Scans for nearby BLE devices (close-range RSSI > -80 dBm).
 * Extracts a 32-char hex colo token from either:
 * - Android serviceData under UUID 0000c010-0000-1000-8000-00805f9b34fb (or c010)
 * - iOS localName formatted as `c:<22-char-base64url>`
 */
export function startNearbyBleScan(
  onPeerFound: (peer: DiscoveredBlePeer) => void,
  onError: (message: string) => void
): () => void {
  const manager = getBleManager();
  if (!manager) {
    onError('Native BLE is not available in this runtime.');
    return () => {};
  }

  manager.startDeviceScan(null, { allowDuplicates: true }, (err, device) => {
    if (err) {
      onError(err.message);
      return;
    }
    if (!device) return;

    const rssi = device.rssi ?? -100;
    if (rssi < -80) return;

    const rawName = (device.localName || device.name || '').trim();
    let coloToken: string | null = null;

    // 1. Check Android Service Data (16 raw bytes base64-encoded)
    if (device.serviceData) {
      for (const [uuid, b64] of Object.entries(device.serviceData)) {
        const lower = uuid.toLowerCase();
        if (lower === COLO_BLE_SERVICE_UUID || lower === 'c010') {
          coloToken = base64ToHex(b64);
          break;
        }
      }
    }

    // 2. Check iOS Local Name (`c:<22-char-base64url>`)
    if (!coloToken && rawName.startsWith('c:')) {
      coloToken = base64ToHex(rawName.slice(2));
    }

    const hasColoUuid = (device.serviceUUIDs ?? []).some((u) => {
      const lower = u.toLowerCase();
      return lower === COLO_BLE_SERVICE_UUID || lower === 'c010';
    });

    const isColo = Boolean(coloToken) || hasColoUuid;
    if (!isColo && !rawName) return;

    onPeerFound({
      id: device.id,
      name: isColo ? 'Nearby colo User' : rawName,
      rssi,
      coloToken,
    });
  });

  return () => {
    try {
      manager.stopDeviceScan();
    } catch {
      // ignore stop errors
    }
  };
}
