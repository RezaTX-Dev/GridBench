import { useState, type FormEvent } from "react";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { startLogin } from "@/const";
import type { AuthUser } from "@/lib/auth";

type Props = { onAuthenticated: (user: AuthUser) => void };

export default function Auth({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "register" ? { name, email, password } : { email, password }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.status === "pending" || data.status === "rejected") setNotice(data.error || "Access is not yet available.");
        else setError(data.error || "Unable to complete this request.");
        return;
      }
      if (mode === "register") {
        setNotice(data.message || "Account created. Access will be available after administrator approval.");
        setMode("login");
        setPassword("");
        return;
      }
      onAuthenticated(data.user);
    } catch {
      setError("Could not reach the account service. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return <main className="auth-shell">
    <section className="auth-card">
      <div className="auth-mark"><span/><span/><span/></div>
      <div className="auth-eyebrow">GRIDBENCH <i>·</i> OPF LAB</div>
      <h1>Authorized access<br/><em>for every study.</em></h1>
      <p className="auth-intro">Sign in to your GridBench account. New accounts are reviewed by the project administrator before workspace access is enabled.</p>
      <div className="auth-tabs"><button className={mode === "login" ? "selected" : ""} onClick={() => { setMode("login"); setError(""); setNotice(""); }}>Sign in</button><button className={mode === "register" ? "selected" : ""} onClick={() => { setMode("register"); setError(""); setNotice(""); }}>Request an account</button></div>
      <form onSubmit={submit} className="auth-form">
        {mode === "register" && <label>Name<input autoComplete="name" value={name} onChange={e => setName(e.target.value)} required maxLength={120} placeholder="Your name"/></label>}
        <label>Email<input autoComplete="email" type="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={320} placeholder="name@organization.com"/></label>
        <label>Password<input autoComplete={mode === "register" ? "new-password" : "current-password"} type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={mode === "register" ? 12 : 1} maxLength={128} placeholder={mode === "register" ? "At least 12 characters" : "Your password"}/>{mode === "register" && <small>Use at least 12 characters.</small>}</label>
        {error && <div className="auth-error" role="alert">{error}</div>}
        {notice && <div className="auth-notice" role="status">{notice}</div>}
        <button className="auth-submit" disabled={busy}><LockKeyhole size={15}/>{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button>
      </form>
      <div className="auth-divider"><span/>OR<span/></div>
      <button className="oauth-button" onClick={() => { try { startLogin(); } catch (e) { setError(e instanceof Error ? e.message : "Manus sign-in is unavailable."); } }}><ShieldCheck size={15}/>Continue with Manus</button>
      <p className="auth-foot">Manus sign-in is retained for the project owner and administrator. Password accounts remain pending until approved.</p>
    </section>
  </main>;
}

export function PendingAccess({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const rejected = user.accessStatus === "rejected";
  return <main className="auth-shell"><section className="auth-card pending-card"><div className="auth-mark"><span/><span/><span/></div><div className="auth-eyebrow">ACCOUNT ACCESS</div><h1>{rejected ? "Access not approved." : "Approval pending."}</h1><p className="auth-intro">{rejected ? "This account does not currently have permission to use GridBench. Contact the project administrator if you believe this is a mistake." : "Your account is registered, but the project administrator must approve it before you can access runs, network results, or saved configurations."}</p><div className="pending-user"><b>{user.name || "GridBench account"}</b><span>{user.email}</span><small>{rejected ? "REJECTED" : "WAITING FOR APPROVAL"}</small></div><button className="oauth-button" onClick={onLogout}>Sign out</button></section></main>;
}
