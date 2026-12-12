import { useEffect, useState } from 'react';
import { KeyRound, Save, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { RestaurantSettings } from '../../types';
import { apiFetch } from '../../utils/api';

export default function SettingsPage() {
  const { admin, updateCredentials } = useAuth();
  const { showToast } = useToast();
  const [form, setForm] = useState<RestaurantSettings | null>(null);
  const [saving, setSaving] = useState(false);

  const [adminName, setAdminName] = useState(admin?.name || 'Restaurant Owner');
  const [adminEmail, setAdminEmail] = useState(admin?.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingCreds, setSavingCreds] = useState(false);

  useEffect(() => {
    if (admin) {
      setAdminName(admin.name);
      setAdminEmail(admin.email);
    }
  }, [admin]);

  useEffect(() => {
    apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings')
      .then((d) => setForm(d.settings))
      .catch(() => {});
  }, []);

  const uploadFile = async (file: File, field: 'logo_url' | 'upi_qr_url') => {
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await apiFetch<{ url: string }>('/api/admin/upload', { method: 'POST', body: fd });
      setForm((prev) => (prev ? { ...prev, [field]: res.url } : prev));
      showToast('Image uploaded. Remember to click Save Settings.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          name: (form.name || '').trim(),
          tamil_name: (form.tamil_name || '').trim(),
          logo_url: form.logo_url || '',
          address: (form.address || '').trim(),
          phone: (form.phone || '').trim(),
          email: form.email || '',
          tax_percent: Number(form.tax_percent) || 0,
          service_charge_percent: Number(form.service_charge_percent) || 0,
          upi_id: form.upi_id || '',
          upi_qr_url: form.upi_qr_url || '',
          invoice_footer: form.invoice_footer || '',
          default_language: form.default_language || 'en',
          opening_hours: form.opening_hours || '',
        }),
      });
      setForm(res.settings);
      window.dispatchEvent(new CustomEvent('kaveri:settings-updated', { detail: res.settings }));
      showToast('Restaurant settings saved and synced across admin console, customer menu, QR stands, and invoices.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!form) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading settings...</div>;
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Restaurant Settings</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Brand identity, tax & service charge percentages, UPI details, and invoice footer persisted across all surfaces.
        </p>
      </div>

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Restaurant Name (English)</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Restaurant Name (Tamil)</label>
            <input
              type="text"
              required
              value={form.tamil_name}
              onChange={(e) => setForm({ ...form, tamil_name: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
            <input
              type="text"
              required
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Street Address</label>
          <input
            type="text"
            required
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tax / GST (%)</label>
            <input
              type="number"
              step="0.1"
              min={0}
              max={50}
              value={form.tax_percent}
              onChange={(e) => setForm({ ...form, tax_percent: Number(e.target.value) })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Service Charge (%)</label>
            <input
              type="number"
              step="0.1"
              min={0}
              max={30}
              value={form.service_charge_percent}
              onChange={(e) => setForm({ ...form, service_charge_percent: Number(e.target.value) })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default Language</label>
            <select
              value={form.default_language}
              onChange={(e) => setForm({ ...form, default_language: e.target.value as 'en' | 'ta' })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-white"
            >
              <option value="en">English (EN)</option>
              <option value="ta">Tamil (தமிழ்)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Merchant UPI ID</label>
            <input
              type="text"
              value={form.upi_id || ''}
              onChange={(e) => setForm({ ...form, upi_id: e.target.value })}
              placeholder="merchant@okicici"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Opening Hours</label>
            <input
              type="text"
              value={form.opening_hours}
              onChange={(e) => setForm({ ...form, opening_hours: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Restaurant Logo Image</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={form.logo_url}
                onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
                placeholder="/uploads/..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
              />
              <label className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer flex items-center gap-1 text-xs font-medium">
                <Upload className="w-3.5 h-3.5" />
                Upload
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && uploadFile(e.target.files[0], 'logo_url')}
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Static UPI QR Image (Optional)</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={form.upi_qr_url || ''}
                onChange={(e) => setForm({ ...form, upi_qr_url: e.target.value })}
                placeholder="Auto-generated from UPI ID if empty"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
              />
              <label className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer flex items-center gap-1 text-xs font-medium">
                <Upload className="w-3.5 h-3.5" />
                Upload
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && uploadFile(e.target.files[0], 'upi_qr_url')}
                />
              </label>
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Footer Message</label>
          <textarea
            rows={2}
            value={form.invoice_footer || ''}
            onChange={(e) => setForm({ ...form, invoice_footer: e.target.value })}
            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
          />
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {admin && admin.adminId > 0 ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingCreds(true);
            try {
              await updateCredentials({
                currentPassword,
                email: adminEmail,
                name: adminName,
                newPassword: newPassword || undefined,
              });
              setCurrentPassword('');
              setNewPassword('');
              showToast('Admin login credentials updated.', 'success');
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Failed to update credentials.', 'error');
            } finally {
              setSavingCreds(false);
            }
          }}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-700" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">Admin Login Credentials</h3>
              <p className="text-xs text-slate-600">
                Change your admin email or password anytime after entering your current password.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Admin Name</label>
              <input
                type="text"
                required
                minLength={2}
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Admin Email</label>
              <input
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Password (optional, min. 6 chars)
              </label>
              <input
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Leave blank to keep current"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="submit"
              disabled={savingCreds}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              <KeyRound className="w-4 h-4" />
              {savingCreds ? 'Updating...' : 'Update Login Credentials'}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
