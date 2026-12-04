import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

import { api, getToken, setToken, setUnauthorizedHandler } from "@/src/api";
import { loadSavedLanguage, setLanguage } from "@/src/i18n";
import { queryClient } from "@/src/query-client";

export type Role = "ADMIN" | "SHIPPER" | "DRIVER";
export type User = {
  id: string;
  name: string;
  phone: string;
  email?: string | null;
  role: Role;
  preferred_language: "en" | "ta";
  verification_status: string;
  rejection_reason?: string | null;
  is_verified: boolean;
  wallet_balance: number;
  license_number?: string | null;
  license_expiry?: string | null;
  license_doc_url?: string | null;
};

type Ctx = {
  user: User | null;
  token: string | null;
  ready: boolean;
  signIn: (token: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (u: User) => void;
};

const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTok] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const signOut = useCallback(async () => {
    queryClient.clear();
    await setToken(null);
    setTok(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      signOut();
    });
    (async () => {
      await loadSavedLanguage();
      const t = await getToken();
      if (t) {
        try {
          const me = await api<User>("/auth/me");
          setUser(me);
          setTok(t);
          if (me?.preferred_language) await setLanguage(me.preferred_language);
        } catch {
          await setToken(null);
        }
      }
      setReady(true);
    })();
  }, [signOut]);

  const signIn = useCallback(async (t: string, u: User) => {
    queryClient.clear();
    await setToken(t);
    setTok(t);
    setUser(u);
    if (u?.preferred_language) await setLanguage(u.preferred_language);
  }, []);

  const refresh = useCallback(async () => {
    const me = await api<User>("/auth/me");
    setUser(me);
  }, []);

  return <AuthCtx.Provider value={{ user, token, ready, signIn, signOut, refresh, setUser }}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
