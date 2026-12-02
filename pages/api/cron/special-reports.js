// pages/api/cron/special-reports.js
//
// Sends special reports on a schedule. A report opts in with
//   "scheduledSend": { "at": "2026-12-03T23:00:00Z", "to": "league" }
// in its JSON (lib/special/reports/). Vercel Cron calls this daily at 23:00
// UTC (6 PM Eastern in winter; see vercel.json), and any report whose send
// time falls within the last few hours goes out. Since the cron fires once a
// day, each report is sent once.
//
// A report only reaches this route once its PR is merged and deployed, so
// merging the reviewed report is what approves the send.
//
// Manual check (same secret): ?key=<CRON_SECRET>&dryRun=1 lists what would send now.

import { recipientsFor, sendRecap, siteUrl } from "../../../lib/recap";
import { renderSpecialHtml, renderSpecialText } from "../../../lib/special/email";
import { REPORTS } from "../../../lib/special/reports";
import { isAuthorized } from "./weekly-recap";

export const config = { maxDuration: 300 };

// Vercel Cron can run a scheduled job late within its hour, so allow some slack.
const SEND_WINDOW_MS = 3 * 60 * 60 * 1000;

export default async function handler(req, res) {
  if (!isAuthorized(req)) return res.status(401).json({ error: "Unauthorized" });

  const now = Date.now();
  const due = Object.values(REPORTS).filter((r) => {
    const at = Date.parse(r.scheduledSend?.at);
    return Number.isFinite(at) && now >= at && now < at + SEND_WINDOW_MS;
  });

  if (req.query.dryRun === "1") {
    return res.status(200).json({
      dryRun: true,
      due: due.map((r) => ({ slug: r.slug, at: r.scheduledSend.at, to: r.scheduledSend.to })),
      scheduled: Object.values(REPORTS)
        .filter((r) => r.scheduledSend)
        .map((r) => ({ slug: r.slug, at: r.scheduledSend.at, to: r.scheduledSend.to })),
    });
  }

  const results = [];
  for (const report of due) {
    const audience = report.scheduledSend.to === "league" ? "league" : "test";
    try {
      const url = siteUrl();
      const result = await sendRecap(
        {
          subject: report.subject,
          html: renderSpecialHtml(report, url),
          text: renderSpecialText(report, url),
        },
        recipientsFor(audience),
        { audience }
      );
      console.log("scheduled special report sent:", report.slug, audience, result);
      results.push({ slug: report.slug, audience, ...result });
    } catch (err) {
      console.error("scheduled special report failed:", report.slug, err);
      results.push({ slug: report.slug, audience, error: String(err?.message || err) });
    }
  }

  return res.status(200).json({ sent: results });
}
