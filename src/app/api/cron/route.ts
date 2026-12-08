import { tick } from "@/lib/scheduler";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Scheduler endpoint. Call every ~10 minutes with header `Authorization: Bearer $CRON_SECRET`
// (GitHub Actions workflow included; Vercel Cron sends the same header automatically).
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const result = await tick();
  return Response.json(result);
}
