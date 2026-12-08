import { db } from "@/lib/db";
import { validTwilioSignature } from "@/lib/messaging";
import { appUrl } from "@/lib/util";

// Twilio delivery status callback.
export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => { params[k] = String(v); });
  if (!validTwilioSignature(appUrl("/api/sms/status"), params, req.headers.get("x-twilio-signature"))) {
    return new Response("Invalid signature", { status: 403 });
  }
  const map: Record<string, string> = { delivered: "DELIVERED", undelivered: "FAILED", failed: "FAILED", sent: "SENT" };
  const status = map[params.MessageStatus];
  if (status && params.MessageSid) {
    await db.message.updateMany({
      where: { providerId: params.MessageSid },
      data: { status, ...(params.ErrorCode ? { error: `Twilio ${params.ErrorCode}` } : {}) },
    });
  }
  return new Response("ok");
}
