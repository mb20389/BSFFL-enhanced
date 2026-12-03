// pages/api/special-report.js
//
// One-off "special report" emails (e.g. the playoff race update). Each report
// is written ahead of time, reviewed, and committed under
// lib/special/reports/; this route previews and sends it. Protected by
// CRON_SECRET, like the weekly recap.
//
//   ?key=<CRON_SECRET>&data=playoff-race&week=12
//        live JSON for writing a new playoff race report (week = last finished week)
//   ?key=<CRON_SECRET>&slug=<report>
//        preview a committed report in the browser (&format=text for plain text)
//   ?key=<CRON_SECRET>&slug=<report>&send=1&to=test|league
//        send it (to=test by default); add &dryRun=1 to check without sending

import { getCurrentSeasonConfig } from "../../lib/leagues";
import { recipientsFor, sendRecap, siteUrl } from "../../lib/recap";
import { buildPlayoffRaceData } from "../../lib/special/playoffRace";
import { renderSpecialHtml, renderSpecialText } from "../../lib/special/email";
import { REPORTS } from "../../lib/special/reports";
import { isAuthorized } from "./cron/weekly-recap";

export const config = { maxDuration: 300 };

export default async function handler(req, res) {
  if (!isAuthorized(req)) return res.status(401).json({ error: "Unauthorized" });
  res.setHeader("Cache-Control", "no-store");

  try {
    if (req.query.data === "playoff-race") {
      const week = Number(req.query.week);
      if (!Number.isInteger(week) || week < 1) return res.status(400).json({ error: "Invalid week" });
      const data = await buildPlayoffRaceData(getCurrentSeasonConfig(), week);
      return res.status(200).json(data);
    }

    const report = REPORTS[req.query.slug];
    if (!report) {
      return res.status(404).json({ error: "Unknown report", available: Object.keys(REPORTS) });
    }

    const url = siteUrl();
    const email = {
      subject: report.subject,
      html: renderSpecialHtml(report, url),
      text: renderSpecialText(report, url),
    };

    if (req.query.send === "1") {
      const audience = req.query.to === "league" ? "league" : "test";
      const recipients = recipientsFor(audience);
      const summary = { slug: report.slug, subject: email.subject, audience, recipients: recipients.length };
      if (req.query.dryRun === "1") return res.status(200).json({ dryRun: true, ...summary });
      const result = await sendRecap(email, recipients, { audience });
      console.log("special report sent:", { ...summary, ...result });
      return res.status(200).json({ ...summary, ...result });
    }

    if (req.query.format === "text") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.status(200).send(`Subject: ${email.subject}\n\n${email.text}`);
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(email.html);
  } catch (err) {
    console.error("special report error:", err);
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
