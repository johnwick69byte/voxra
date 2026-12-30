import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from "react-native";

/** JS side of CallWindow.kt. Everything is a no-op where it is not built in. */
const native = Platform.OS === "android" ? NativeModules.CallWindow : null;

export type CallWindowState = { visible: boolean; pip: boolean };

export function onCallWindowChanged(listener: (state: CallWindowState) => void): () => void {
  if (!native) return () => {};
  const sub = new NativeEventEmitter(native).addListener("callWindowChanged", (e: any) =>
    listener({ visible: !!e?.visible, pip: !!e?.pip })
  );
  return () => sub.remove();
}

export function setPipAllowed(allowed: boolean) {
  native?.setPipAllowed(allowed);
}

export function setProximity(enabled: boolean) {
  native?.setProximity(enabled);
}

export async function hasBluetoothAudio(): Promise<boolean> {
  try {
    return !!(await native?.hasBluetoothAudio());
  } catch {
    return false;
  }
}

/** Android 12+ will not route a call to Bluetooth without this. */
export async function ensureBluetoothPermission(): Promise<boolean> {
  if (Platform.OS !== "android" || Number(Platform.Version) < 31) return true;
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}
