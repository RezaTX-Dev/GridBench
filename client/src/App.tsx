import { useEffect, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import Admin from "@/pages/Admin";
import Auth, { PendingAccess } from "@/pages/Auth";
import Home from "@/pages/Home";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import type { AuthUser } from "@/lib/auth";

function AccessGate() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [, setLocation] = useLocation();

  const refreshUser = async () => {
    setAuthError("");
    try {
      const response = await fetch("/api/auth/me", { credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not verify account access.");
      setUser(data.user || null);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Could not verify account access.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void refreshUser(); }, []);

  const logout = async () => {
    try { await fetch("/api/auth/logout", { method: "POST", credentials: "include" }); }
    finally { setUser(null); setLocation("/"); }
  };

  if (loading) return <div className="auth-loading"><div className="brand-glyph"><span/><span/><span/></div><span>Checking account access…</span></div>;
  if (authError) return <div className="auth-loading"><strong>Account service unavailable</strong><span>{authError}</span><button className="oauth-button" onClick={() => { setLoading(true); void refreshUser(); }}>Retry</button></div>;
  if (!user) return <Auth onAuthenticated={setUser}/>;
  if (user.accessStatus !== "approved") return <PendingAccess user={user} onLogout={() => void logout()}/>;

  return <Switch>
    <Route path="/admin" component={() => user.role === "admin" ? <Admin user={user} onBack={() => setLocation("/")}/> : <Home user={user} onLogout={logout} onUserRefresh={refreshUser}/>}/>
    <Route path="/" component={() => <Home user={user} onLogout={logout} onUserRefresh={refreshUser}/>}/>
    <Route path="/404" component={NotFound}/>
    <Route component={NotFound}/>
  </Switch>;
}

function App() {
  return <ErrorBoundary>
    <ThemeProvider defaultTheme="light">
      <TooltipProvider>
        <Toaster/>
        <AccessGate/>
      </TooltipProvider>
    </ThemeProvider>
  </ErrorBoundary>;
}

export default App;
