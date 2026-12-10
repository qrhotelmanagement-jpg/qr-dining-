import { jsPDF } from 'jspdf';
import type { InvoiceRecord, OrderRecord } from '../types';

// In-memory admin session token (never stored in localStorage/sessionStorage)
let adminAccessToken: string | null = null;
let unauthorizedHandler: (() => Promise<string | null>) | null = null;
let pendingRecoveryPromise: Promise<string | null> | null = null;

export function setMemoryToken(token: string | null) {
  adminAccessToken = token;
}

export function getMemoryToken(): string | null {
  return adminAccessToken;
}

export function setUnauthorizedHandler(handler: (() => Promise<string | null>) | null) {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit & { timeoutMs?: number; _retried?: boolean } = {}
): Promise<T> {
  const { timeoutMs, _retried, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (!(fetchOptions.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const usedToken = adminAccessToken;
  if (usedToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${usedToken}`);
  }

  const controller = timeoutMs ? new AbortController() : null;
  const timer = timeoutMs ? setTimeout(() => controller?.abort(), timeoutMs) : null;

  try {
    const res = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: fetchOptions.signal || controller?.signal,
    });

    if (
      res.status === 401 &&
      !_retried &&
      usedToken &&
      unauthorizedHandler &&
      !url.startsWith('/api/auth/login') &&
      !url.startsWith('/api/auth/claim-admin') &&
      !url.startsWith('/api/auth/temp-session') &&
      !url.startsWith('/api/auth/credentials')
    ) {
      if (!pendingRecoveryPromise) {
        pendingRecoveryPromise = unauthorizedHandler().finally(() => {
          pendingRecoveryPromise = null;
        });
      }
      const nextToken = await pendingRecoveryPromise;
      if (nextToken) {
        const retryHeaders = new Headers(fetchOptions.headers || {});
        if (!(fetchOptions.body instanceof FormData) && !retryHeaders.has('Content-Type')) {
          retryHeaders.set('Content-Type', 'application/json');
        }
        retryHeaders.set('Authorization', `Bearer ${nextToken}`);
        return apiFetch<T>(url, {
          ...fetchOptions,
          timeoutMs,
          headers: retryHeaders,
          _retried: true,
        });
      }
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(data?.error || 'Request failed', res.status);
    }
    return data as T;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount || 0);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCountdown(targetIso: string | null | undefined, nowMs: number): string {
  if (!targetIso) return '—';
  const diffMs = new Date(targetIso).getTime() - nowMs;
  if (diffMs <= 0) return 'Due now';
  const totalSec = Math.ceil(diffMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatElapsed(startIso: string | null | undefined, nowMs: number): string {
  if (!startIso) return '—';
  const diffMs = Math.max(0, nowMs - new Date(startIso).getTime());
  const totalSec = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function downloadInvoicePdf(invoice: InvoiceRecord, layout: 'thermal' | 'a4') {
  const restaurant = JSON.parse(invoice.restaurant_snapshot_json || '{}') as {
    name?: string;
    address?: string;
    phone?: string;
    email?: string;
    invoice_footer?: string;
  };
  const items = JSON.parse(invoice.items_snapshot_json || '[]') as {
    name_en: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }[];

  if (layout === 'thermal') {
    const doc = new jsPDF({ unit: 'mm', format: [80, Math.max(150, 95 + items.length * 8)] });
    let y = 10;
    doc.setFontSize(12);
    doc.text(restaurant.name || 'Kaveri Kitchen & Spice', 40, y, { align: 'center' });
    y += 5;
    doc.setFontSize(8);
    doc.text(restaurant.address || '', 40, y, { align: 'center', maxWidth: 70 });
    y += 6;
    doc.text(`Tel: ${restaurant.phone || ''}`, 40, y, { align: 'center' });
    y += 5;
    doc.line(4, y, 76, y);
    y += 5;

    doc.text(`Invoice: ${invoice.invoice_number}`, 5, y);
    y += 4;
    doc.text(`Order: ${invoice.order_number} | ${invoice.table_name_snapshot}`, 5, y);
    y += 4;
    doc.text(`Date: ${formatDateTime(invoice.created_at)}`, 5, y);
    y += 4;
    doc.line(4, y, 76, y);
    y += 5;

    for (const item of items) {
      doc.text(`${item.name_en} x${item.quantity}`, 5, y, { maxWidth: 48 });
      doc.text(`Rs.${item.line_total.toFixed(2)}`, 75, y, { align: 'right' });
      y += 6;
    }

    doc.line(4, y, 76, y);
    y += 5;
    doc.text('Subtotal', 5, y);
    doc.text(`Rs.${invoice.subtotal.toFixed(2)}`, 75, y, { align: 'right' });
    y += 4;
    if (invoice.discount_amount > 0) {
      doc.text('Discount', 5, y);
      doc.text(`-Rs.${invoice.discount_amount.toFixed(2)}`, 75, y, { align: 'right' });
      y += 4;
    }
    doc.text('Tax', 5, y);
    doc.text(`Rs.${invoice.tax_amount.toFixed(2)}`, 75, y, { align: 'right' });
    y += 4;
    doc.text('Service Charge', 5, y);
    doc.text(`Rs.${invoice.service_charge_amount.toFixed(2)}`, 75, y, { align: 'right' });
    y += 5;

    doc.setFontSize(10);
    doc.text('GRAND TOTAL', 5, y);
    doc.text(`Rs.${invoice.grand_total.toFixed(2)}`, 75, y, { align: 'right' });
    y += 6;

    doc.setFontSize(8);
    doc.text(`Payment: ${invoice.payment_method} (${invoice.payment_status})`, 5, y);
    y += 6;
    doc.text(restaurant.invoice_footer || 'Thank you!', 40, y, { align: 'center', maxWidth: 70 });

    doc.save(`${invoice.invoice_number}-thermal.pdf`);
    return;
  }

  // A4 Layout
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = 20;
  doc.setFontSize(18);
  doc.text(restaurant.name || 'Kaveri Kitchen & Spice', 20, y);
  doc.setFontSize(10);
  doc.text(`TAX INVOICE`, 190, y, { align: 'right' });
  y += 7;
  doc.setFontSize(9);
  doc.text(restaurant.address || '', 20, y);
  doc.text(`Invoice #: ${invoice.invoice_number}`, 190, y, { align: 'right' });
  y += 5;
  doc.text(`Phone: ${restaurant.phone || ''}  |  ${restaurant.email || ''}`, 20, y);
  doc.text(`Order #: ${invoice.order_number}`, 190, y, { align: 'right' });
  y += 5;
  doc.text(`Table: ${invoice.table_name_snapshot}`, 20, y);
  doc.text(`Date: ${formatDateTime(invoice.created_at)}`, 190, y, { align: 'right' });
  y += 8;

  doc.line(20, y, 190, y);
  y += 7;

  doc.setFontSize(10);
  doc.text('Item', 20, y);
  doc.text('Qty', 120, y, { align: 'right' });
  doc.text('Rate', 152, y, { align: 'right' });
  doc.text('Amount', 190, y, { align: 'right' });
  y += 4;
  doc.line(20, y, 190, y);
  y += 7;

  doc.setFontSize(9.5);
  for (const item of items) {
    doc.text(item.name_en, 20, y);
    doc.text(String(item.quantity), 120, y, { align: 'right' });
    doc.text(`Rs.${item.unit_price.toFixed(2)}`, 152, y, { align: 'right' });
    doc.text(`Rs.${item.line_total.toFixed(2)}`, 190, y, { align: 'right' });
    y += 7;
  }

  y += 3;
  doc.line(20, y, 190, y);
  y += 8;

  doc.text('Subtotal:', 140, y);
  doc.text(`Rs.${invoice.subtotal.toFixed(2)}`, 190, y, { align: 'right' });
  y += 6;
  if (invoice.discount_amount > 0) {
    doc.text('Discount:', 140, y);
    doc.text(`-Rs.${invoice.discount_amount.toFixed(2)}`, 190, y, { align: 'right' });
    y += 6;
  }
  doc.text('GST / Tax:', 140, y);
  doc.text(`Rs.${invoice.tax_amount.toFixed(2)}`, 190, y, { align: 'right' });
  y += 6;
  doc.text('Service Charge:', 140, y);
  doc.text(`Rs.${invoice.service_charge_amount.toFixed(2)}`, 190, y, { align: 'right' });
  y += 8;

  doc.setFontSize(12);
  doc.text('Grand Total:', 140, y);
  doc.text(`Rs.${invoice.grand_total.toFixed(2)}`, 190, y, { align: 'right' });
  y += 10;

  doc.setFontSize(9);
  doc.text(`Payment Method: ${invoice.payment_method}   |   Status: ${invoice.payment_status}`, 20, y);
  y += 12;
  doc.text(restaurant.invoice_footer || 'Thank you for dining with us!', 20, y, { maxWidth: 170 });

  doc.save(`${invoice.invoice_number}-A4.pdf`);
}

export function statusBadgeLabel(status: OrderRecord['overall_status']): string {
  switch (status) {
    case 'NEW':
      return 'New Order';
    case 'ACCEPTED':
      return 'Accepted';
    case 'PREPARING':
      return 'Preparing';
    case 'PARTIAL_READY':
      return 'Partial Ready';
    case 'READY':
      return 'Ready to Serve';
    case 'COMPLETED':
      return 'Completed';
    case 'REJECTED':
      return 'Rejected';
    default:
      return status;
  }
}
