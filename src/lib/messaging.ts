// Outbound SMS (Twilio) + email (Resend), with a full outbox log.
// With no provider credentials, messages are LOGGED to the outbox instead of sent —
// that's how the beta runs before A2P 10DLC approval. Admins can read the outbox and
// simulate replies from /admin/outbox.

import crypto from "node:crypto";
import { db } from "./db";
import { appUrl } from "./util";
import { localHour } from "./tz";
import type { Organization, Person } from "@prisma/client";

export const smsLive = () =>
  !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_MESSAGING_SERVICE_SID || process.env.TWILIO_FROM_NUMBER));
export const emailLive = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

type SendOpts = {
  org: Organization;
  person?: Pick<Person, "id" | "phone" | "email" | "smsOptOutAt" | "firstName"> | null;
  kind: string;
  broadcastId?: string;
  /** Escalations, late declines and urgent broadcasts ignore quiet hours. */
  urgent?: boolean;
};

export function inQuietHours(org: Organization, at = new Date()) {
  const h = localHour(at, org.timezone);
  const { quietStartHour: s, quietEndHour: e } = org;
  return s > e ? h >= s || h < e : h >= s && h < e;
}

/**
 * Send an SMS to a person, falling back to email if they have no phone or opted out.
 * Messages are always prefixed with the org's SMS prefix by callers.
 */
export async function notify(opts: SendOpts & { sms: string; emailSubject?: string; emailBody?: string }) {
  const { person } = opts;
  if (!person) return;
  if (person.phone && !person.smsOptOutAt) {
    return sendSms({ ...opts, to: person.phone, body: opts.sms });
  }
  if (person.email) {
    return sendEmail({ ...opts, to: person.email, subject: opts.emailSubject ?? `${opts.org.smsPrefix}`, text: opts.emailBody ?? opts.sms });
  }
  await db.message.create({
    data: { organizationId: opts.org.id, personId: person.id, channel: "SMS", to: "-", body: opts.sms, kind: opts.kind, status: "SKIPPED", error: "No phone (or opted out) and no email", broadcastId: opts.broadcastId },
  });
}

export async function sendSms(opts: SendOpts & { to: string; body: string }) {
  const { org } = opts;
  const defer = !opts.urgent && inQuietHours(org);
  const msg = await db.message.create({
    data: {
      organizationId: org.id, personId: opts.person?.id, channel: "SMS", to: opts.to, body: opts.body,
      kind: opts.kind, broadcastId: opts.broadcastId,
      status: defer ? "DEFERRED" : smsLive() ? "QUEUED" : "LOGGED",
      sendAfter: defer ? quietEndsAt(org) : null,
    },
  });
  if (defer || !smsLive()) return msg;
  return deliverSms(msg.id);
}

/** Next time quiet hours end, as a UTC instant. */
export function quietEndsAt(org: Organization, now = new Date()) {
  const t = new Date(now);
  for (let i = 0; i < 48; i++) {
    t.setTime(now.getTime() + i * 30 * 60000);
    if (!inQuietHours(org, t)) return t;
  }
  return t;
}

/** Push a queued/deferred SMS to Twilio (or mark LOGGED when SMS isn't live). */
export async function deliverSms(messageId: string) {
  const msg = await db.message.findUniqueOrThrow({ where: { id: messageId } });
  if (!smsLive()) return db.message.update({ where: { id: msg.id }, data: { status: "LOGGED" } });
  try {
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const form = new URLSearchParams({ To: msg.to, Body: msg.body, StatusCallback: appUrl("/api/sms/status") });
    if (process.env.TWILIO_MESSAGING_SERVICE_SID) form.set("MessagingServiceSid", process.env.TWILIO_MESSAGING_SERVICE_SID);
    else form.set("From", process.env.TWILIO_FROM_NUMBER!);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
    });
    const json = (await res.json()) as { sid?: string; message?: string; code?: number };
    if (!res.ok) throw new Error(`${json.code ?? res.status}: ${json.message ?? "Twilio error"}`);
    return db.message.update({ where: { id: msg.id }, data: { status: "SENT", providerId: json.sid } });
  } catch (e) {
    return db.message.update({ where: { id: msg.id }, data: { status: "FAILED", error: String((e as Error).message).slice(0, 500) } });
  }
}

/** Release SMS held back by quiet hours. Called by the scheduler. */
export async function flushDeferred(now = new Date()) {
  const due = await db.message.findMany({ where: { status: "DEFERRED", sendAfter: { lte: now } }, take: 200 });
  for (const m of due) await deliverSms(m.id);
  return due.length;
}

export async function sendEmail(opts: SendOpts & { to: string; subject: string; text: string; html?: string; ics?: string }) {
  const { org } = opts;
  const msg = await db.message.create({
    data: {
      organizationId: org.id, personId: opts.person?.id, channel: "EMAIL", to: opts.to, subject: opts.subject,
      body: opts.text, kind: opts.kind, status: emailLive() ? "QUEUED" : "LOGGED", broadcastId: opts.broadcastId,
    },
  });
  if (!emailLive()) return msg;
  try {
    const html = opts.html ?? emailHtml(org, opts.text);
    const payload: Record<string, unknown> = { from: process.env.EMAIL_FROM, to: [opts.to], subject: opts.subject, html, text: opts.text };
    if (opts.ics) payload.attachments = [{ filename: "invite.ics", content: Buffer.from(opts.ics).toString("base64") }];
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as { id?: string; message?: string };
    if (!res.ok) throw new Error(json.message ?? `HTTP ${res.status}`);
    return db.message.update({ where: { id: msg.id }, data: { status: "SENT", providerId: json.id } });
  } catch (e) {
    return db.message.update({ where: { id: msg.id }, data: { status: "FAILED", error: String((e as Error).message).slice(0, 500) } });
  }
}

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function emailHtml(org: Organization, text: string) {
  const body = esc(text)
    .replace(/(https?:\/\/[^\s]+)/g, `<a href="$1" style="color:${org.primaryColor}">$1</a>`)
    .replace(/\n/g, "<br>");
  const logo = org.logoUrl.startsWith("http") ? org.logoUrl : appUrl(org.logoUrl);
  return `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;color:#1b2333">
  <div style="text-align:center;padding:20px 0"><img src="${logo}" alt="${esc(org.name)}" width="120"></div>
  <div style="background:#fff;border:1px solid #e3e8f1;border-radius:12px;padding:24px;font-size:15px;line-height:1.55">${body}</div>
  <p style="text-align:center;color:#8a93a6;font-size:12px;margin-top:16px">ChurchFlow · Powered by LeadRushAI</p></div>`;
}

/** Validate Twilio's X-Twilio-Signature header (HMAC-SHA1 of URL + sorted params). */
export function validTwilioSignature(url: string, params: Record<string, string>, signature: string | null) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token || !signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = crypto.createHmac("sha1", token).update(Buffer.from(data, "utf-8")).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function ics(opts: { uid: string; title: string; start: Date; minutes: number; url?: string; org: string }) {
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const end = new Date(opts.start.getTime() + opts.minutes * 60000);
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ChurchFlow//EN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${opts.uid}@churchflow`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(opts.start)}`, `DTEND:${f(end)}`,
    `SUMMARY:${opts.title}`, opts.url ? `LOCATION:${opts.url}` : "", opts.url ? `DESCRIPTION:Join: ${opts.url}` : "",
    `ORGANIZER;CN=${opts.org}:mailto:noreply@churchflow.app`, "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
}
