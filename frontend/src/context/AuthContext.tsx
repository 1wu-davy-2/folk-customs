import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, hasSessionHint, refreshSession } from '../api';
import type { RegisterResponse, UserPrivate } from '../types';

interface AuthContextValue {
  user: UserPrivate | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<UserPrivate>;
  register: (username: string, email: string, phone: string, password: string) => Promise<RegisterResponse>;
  verifyEmail: (email: string, code: string) => Promise<UserPrivate>;
  resendCode: (email: string, purpose: 'register' | 'reset') => Promise<string>;
  forgotPassword: (email: string) => Promise<string>;
  resetPassword: (email: string, code: string, password: string) => Promise<string>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  updateUser: (user: UserPrivate) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPrivate | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await api.auth.me();
      if (res.user) {
        setUser(res.user);
        return;
      }
      // access token 过期但浏览器还留着长期 refresh token 时，静默续期。
      if (!hasSessionHint()) {
        setUser(null);
        return;
      }
      const renewed = await refreshSession();
      setUser(renewed?.user ?? null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onExpired = () => setUser(null);
    window.addEventListener('guatian:auth-expired', onExpired);
    return () => window.removeEventListener('guatian:auth-expired', onExpired);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.auth.login(email, password);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (username: string, email: string, phone: string, password: string) => {
      return api.auth.register(username, email, phone, password);
    },
    [],
  );

  const verifyEmail = useCallback(async (email: string, code: string) => {
    const res = await api.auth.verifyEmail(email, code);
    setUser(res.user);
    return res.user;
  }, []);

  const resendCode = useCallback(async (email: string, purpose: 'register' | 'reset') => {
    const res = await api.auth.resendCode(email, purpose);
    return res.message;
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    const res = await api.auth.forgotPassword(email);
    return res.message;
  }, []);

  const resetPassword = useCallback(async (email: string, code: string, password: string) => {
    const res = await api.auth.resetPassword(email, code, password);
    setUser(null);
    return res.message;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const updateUser = useCallback((next: UserPrivate) => setUser(next), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      login,
      register,
      verifyEmail,
      resendCode,
      forgotPassword,
      resetPassword,
      logout,
      refresh,
      updateUser,
    }),
    [
      user,
      loading,
      login,
      register,
      verifyEmail,
      resendCode,
      forgotPassword,
      resetPassword,
      logout,
      refresh,
      updateUser,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}