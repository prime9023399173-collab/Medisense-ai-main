import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, getToken, setToken } from '../services/api';
import type { AuthUser, HospitalInfo } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  hospital: HospitalInfo | null;
  loading: boolean;
  login: (email: string, password: string, hospitalCode?: string) => Promise<any>;
  loginWithToken: (payload: { token: string; user: AuthUser; hospital: HospitalInfo }) => void;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hospital, setHospital] = useState<HospitalInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      setHospital(null);
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest('/api/auth/me');
      setUser(data.user);
      setHospital(data.hospital);
    } catch {
      setToken(null);
      setUser(null);
      setHospital(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const login = async (email: string, password: string, hospitalCode?: string) => {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: { email, password, hospitalCode, deviceName: navigator.userAgent.slice(0, 60), deviceType: 'web' },
    });
    setToken(data.token);
    setUser(data.user);
    setHospital(data.hospital);
    return data;
  };

  const loginWithToken = (payload: { token: string; user: AuthUser; hospital: HospitalInfo }) => {
    setToken(payload.token);
    setUser(payload.user);
    setHospital(payload.hospital);
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setToken(null);
    setUser(null);
    setHospital(null);
  };

  return (
    <AuthContext.Provider value={{ user, hospital, loading, login, loginWithToken, logout, refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
