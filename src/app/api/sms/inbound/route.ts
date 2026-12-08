import { handleInbound } from "@/lib/inbound";
import { validTwilioSignature } from "@/lib/messaging";
import { appUrl } from "@/lib/util";

// Twilio inbound webhook. Point the Messaging Service's "incoming message" URL here.
// We reply via the REST API (so replies are logged + quiet-hours aware), and return empty TwiML.
export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => { params[k] = String(v); });
  const url = appUrl("/api/sms/inbound");
  if (!validTwilioSignature(url, params, req.headers.get("x-twilio-signature"))) {
    return new Response("Invalid signature", { status: 403 });
  }
  await handleInbound(params.From ?? "", params.Body ?? "");
  return new Response("<Response></Response>", { headers: { "Content-Type": "text/xml" } });
}
