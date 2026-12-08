// Shared-number mode. When the church's existing Twilio number also runs another
// service (e.g. EasyTithe text-to-give), set SMS_FORWARD_URL to that service's webhook.
// Twilio then points the number at ChurchFlow; ChurchFlow keeps only the replies that are
// clearly meant for it and passes everything else through, untouched and re-signed, to
// the other service. Donor texts are never stored in ChurchFlow.

import crypto from "node:crypto";
import { db } from "./db";
import { openItemsFor, parseReply } from "./inbound";
import { normalizePhone } from "./util";

export type Route = "churchflow" | "forward" | "both";
const WINDOW_MS = 48 * 3600 * 1000;

export const forwardUrl = () => (process.env.SMS_FORWARD_URL || "").trim() || null;

export async function routeInbound(fromRaw: string, body: string, now = new Date()): Promise<Route> {
  if (!forwardUrl()) return "churchflow";
  const from = normalizePhone(fromRaw) ?? fromRaw;
  const person = await db.person.findFirst({ where: { phone: from, active: true } });
  if (!person) return "forward";
  const { intent, ref } = parseReply(body);

  // Opt-outs must reach both services so neither keeps texting someone who said STOP.
  if (intent === "STOP" || intent === "START") return "both";
  if (intent === "HELP") return "forward";

  const recent = await db.message.findFirst({
    where: { personId: person.id, channel: "SMS", direction: "OUT", createdAt: { gt: new Date(now.getTime() - WINDOW_MS) }, status: { in: ["SENT", "DELIVERED", "QUEUED", "LOGGED"] } },
    orderBy: { createdAt: "desc" },
  });

  if (intent === "YES" || intent === "NO") {
    if (ref) {
      const items = await openItemsFor(person.id, true);
      if (items.some((i) => i.ref === ref)) return "churchflow";
    }
    // A bare YES/NO is ours only if ChurchFlow asked them something in the last 48 hours.
    if (recent && /Reply YES|Reply (YES or NO)/i.test(recent.body)) return "churchflow";
    return "forward";
  }

  // Free text: ours only as a reply to a recent ChurchFlow broadcast.
  if (recent?.broadcastId) return "churchflow";
  return "forward";
}

export function twilioSignature(url: string, params: Record<string, string>, token: string) {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return crypto.createHmac("sha1", token).update(Buffer.from(data, "utf-8")).digest("base64");
}

/** Pass a Twilio webhook through to the other service and hand its TwiML back to Twilio. */
export async function forwardInbound(params: Record<string, string>): Promise<Response> {
  const url = forwardUrl();
  const empty = () => new Response("<Response></Response>", { headers: { "Content-Type": "text/xml" } });
  if (!url) return empty();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Twilio-Signature": twilioSignature(url, params, process.env.TWILIO_AUTH_TOKEN || ""),
        "User-Agent": "TwilioProxy/1.1 (ChurchFlow pass-through)",
      },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(10_000),
      redirect: "follow",
    });
    const text = await res.text();
    return new Response(text, { status: 200, headers: { "Content-Type": res.headers.get("content-type") || "text/xml" } });
  } catch (e) {
    console.error("SMS forward failed:", (e as Error).message);
    return empty();
  }
}
