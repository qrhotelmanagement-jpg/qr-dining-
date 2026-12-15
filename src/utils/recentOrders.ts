export interface RecentOrderItemSnapshot {
  menuItemId: number;
  nameEn: string;
  nameTa: string;
  quantity: number;
  price: number;
}

export interface RecentOrderSnapshot {
  orderNumber: string;
  trackingToken: string;
  placedAt: string;
  items: RecentOrderItemSnapshot[];
}

export function saveRecentOrderSnapshot(
  tableKeys: string[],
  snapshot: RecentOrderSnapshot
): void {
  if (!snapshot.items.length) return;
  const uniqueKeys = Array.from(new Set(tableKeys.map((k) => k.trim()).filter(Boolean)));
  for (const key of uniqueKeys) {
    const storageKey = `kaveri_recent_orders_${key}`;
    try {
      const existingRaw = localStorage.getItem(storageKey);
      const existing = existingRaw ? (JSON.parse(existingRaw) as RecentOrderSnapshot[]) : [];
      const filtered = existing.filter((o) => o.trackingToken !== snapshot.trackingToken);
      const next = [snapshot, ...filtered].slice(0, 5);
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function readRecentOrderSnapshots(tableKeys: string[]): RecentOrderSnapshot[] {
  const uniqueKeys = Array.from(new Set(tableKeys.map((k) => k.trim()).filter(Boolean)));
  const merged = new Map<string, RecentOrderSnapshot>();

  for (const key of uniqueKeys) {
    try {
      const raw = localStorage.getItem(`kaveri_recent_orders_${key}`);
      if (!raw) continue;
      const list = JSON.parse(raw) as RecentOrderSnapshot[];
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        if (entry?.trackingToken && Array.isArray(entry.items) && entry.items.length > 0) {
          merged.set(entry.trackingToken, entry);
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.placedAt).getTime() - new Date(a.placedAt).getTime()
  );
}
