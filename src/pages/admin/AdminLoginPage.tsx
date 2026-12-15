import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, Database, Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiFetch } from '../../utils/api';

const GRANT_SQL = `GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;`;

export default function AdminLoginPage() {
  const { admin, authLoading, tempAuthBypass, dbSetupRequired, login, claimAdmin, enterTempSession } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [hasEnvPasscode, setHasEnvPasscode] = useState(false);
  const [needsDbGrant, setNeedsDbGrant] = useState(dbSetupRequired);
  const [copiedSql, setCopiedSql] = useState(false);

  const [name, setName] = useState('Restaurant Owner');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [restaurantName, setRestaurantName] = useState('');

  useEffect(() => {
    if (admin) {
      navigate('/admin', { replace: true });
    }
  }, [admin, navigate]);

  const checkSetupStatus = useCallback(() => {
    setChecking(true);
    setError('');
    apiFetch<{ needsSetup: boolean; hasEnvPasscode: boolean; dbSetupRequired?: boolean }>('/api/auth/setup-status')
      .then((d) => {
        setNeedsDbGrant(Boolean(d.dbSetupRequired));
        setNeedsSetup(d.needsSetup);
        setHasEnvPasscode(d.hasEnvPasscode);
        if (!d.dbSetupRequired && dbSetupRequired) {
          window.location.reload();
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to connect to database.');
      })
      .finally(() => setChecking(false));
  }, [dbSetupRequired]);

  useEffect(() => {
    checkSetupStatus();
    apiFetch<{ settings: { name?: string } | null }>('/api/public/settings')
      .then((d) => {
        if (d.settings?.name) {
          setRestaurantName(d.settings.name);
          document.title = `${d.settings.name} — Admin Sign In`;
        }
      })
      .catch(() => {});
  }, [checkSetupStatus]);

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(GRANT_SQL);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleGeneratePassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
    const bytes = new Uint32Array(14);
    window.crypto.getRandomValues(bytes);
    const generated = Array.from(bytes, (b) => chars[b % chars.length]).join('');
    setPassword(generated);
    setShowPassword(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (needsSetup) {
        await claimAdmin(name, email, password);
        showToast('Owner account created and signed in.', 'success');
      } else {
        await login(email, password);
        showToast('Signed in to Restaurant Command Suite.', 'success');
      }
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center">
              {needsDbGrant ? (
                <Database className="w-5 h-5" />
              ) : needsSetup ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              {checking
                ? 'Checking Console Access...'
                : needsDbGrant
                  ? 'Finish Supabase Setup'
                  : needsSetup
                    ? 'Initial Owner Setup'
                    : restaurantName
                      ? `${restaurantName} Admin Sign In`
                      : 'Restaurant Admin Sign In'}
            </h1>
            <p className="text-sm text-slate-600">
              {needsDbGrant
                ? 'Run this one-time permission SQL in your Supabase Dashboard → SQL Editor, then click Retry Connection.'
                : needsSetup
                  ? 'Claim the initial owner account to secure your Admin, Kitchen, and Cashier workspace.'
                  : hasEnvPasscode
                    ? 'Enter your configured administrator passcode or email credentials.'
                    : 'Sign in with your administrator credentials to manage orders, kitchen, and billing.'}
            </p>
          </div>

          {error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          ) : null}

          {!checking && needsDbGrant ? (
            <div className="space-y-4">
              <pre className="rounded-xl bg-slate-900 text-slate-100 p-4 text-xs font-mono overflow-x-auto leading-relaxed">
                {GRANT_SQL}
              </pre>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="flex-1 inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50"
                >
                  {copiedSql ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  {copiedSql ? 'Copied SQL' : 'Copy SQL'}
                </button>
                <button
                  type="button"
                  onClick={checkSetupStatus}
                  className="flex-1 inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                >
                  <RefreshCw className="w-4 h-4" />
                  Retry Connection
                </button>
              </div>
            </div>
          ) : !checking && !authLoading && tempAuthBypass ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                Temporary open access is active. No admin email or password is required right now.
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setError('');
                  try {
                    await enterTempSession();
                    navigate('/admin', { replace: true });
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Failed to enter admin console.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Opening Console...' : 'Enter Admin Console'}
              </button>
            </div>
          ) : !checking && error && !needsSetup && !tempAuthBypass && !hasEnvPasscode ? (
            <button
              type="button"
              onClick={checkSetupStatus}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Retry Connection
            </button>
          ) : !checking && !authLoading ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              {needsSetup ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Owner Full Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Karthik Sundaram"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              ) : null}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Admin Email {hasEnvPasscode && !needsSetup ? '(optional with passcode)' : ''}
                </label>
                <input
                  type="email"
                  required={!hasEnvPasscode}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@restaurant.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    {needsSetup ? 'Create Password (min. 8 characters)' : 'Password'}
                  </label>
                  {needsSetup ? (
                    <button
                      type="button"
                      onClick={handleGeneratePassword}
                      className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:text-orange-800"
                    >
                      <KeyRound className="w-3 h-3" />
                      Generate strong password
                    </button>
                  ) : null}
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={needsSetup ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {submitting
                  ? 'Authenticating...'
                  : needsSetup
                    ? 'Claim Owner Account & Enter'
                    : 'Sign In to Dashboard'}
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}
