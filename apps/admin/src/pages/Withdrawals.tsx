import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { adminAPI } from "../services/api";
import { istDate, istDay, istTime } from "../utils/format";

const TABS = ["pending", "processed", "failed"] as const;
type Tab = (typeof TABS)[number];

function inr(n: any) {
  return `₹${Number(n || 0).toFixed(2)}`;
}

function userCell(w: any) {
  const name = w.user_name || w.username || "Unknown user";
  return (
    <div>
      <div style={{ fontWeight: 600 }}>{name}</div>
      <div style={{ fontSize: 11, color: "var(--muted)" }}>{w.user_id}</div>
      {w.user_phone && (
        <div style={{ fontSize: 11, color: "var(--muted)" }}>{w.user_phone}</div>
      )}
    </div>
  );
}

function payoutCell(w: any) {
  const bank = w.bank_details || {};
  const hasBank = Boolean(bank.bank_name || bank.account_number);
  return (
    <div style={{ minWidth: 220, lineHeight: 1.45 }}>
      <div>
        <span style={{ color: "var(--muted)", fontSize: 11 }}>UPI </span>
        {w.upi_id || "—"}
      </div>
      {hasBank ? (
        <div style={{ fontSize: 12, color: "var(--muted)" }}>
          <div>{bank.bank_name || "Bank"}</div>
          <div>
            <span style={{ fontSize: 11 }}>A/C </span>
            {bank.account_number || "—"}
          </div>
          <div>
            <span style={{ fontSize: 11 }}>IFSC </span>
            {bank.ifsc_code || "—"}
          </div>
          <div>{bank.account_holder_name || w.account_name || "—"}</div>
        </div>
      ) : (
        <div style={{ fontSize: 12, color: "var(--muted)" }}>No bank details on file</div>
      )}
    </div>
  );
}

function referralCell(w: any) {
  if (w.status === "REJECTED") {
    return <span style={{ color: "var(--muted)" }}>Refunded — no fee</span>;
  }
  if (w.referral_status === "LEGACY") {
    return <span style={{ color: "var(--muted)" }}>Legacy payout — no fee recorded</span>;
  }
  if (w.referral_status === "REFUNDED") {
    return <span style={{ color: "var(--muted)" }}>Refunded — no fee</span>;
  }
  if (w.referral_status === "RETRY_PENDING") {
    return (
      <>
        <div>
          {inr(w.potential_referral_bonus_amount || w.referral_bonus_amount)} →{" "}
          {w.referrer_name || w.referrer_id} (retry pending)
        </div>
        <div style={{ color: "var(--muted)", fontSize: 12 }}>
          Platform keeps {inr(w.platform_commission_amount)} until the bonus is paid
        </div>
      </>
    );
  }
  if (w.referrer_id && w.referral_status !== "CANCELLED") {
    return (
      <>
        <div>
          {inr(w.referral_bonus_amount)} → {w.referrer_name || w.referrer_id}
          {w.referral_status === "PAID" ? " (paid)" : ""}
        </div>
        <div style={{ color: "var(--muted)", fontSize: 12 }}>
          Platform keeps {inr(w.platform_commission_amount)}
        </div>
      </>
    );
  }
  if (w.referral_status === "CANCELLED") {
    return (
      <>
        <div>Platform keeps {inr(w.commission_amount)}</div>
        <div style={{ color: "var(--muted)", fontSize: 12 }}>
          Referral cancelled — account deleted or unavailable
        </div>
      </>
    );
  }
  return (
    <>
      <div>Platform keeps {inr(w.commission_amount)}</div>
      <div style={{ color: "var(--muted)", fontSize: 12 }}>No active referral</div>
    </>
  );
}

