import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { adminAPI } from "../services/api";
import { istDate } from "../utils/format";

function Person({ person, id }: { person?: any; id: string }) {
  return (
    <>
      {person?.name || id}
      <div style={{ fontSize: 11, color: "var(--muted)" }}>
        {person ? `${person.user_type} · ${person.phone || "no phone"}` : "Account not found"}
      </div>
    </>
  );
}

export default function Reports() {
  const [items, setItems] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await adminAPI.reports();
      setItems(res.data.reports || []);
    } catch (e: any) {
      toast.error(e?.response?.data?.detail || "Could not load reports");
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

  const open = items.filter((r) => r.status === "OPEN").length;

  return (
    <div>
      <h1 className="page-title">Reports</h1>
      <p className="page-sub">
        {open} open · {items.length} total. Suspending blocks the person from using the app.
      </p>
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th>Reported person</th>
              <th>Reason</th>
              <th>Reported by</th>
              <th>When</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.report_id}>
                <td>
                  <Person person={r.reported} id={r.reported_id} />
                  {r.reports_against > 1 && (
                    <span className="badge danger">{r.reports_against} reports</span>
                  )}
                </td>
                <td>
                  {r.reason}
                  {r.call_id && (
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>Call {r.call_id}</div>
                  )}
                </td>
                <td>
                  <Person person={r.reporter} id={r.reporter_id} />
                </td>
                <td>{istDate(r.created_at)}</td>
                <td>
                  <span className={`badge ${r.status === "OPEN" ? "warn" : ""}`}>{r.status}</span>
                </td>
                <td className="row">
                  {r.reported && !r.reported.deleted && r.reported.user_type !== "admin" && (
                    <button
                      className={r.reported.is_suspended ? "btn ghost" : "btn danger"}
                      disabled={busy === r.report_id}
                      onClick={() => {
                        const suspended = r.reported.is_suspended;
                        const name = r.reported.name || r.reported_id;
                        if (!suspended && !window.confirm(`Suspend ${name}?`)) return;
                        run(
                          r.report_id,
                          () =>
                            suspended
                              ? adminAPI.unsuspend(r.reported_id)
                              : adminAPI.suspend(r.reported_id),
                          suspended ? "Unsuspended" : "Suspended"
                        );
                      }}
                    >
                      {r.reported.is_suspended ? "Unsuspend" : "Suspend"}
                    </button>
                  )}
                  {r.status === "OPEN" && (
                    <button
                      className="btn"
                      disabled={busy === r.report_id}
                      onClick={() =>
                        run(r.report_id, () => adminAPI.resolveReport(r.report_id), "Resolved")
                      }
                    >
                      Resolve
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!items.length && (
              <tr><td colSpan={6} style={{ color: "var(--muted)" }}>No reports</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
