import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, Clock3, RefreshCw, ShieldAlert, X } from "lucide-react";
import type { AuthUser } from "@/lib/auth";

type PendingUser = { id: number; name: string | null; email: string | null; loginMethod: string | null; createdAt: string };

export default function Admin({ onBack, user }: { onBack: () => void; user: AuthUser }) {
  const [accounts, setAccounts] = useState<PendingUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/admin/users", { credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load accounts.");
      setAccounts(data.users || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load accounts.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const decide = async (id: number, decision: "approve" | "reject") => {
    setBusyId(id); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/auth/admin/users/${id}/decision`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update access.");
      setMessage(decision === "approve" ? "Account approved. The user can now sign in." : "Account access rejected.");
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update access."); }
    finally { setBusyId(null); }
  };

  return <main className="admin-shell">
    <header className="admin-topbar"><button className="icon-btn" onClick={onBack} title="Back to workspace"><ArrowLeft size={16}/></button><div><span>GRIDBENCH / ADMINISTRATION</span><strong>Access approvals</strong></div><div className="admin-identity"><b>{user.name || "Administrator"}</b><small>PROJECT ADMIN</small></div></header>
    <section className="admin-content">
      <div className="admin-title-row"><div><div className="auth-eyebrow">ACCOUNT GOVERNANCE <i>·</i> OWNER ONLY</div><h1>Review access requests.</h1><p>Only approved accounts can run OPF comparisons or view saved study configurations.</p></div><button className="admin-refresh" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14}/>{loading ? "Loading…" : "Refresh"}</button></div>
      <div className="admin-note"><ShieldAlert size={16}/><span><b>Administrator account</b><small>The project owner is identified through the existing Manus identity and receives administrator access automatically.</small></span></div>
      {error && <div className="error-banner">{error}</div>}{message && <div className="admin-success">{message}</div>}
      <section className="admin-panel"><div className="admin-panel-head"><div><strong>Pending accounts</strong><small>Accounts waiting for approval</small></div><span className="pending-count"><Clock3 size={13}/>{accounts.length} PENDING</span></div>
        {loading ? <div className="admin-empty">Loading account requests…</div> : accounts.length === 0 ? <div className="admin-empty"><Check size={20}/><b>No pending access requests</b><span>New account requests will appear here.</span></div> : <div className="account-list">{accounts.map(account => <article className="account-row" key={account.id}><div className="account-avatar">{(account.name || account.email || "?").slice(0, 1).toUpperCase()}</div><div className="account-details"><b>{account.name || "Unnamed account"}</b><span>{account.email || "No email on record"}</span><small>Requested {new Date(account.createdAt).toLocaleString()} · {account.loginMethod || "password"}</small></div><div className="account-actions"><button className="approve-button" disabled={busyId === account.id} onClick={() => void decide(account.id, "approve")}><Check size={14}/>Approve</button><button className="reject-button" disabled={busyId === account.id} onClick={() => void decide(account.id, "reject")}><X size={14}/>Reject</button></div></article>)}</div>}
      </section>
      <p className="admin-foot">Approvals take effect immediately. Rejected accounts cannot use protected GridBench APIs.</p>
    </section>
  </main>;
}
