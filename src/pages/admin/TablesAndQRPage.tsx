import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Plus,
  Power,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { RestaurantSettings, TableInfo } from '../../types';
import { apiFetch } from '../../utils/api';

export default function TablesAndQRPage({ mode }: { mode: 'tables' | 'qr' }) {
  const { socket, socketConnected } = useAuth();
  const { showToast } = useToast();

  const [tables, setTables] = useState<TableInfo[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const [newName, setNewName] = useState('');
  const [newCapacity, setNewCapacity] = useState('4');
  const [creating, setCreating] = useState(false);
  const [confirmClearId, setConfirmClearId] = useState<number | null>(null);
  const [clearingTableId, setClearingTableId] = useState<number | null>(null);

  const [standTable, setStandTable] = useState<TableInfo | null>(null);
  const [qrBaseUrl, setQrBaseUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('kaveri_qr_base_url') || '';
    } catch {
      return '';
    }
  });
  const [baseUrlDraft, setBaseUrlDraft] = useState<string>(() => {
    try {
      return localStorage.getItem('kaveri_qr_base_url') || '';
    } catch {
      return '';
    }
  });
  const [detectedOrigin, setDetectedOrigin] = useState('');
  const [suggestedSharedOrigin, setSuggestedSharedOrigin] = useState<string | null>(null);

  const loadTables = useCallback(async () => {
    try {
      const qs = qrBaseUrl.trim() ? `?baseUrl=${encodeURIComponent(qrBaseUrl.trim())}` : '';
      const [tRes, sRes] = await Promise.all([
        apiFetch<{
          tables: TableInfo[];
          detectedOrigin?: string;
          suggestedSharedOrigin?: string | null;
        }>(`/api/admin/tables${qs}`),
        apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings'),
      ]);
      setTables(tRes.tables);
      setDetectedOrigin(tRes.detectedOrigin || '');
      setSuggestedSharedOrigin(tRes.suggestedSharedOrigin || null);
      setSettings(sRes.settings);
      setStandTable((prev) => (prev ? tRes.tables.find((t) => t.id === prev.id) || tRes.tables[0] || null : tRes.tables[0] || null));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load tables.', 'error');
    } finally {
      setLoading(false);
    }
  }, [qrBaseUrl, showToast]);

  useEffect(() => {
    loadTables();
  }, [loadTables]);

  useEffect(() => {
    if (socketConnected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadTables();
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [socketConnected, loadTables]);

  useEffect(() => {
    if (!socket) return;
    const sync = () => loadTables();
    socket.on('table:updated', sync);
    socket.on('order:new', sync);
    socket.on('order:updated', sync);
    return () => {
      socket.off('table:updated', sync);
      socket.off('order:new', sync);
      socket.off('order:updated', sync);
    };
  }, [socket, loadTables]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      await apiFetch('/api/admin/tables', {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim(), capacity: Number(newCapacity) || 4 }),
      });
      setNewName('');
      setNewCapacity('4');
      showToast('Table created with unique QR token.', 'success');
      loadTables();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create table.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const toggleActive = async (t: TableInfo) => {
    try {
      await apiFetch(`/api/admin/tables/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: t.is_active !== 1 }),
      });
      showToast(`${t.name} ${t.is_active === 1 ? 'deactivated' : 'activated'}.`, 'info');
      loadTables();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const regenerateQr = async (t: TableInfo) => {
    try {
      await apiFetch(`/api/admin/tables/${t.id}/regenerate-qr`, { method: 'POST' });
      showToast(`QR code refreshed for ${t.name} (${t.uniqueId || t.table_code}).`, 'success');
      loadTables();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to regenerate QR.', 'error');
    }
  };

  const archiveTable = async (t: TableInfo) => {
    try {
      const res = await apiFetch<{ archived?: boolean; deleted?: boolean; message?: string }>(
        `/api/admin/tables/${t.id}`,
        { method: 'DELETE' }
      );
      showToast(res.message || `${t.name} removed.`, 'info');
      loadTables();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to archive table.', 'error');
    }
  };

  const clearTable = async (t: TableInfo) => {
    if (clearingTableId !== null) return;
    setClearingTableId(t.id);
    try {
      await apiFetch<{ ok: boolean; clearedCount: number }>(`/api/admin/tables/${t.id}/clear`, {
        method: 'POST',
      });
      setConfirmClearId(null);
      showToast(`${t.name} marked as Available.`, 'success');
      loadTables();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to clear table.', 'error');
    } finally {
      setClearingTableId(null);
    }
  };

  const downloadPng = (t: TableInfo) => {
    if (!t.qrDataUrl) return;
    const link = document.createElement('a');
    link.href = t.qrDataUrl;
    const codePart = (t.uniqueId || t.table_code || 'qr').toLowerCase();
    link.download = `${t.name.toLowerCase().replace(/\s+/g, '-')}-${codePart}.png`;
    link.click();
  };

  const applyQrBaseUrl = (nextUrl: string) => {
    const clean = nextUrl.trim().replace(/\/$/, '');
    setQrBaseUrl(clean);
    setBaseUrlDraft(clean);
    try {
      if (clean) localStorage.setItem('kaveri_qr_base_url', clean);
      else localStorage.removeItem('kaveri_qr_base_url');
    } catch {
      // ignore storage errors
    }
    showToast(clean ? `QR codes updated to use ${clean}` : 'QR codes reset to current browser origin.', 'success');
  };

  const activeQrOrigin = qrBaseUrl || detectedOrigin;
  const isPrivatePreviewOrigin = activeQrOrigin.includes('ais-dev-') || activeQrOrigin.includes('localhost');

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div className="space-y-2">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
              {mode === 'qr' ? 'QR Code & Table Stand Studio' : 'Table Management'}
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              {mode === 'qr'
                ? 'Generate, download PNGs, regenerate secure tokens, and print branded QR table tents.'
                : 'Add dining tables, monitor live occupancy, and safely deactivate or archive tables.'}
            </p>
          </div>
          <div className="inline-flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl">
            <Link
              to="/admin/tables"
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'tables' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tables ({tables.length})
            </Link>
            <Link
              to="/admin/qr"
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'qr' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              QR Codes
            </Link>
            <Link
              to="/admin/customer"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              Customer Page
            </Link>
          </div>
        </div>

        <form onSubmit={handleCreate} className="flex items-center gap-2">
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Table 6"
            className="w-36 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm"
          />
          <input
            type="number"
            min={1}
            max={30}
            value={newCapacity}
            onChange={(e) => setNewCapacity(e.target.value)}
            className="w-20 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono tabular-nums"
            title="Seat capacity"
          />
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Table
          </button>
        </form>
      </div>

      {mode === 'qr' ? (
        <div
          className={`rounded-xl border p-4 space-y-3 no-print ${
            isPrivatePreviewOrigin
              ? 'border-amber-300 bg-amber-50/70'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {isPrivatePreviewOrigin ? (
                <AlertTriangle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
              ) : (
                <Globe className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
              )}
              <div className="text-xs text-slate-700 space-y-0.5">
                <p className="font-semibold text-slate-900">
                  {isPrivatePreviewOrigin
                    ? 'Private Preview URL Active — External Mobile Phones Will Get 403'
                    : 'Public QR Base URL Configured'}
                </p>
                <p>
                  {isPrivatePreviewOrigin
                    ? 'The ais-dev preview URL works in this browser or a phone signed into your Google account. External unauthenticated phones get 403 until you Share/Deploy the app in AI Studio and switch to the Shared App URL (ais-pre).'
                    : `QR codes encode ${activeQrOrigin}/customer/TBL... (Make sure you have clicked Share/Deploy in AI Studio if using ais-pre, otherwise that link returns 404; click Reset to test locally with Open Customer Page).`}
                </p>
              </div>
            </div>

            {suggestedSharedOrigin && qrBaseUrl !== suggestedSharedOrigin ? (
              <button
                type="button"
                onClick={() => applyQrBaseUrl(suggestedSharedOrigin)}
                className="px-3.5 py-2 rounded-xl bg-orange-700 text-white text-xs font-semibold hover:bg-orange-800 whitespace-nowrap shrink-0"
              >
                Use Shared App URL (ais-pre)
              </button>
            ) : null}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              applyQrBaseUrl(baseUrlDraft);
            }}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <input
              type="url"
              value={baseUrlDraft}
              onChange={(e) => setBaseUrlDraft(e.target.value)}
              placeholder={suggestedSharedOrigin || detectedOrigin || 'https://your-shared-app-url'}
              className="flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-mono"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
              >
                Apply Base URL
              </button>
              {qrBaseUrl ? (
                <button
                  type="button"
                  onClick={() => applyQrBaseUrl('')}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Reset
                </button>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading tables...</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Table Grid / List */}
          <div className={mode === 'qr' ? 'lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4 no-print' : 'lg:col-span-12 overflow-x-auto rounded-xl border border-slate-200 bg-white no-print'}>
            {mode === 'qr' ? (
              tables.map((t) => (
                <div
                  key={t.id}
                  onClick={() => setStandTable(t)}
                  className={`cursor-pointer rounded-xl border bg-white p-4 space-y-3 transition-colors ${
                    standTable?.id === t.id ? 'border-orange-500' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{t.name}</h3>
                      {t.uniqueId ? (
                        <p className="font-mono text-xs font-semibold text-orange-800 mt-0.5 tabular-nums">
                          ID: {t.uniqueId}
                        </p>
                      ) : null}
                      <p className="text-xs text-slate-500 mt-0.5">
                        Seats {t.capacity} · {t.is_active ? t.status : 'Deactivated'}
                      </p>
                    </div>
                    {t.qrDataUrl ? (
                      <img src={t.qrDataUrl} alt={`${t.name} QR`} className="w-20 h-20 border border-slate-100 rounded-lg" />
                    ) : null}
                  </div>

                  <p className="font-mono text-[11px] text-slate-500 truncate" title={t.qrUrl}>
                    {t.qrUrl}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        downloadPng(t);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PNG
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        regenerateQr(t);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Generate New QR
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (t.qrUrl && navigator.clipboard) {
                          navigator.clipboard.writeText(t.qrUrl);
                          showToast(`Copied QR link for ${t.name}`, 'info');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Copy Link
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleActive(t);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Power className="w-3.5 h-3.5" />
                      {t.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                    <Link
                      to={`/customer/${t.uniqueId || t.table_code || t.qr_token}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-orange-700 hover:bg-orange-50 ml-auto whitespace-nowrap shrink-0"
                    >
                      Open Customer Page
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              ))
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Table</th>
                    <th className="py-3 px-4 font-medium">Seats</th>
                    <th className="py-3 px-4 font-medium">Live Status</th>
                    <th className="py-3 px-4 font-medium">Active / Total Orders</th>
                    <th className="py-3 px-4 font-medium">QR Access</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tables.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{t.name}</p>
                        {t.uniqueId ? (
                          <p className="font-mono text-xs text-orange-800 tabular-nums">{t.uniqueId}</p>
                        ) : null}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums">{t.capacity}</td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        <div className="space-y-0.5">
                          <span
                            className={
                              t.status === 'Available'
                                ? 'text-emerald-700'
                                : t.status === 'Billing Pending'
                                  ? 'text-amber-700'
                                  : t.status === 'Occupied'
                                    ? 'text-orange-700'
                                    : 'text-slate-500'
                            }
                          >
                            {t.status}
                          </span>
                          {(t.status === 'Occupied' || t.status === 'Billing Pending') &&
                          (t.activeOrdersCount || 0) === 0 ? (
                            <p className="text-[11px] font-normal text-slate-500">
                              Unpaid bill pending
                            </p>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums">
                        {t.activeOrdersCount || 0} active / {t.totalOrdersCount || 0} total
                      </td>
                      <td className="py-3 px-4">
                        <div className="space-y-0.5">
                          <Link
                            to={`/customer/${t.uniqueId || t.table_code || t.qr_token}`}
                            className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:underline whitespace-nowrap"
                          >
                            Open Customer Page
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                          <p className="font-mono text-[11px] text-slate-400 truncate max-w-[220px]" title={t.qrUrl}>
                            /customer/{t.uniqueId || t.table_code || t.qr_token.slice(0, 12)}
                          </p>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          {t.is_active === 1 && t.status !== 'Available' ? (
                            confirmClearId === t.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={clearingTableId === t.id}
                                  onClick={() => clearTable(t)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  {clearingTableId === t.id ? 'Clearing...' : 'Confirm Available'}
                                </button>
                                <button
                                  type="button"
                                  disabled={clearingTableId === t.id}
                                  onClick={() => setConfirmClearId(null)}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmClearId(t.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-medium hover:bg-emerald-100 whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Mark Available
                              </button>
                            )
                          ) : null}
                          <button
                            type="button"
                            onClick={() => toggleActive(t)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {t.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => archiveTable(t)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            Archive
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Printable Branded QR Table Stand Preview */}
          {mode === 'qr' && standTable ? (
            <div className="lg:col-span-5 space-y-4">
              <div className="flex items-center justify-between no-print">
                <h3 className="text-sm font-semibold text-slate-900">
                  Printable Table Stand Preview
                </h3>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-700 text-white text-xs font-medium hover:bg-orange-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Stand
                </button>
              </div>

              <div className="rounded-3xl border-2 border-[#0F172A] bg-[#FAF9F6] p-8 text-center space-y-5 max-w-sm mx-auto">
                <div className="space-y-1">
                  {settings?.logo_url ? (
                    <img
                      src={settings.logo_url}
                      alt={settings.name}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-xl object-cover mx-auto mb-2"
                    />
                  ) : null}
                  <p className="font-['Fraunces'] text-2xl font-semibold text-slate-950">
                    {settings?.name || 'Kaveri Kitchen & Spice'}
                  </p>
                  <p className="text-xs text-orange-800 font-medium">{settings?.tamil_name}</p>
                </div>

                <div className="py-2 border-y border-[#E6E2D8] space-y-0.5">
                  <p className="font-mono text-xl font-bold tracking-tight text-slate-900">
                    {standTable.name}
                  </p>
                  {standTable.uniqueId ? (
                    <p className="font-mono text-xs font-semibold text-orange-800 tracking-wide">
                      ID: {standTable.uniqueId}
                    </p>
                  ) : null}
                </div>

                <div className="bg-white p-4 rounded-2xl border border-[#E6E2D8] inline-block">
                  {standTable.qrDataUrl ? (
                    <img src={standTable.qrDataUrl} alt={standTable.name} className="w-52 h-52 mx-auto" />
                  ) : null}
                </div>

                <div className="space-y-1">
                  <p className="text-sm font-bold tracking-widest text-slate-900">SCAN TO ORDER</p>
                  <p className="text-xs text-slate-600">ஆர்டர் செய்ய ஸ்கேன் செய்க</p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
