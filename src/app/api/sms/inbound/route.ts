import { handleInbound } from "@/lib/inbound";
import { validTwilioSignature } from "@/lib/messaging";
import { forwardInbound, routeInbound } from "@/lib/sms-router";
import { appUrl } from "@/lib/util";

// Twilio inbound webhook. Dedicated number: every text is a ChurchFlow reply.
// Shared number (SMS_FORWARD_URL set): ChurchFlow keeps its own replies and passes
// everything else through to the other service (see lib/sms-router.ts).
export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => { params[k] = String(v); });
  const url = appUrl("/api/sms/inbound");
  if (!validTwilioSignature(url, params, req.headers.get("x-twilio-signature"))) {
    return new Response("Invalid signature", { status: 403 });
  }
  const route = await routeInbound(params.From ?? "", params.Body ?? "");
  if (route === "churchflow") {
    await handleInbound(params.From ?? "", params.Body ?? "");
    return new Response("<Response></Response>", { headers: { "Content-Type": "text/xml" } });
  }
  if (route === "both") await handleInbound(params.From ?? "", params.Body ?? "", { reply: false });
  return forwardInbound(params);
}
