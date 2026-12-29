import { useState, type FormEvent } from 'react';
import { ArrowRight, Loader2, Mail } from 'lucide-react';
import { validateEmail } from '../../../shared/validation';

interface LoginPageProps {
  deploymentMode: 'enterprise' | 'personal';
  onLogin: (email: string) => Promise<void>;
}

export function LoginPage({ deploymentMode, onLogin }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const check = validateEmail(email);
    if (!check.ok) {
      setError(check.error ?? 'Please enter a valid email address.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await onLogin(check.normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-14 px-6 border-b border-slate-200 bg-white flex items-center justify-between shrink-0">
        <a
          href="/"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            setEmail('');
            setError(null);
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 hover:text-blue-700 transition-colors"
        >
          Kinex
        </a>
        <span className="text-xs font-medium text-slate-500">
          {deploymentMode === 'enterprise' ? 'Enterprise' : 'Personal'}
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm bg-white border border-slate-200 rounded-lg p-7 shadow-xs space-y-6">
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
              Sign in to Kinex
            </h1>
            <p className="text-sm text-slate-600">
              Enter your email address to access your workspace.
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email-input"
                className="block text-xs font-medium text-slate-700"
              >
                Email address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-email-input"
                  name="email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  required
                  value={email}
                  disabled={submitting}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="you@company.com"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'login-email-error' : undefined}
                  className={`w-full pl-9 pr-3 py-2.5 text-sm bg-white border rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:opacity-60 ${
                    error ? 'border-red-500 focus:border-red-500' : 'border-slate-300 focus:border-blue-600'
                  }`}
                />
              </div>
              {error && (
                <p id="login-email-error" role="alert" className="text-xs text-red-700">
                  {error}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Signing in…</span>
                </>
              ) : (
                <>
                  <span>Sign in</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <p className="text-[11px] leading-snug text-slate-500 border-t border-slate-100 pt-4">
            No password required. Sessions are kept in memory and expire automatically.
          </p>
        </div>
      </main>
    </div>
  );
}
