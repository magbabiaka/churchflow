import { AdminNav } from "@/components/Nav";
import { requireAdmin } from "@/lib/auth";
import { emailLive, smsLive } from "@/lib/messaging";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const u = await requireAdmin();
  return (
    <main>
      <AdminNav orgAdmin={u.role === "ORG_ADMIN"} />
      {!smsLive() && (
        <div className="flash info" style={{ fontSize: 13.5 }}>
          <strong>Beta mode:</strong> SMS isn&apos;t connected yet (waiting on A2P 10DLC approval), so texts are saved to the <a href="/admin/outbox">Outbox</a> instead of sent{emailLive() ? "; email is live" : ""}. You can simulate YES/NO replies there.
        </div>
      )}
      {children}
    </main>
  );
}
