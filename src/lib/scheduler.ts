// One idempotent "tick" that runs every ~10 minutes (GitHub Actions / Vercel cron / any pinger).
import { processDeadlines } from "./engine";
import { lineupTick } from "./lineup";
import { broadcastTick } from "./broadcast";
import { flushDeferred } from "./messaging";

export async function tick(now = new Date()) {
  const deadlines = await processDeadlines(now);
  const lineups = await lineupTick(now);
  const broadcasts = await broadcastTick(now);
  const deferred = await flushDeferred(now);
  return { at: now.toISOString(), deadlines, lineups, broadcasts, deferred };
}
