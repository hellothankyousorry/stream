/**
 * Sync vocabulary shared by the UI and the storage layer.
 *
 * `VectorClock` maps a device id to the highest operation sequence number seen
 * from that device. It is a plain object so it can be persisted as JSON and
 * compared without a library.
 */
export type VectorClock = Record<string, number>;

export interface DeviceSummary {
  id: string;
  name: string;
  platform: 'web' | 'desktop' | 'mobile';
}

export interface SyncStatus {
  deviceId: string;
  lastSyncedAt: number | null;
  pendingOps: number;
  peers: DeviceSummary[];
}
