# ChurchFlow for TKCA (beta)

**Volunteer scheduling for The King's Court Atlanta tech department. ChurchFlow, powered by LeadRushAI.**

People confirm or decline by replying YES or NO to a text. Anyone who declines has to line up a backup within 24 hours, and the team only ever gets the final lineup, with any changes marked.

---

## What's in the beta

| Area | What works |
|---|---|
| **Sign-in** | One-time sign-in link (24h, single use) → set password → confirm info → add time off. Sign in with mobile number or email. Forgot password uses the same link flow. |
| **My Schedule** | Accept / "I can't make it" / request a swap. "Asked of you" inbox for cover and trade requests. |
| **Backup on decline** | Saying NO keeps you on the schedule until a backup you pick accepts. Deadline is 24h, shortened to service − 2h when it's late, and the team lead is texted immediately on a late decline. If nobody accepts by the deadline the slot is marked **Uncovered** and escalated to the lead. |
| **Swaps** | *Cover* (someone takes my slot) or *Trade* (we swap dates). Approved automatically when the other person is qualified, has no time off that day, isn't already serving at that time, and the request is made before service − 2h. The lead gets an in-app notice (texting the lead is optional). |
| **Time off** | Single dates, ranges, or repeating ("every 1st Sunday"). Adding time off on a date you're scheduled starts a cover request automatically. |
| **Service Day** | For each position: who's confirmed, who's pending, open slots, and who's available. People who aren't available show only as a count, with no reasons. |
| **Team directory** | Name + positions only (phone and email stay hidden). Ask someone to cover, or propose a trade (only valid combinations are shown). |
| **Profile** | Edit name and email. Changing your phone sends a verification code to the new number. Request new positions (your lead approves). SMS on/off. |
| **Lineup texts** | 7 PM the night before: the full final roster, with changed names marked `*` and a "changed:" line. 7 AM day of: a changes-only UPDATE, or a one-line reminder if nothing changed. Swaps never text the whole team. Never more than 2 team-wide texts per service. |
| **Two-way SMS** | YES/NO (plus Y, OK, NOPE, CAN'T…), with a 4-digit Ref when someone has more than one open request. STOP/START/HELP. Free-text replies to a broadcast are forwarded to whoever sent it. |
| **Admin: Services** | Create (one-off or weekly), set the positions needed, assign from the available list, publish (sends confirmation requests), override, remove, preview the lineup and send it now. |
| **Admin: People** | Add, invite, invite everyone who hasn't signed in, roles, teams, team leads, qualifications, deactivate. |
| **Admin: Teams & Positions** | Imported from Planning Center. Create, rename, set default slots, delete (if never used), archive (if it has history), move upcoming assignments before removing. |
| **Admin: Messages** | Send to everyone, specific teams, positions, people serving on a date, or hand-picked people. SMS, email, or both. Optional Zoom meeting template (email gets a calendar invite), reminder before the meeting, send now or schedule, urgent override for quiet hours. Preview shows recipient count, cost, and anyone unreachable. |
| **Admin: Outbox** | Every message in and out, plus an **SMS reply simulator** and a **Run scheduler now** button for beta testing. |
| **Admin: Settings / Audit log** | Colors, logo, text prefix, lineup times, quiet hours (9 PM–7 AM), toggles. Every admin action is logged. |
| **Roles** | Org Admin · Team Admin (configures their teams) · Team Lead (schedules + messages their teams) · Leadership (gets lineups) · Volunteer. The last Org Admin can't be removed. |

**Theme:** TKCA blue `#24417C` on white. The logo came from TKCA's Planning Center org. Red `#AF2326` is used only for alerts. The app can be installed to a phone's home screen ("Add to Home Screen").

---

## Run it locally

```bash
npm install
cp .env.example .env          # set DATABASE_URL + SESSION_SECRET; APP_URL=http://localhost:3000
npm run db:push               # create tables
SEED_FILE=prisma/seed-data/tkca.private.json npm run db:seed
npm run build && npm start    # or: npm run dev
npm run invite -- 4045933944  # prints a sign-in link for Bayo (Org Admin)
npm run test:flow             # 40-check end-to-end test of the scheduling engine (uses a throwaway org)
```

`prisma/seed-data/tkca.private.json` is the Planning Center snapshot (6 people, plus teams and positions from Sunday Services). It contains phone numbers, so it's **git-ignored**. Keep it out of any public repo. Seeding:
- Imports **Audio/Visual** (5 members) and **Production** (Bayo) as active teams. Media, Tech and Video had no members in PCO, so they're imported **archived** (restore in Teams & Positions if you use them).
- Makes team members qualified for every position on their team. Fine-tune this per person in People.
- Creates the next 4 Sundays at 11 AM as **drafts**, needing Audio ×1, Camera ×2, Video Switcher ×1, Lyrics ×1. Nobody is assigned and nobody is texted until you publish.
- Can safely be run again: it only adds, and never overwrites anything edited in ChurchFlow.

---

## Deploy (Vercel + Neon)

1. **Database:** create a free Neon (or Supabase) Postgres and copy the connection string.
2. **GitHub:** push this folder to a **private** repo.
3. **Vercel:** Import the repo. Add env vars from `.env.example`: `DATABASE_URL`, `SESSION_SECRET`, `APP_URL`, `CRON_SECRET`. Deploy.
4. **Tables + seed** (from your machine, pointed at the production DB):
   ```bash
   DATABASE_URL="<neon url>" npx prisma db push
   DATABASE_URL="<neon url>" SEED_FILE=prisma/seed-data/tkca.private.json npm run db:seed
   DATABASE_URL="<neon url>" APP_URL="https://churchflow.rccgtkca.org" npm run invite -- 4045933944
   ```
5. **Domain:** Vercel → Settings → Domains → add `churchflow.rccgtkca.org`. Vercel shows a CNAME record (`churchflow` → `cname.vercel-dns.com`, or the exact value it displays). Add it wherever **rccgtkca.org**'s DNS is managed (the church website's domain host). HTTPS is issued automatically once DNS resolves.
6. **Scheduler:** in the GitHub repo, go to Settings → Secrets → Actions and add `APP_URL` and `CRON_SECRET`. The included workflow calls `/api/cron` every 10 minutes. (`vercel.json` also has a daily Vercel Cron as a backup, which is all the Vercel Hobby plan allows.)

