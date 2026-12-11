'use client';

import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { Lock, LogOut } from 'lucide-react';

export function AdminAuthGate({ children }: { children: ReactNode }) {
  const [checked, setChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authRequired, setAuthRequired] = useState(true);
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/auth');
      const data = await res.json();
      setAuthenticated(Boolean(data.authenticated));
      setAuthRequired(Boolean(data.authRequired));
    } catch {
      setAuthenticated(false);
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }
      setAuthenticated(true);
      setToken('');
    } catch {
      setError('Network error authenticating');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/admin/auth', { method: 'DELETE' });
    setAuthenticated(false);
  }

  if (!checked) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center text-sm text-slate-600">
        Verifying admin session...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <form
          onSubmit={handleLogin}
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2.5 text-slate-900">
            <Lock className="h-5 w-5 text-teal-700" aria-hidden="true" />
            <h1 className="text-lg font-bold">GTM Ops Console Sign-In</h1>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Enter your configured <code>ADMIN_API_TOKEN</code> from <code>.env</code> to access lead
            PII, scoring simulation, outbound targets, and DPDP deletion controls.
          </p>
          {error ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
              {error}
            </div>
          ) : null}
          <div>
            <label htmlFor="admin-token" className="block text-xs font-medium text-slate-700">
              Admin API Token
            </label>
            <input
              id="admin-token"
              type="password"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste ADMIN_API_TOKEN..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {submitting ? 'Signing in...' : 'Unlock Ops Console'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div>
      {authRequired ? (
        <div className="border-b border-slate-200 bg-slate-50">
          <div className="mx-auto max-w-6xl px-4 py-1.5 flex items-center justify-end">
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
            >
              <LogOut className="h-3 w-3" aria-hidden="true" />
              Lock Ops Console
            </button>
          </div>
        </div>
      ) : null}
      {children}
    </div>
  );
}
