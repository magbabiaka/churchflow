import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildReport, toCsv } from "@/lib/testing-report";

export const dynamic = "force-dynamic";

// GET /api/testing/export?format=json|responses.csv|surveys.csv|bugs.csv  (Org Admin only)
export async function GET(req: Request) {
  const u = await getUser();
  if (!u || u.role !== "ORG_ADMIN") return new Response("Forbidden", { status: 403 });
  const url = new URL(req.url);
  const round = url.searchParams.get("round")
    ? await db.testRound.findFirst({ where: { id: url.searchParams.get("round")!, organizationId: u.organizationId } })
    : await db.testRound.findFirst({ where: { organizationId: u.organizationId }, orderBy: { createdAt: "desc" } });
  if (!round) return new Response("No test round", { status: 404 });
  const report = await buildReport(round.id);
  const format = url.searchParams.get("format") ?? "json";
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const name = `churchflow-beta-${stamp}`;
  if (format === "json") {
    return new Response(JSON.stringify(report, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${name}.json"` } });
  }
  const rows = format === "surveys.csv" ? report.rawSurveys : format === "bugs.csv" ? report.bugs : report.rawResponses;
  return new Response(toCsv(rows as Record<string, unknown>[]), { headers: { "Content-Type": "text/csv", "Content-Disposition": `attachment; filename="${name}-${format}"` } });
}
