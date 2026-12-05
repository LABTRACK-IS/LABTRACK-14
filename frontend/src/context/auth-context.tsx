import React, { createContext, useContext, useState, useEffect } from 'react';

export interface AuthContextType {
  user: any;
  token: string | null;
  isAuthenticated: boolean;
  login: (user: any, token?: string) => void;
  setSession: (user: any, token?: string) => void;
  updateUser: (user: any) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const readTabUser = () => {
  try {
    const rawUser = sessionStorage.getItem("labtrack_user");
    return rawUser ? JSON.parse(rawUser) : null;
  } catch {
    return null;
  }
};

const readTabToken = () => {
  try {
    return sessionStorage.getItem("labtrack_token");
  } catch {
    return null;
  }
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<any>(readTabUser);
  const [token, setToken] = useState<string | null>(readTabToken);

  // Keep React auth state synced whenever login/logout/guard clears tab sessionStorage
  useEffect(() => {
    const syncFromTab = () => {
      setUser(readTabUser());
      setToken(readTabToken());
    };
    window.addEventListener("labtrack-auth-updated", syncFromTab);
    return () => window.removeEventListener("labtrack-auth-updated", syncFromTab);
  }, []);

  const setSession = (u: any, t?: string) => {
    setUser(u);
    if (t) setToken(t);
    try {
      sessionStorage.setItem("labtrack_user", JSON.stringify(u));
      if (t) sessionStorage.setItem("labtrack_token", t);
      localStorage.removeItem("labtrack_user");
      localStorage.removeItem("labtrack_token");
      localStorage.removeItem("labtrack_portal_session_admin");
      localStorage.removeItem("labtrack_portal_session_instructor");
    } catch {}
  };

  const login = (u: any, t?: string) => {
    setSession(u, t);
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    try {
      sessionStorage.removeItem("labtrack_user");
      sessionStorage.removeItem("labtrack_token");
      sessionStorage.removeItem("labtrack_pin_verified");
      localStorage.removeItem("labtrack_user");
      localStorage.removeItem("labtrack_token");
      localStorage.removeItem("labtrack_portal_session_admin");
      localStorage.removeItem("labtrack_portal_session_instructor");
    } catch {}
    window.dispatchEvent(new Event("labtrack-auth-updated"));
  };

  const updateUser = (u: any) => {
    setUser(u);
    try {
      sessionStorage.setItem("labtrack_user", JSON.stringify(u));
    } catch {}
  };

  return (
    <AuthContext.Provider value={{ user, token, isAuthenticated: !!token && !!user, login, setSession, updateUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};

export const useAuthContext = useAuth;

export default AuthContext;