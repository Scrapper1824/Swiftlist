import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type User } from "./api";

type AuthState = {
  user: User | null;
  loading: boolean;
  needsSetup: boolean;
  signupsOpen: boolean;
  setNeedsSetup: (v: boolean) => void;
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [signupsOpen, setSignupsOpen] = useState(true);

  useEffect(() => {
    Promise.all([
      api<{ user: User | null }>("/me").then((r) => setUser(r.user)).catch(() => setUser(null)),
      api<{ needsSetup: boolean; signupsOpen?: boolean }>("/setup").then((r) => {
        setNeedsSetup(r.needsSetup);
        setSignupsOpen(r.signupsOpen !== false);
      }).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, []);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST", body: {} });
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, needsSetup, signupsOpen, setNeedsSetup, setUser, logout }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
