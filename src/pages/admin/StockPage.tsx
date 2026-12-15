import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, CheckCircle2, Package, RefreshCw, Search, UtensilsCrossed } from 'lucide-react';
import { DishImage } from '../../components/DishImage';
import { useToast } from '../../context/ToastContext';
import type { MenuItem } from '../../types';
import { apiFetch, formatINR } from '../../utils/api';

export default function StockPage() {
  const { showToast } = useToast();

  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'unavailable' | 'available' | 'archived'>('all');
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadMenu = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: MenuItem[] }>('/api/admin/menu');
      setItems(res.items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load menu availability.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadMenu();
  }, [loadMenu]);

  const counts = useMemo(() => {
    const active = items.filter((i) => i.is_active === 1);
    const unavailable = active.filter((i) => i.is_available !== 1).length;
    const available = active.filter((i) => i.is_available === 1).length;
    const archived = items.filter((i) => i.is_active !== 1).length;
    return { all: active.length, unavailable, available, archived };
  }, [items]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'archived') {
        if (item.is_active === 1) return false;
      } else {
        if (item.is_active !== 1) return false;
        if (filter === 'unavailable' && item.is_available === 1) return false;
        if (filter === 'available' && item.is_available !== 1) return false;
      }

      if (!q) return true;
      return (
        item.name_en.toLowerCase().includes(q) ||
        item.name_ta.toLowerCase().includes(q) ||
        (item.category_name_en || '').toLowerCase().includes(q)
      );
    });
  }, [items, filter, search]);

  const toggleAvailability = async (item: MenuItem) => {
    if (busyId !== null) return;
    setBusyId(item.id);
    const nextAvailable = item.is_available !== 1;
    try {
      await apiFetch(`/api/admin/menu/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_available: nextAvailable }),
      });
      setItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, is_available: nextAvailable ? 1 : 0 } : m))
      );
      window.dispatchEvent(new CustomEvent('kaveri:stock-updated'));
      showToast(
        `${item.name_en} marked as ${nextAvailable ? 'Available' : 'Unavailable'}.`,
        nextAvailable ? 'success' : 'info'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update dish availability.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading dish availability...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Dish Availability Control
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Toggle individual dishes between Available and Unavailable across customer QR menus and Take Away.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start">
          <button
            type="button"
            onClick={loadMenu}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <Link
            to="/admin/menu"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            Edit Menu Items
          </Link>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`text-left rounded-xl border p-4 bg-white transition-colors ${
            filter === 'all' ? 'border-slate-900' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Active Menu Dishes</p>
          <p className="font-mono text-2xl font-semibold text-slate-950 mt-1 tabular-nums">
            {counts.all}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setFilter('available')}
          className={`text-left rounded-xl border p-4 bg-white transition-colors ${
            filter === 'available' ? 'border-emerald-600' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Available (Orderable)</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 mt-1 tabular-nums">
            {counts.available}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setFilter('unavailable')}
          className={`text-left rounded-xl border p-4 bg-white transition-colors ${
            filter === 'unavailable'
              ? 'border-amber-500'
              : counts.unavailable > 0
                ? 'border-amber-300'
                : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Unavailable Dishes</p>
          <p className="font-mono text-2xl font-semibold text-amber-700 mt-1 tabular-nums">
            {counts.unavailable}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setFilter('archived')}
          className={`text-left rounded-xl border p-4 bg-white transition-colors ${
            filter === 'archived' ? 'border-slate-900' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Archived Dishes</p>
          <p className="font-mono text-2xl font-semibold text-slate-600 mt-1 tabular-nums">
            {counts.archived}
          </p>
        </button>
      </div>

      {/* Search & List */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes or categories..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div className="inline-flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl self-start">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'unavailable', label: `Unavailable (${counts.unavailable})` },
                { id: 'available', label: `Available (${counts.available})` },
                { id: 'archived', label: 'Archived' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  filter === tab.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {visibleItems.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-sm text-slate-500">
            <Package className="w-8 h-8 text-slate-300 mx-auto" />
            <p>
              {filter === 'unavailable'
                ? 'All active dishes are currently available.'
                : 'No matching dishes found.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">Dish</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Price</th>
                  <th className="py-3 px-4 font-medium">Availability</th>
                  <th className="py-3 px-4 font-medium text-right">Quick Toggle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleItems.map((item) => {
                  const isAvailable = item.is_available === 1;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-10 rounded-lg overflow-hidden bg-stone-100 shrink-0">
                            <DishImage
                              src={item.image_url}
                              alt={item.name_en}
                              categoryName={item.category_name_en}
                            />
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900">{item.name_en}</p>
                            <p className="text-xs text-slate-500">{item.name_ta}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{item.category_name_en}</td>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(item.price)}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            isAvailable ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {isAvailable ? 'Available' : 'Unavailable'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => toggleAvailability(item)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
                            isAvailable
                              ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          {isAvailable ? (
                            <>
                              <Ban className="w-3.5 h-3.5" />
                              Mark Unavailable
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Mark Available
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
