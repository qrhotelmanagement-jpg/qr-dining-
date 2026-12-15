import crypto from 'node:crypto';

export type TableAlertType = 'WAITER' | 'BILL';

export interface TableAlertRecord {
  id: string;
  tableId: number;
  tableName: string;
  tableCode: string;
  type: TableAlertType;
  customerName: string;
  trackingToken: string;
  note: string;
  status: 'OPEN' | 'ACKNOWLEDGED';
  createdAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
}

const MAX_ALERTS = 100;
const COOLDOWN_MS = 15_000;
const alertsStore: TableAlertRecord[] = [];

export function createTableAlert(input: {
  tableId: number;
  tableName: string;
  tableCode: string;
  type: TableAlertType;
  customerName?: string;
  trackingToken?: string;
  note?: string;
}): { alert: TableAlertRecord; deduplicated: boolean } {
  const now = Date.now();

  const existingOpen = alertsStore.find(
    (a) =>
      a.status === 'OPEN' &&
      a.tableId === input.tableId &&
      a.type === input.type &&
      now - new Date(a.createdAt).getTime() < COOLDOWN_MS
  );

  if (existingOpen) {
    return { alert: existingOpen, deduplicated: true };
  }

  const alert: TableAlertRecord = {
    id: `alert_${now}_${crypto.randomBytes(4).toString('hex')}`,
    tableId: input.tableId,
    tableName: input.tableName,
    tableCode: input.tableCode,
    type: input.type,
    customerName: (input.customerName || '').trim().slice(0, 80),
    trackingToken: (input.trackingToken || '').trim().slice(0, 128),
    note: (input.note || '').trim().slice(0, 200),
    status: 'OPEN',
    createdAt: new Date(now).toISOString(),
    acknowledgedAt: null,
    acknowledgedBy: null,
  };

  alertsStore.unshift(alert);
  if (alertsStore.length > MAX_ALERTS) {
    alertsStore.length = MAX_ALERTS;
  }

  return { alert, deduplicated: false };
}

export function listOpenTableAlerts(): TableAlertRecord[] {
  return alertsStore.filter((a) => a.status === 'OPEN');
}

export function acknowledgeTableAlert(
  alertId: string,
  adminName?: string
): TableAlertRecord | null {
  const found = alertsStore.find((a) => a.id === alertId);
  if (!found) return null;
  found.status = 'ACKNOWLEDGED';
  found.acknowledgedAt = new Date().toISOString();
  found.acknowledgedBy = adminName || 'Staff';
  return found;
}
