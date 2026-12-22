import { useState } from "react";
import toast from "react-hot-toast";
import { adminAPI } from "../services/api";
import { istDay, istTime } from "../utils/format";

type Filter = "ALL" | "CREDIT" | "DEBIT";
const PAGE = 50;

const TYPE_LABELS: Record<string, string> = {
  RECHARGE: "Recharge",
  RECHARGE_PENDING: "Recharge attempt",
  CALL_DEBIT: "Call charge",
  CALL_CREDIT: "Call earnings",
  CHAT_DEBIT: "Chat charge",
  CHAT_CREDIT: "Chat earnings",
  GIFT_DEBIT: "Gift sent",
  GIFT_CREDIT: "Gift received",
  REFERRAL_BONUS: "Referral bonus",
  MODEL_REFERRAL_BONUS: "Creator referral bonus",
  WITHDRAW_HOLD: "Withdrawal",
  WITHDRAW_REVERSED: "Withdrawal refund",
};

function inr(n: any) {
  return `₹${Number(n || 0).toFixed(2)}`;
}

export default function Wallets() {
  const [phone, setPhone] = useState("");
  const [searchedPhone, setSearchedPhone] = useState("");
  const [user, setUser] = useState<any>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [earnings, setEarnings] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [searching, setSearching] = useState(false);
  const [crediting, setCrediting] = useState(false);

  const [txs, setTxs] = useState<any[]>([]);
  const [txTotal, setTxTotal] = useState(0);
  const [totals, setTotals] = useState<any>({});
  const [filter, setFilter] = useState<Filter>("ALL");
  const [page, setPage] = useState(0);
  const [txLoading, setTxLoading] = useState(false);

  const loadTransactions = async (forPhone: string, which: Filter, pageNo: number) => {
    setTxLoading(true);
    try {
      const r = await adminAPI.walletTransactions(forPhone, {
        direction: which === "ALL" ? undefined : which,
        skip: pageNo * PAGE,
        limit: PAGE,
      });
      setTxs(r.data.transactions || []);
      setTxTotal(r.data.total || 0);
      setTotals(r.data.totals || {});
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || "Could not load transactions");
      setTxs([]);
      setTxTotal(0);
    } finally {
      setTxLoading(false);
    }
  };

  const search = async () => {
    const q = phone.trim();
    if (!q) return;
    setSearching(true);
    setUser(null);
    setBalance(null);
    setTxs([]);
    try {
      const r = await adminAPI.walletSearch(q);
      setUser(r.data.user);
      setBalance(r.data.balance ?? 0);
      setEarnings(r.data.earnings_balance ?? 0);
      setSearchedPhone(q);
      setFilter("ALL");
      setPage(0);
      loadTransactions(q, "ALL", 0);
    } catch (e: any) {
      const msg = e?.response?.data?.detail || "User not found";
      toast.error(msg);
      setUser(null);
      setBalance(null);
    } finally {
      setSearching(false);
    }
  };

  const credit = async () => {
    const n = Number(amount);
    if (!n || n <= 0) { toast.error("Enter a valid amount"); return; }
    setCrediting(true);
    try {
      const r = await adminAPI.walletCredit(searchedPhone, n);
      setBalance(r.data.balance);
      setAmount("");
      toast.success(`✓ Credited ₹${r.data.credit?.toFixed(2)} to user (₹${r.data.commission?.toFixed(2)} commission recorded)`);
      setPage(0);
      loadTransactions(searchedPhone, filter, 0);
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || "Credit failed");
    } finally {
      setCrediting(false);
    }
  };

  const changeFilter = (f: Filter) => {
    setFilter(f);
    setPage(0);
    loadTransactions(searchedPhone, f, 0);
  };

  const changePage = (p: number) => {
    setPage(p);
    loadTransactions(searchedPhone, filter, p);
  };

  const pages = Math.max(1, Math.ceil(txTotal / PAGE));

  return (
    <div>
      <h1 className="page-title">Wallets</h1>
      <p className="page-sub">Search by phone number (10-digit, or with 91 country code).</p>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            className="search-input"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="e.g. 9492045797 or 919492045797"
          />
          <button className="btn" onClick={search} disabled={searching}>
            {searching ? "Searching…" : "Search"}
          </button>
        </div>
      </div>

      {user && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 18 }}>{user.name || "—"}</div>
              <div style={{ opacity: 0.6, fontSize: 13, marginTop: 2 }}>
                @{user.username || "—"} · {user.phone} · {user.user_type}
              </div>
              <div style={{ fontSize: 12, opacity: 0.5, marginTop: 2 }}>{user.user_id}</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 12, opacity: 0.6 }}>Spendable balance</div>
              <div style={{ fontSize: 28, fontWeight: 700, color: "var(--brand, #2dd4bf)" }}>
                ₹{(balance ?? 0).toFixed(2)}
              </div>
              {earnings != null && earnings > 0 && (
                <div style={{ fontSize: 13, opacity: 0.6, marginTop: 4 }}>
                  Earnings: ₹{earnings.toFixed(2)}
                </div>
              )}
            </div>
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 16 }}>
            <div style={{ fontWeight: 600, marginBottom: 10 }}>Manual credit (recharge)</div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="search-input"
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && credit()}
                placeholder="Gross amount (e.g. 100)"
                min={1}
              />
              <button className="btn" onClick={credit} disabled={crediting}>
                {crediting ? "Crediting…" : "Credit"}
              </button>
            </div>
            <p style={{ fontSize: 12, opacity: 0.5, marginTop: 6 }}>
              Same economics as a normal recharge — 6% commission retained, 94% credited to user.
              Commission is recorded in platform_commissions.
              {amount && Number(amount) > 0
                ? ` ₹${Number(amount).toFixed(2)} gross → ₹${(Number(amount) * 0.94).toFixed(2)} to user, ₹${(Number(amount) * 0.06).toFixed(2)} commission.`
                : ""}
            </p>
          </div>
        </div>
      )}

      {user && (
        <>
          <div className="grid">
            <div className="metric">
              <div className="label">Total credited ({totals.credit_count || 0})</div>
              <div className="value credit-amount">{inr(totals.credit)}</div>
            </div>
            <div className="metric">
              <div className="label">Total debited ({totals.debit_count || 0})</div>
              <div className="value debit-amount">{inr(totals.debit)}</div>
            </div>
          </div>

          <div className="panel">
            <div className="row" style={{ marginBottom: 12, alignItems: "center" }}>
              <div style={{ fontWeight: 600, marginRight: 8 }}>Transactions</div>
              {(["ALL", "CREDIT", "DEBIT"] as Filter[]).map((f) => (
                <button key={f} className={filter === f ? "btn" : "btn ghost"} onClick={() => changeFilter(f)}>
                  {f === "ALL" ? "All" : f === "CREDIT" ? "Credits" : "Debits"}
                </button>
              ))}
              <span style={{ color: "var(--muted)", marginLeft: "auto" }}>
                {txTotal} transaction{txTotal === 1 ? "" : "s"} · Times in IST
              </span>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Time</th>
                  <th>Type</th>
                  <th>Credit / Debit</th>
                  <th>Amount</th>
                  <th>Details</th>
                  <th>Reference</th>
                </tr>
              </thead>
              <tbody>
                {txs.map((t) => (
                  <tr key={t.transaction_id}>
                    <td className="nowrap">{istDay(t.created_at)}</td>
                    <td className="nowrap">{istTime(t.created_at)}</td>
                    <td>{TYPE_LABELS[t.type] || t.type}</td>
                    <td>
                      {t.direction === "CREDIT" ? (
                        <span className="badge">Credit</span>
                      ) : t.direction === "DEBIT" ? (
                        <span className="badge danger">Debit</span>
                      ) : (
                        <span className="badge warn">{t.status || "—"}</span>
                      )}
                    </td>
                    <td
                      className={
                        "nowrap " +
                        (t.direction === "CREDIT" ? "credit-amount" : t.direction === "DEBIT" ? "debit-amount" : "")
                      }
                    >
                      {t.direction === "CREDIT" ? "+" : t.direction === "DEBIT" ? "−" : ""}
                      {inr(t.amount)}
                    </td>
                    <td>{t.description || "—"}</td>
                    <td style={{ fontSize: 11, color: "var(--muted)" }}>{t.reference || t.transaction_id}</td>
                  </tr>
                ))}
                {!txLoading && !txs.length && (
                  <tr><td colSpan={7} style={{ color: "var(--muted)" }}>No transactions</td></tr>
                )}
                {txLoading && (
                  <tr><td colSpan={7} style={{ color: "var(--muted)" }}>Loading…</td></tr>
                )}
              </tbody>
            </table>
            {txTotal > PAGE && (
              <div className="row" style={{ marginTop: 16, alignItems: "center" }}>
                <button className="btn ghost" disabled={page === 0} onClick={() => changePage(page - 1)}>
                  Previous
                </button>
                <span style={{ color: "var(--muted)" }}>Page {page + 1} of {pages}</span>
                <button className="btn ghost" disabled={page + 1 >= pages} onClick={() => changePage(page + 1)}>
                  Next
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
