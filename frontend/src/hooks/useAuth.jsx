import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiGet } from '../lib/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      setLoading(false);
      return;
    }

    apiGet('/auth/me')
      .then(setUser)
      .catch(() => {
        localStorage.removeItem('token');
      })
      .finally(() => setLoading(false));
  }, []);

  // Returns the promise so the caller can show a pending state and surface
  // failures. Previously a rejection here was swallowed, so a cold or down
  // backend made the sign-in button look inert -- click, and nothing at all.
  const login = useCallback(async () => {
    const data = await apiGet('/auth/login');
    window.location.href = data.url;
  }, []);

  const handleCallback = useCallback(async (code, state) => {
    const query = new URLSearchParams({ code });
    if (state) query.set('state', state);
    const data = await apiGet(`/auth/callback?${query}`);
    localStorage.setItem('token', data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('token');
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, handleCallback }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