export default function Withdrawals() {
  const [tab, setTab] = useState<Tab>("pending");
  const [items, setItems] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);

  const load = async (which: Tab = tab, q: string = query) => {
    setLoading(true);
    try {
      const res =
        which === "pending"
          ? await adminAPI.withdrawals(q)
          : which === "processed"
          ? await adminAPI.processedWithdrawals(q)
          : await adminAPI.failedWithdrawals(q);
      setItems(res.data.withdrawals || []);
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || "Could not load withdrawals");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(tab, query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, query]);

  const runSearch = () => setQuery(search.trim());
  const clearSearch = () => {
    setSearch("");
    setQuery("");
  };
  const closedLabel = tab === "processed" ? "Paid on" : tab === "failed" ? "Closed on" : null;

  const markPaid = async (id: string) => {
    setBusy(id);
    try {
      const res = await adminAPI.markPaid(id);
      toast.success(`Paid ${inr(res.data.payout_amount)} to the creator`);
      load();
    } finally {
      setBusy(null);
    }
  };

  const reject = async (id: string) => {
    setBusy(id);
    try {
      await adminAPI.rejectWd(id);
      toast.success("Rejected & refunded");
      load();
    } finally {
      setBusy(null);
    }
  };

  const retryBonus = async (id: string) => {
    setBusy(id);
    try {
      const res = await adminAPI.markPaid(id);
      toast.success(
        res.data.referral_bonus_paid
          ? `Referral bonus paid: ${inr(res.data.referral_bonus_amount)}`
          : `No bonus paid (${res.data.referral_status || "not applicable"})`
      );
      load();
    } finally {
      setBusy(null);
    }
  };

  const markError = async (id: string) => {
    const remarks = window.prompt("Payment error remarks?");
    if (remarks === null) return;
    setBusy(id);
    try {
      await adminAPI.markError(id, remarks, true);
      toast.success("Marked failed & refunded");
      load();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <h1 className="page-title">Withdrawals</h1>
      <p className="page-sub">
        Creators pay a 10% withdrawal commission. If the creator was referred, 5% goes
        to the referrer and 5% to the platform; otherwise the platform keeps all 10%.
        Send the creator the payout amount, not the requested amount.
      </p>
      <div className="row" style={{ marginBottom: 16 }}>
        {TABS.map((t) => (
          <button key={t} className={tab === t ? "btn" : "btn ghost"} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="row">
          <input
            className="search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && runSearch()}
            placeholder="Search by name, phone, username, request ID, UPI or account number"
          />
          <button className="btn" onClick={runSearch} disabled={loading}>
            {loading ? "Searching…" : "Search"}
          </button>
          {query && (
            <button className="btn ghost" onClick={clearSearch}>
              Clear
            </button>
          )}
        </div>
      </div>
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th>Date (IST)</th>
              <th>Time (IST)</th>
              <th>Request</th>
              <th>User</th>
              <th>Requested</th>
              <th>Payout</th>
              <th>Fee (10%)</th>
              <th>Referral (5%) / platform</th>
              <th>Payout details</th>
              <th>Status</th>
              {closedLabel && <th>{closedLabel}</th>}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((w) => (
              <tr key={w.request_id}>
                <td className="nowrap">{istDay(w.created_at)}</td>
                <td className="nowrap">{istTime(w.created_at)}</td>
                <td>{w.request_id}</td>
                <td>{userCell(w)}</td>
                <td>{inr(w.amount)}</td>
                <td>
                  {w.status === "REJECTED" ? "—" : inr(w.payout_amount)}
                </td>
                <td>
                  {w.status === "REJECTED" ? "—" : inr(w.commission_amount)}
                </td>
                <td>{referralCell(w)}</td>
                <td>{payoutCell(w)}</td>
                <td><span className="badge warn">{w.status}</span></td>
                {closedLabel && (
                  <td className="nowrap">{istDate(w.paid_at || w.processed_at)}</td>
                )}
                <td className="row">
                  {tab === "pending" && (
                    <>
                      <button className="btn ok" disabled={busy === w.request_id} onClick={() => markPaid(w.request_id)}>
                        Mark paid
                      </button>
                      <button className="btn danger" disabled={busy === w.request_id} onClick={() => reject(w.request_id)}>
                        Reject
                      </button>
                    </>
                  )}
                  {tab === "processed" && (
                    <>
                      <button className="btn ghost" disabled={busy === w.request_id} onClick={() => retryBonus(w.request_id)}>
                        Retry bonus
                      </button>
                      <button className="btn danger" disabled={busy === w.request_id} onClick={() => markError(w.request_id)}>
                        Mark failed
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!loading && !items.length && (
              <tr>
                <td colSpan={closedLabel ? 12 : 11} style={{ color: "var(--muted)" }}>
                  {query ? `No withdrawals match "${query}"` : "Nothing here"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
