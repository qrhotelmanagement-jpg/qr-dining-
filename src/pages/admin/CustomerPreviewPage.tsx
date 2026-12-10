import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Copy,
  ExternalLink,
  Monitor,
  RefreshCw,
  Smartphone,
  TableProperties,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { TableInfo } from '../../types';
import { apiFetch } from '../../utils/api';

export default function CustomerPreviewPage() {
  const { socket } = useAuth();
  const { showToast } = useToast();

  const [tables, setTables] = useState<TableInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCode, setSelectedCode] = useState('');
  const [viewport, setViewport] = useState<'mobile' | 'desktop'>('mobile');
  const [frameKey, setFrameKey] = useState(0);
  const [copied, setCopied] = useState(false);

  const loadTables = useCallback(async () => {
    try {
      const res = await apiFetch<{ tables: TableInfo[] }>('/api/admin/tables');
      const activeTables = res.tables.filter((t) => t.is_active === 1 && t.is_archived !== 1);
      setTables(activeTables);
      setSelectedCode((prev) => {
        if (prev && activeTables.some((t) => (t.uniqueId || t.table_code) === prev)) {
          return prev;
        }
        const first = activeTables[0];
        return first ? first.uniqueId || first.table_code || `TBL${String(first.id).padStart(3, '0')}` : '';
      });
    } catch {
      // ignore load errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTables();
  }, [loadTables]);

  useEffect(() => {
    if (!socket) return;
    socket.on('table:updated', loadTables);
    return () => {
      socket.off('table:updated', loadTables);
    };
  }, [socket, loadTables]);

  const customerPath = selectedCode ? `/customer/${selectedCode}` : '';
  const customerFullUrl =
    typeof window !== 'undefined' && customerPath ? `${window.location.origin}${customerPath}` : customerPath;

  const handleCopyUrl = async () => {
    if (!customerFullUrl) return;
    try {
      await navigator.clipboard.writeText(customerFullUrl);
      setCopied(true);
      showToast('Customer ordering link copied.', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Could not copy link automatically.', 'error');
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading customer page...</div>;
  }

  if (tables.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-4 max-w-lg mx-auto">
        <div className="w-12 h-12 rounded-xl bg-orange-50 text-orange-700 flex items-center justify-center mx-auto">
          <TableProperties className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900">No Active Tables Available</h2>
          <p className="text-sm text-slate-600">
            Activate or create at least one dining table to preview or launch the customer ordering page.
          </p>
        </div>
        <Link
          to="/admin/tables"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
        >
          Go to Table Management
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Customer Page</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Preview or open the live customer menu and ordering experience for any active table.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Select table for customer view"
            value={selectedCode}
            onChange={(e) => setSelectedCode(e.target.value)}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-900"
          >
            {tables.map((t) => {
              const code = t.uniqueId || t.table_code || `TBL${String(t.id).padStart(3, '0')}`;
              return (
                <option key={t.id} value={code}>
                  {t.name} ({code}) · {t.capacity} seats
                </option>
              );
            })}
          </select>

          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setViewport('mobile')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                viewport === 'mobile' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Mobile
            </button>
            <button
              type="button"
              onClick={() => setViewport('desktop')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                viewport === 'desktop' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              Desktop
            </button>
          </div>

          <button
            type="button"
            onClick={() => setFrameKey((k) => k + 1)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleCopyUrl}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>

          <Link
            to={customerPath}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-orange-700 text-white text-xs font-medium hover:bg-orange-800 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open Full Page
          </Link>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          Active URL:{' '}
          <span className="font-mono text-slate-900 select-all">{customerFullUrl}</span>
        </span>
        <span className="text-slate-500">
          Orders placed here are sent directly to Orders &amp; Kitchen.
        </span>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-100/80 p-3 sm:p-5 flex justify-center">
        <div
          className={`bg-white rounded-2xl border border-slate-300 shadow-sm overflow-hidden transition-all ${
            viewport === 'mobile' ? 'w-full max-w-[400px]' : 'w-full'
          }`}
        >
          <iframe
            key={`${selectedCode}-${frameKey}`}
            src={customerPath}
            title={`Customer Menu Preview - ${selectedCode}`}
            className="w-full h-[76vh] min-h-[580px] border-0 bg-[#FAF9F6]"
          />
        </div>
      </div>
    </div>
  );
}
