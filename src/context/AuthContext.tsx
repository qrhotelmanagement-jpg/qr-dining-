import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { apiFetch, setMemoryToken, setUnauthorizedHandler } from '../utils/api';

interface AdminUser {
  adminId: number;
  email: string;
  name: string;
  role: string;
}

interface AuthContextValue {
  admin: AdminUser | null;
  token: string | null;
  socket: Socket | null;
  socketConnected: boolean;
  realtimeSupported: boolean;
  dbSetupRequired: boolean;
  authLoading: boolean;
  tempAuthBypass: boolean;
  login: (email: string, password: string) => Promise<void>;
  claimAdmin: (name: string, email: string, password: string) => Promise<void>;
  enterTempSession: () => Promise<void>;
  updateCredentials: (input: {
    currentPassword: string;
    email?: string;
    name?: string;
    newPassword?: string;
  }) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isServerlessVercelHost(): boolean {
  return typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [realtimeSupported, setRealtimeSupported] = useState(() => !isServerlessVercelHost());
  const [dbSetupRequired, setDbSetupRequired] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [tempAuthBypass, setTempAuthBypass] = useState(true);

  const socketRef = useRef<Socket | null>(null);
  const realtimeRef = useRef(!isServerlessVercelHost());

  const connectAdminSocket = useCallback((jwtToken: string) => {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    if (!realtimeRef.current) {
      setSocket(null);
      setSocketConnected(false);
      return null;
    }
    const s = io({
      auth: { token: jwtToken },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 3,
    });
    s.on('connect', () => setSocketConnected(true));
    s.on('disconnect', () => setSocketConnected(false));
    socketRef.current = s;
    setSocket(s);
    return s;
  }, []);

  useEffect(() => {
    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, []);

  const enterTempSession = useCallback(async () => {
    const data = await apiFetch<{ token: string; admin: AdminUser }>('/api/auth/temp-session', {
      method: 'POST',
    });
    setMemoryToken(data.token);
    setToken(data.token);
    setAdmin(data.admin);
    connectAdminSocket(data.token);
  }, [connectAdminSocket]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await apiFetch<{
          needsSetup: boolean;
          hasEnvPasscode: boolean;
          tempAuthBypass?: boolean;
          realtime?: boolean;
          dbSetupRequired?: boolean;
        }>('/api/auth/setup-status');
        if (!active) return;
        const canRealtime = status.realtime !== false && !isServerlessVercelHost();
        realtimeRef.current = canRealtime;
        setRealtimeSupported(canRealtime);
        setDbSetupRequired(Boolean(status.dbSetupRequired));
        const bypass = status.tempAuthBypass !== false;
        setTempAuthBypass(bypass);
        if (bypass) {
          const data = await apiFetch<{ token: string; admin: AdminUser }>('/api/auth/temp-session', {
            method: 'POST',
          });
          if (!active) return;
          setMemoryToken(data.token);
          setToken(data.token);
          setAdmin(data.admin);
          connectAdminSocket(data.token);
        }
      } catch {
        if (!active) return;
        setTempAuthBypass(true);
        setAdmin({
          adminId: 0,
          email: 'admin@kaveri.com',
          name: 'Restaurant Owner',
          role: 'owner',
        });
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [connectAdminSocket]);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await apiFetch<{ token: string; admin: AdminUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setMemoryToken(data.token);
      setToken(data.token);
      setAdmin(data.admin);
      connectAdminSocket(data.token);
    },
    [connectAdminSocket]
  );

  const claimAdmin = useCallback(
    async (name: string, email: string, password: string) => {
      const data = await apiFetch<{ token: string; admin: AdminUser }>('/api/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({ name, email, password }),
      });
      setMemoryToken(data.token);
      setToken(data.token);
      setAdmin(data.admin);
      connectAdminSocket(data.token);
    },
    [connectAdminSocket]
  );

  const updateCredentials = useCallback(
    async (input: {
      currentPassword: string;
      email?: string;
      name?: string;
      newPassword?: string;
    }) => {
      const data = await apiFetch<{ token: string; admin: AdminUser }>('/api/auth/credentials', {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
      setMemoryToken(data.token);
      setToken(data.token);
      setAdmin(data.admin);
    },
    []
  );

  const logout = useCallback(() => {
    setMemoryToken(null);
    setToken(null);
    setAdmin(null);
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    setSocket(null);
    setSocketConnected(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(async () => {
      try {
        const status = await apiFetch<{ tempAuthBypass?: boolean }>('/api/auth/setup-status');
        setTempAuthBypass(Boolean(status.tempAuthBypass));
        if (status.tempAuthBypass) {
          const data = await apiFetch<{ token: string; admin: AdminUser }>('/api/auth/temp-session', {
            method: 'POST',
          });
          setMemoryToken(data.token);
          setToken(data.token);
          setAdmin(data.admin);
          connectAdminSocket(data.token);
          return data.token;
        }
      } catch {
        // ignore and fall back to logout
      }
      logout();
      return null;
    });
    return () => setUnauthorizedHandler(null);
  }, [connectAdminSocket, logout]);

  return (
    <AuthContext.Provider
      value={{
        admin,
        token,
        socket,
        socketConnected,
        realtimeSupported,
        dbSetupRequired,
        authLoading,
        tempAuthBypass,
        login,
        claimAdmin,
        enterTempSession,
        updateCredentials,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
