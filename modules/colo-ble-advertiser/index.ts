import { requireOptionalNativeModule } from 'expo-modules-core';

type ColoBleAdvertiserNative = {
  startAdvertising(tokenHex: string): Promise<boolean>;
  stopAdvertising(): Promise<void>;
};

const NativeAdvertiser =
  requireOptionalNativeModule<ColoBleAdvertiserNative>('ColoBleAdvertiser');

export function isBleAdvertiserAvailable(): boolean {
  return NativeAdvertiser != null;
}

export async function startBleAdvertising(tokenHex: string): Promise<boolean> {
  if (!NativeAdvertiser) return false;
  return NativeAdvertiser.startAdvertising(tokenHex);
}

export async function stopBleAdvertising(): Promise<void> {
  if (!NativeAdvertiser) return;
  await NativeAdvertiser.stopAdvertising();
}
