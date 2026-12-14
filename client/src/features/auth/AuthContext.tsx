import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, onUnauthorized, tokenStore } from '../../services/api';
import type { User } from '../../types';

interface Session {
  user: User;
  permissions: string[];
}

type AuthState =
  | { status: 'loading' }
  | { status: 'offline'; error: unknown }
  | { status: 'signedOut' }
  | ({ status: 'signedIn' } & Session);

interface Auth {
  state: AuthState;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  restore: () => Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const restore = useCallback(async () => {
    if (!tokenStore.get()) return setState({ status: 'signedOut' });
    setState({ status: 'loading' });
    try {
      const session = await api<Session>('/auth/me');
      setState({ status: 'signedIn', ...session });
    } catch (error) {
      // Keep the login if the server is only temporarily unreachable.
      setState(tokenStore.get() ? { status: 'offline', error } : { status: 'signedOut' });
    }
  }, []);

  useEffect(() => {
    onUnauthorized(() => setState({ status: 'signedOut' }));
    void restore();
  }, [restore]);

  const login = async (username: string, password: string) => {
    const { token, ...session } = await api<Session & { token: string }>('/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    tokenStore.set(token);
    setState({ status: 'signedIn', ...session });
  };

  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      tokenStore.clear();
      setState({ status: 'signedOut' });
    }
  };

  return <AuthContext value={{ state, login, logout, restore }}>{children}</AuthContext>;
}

export function useAuth(): Auth {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

/** The signed-in user. Only call this from screens shown after sign-in. */
export function useSession() {
  const { state } = useAuth();
  if (state.status !== 'signedIn') throw new Error('Not signed in');
  return { ...state, can: (permission: string) => state.permissions.includes(permission) };
}
