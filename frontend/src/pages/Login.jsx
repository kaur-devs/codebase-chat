import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

export default function Login() {
  const { login } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  // login() redirects away on success, so pending is only cleared on failure.
  // The backend may be cold here -- this is the first request a visitor makes
  // and it can take over a minute -- so the button has to say something.
  async function handleLogin() {
    setPending(true);
    setError('');
    try {
      await login();
    } catch (err) {
      setError(err.message || 'Could not reach the server. Please try again.');
      setPending(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 flex items-center justify-center">
      <div className="text-center max-w-sm mx-4">
        <div className="w-16 h-16 rounded-2xl bg-violet-500/10 flex items-center justify-center mx-auto mb-6">
          <span className="text-3xl font-bold text-violet-400">&lt;/&gt;</span>
        </div>

        <h1 className="text-2xl font-semibold text-zinc-100 mb-2">Codebase Chat</h1>
        <p className="text-sm text-zinc-500 mb-8 leading-relaxed">
          Chat with any GitHub repository. Ask questions about the code, understand how things work, find what you're looking for.
        </p>

        <button
          onClick={handleLogin}
          disabled={pending}
          className="inline-flex items-center gap-2 px-6 py-2.5 bg-zinc-100 text-zinc-900 text-sm font-medium rounded-lg hover:bg-white transition-colors cursor-pointer disabled:cursor-wait disabled:opacity-70 disabled:hover:bg-zinc-100"
        >
          {pending ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <GitHubIcon />
          )}
          {pending ? 'Connecting...' : 'Sign in with GitHub'}
        </button>

        {error && (
          <p className="mt-4 text-xs leading-relaxed text-red-400">{error}</p>
        )}

        <p className="text-xs text-zinc-600 mt-4">
          We request repo access to index your private repositories.
        </p>
      </div>
    </div>
  );
}