### Turn on SMS (after A2P 10DLC approval)

Until then, the app runs in **beta mode**: every text is saved to **Admin → Outbox** instead of sent, and you can simulate replies there. Invites go by email if Resend is set up; otherwise copy the link from the Outbox.

1. Register the A2P 10DLC Brand (TKCA's legal name + EIN) and a **mixed-use** Campaign (scheduling notifications + team announcements). Sample messages are in PRD §6.4.4.
2. Create a Twilio **Messaging Service**, add the number to its sender pool, and attach it to the approved campaign.
3. In the Messaging Service → Integration, set **Incoming messages** to the webhook `https://churchflow.rccgtkca.org/api/sms/inbound`.
4. Add the Vercel env vars `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID`, then redeploy. Settings will show SMS as **Live**.

Every inbound and status webhook is checked against Twilio's signature, so `APP_URL` must exactly match the public URL.

---

## Beta testing (built in)

**Admin → Beta testing → Create round** sets up everything testers need:
- **One shareable link** (`/join/<code>`). Testers sign themselves up with name, mobile and password, and agree to test texts.
- A **Beta Practice** team (Audio, Camera, ProPresenter), **3 Saturday practice services**, and **Sam (Practice Bot)**, who always says yes to cover/trade requests and asks each new tester to cover once. Practice services never touch real TKCA rosters, and their lineups never go to Leadership.
- A guided **11-task checklist** (the testing criteria). Each task has steps, what should happen, *Worked / Problem / Stuck / Skipped*, a 1–5 ease rating, and comments (required when something goes wrong). **Time on task** is measured automatically from when the task is opened to when it's submitted. Device and timestamps are recorded.
- **My texts**: until real SMS is live, testers see the texts the app would have sent them and can reply YES/NO as if by text.
- **Report a problem** from any page (the page and device are captured automatically).
- **Final survey**: 5 ratings, NPS, ChurchFlow vs Planning Center, and 4 open questions.
- **Results dashboard**: pass rate, ease and median time per task, tester progress, comments, survey averages, NPS, and bug triage.
- **Export**: everything as JSON, or tasks/survey/bugs as CSV, all with timestamps.

## How it fits together

```
src/lib/engine.ts     assignments, decline→backup, cover/trade, availability, deadlines, escalation, reminders
src/lib/lineup.ts     roster snapshots, change diff (net changes only), 7 PM / 7 AM lineup texts
src/lib/inbound.ts    YES/NO/STOP parsing + matching replies to the right request (Ref codes)
src/lib/broadcast.ts  audiences, meeting template + .ics, scheduling, reminders
src/lib/messaging.ts  Twilio + Resend, outbox log, quiet-hours deferral, signature check
src/lib/scheduler.ts  one idempotent tick (called by /api/cron)
src/lib/testing.ts    beta test criteria (tasks + survey), practice sandbox, practice bot
src/lib/testing-report.ts  results aggregation + CSV/JSON export
prisma/schema.prisma  multi-tenant schema (organizationId on every table)
```

## Known beta limits

- Profile photos show initials (photo upload needs file storage, so it's planned with R2/S3).
- Only one church per deployment for now. The data model is already multi-tenant.
- PCO import is a seed script with a JSON snapshot, not an in-app wizard yet.
- No rehearsal times or order of service yet. This beta is focused on rostering.
