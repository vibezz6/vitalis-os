'use client';

export interface HeartRateZoneInfo {
  zone: 1 | 2 | 3 | 4 | 5;
  label: string;
  color: string;
  pctMax: number;
}

export function getHeartRateZone(bpm: number, maxHr = 195): HeartRateZoneInfo {
  const pct = Math.min(100, Math.max(0, Math.round((bpm / maxHr) * 100)));
  if (pct < 60) return { zone: 1, label: 'Zone 1 · Recovery', color: '#38bdf8', pctMax: pct };
  if (pct < 70) return { zone: 2, label: 'Zone 2 · Aerobic', color: '#10b981', pctMax: pct };
  if (pct < 80) return { zone: 3, label: 'Zone 3 · Tempo', color: '#f59e0b', pctMax: pct };
  if (pct < 90) return { zone: 4, label: 'Zone 4 · Threshold', color: '#f97316', pctMax: pct };
  return { zone: 5, label: 'Zone 5 · Peak', color: '#ef4444', pctMax: pct };
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export interface BleHeartRateSession {
  deviceName: string;
  disconnect: () => void;
}

interface WebBluetoothNavigator extends Navigator {
  bluetooth?: {
    requestDevice(options: {
      filters?: Array<{ services: number[] }>;
      optionalServices?: number[];
    }): Promise<{
      name?: string;
      gatt?: {
        connected: boolean;
        connect(): Promise<{
          getPrimaryService(uuid: number): Promise<{
            getCharacteristic(uuid: number): Promise<{
              startNotifications(): Promise<void>;
              addEventListener(
                type: 'characteristicvaluechanged',
                listener: (event: Event) => void,
              ): void;
            }>;
          }>;
          disconnect(): void;
        }>;
      };
      addEventListener(type: 'gattserverdisconnected', listener: () => void): void;
    }>;
  };
}

export async function connectWhoopBleHeartRate(
  onBpm: (bpm: number) => void,
  onDisconnect?: () => void,
): Promise<BleHeartRateSession> {
  const nav = navigator as WebBluetoothNavigator;
  if (!nav.bluetooth) {
    throw new Error(
      'Web Bluetooth is not supported in this browser. Open Vitalis HUD in Chrome or Edge on desktop/Android.',
    );
  }

  const device = await nav.bluetooth.requestDevice({
    filters: [{ services: [0x180d] }],
    optionalServices: [0x180d],
  });

  if (!device.gatt) {
    throw new Error('Selected BLE device does not expose a GATT server.');
  }

  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(0x180d);
  const characteristic = await service.getCharacteristic(0x2a37);

  characteristic.addEventListener('characteristicvaluechanged', (event: Event) => {
    const target = event.target as unknown as { value?: DataView };
    const value = target.value;
    if (!value) return;
    const flags = value.getUint8(0);
    const is16Bit = (flags & 0x1) !== 0;
    const bpm = is16Bit ? value.getUint16(1, true) : value.getUint8(1);
    if (bpm > 25 && bpm < 240) {
      onBpm(bpm);
    }
  });

  device.addEventListener('gattserverdisconnected', () => {
    onDisconnect?.();
  });

  await characteristic.startNotifications();

  return {
    deviceName: device.name || 'WHOOP Strap',
    disconnect: () => {
      if (device.gatt?.connected) {
        server.disconnect();
      }
    },
  };
}
