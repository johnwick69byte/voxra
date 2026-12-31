import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { adminAPI } from "../services/api";
import { istDate } from "../utils/format";

export default function DeletionRequests() {
  const [items, setItems] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await adminAPI.deletionRequests();
      setItems(res.data.requests || []);
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || "Could not load deletion requests");
    }
  };
  useEffect(() => {
    load();
  }, []);

  const run = async (id: string, action: () => Promise<unknown>, done: string) => {
    setBusy(id);
    try {
      await action();
      toast.success(done);
      await load();
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || "Failed");
    } finally {
      setBusy(null);
    }
  };

  const pending = items.filter((r) => r.status === "PENDING").length;

  return (
    <div>
      <h1 className="page-title">Deletion requests</h1>
      <p className="page-sub">
        {pending} pending · {items.length} total. Requests made inside the app are erased
        automatically after 7 days. Website requests only prove that someone knows the phone number
        and name, so contact the person before you approve one.
      </p>
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>Asked from</th>
              <th>Wallet</th>
              <th>Due</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.request_id}>
                <td>
                  {r.user?.name || r.name || r.user_id}
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>
                    {r.user?.user_type || "unknown"}
                    {r.phone_number ? ` · ${r.phone_number}` : ""}
                  </div>
                </td>
                <td>
                  {r.source === "app" ? "App" : "Website"}
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>{istDate(r.created_at)}</div>
                </td>
                <td>
                  ₹{r.balance.toLocaleString()} balance
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>
                    ₹{r.earnings_balance.toLocaleString()} earnings
                  </div>
                </td>
                <td>{istDate(r.scheduled_deletion_date)}</td>
                <td>
                  <span
                    className={`badge ${r.status === "PENDING" ? "warn" : r.status === "REJECTED" ? "danger" : ""}`}
                  >
                    {r.status}
                  </span>
                </td>
                <td className="row">
                  {r.status === "PENDING" && (
                    <>
                      <button
                        className="btn danger"
                        disabled={busy === r.request_id}
                        onClick={() => {
                          const name = r.user?.name || r.user_id;
                          if (!window.confirm(`Erase ${name}'s account now? This can't be undone.`)) return;
                          run(r.request_id, () => adminAPI.approveDeletion(r.request_id), "Account erased");
                        }}
                      >
                        Erase now
                      </button>
                      {r.source !== "app" && (
                        <button
                          className="btn ghost"
                          disabled={busy === r.request_id}
                          onClick={() =>
                            run(r.request_id, () => adminAPI.rejectDeletion(r.request_id), "Rejected")
                          }
                        >
                          Reject
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!items.length && (
              <tr><td colSpan={6} style={{ color: "var(--muted)" }}>No requests</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
