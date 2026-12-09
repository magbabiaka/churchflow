import type { Organization } from "@prisma/client";

export type HelpStep = { text: string; tap?: string };
export type HelpTopic = { id: string; title: string; why: string; steps: HelpStep[]; done: string; tip?: string; href?: string; go?: string };

const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/**
 * Member guide. Written for an easy reading level: short sentences, the exact words on each button,
 * four steps or fewer. Keep button names in sync with the pages they describe.
 */
export function helpTopics(org: Pick<Organization, "availabilityOpenDay" | "availabilityDueDay" | "smsPrefix">): HelpTopic[] {
  return [
    {
      id: "sign-in", title: "Sign in the first time", why: "You only do this once.",
      steps: [
        { text: "We text you a link. Tap it." },
        { text: "Tap", tap: "Continue" },
        { text: "Make a password you will remember." },
        { text: "Check your name and phone. Tap", tap: "Looks good" },
      ],
      done: "You're in! Next time, sign in with your phone number and password.",
      tip: "Forgot your password? On the sign-in page, tap “Get a sign-in link”.",
    },
    {
      id: "my-dates", title: "See when you serve", why: "Your next date is always at the top.",
      steps: [
        { text: "Open ChurchFlow. Tap", tap: "Schedule" },
        { text: "Your next date is in the big blue card." },
        { text: "Want to see the whole team? Tap", tap: "See who else is on" },
      ],
      done: "Green ✓ means you said yes. Gold means we're waiting for your answer.",
      href: "/", go: "Open my schedule",
    },
    {
      id: "yes-no", title: "Say yes or no", why: "Please answer every new date, so your team knows.",
      steps: [
        { text: "In the app, tap", tap: "Accept" },
        { text: "Or answer our text. Reply YES." },
        { text: "Can't come? Tap", tap: "I can't make it" },
      ],
      done: "We'll text you back to say we got it.",
      tip: `Our texts start with “${org.smsPrefix}:”. If a text has a number (like 4821), you can reply “YES 4821”.`,
      href: "/", go: "Answer now",
    },
    {
      id: "backup", title: "Can't make it? Find a backup", why: "You stay on the schedule until someone says yes.",
      steps: [
        { text: "On your date, tap", tap: "I can't make it" },
        { text: "Pick a teammate. Tap", tap: "Ask (their name)" },
        { text: "We text them. Wait for their answer." },
        { text: "When they say yes, you're off that date." },
      ],
      done: "We text you when someone takes it.",
      tip: "Please do this within 24 hours, so the team is never short.",
    },
    {
      id: "time-off", title: "Add time off", why: "Going away? Tell us, and we won't schedule you.",
      steps: [
        { text: "Tap", tap: "Time Off" },
        { text: "Pick the day you leave (From) and the day you're back (To)." },
        { text: "Tap", tap: "Save time off" },
        { text: "Already scheduled that day? Pick a backup." },
      ],
      done: "Your time off shows in the list. You can delete it any time.",
      href: "/time-off", go: "Add time off",
    },
    {
      id: "availability", title: "Give your monthly availability", why: "We plan next month's schedule from it.",
      steps: [
        { text: `Around the ${ord(org.availabilityOpenDay)}, we text you a reminder.` },
        { text: "Tap", tap: "Time Off" },
        { text: "Add any days you can't serve." },
        { text: "Tap", tap: "Submit (month)" },
      ],
      done: "Free all month? Just tap “I'm available all of (month)”.",
      tip: `Please send it by the ${ord(org.availabilityDueDay)} of the month.`,
      href: "/time-off", go: "Give availability",
    },
    {
      id: "team", title: "Message a teammate or trade a date", why: "Work it out together.",
      steps: [
        { text: "Tap", tap: "Team" },
        { text: "Tap a name." },
        { text: "Tap", tap: "Message" },
        { text: "Want to swap dates? Tap", tap: "Propose trade" },
      ],
      done: "When they say yes, the dates switch for both of you.",
      href: "/team", go: "Open team",
    },
  ];
}
