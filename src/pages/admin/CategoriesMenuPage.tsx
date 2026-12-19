import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, CheckCircle2, Plus, Trash2, Upload } from 'lucide-react';
import { DishImage } from '../../components/DishImage';
import { useToast } from '../../context/ToastContext';
import type { Category, MenuItem } from '../../types';
import { apiFetch, formatINR } from '../../utils/api';
import { FOOD_PHOTO_PRESETS } from '../../utils/foodPhotos';

export default function CategoriesMenuPage({ mode }: { mode: 'categories' | 'menu' }) {
  const { showToast } = useToast();

  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Category form state
  const [catEditId, setCatEditId] = useState<number | null>(null);
  const [catEn, setCatEn] = useState('');
  const [catTa, setCatTa] = useState('');
  const [catOrder, setCatOrder] = useState('0');
  const [catImg, setCatImg] = useState('');

  // Dish form state
  const [itemEditId, setItemEditId] = useState<number | null>(null);
  const [itemCatId, setItemCatId] = useState('');
  const [itemEn, setItemEn] = useState('');
  const [itemTa, setItemTa] = useState('');
  const [descEn, setDescEn] = useState('');
  const [descTa, setDescTa] = useState('');
  const [price, setPrice] = useState('');
  const [prepMins, setPrepMins] = useState('15');
  const [itemImg, setItemImg] = useState('');
  const [isPopular, setIsPopular] = useState(false);
  const [isRecommended, setIsRecommended] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [seedingChennai, setSeedingChennai] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, mRes] = await Promise.all([
        apiFetch<{ categories: Category[] }>('/api/admin/categories'),
        apiFetch<{ items: MenuItem[] }>('/api/admin/menu'),
      ]);
      setCategories(cRes.categories);
      setItems(mRes.items);
      if (!itemCatId && cRes.categories[0]) {
        setItemCatId(String(cRes.categories[0].id));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load menu data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [itemCatId, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleUpload = async (file: File, target: 'cat' | 'item') => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await apiFetch<{ url: string }>('/api/admin/upload', {
        method: 'POST',
        body: fd,
      });
      if (target === 'cat') setCatImg(res.url);
      else setItemImg(res.url);
      showToast('Image uploaded.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name_en: catEn,
        name_ta: catTa,
        display_order: Number(catOrder) || 0,
        image_url: catImg,
      };
      if (catEditId) {
        await apiFetch(`/api/admin/categories/${catEditId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast('Category updated.', 'success');
      } else {
        await apiFetch('/api/admin/categories', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Category created.', 'success');
      }
      setCatEditId(null);
      setCatEn('');
      setCatTa('');
      setCatOrder('0');
      setCatImg('');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save category.', 'error');
    }
  };

  const saveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        category_id: Number(itemCatId),
        name_en: itemEn,
        name_ta: itemTa,
        description_en: descEn,
        description_ta: descTa,
        price: Number(price) || 0,
        prep_duration_mins: Number(prepMins) || 15,
        image_url: itemImg,
        is_popular: isPopular,
        is_recommended: isRecommended,
      };
      if (itemEditId) {
        await apiFetch(`/api/admin/menu/${itemEditId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast('Dish updated.', 'success');
      } else {
        await apiFetch('/api/admin/menu', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Dish added to menu.', 'success');
      }
      setItemEditId(null);
      setItemEn('');
      setItemTa('');
      setDescEn('');
      setDescTa('');
      setPrice('');
      setPrepMins('15');
      setItemImg('');
      setIsPopular(false);
      setIsRecommended(false);
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save dish.', 'error');
    }
  };

  const toggleItemFlag = async (item: MenuItem, field: 'is_available' | 'is_active') => {
    const nextValue = item[field] !== 1;
    try {
      await apiFetch(`/api/admin/menu/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextValue }),
      });
      if (field === 'is_available') {
        showToast(
          `${item.name_en} marked as ${nextValue ? 'Available' : 'Unavailable'}.`,
          nextValue ? 'success' : 'info'
        );
      } else {
        showToast(
          `${item.name_en} ${nextValue ? 'restored to menu' : 'archived'}.`,
          'info'
        );
      }
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const deleteMenuItem = async (item: MenuItem) => {
    if (deletingItemId !== null) return;
    setDeletingItemId(item.id);
    try {
      await apiFetch<{ deleted: boolean }>(`/api/admin/menu/${item.id}`, {
        method: 'DELETE',
      });
      if (itemEditId === item.id) {
        setItemEditId(null);
        setItemEn('');
        setItemTa('');
        setDescEn('');
        setDescTa('');
        setPrice('');
        setPrepMins('15');
        setItemImg('');
        setIsPopular(false);
        setIsRecommended(false);
      }
      setConfirmDeleteId(null);
      showToast(`${item.name_en} deleted permanently.`, 'success');
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete menu item.', 'error');
    } finally {
      setDeletingItemId(null);
    }
  };

  const toggleCatActive = async (cat: Category) => {
    try {
      await apiFetch(`/api/admin/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: cat.is_active !== 1 }),
      });
      loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const addChennaiPack = async () => {
    if (seedingChennai) return;
    setSeedingChennai(true);
    try {
      const res = await apiFetch<{ addedCount: number; totalCount: number }>(
        '/api/admin/menu/chennai-pack',
        { method: 'POST' }
      );
      showToast(
        res.addedCount > 0
          ? `Added ${res.addedCount} Chennai style dishes with photos.`
          : 'All 12 Chennai style dishes are already on your menu.',
        'success'
      );
      loadAll();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to add Chennai style dishes.',
        'error'
      );
    } finally {
      setSeedingChennai(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading catalog...</div>;
  }

  if (mode === 'categories') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Category Management</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Organize bilingual English and Tamil food sections and display ordering.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl self-start">
            <Link
              to="/admin/menu"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              Dishes ({items.length})
            </Link>
            <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white">
              Categories ({categories.length})
            </span>
            <Link
              to="/admin/stock"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              Availability
            </Link>
          </div>
        </div>

        <form onSubmit={saveCategory} className="rounded-xl border border-slate-200 bg-white p-5 grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">English Name</label>
            <input
              type="text"
              required
              value={catEn}
              onChange={(e) => setCatEn(e.target.value)}
              placeholder="e.g. Desserts"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tamil Name (தமிழ்)</label>
            <input
              type="text"
              required
              value={catTa}
              onChange={(e) => setCatTa(e.target.value)}
              placeholder="எ.கா. இனிப்புகள்"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Display Order</label>
            <input
              type="number"
              min={0}
              value={catOrder}
              onChange={(e) => setCatOrder(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Image URL or Upload</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={catImg}
                onChange={(e) => setCatImg(e.target.value)}
                placeholder="/uploads/..."
                className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 text-xs"
              />
              <label className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer flex items-center">
                <Upload className="w-4 h-4 text-slate-600" />
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0], 'cat')}
                />
              </label>
            </div>
          </div>
          <button
            type="submit"
            disabled={uploading}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            <Plus className="w-4 h-4" />
            {catEditId ? 'Update Category' : 'Add Category'}
          </button>
        </form>

        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">Order</th>
                <th className="py-3 px-4 font-medium">English Name</th>
                <th className="py-3 px-4 font-medium">Tamil Name</th>
                <th className="py-3 px-4 font-medium">Dishes</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categories.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{c.display_order}</td>
                  <td className="py-3 px-4 font-semibold text-slate-900">{c.name_en}</td>
                  <td className="py-3 px-4 text-slate-700">{c.name_ta}</td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{c.item_count || 0}</td>
                  <td className="py-3 px-4 text-xs font-semibold">
                    <span className={c.is_active ? 'text-emerald-700' : 'text-slate-500'}>
                      {c.is_active ? 'Active' : 'Hidden'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCatEditId(c.id);
                        setCatEn(c.name_en);
                        setCatTa(c.name_ta);
                        setCatOrder(String(c.display_order));
                        setCatImg(c.image_url);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleCatActive(c)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                    >
                      {c.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Food Menu Management</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Manage bilingual dishes, INR prices, preparation durations, and real-time kitchen availability.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            disabled={seedingChennai}
            onClick={addChennaiPack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-orange-300 bg-orange-50 text-orange-800 text-xs font-semibold hover:bg-orange-100 disabled:opacity-60"
          >
            <Plus className="w-3.5 h-3.5" />
            {seedingChennai ? 'Adding Chennai Dishes...' : 'Add 12 Chennai Dishes'}
          </button>
          <div className="inline-flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl">
            <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white">
              Dishes ({items.length})
            </span>
            <Link
              to="/admin/categories"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              Categories ({categories.length})
            </Link>
            <Link
              to="/admin/stock"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              Availability
            </Link>
          </div>
        </div>
      </div>

      {/* Add / Edit Dish Form */}
      <form onSubmit={saveItem} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">
          {itemEditId ? 'Edit Menu Item' : 'Add New Menu Item'}
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
            <select
              required
              value={itemCatId}
              onChange={(e) => setItemCatId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name_en}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Dish Name (English)</label>
            <input
              type="text"
              required
              value={itemEn}
              onChange={(e) => setItemEn(e.target.value)}
              placeholder="e.g. Madurai Kari Dosa"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Dish Name (Tamil)</label>
            <input
              type="text"
              required
              value={itemTa}
              onChange={(e) => setItemTa(e.target.value)}
              placeholder="மதுரை கறி தோசை"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Price (INR)</label>
              <input
                type="number"
                required
                min={0}
                step="1"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="240"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Prep (min)</label>
              <input
                type="number"
                required
                min={1}
                max={180}
                value={prepMins}
                onChange={(e) => setPrepMins(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <input
            type="text"
            value={descEn}
            onChange={(e) => setDescEn(e.target.value)}
            placeholder="English description..."
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm"
          />
          <input
            type="text"
            value={descTa}
            onChange={(e) => setDescTa(e.target.value)}
            placeholder="Tamil description..."
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm"
          />
          <div className="flex gap-2">
            <div className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 shrink-0 bg-stone-100">
              <DishImage src={itemImg} alt={itemEn || 'Dish preview'} />
            </div>
            <input
              type="text"
              value={itemImg}
              onChange={(e) => setItemImg(e.target.value)}
              placeholder="Image URL, upload, or pick below"
              className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <label className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer flex items-center gap-1 text-xs font-medium text-slate-700 shrink-0">
              <Upload className="w-3.5 h-3.5" />
              Upload
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0], 'item')}
              />
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-slate-600">
            Quick Dish Photos (optional — click any photo to attach, or leave blank for auto-matched dish photo):
          </p>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {FOOD_PHOTO_PRESETS.map((preset) => {
              const selected = itemImg === preset.url;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setItemImg(preset.url)}
                  className={`flex items-center gap-2 pr-2.5 pl-1 py-1 rounded-xl border text-xs whitespace-nowrap shrink-0 transition-colors ${
                    selected
                      ? 'border-orange-600 bg-orange-50 text-orange-950 font-semibold'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <img
                    src={preset.url}
                    alt={preset.label}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-lg object-cover shrink-0"
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <div className="flex items-center gap-5 text-xs font-medium text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isPopular}
                onChange={(e) => setIsPopular(e.target.checked)}
                className="rounded border-slate-300"
              />
              Mark Popular
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isRecommended}
                onChange={(e) => setIsRecommended(e.target.checked)}
                className="rounded border-slate-300"
              />
              Chef Recommended
            </label>
          </div>

          <div className="flex items-center gap-2">
            {itemEditId ? (
              <button
                type="button"
                onClick={() => {
                  setItemEditId(null);
                  setItemEn('');
                  setItemTa('');
                  setDescEn('');
                  setDescTa('');
                  setPrice('');
                  setItemImg('');
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
            ) : null}
            <button
              type="submit"
              disabled={uploading}
              className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
            >
              {itemEditId ? 'Save Dish Changes' : 'Add Dish to Menu'}
            </button>
          </div>
        </div>
      </form>

      {/* Menu Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">Dish</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium">Price</th>
                <th className="py-3 px-4 font-medium">Prep</th>
                <th className="py-3 px-4 font-medium">Availability</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-10 rounded-lg overflow-hidden bg-stone-100 shrink-0">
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
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums">
                    {item.prep_duration_mins}m
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="space-y-0.5">
                      <span
                        className={`font-semibold ${
                          item.is_available ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {item.is_available ? 'Available' : 'Unavailable'}
                      </span>
                      {!item.is_active ? (
                        <p className="text-[11px] font-medium text-slate-500">Archived</p>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => toggleItemFlag(item, 'is_available')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap ${
                          item.is_available
                            ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        {item.is_available ? (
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
                      <button
                        type="button"
                        onClick={() => {
                          setItemEditId(item.id);
                          setItemCatId(String(item.category_id));
                          setItemEn(item.name_en);
                          setItemTa(item.name_ta);
                          setDescEn(item.description_en);
                          setDescTa(item.description_ta);
                          setPrice(String(item.price));
                          setPrepMins(String(item.prep_duration_mins));
                          setItemImg(item.image_url);
                          setIsPopular(item.is_popular === 1);
                          setIsRecommended(item.is_recommended === 1);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleItemFlag(item, 'is_active')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {item.is_active ? 'Archive' : 'Restore'}
                      </button>
                      {confirmDeleteId === item.id ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingItemId === item.id}
                            onClick={() => deleteMenuItem(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60 whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {deletingItemId === item.id ? 'Deleting...' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingItemId === item.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
