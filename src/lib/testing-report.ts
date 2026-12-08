// Aggregates beta-test results for the admin dashboard and the export.
import { db } from "./db";
import { SURVEY, TASKS } from "./testing";

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
const avg = (xs: number[]) => (xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : null);

export async function buildReport(roundId: string) {
  const round = await db.testRound.findUniqueOrThrow({ where: { id: roundId } });
  const [testers, responses, surveys, bugs] = await Promise.all([
    db.person.findMany({ where: { organizationId: round.organizationId, isTester: true }, orderBy: { createdAt: "asc" } }),
    db.testResponse.findMany({ where: { roundId }, include: { person: true }, orderBy: { startedAt: "asc" } }),
    db.testSurvey.findMany({ where: { roundId }, include: { person: true } }),
    db.bugReport.findMany({ where: { roundId }, include: { person: true }, orderBy: { createdAt: "desc" } }),
  ]);
  const submitted = responses.filter((r) => r.submittedAt);

  const tasks = TASKS.map((t) => {
    const rs = submitted.filter((r) => r.taskKey === t.key);
    const count = (s: string) => rs.filter((r) => r.status === s).length;
    const attempted = rs.filter((r) => r.status !== "SKIPPED");
    return {
      key: t.key, title: t.title, optional: !!t.optional, responses: rs.length,
      pass: count("PASS"), problem: count("PROBLEM"), stuck: count("STUCK"), skipped: count("SKIPPED"),
      passRate: attempted.length ? Math.round((count("PASS") / attempted.length) * 100) : null,
      avgEase: avg(attempted.map((r) => r.ease).filter((x): x is number => !!x)),
      medianSec: median(attempted.map((r) => r.durationSec ?? 0).filter((x) => x > 0)),
      comments: rs.filter((r) => r.comment).map((r) => ({ who: `${r.person.firstName} ${r.person.lastName}`, status: r.status, ease: r.ease, comment: r.comment!, at: r.submittedAt! })),
    };
  });

  const testerRows = testers.map((p) => {
    const mine = submitted.filter((r) => r.personId === p.id);
    const last = [...responses.filter((r) => r.personId === p.id).map((r) => r.submittedAt ?? r.startedAt), ...bugs.filter((b) => b.personId === p.id).map((b) => b.createdAt)]
      .sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      id: p.id, name: `${p.firstName} ${p.lastName}`, joinedAt: p.createdAt, lastActivity: last ?? p.createdAt,
      done: mine.length, required: TASKS.filter((t) => !t.optional && mine.some((m) => m.taskKey === t.key)).length,
      problems: mine.filter((m) => m.status === "PROBLEM" || m.status === "STUCK").length,
      survey: surveys.some((s) => s.personId === p.id), bugs: bugs.filter((b) => b.personId === p.id).length,
      device: responses.find((r) => r.personId === p.id && r.device)?.device ?? null,
    };
  });

  const ans = surveys.map((s) => s.answers as Record<string, string | number | null>);
  const nps = ans.map((a) => a.nps).filter((x): x is number => typeof x === "number");
  const survey = {
    count: surveys.length,
    scale: SURVEY.scale.map((s) => ({ key: s.key, q: s.q, avg: avg(ans.map((a) => a[s.key]).filter((x): x is number => typeof x === "number")) })),
    nps: nps.length ? Math.round(((nps.filter((n) => n >= 9).length - nps.filter((n) => n <= 6).length) / nps.length) * 100) : null,
    npsResponses: nps.length,
    vsPco: Object.fromEntries(SURVEY.choice.options.map((o) => [o, ans.filter((a) => a[SURVEY.choice.key] === o).length])),
    text: SURVEY.text.map((t) => ({ key: t.key, q: t.q, answers: surveys.filter((s) => (s.answers as Record<string, string>)[t.key]).map((s) => ({ who: `${s.person.firstName} ${s.person.lastName}`, text: (s.answers as Record<string, string>)[t.key], at: s.submittedAt })) })),
  };

  return {
    round: { id: round.id, name: round.name, startsAt: round.startsAt, endsAt: round.endsAt, active: round.active, generatedAt: new Date() },
    summary: {
      testers: testers.length,
      finishedRequired: testerRows.filter((r) => r.required === TASKS.filter((t) => !t.optional).length).length,
      surveys: surveys.length, bugs: bugs.length, openBugs: bugs.filter((b) => b.status === "OPEN").length,
      blockers: bugs.filter((b) => b.severity === "BLOCKER").length,
    },
    testers: testerRows, tasks, survey,
    bugs: bugs.map((b) => ({ id: b.id, who: `${b.person.firstName} ${b.person.lastName}`, severity: b.severity, status: b.status, path: b.path, description: b.description, device: b.device, at: b.createdAt })),
    rawResponses: responses.map((r) => ({ who: `${r.person.firstName} ${r.person.lastName}`, task: r.taskKey, status: r.status, ease: r.ease, comment: r.comment, startedAt: r.startedAt, submittedAt: r.submittedAt, durationSec: r.durationSec, device: r.device })),
    rawSurveys: surveys.map((s) => ({ who: `${s.person.firstName} ${s.person.lastName}`, submittedAt: s.submittedAt, device: s.device, ...(s.answers as object) })),
  };
}

export function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const esc = (v: unknown) => {
    const s = v instanceof Date ? v.toISOString() : v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}
