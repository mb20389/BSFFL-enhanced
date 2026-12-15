// lib/special/email.js
//
// Renders a written special report (lib/special/reports/*.json) as an email.
//
// A report is { slug, subject, title, subtitle, preheader, brand?, data, narrative }.
// `brand` optionally restyles the header ({ station, color, banner,
// bannerColor }); without it the header is Channel 4 News.
// narrative.sections is a list of
//   { heading?, table?, teams?, dialogue }
// where `table` names a data table to show ("stakes", "money", "bubble",
// "watch", "reportCard"; for a playoff preview "seeds", "review", "bracket",
// "titleOdds"), `teams` lists team names whose stat cards to show, `matchup`
// (1-based) shows that first-round matchup's card, and
// `dialogue` is one line per turn: "Champ: …\nRon: …". Every number in the
// tables and cards comes from `data`, never from the prose.

import { COLORS, esc, table, td, teamCell, th } from "../recap/email";

const CAST = {
  // Channel 9 Evening News
  wes: { name: "Wes Mantooth", color: "#b45309" },
  dirk: { name: "Dirk Dunbar, Channel 9 Sports", color: "#0369a1" },
  // Channel 4 News
  champ: { name: "Champ Kind", color: "#b91c1c" },
  ron: { name: "Ron Burgundy", color: "#1e3a8a" },
  brick: { name: "Brick Tamland", color: "#15803d" },
  brian: { name: "Brian Fantana", color: "#7e22ce" },
  veronica: { name: "Veronica Corningstone", color: "#0f766e" },
  ed: { name: "Ed Harken", color: "#4b5563" },
};

const pts = (x) => Number(x).toFixed(1);

function pct(p, status) {
  if (status === "clinched") return "✓";
  if (status === "eliminated") return "—";
  if (p >= 0.995) return ">99%";
  if (p > 0 && p < 0.005) return "<1%";
  return `${Math.round(p * 100)}%`;
}

function ordinal(n) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function dialogue(text) {
  return String(text || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^(\w+)(?:\s+\w+)?\s*:\s*(.*)$/);
      const who = m && CAST[m[1].toLowerCase()];
      if (!who) return `<p style="margin:0 0 12px;line-height:1.6;font-size:15px">${esc(line)}</p>`;
      return `<p style="margin:0 0 14px;line-height:1.6;font-size:15px"><strong style="color:${who.color};text-transform:uppercase;font-size:12px;letter-spacing:.06em">${who.name}</strong><br>${esc(m[2])}</p>`;
    })
    .join("");
}

const zebra = (i) => (i % 2 ? `background:${COLORS.stripe};` : "");

function stakesBox(data) {
  const [a, b, c] = data.payouts.map((p) => `${Math.round(p * 100)}%`);
  const weeks = data.remainingWeeks;
  const left =
    weeks.length === 1
      ? `<strong>1 week left</strong> (week ${weeks[0]})`
      : `<strong>${weeks.length} weeks left</strong> (weeks ${weeks.join(" and ")})`;
  const rows = [
    `🧥 <strong>1st place</strong> wins the Golden Jacket and <strong>${a}</strong> of the pot`,
    `🥈 <strong>2nd place</strong> takes <strong>${b}</strong> &nbsp;·&nbsp; 🥉 <strong>3rd place</strong> takes <strong>${c}</strong>`,
    `🎯 The <strong>top 3</strong> pick their first-round playoff opponents`,
    `🎟️ The <strong>top ${data.playoffTeams}</strong> make the playoffs; total points break ties`,
    `⏱️ ${left}: up to <strong>${data.maxWinsPerWeek * weeks.length}</strong> more all-play wins per team`,
  ];
  return `<div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:12px 14px;margin:4px 0 14px;font-size:14px;line-height:1.8">${rows.join("<br>")}</div>`;
}

function simulatedWeeks(data) {
  const n = data.remainingWeeks.length;
  if (n === 1) return "the final week";
  return `the last ${["", "one", "two", "three", "four"][n] || n} weeks`;
}

function moneyTable(data) {
  const teams = data.teams.filter((t) => data.moneyRaceTeams.includes(t.team));
  return table(
    [th("#"), th("Team"), th("W-L", "right"), th("Back", "right"), th("1st", "right"), th("Top 3", "right"), th("Proj.", "right")],
    teams.map((t, i) => {
      const z = zebra(i) + (i === 2 ? `border-bottom:2px solid #d97706;` : "");
      return `<tr>${td(t.rank, "left", z)}${td(teamCell(t), "left", z)}${td(`${t.wins}-${t.losses}`, "right", z)}${td(t.winsBehind.first || "—", "right", z)}${td(pct(t.odds.first, t.math.goldenJacket), "right", z)}${td(pct(t.odds.top3, t.math.top3), "right", z)}${td(ordinal(t.projection.finalRank), "right", z)}</tr>`;
    })
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">Back = all-play wins behind 1st. 1st / Top 3 = chance from 10,000 simulations of ${simulatedWeeks(data)}.${teams.some((t) => t.math.goldenJacket !== "alive" || t.math.top3 !== "alive") ? " ✓ = clinched, — = eliminated." : ""} Proj. = final spot if every team scores exactly its projection. Gold line = the money cut.</p>`;
}

function bubbleTable(data) {
  const eighth = data.teams.find((t) => t.rank === data.playoffTeams);
  const teams = data.teams.filter((t) => t.rank >= data.playoffTeams - 2 && t.math.playoffs !== "eliminated" && (t.odds.playoffs >= 0.005 || t.rank <= data.playoffTeams));
  return table(
    [th("#"), th("Team"), th("W-L", "right"), th("vs 8th", "right"), th("Playoffs", "right"), th("Proj.", "right")],
    teams.map((t, i) => {
      const z = zebra(i) + (t.rank === data.playoffTeams ? `border-bottom:2px solid ${COLORS.accent};` : "");
      const diff = t.wins - eighth.wins;
      const vs = t.rank === data.playoffTeams ? "—" : diff > 0 ? `+${diff}` : `${diff}`;
      return `<tr>${td(t.rank, "left", z)}${td(teamCell(t), "left", z)}${td(`${t.wins}-${t.losses}`, "right", z)}${td(vs, "right", z)}${td(pct(t.odds.playoffs, t.math.playoffs), "right", z)}${td(ordinal(t.projection.finalRank), "right", z)}</tr>`;
    })
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">vs 8th = all-play wins ahead of (+) or behind (−) 8th place. Blue line = the playoff cut.</p>`;
}

function playerNote(p, extra = "") {
  const opp = p.opponent ? ` vs ${esc(p.opponent)}` : "";
  return `${esc(p.name)} <span style="color:${COLORS.muted}">${esc(p.pos)}${opp}</span>${extra}`;
}

function watchTable(data) {
  const focus = new Set([...data.moneyRaceTeams, ...data.bubbleTeams]);
  const rows = [];
  data.teams
    .filter((t) => focus.has(t.team))
    .forEach((t) => {
      t.projection.weeks.forEach((w) => {
        const issues = [
          ...w.coreOnBye.map((p) => `${esc(p.name)} (bye)`),
          ...w.lineupHoles
            .filter((p) => !w.coreOnBye.some((b) => b.name === p.name))
            .map((p) => `${esc(p.name)} (${esc(p.onBye ? "bye" : p.injuryStatus || "projected 0")})`),
        ];
        if (issues.length) rows.push({ t, week: w.week, issues });
      });
    });
  if (!rows.length) return "";
  return table(
    [th("Team"), th("Wk"), th("Missing or at risk")],
    rows.map((r, i) => `<tr>${td(`<strong>${esc(r.t.team)}</strong>`, "left", zebra(i))}${td(r.week, "left", zebra(i))}${td(r.issues.join(", "), "left", zebra(i))}</tr>`)
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">Regular contributors (7+ points a game) on bye, plus best-available starters listed Out/IR or projected for nothing. Injury designations as of ${esc(data.snapshotDate || "report date")}; they will change before kickoff.</p>`;
}

/**
 * Last week's predictions vs. what happened, from data.lastWeek:
 * { week, teams: [{ team, manager, race: "money" | "playoffs", projected, scored,
 *   wins, losses, top3Before, top3Now, top3NowStatus, playoffsBefore, playoffsNow,
 *   playoffsNowStatus }] }.
 */
function reportCardTable(data) {
  const lw = data.lastWeek;
  if (!lw?.teams?.length) return "";
  return table(
    [th("Team"), th("Proj.", "right"), th("Scored", "right"), th(`Wk ${lw.week}`, "right"), th("Odds", "right")],
    lw.teams.map((t, i) => {
      const z = zebra(i);
      const diff = t.scored - t.projected;
      const color = diff >= 0 ? COLORS.up : COLORS.down;
      // The money race is about the top 3; everyone else is about the playoffs.
      const odds =
        t.race === "money"
          ? `${pct(t.top3Before)} → ${pct(t.top3Now, t.top3NowStatus)}`
          : `${pct(t.playoffsBefore)} → ${pct(t.playoffsNow, t.playoffsNowStatus)}`;
      return `<tr>${td(teamCell(t), "left", z)}${td(pts(t.projected), "right", z)}${td(`<strong style="color:${color}">${pts(t.scored)}</strong>`, "right", z)}${td(`${t.wins}-${t.losses}`, "right", z)}${td(odds, "right", z)}</tr>`;
    })
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">Proj. = what last week's report projected for week ${lw.week}. Scored = what actually happened. Wk ${lw.week} = all-play record that week. Odds = chance of a top-3 finish for the money-race teams and of making the playoffs for everyone else, before week ${lw.week} → now.</p>`;
}

/* ---------------- playoff preview ---------------- */

const money = (p) => `${Math.round(p * 100)}%`;

// Playoff-preview tables use tighter cells and fold the seed into the team
// name so they fit a phone screen (about 326px of content).
const cth = (label, align = "left") =>
  `<th style="text-align:${align};padding:6px 4px;font-size:11px;font-weight:600;color:${COLORS.muted};border-bottom:1px solid ${COLORS.border};text-transform:uppercase;letter-spacing:.02em">${label}</th>`;
const ctd = (content, align = "left", extra = "") =>
  `<td style="text-align:${align};padding:6px 4px;font-size:13px;border-bottom:1px solid ${COLORS.border};${align === "right" ? "white-space:nowrap;" : ""}${extra}">${content}</td>`;
const seededTeam = (t) =>
  `<strong>(${t.seed}) ${esc(t.team)}</strong>${t.manager && t.manager !== t.team ? `<br><span style="color:${COLORS.muted};font-size:12px">${esc(t.manager)}</span>` : ""}`;

/** Final regular-season top 8, with what the top 3 were paid. */
function seedsTable(data) {
  return table(
    [cth("Seed / team"), cth("W-L", "right"), cth("PF", "right"), cth("Prize", "right")],
    data.teams.map((t, i) => {
      const prize = t.goldenJacket ? `🧥 ${money(t.payout)}` : t.payout ? money(t.payout) : "—";
      return `<tr>${ctd(seededTeam(t), "left", zebra(i))}${ctd(`${t.wins}-${t.losses}`, "right", zebra(i))}${ctd(pts(t.pointsFor), "right", zebra(i))}${ctd(prize, "right", zebra(i))}</tr>`;
    })
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">Final regular-season all-play standings. Prize = share of the pot for the regular-season top 3; 🧥 = Golden Jacket.</p>`;
}

/**
 * Compact version of the report card for the playoff preview: last week's
 * projection vs. what happened, then where each team finished.
 */
function reviewTable(data) {
  const lw = data.lastWeek;
  if (!lw?.teams?.length) return "";
  return table(
    [cth("Team"), cth("Proj → scored", "right"), cth(`Wk ${lw.week}`, "right"), cth("Final", "right")],
    lw.teams.map((t, i) => {
      const z = zebra(i);
      const color = t.scored >= t.projected ? COLORS.up : COLORS.down;
      const finish = t.rankNow ? ordinal(t.rankNow) : "—";
      return `<tr>${ctd(`<strong>${esc(t.team)}</strong>`, "left", z)}${ctd(`${pts(t.projected)} → <strong style="color:${color}">${pts(t.scored)}</strong>`, "right", z)}${ctd(`${t.wins}-${t.losses}`, "right", z)}${ctd(finish, "right", z)}</tr>`;
    })
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">Proj = what last week's report projected for week ${lw.week}; scored = what actually happened. Wk ${lw.week} = all-play record that week. Final = final regular-season standing.</p>`;
}

/** First-round matchups with projections and win chances. */
function bracketTable(data) {
  const byseed = (seed) => data.teams[seed - 1];
  const stack = (a, b) => `${a}<br>${b}`;
  const week = data.playoffWeeks[0];
  return table(
    [cth("Matchup"), cth(`Wk ${week} proj.`, "right"), cth("Win %", "right")],
    data.matchups.map((m, i) => {
      const a = byseed(m.higherSeed);
      const b = byseed(m.lowerSeed);
      const name = (t) => `<strong>(${t.seed}) ${esc(t.team)}</strong>`;
      return `<tr>${ctd(stack(name(a), name(b)), "left", zebra(i))}${ctd(stack(pts(m.projected[0]), pts(m.projected[1])), "right", zebra(i))}${ctd(stack(pct(m.winProbability[0]), pct(m.winProbability[1])), "right", zebra(i))}</tr>`;
    })
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">Proj. = best projected lineup for week ${week}. Win % = chance to win the head-to-head game, from the projections and how much weekly scores swing (±${pts(data.weeklySd)} points).</p>`;
}

/** Each playoff team's chance to win each round. */
function titleOddsTable(data) {
  return table(
    [cth("Seed / team"), cth("Semis", "right"), cth("Final", "right"), cth("Title", "right")],
    [...data.teams]
      .sort((a, b) => b.odds.title - a.odds.title || a.seed - b.seed)
      .map((t, i) => `<tr>${ctd(seededTeam(t), "left", zebra(i))}${ctd(pct(t.odds.semis), "right", zebra(i))}${ctd(pct(t.odds.final), "right", zebra(i))}${ctd(`<strong>${pct(t.odds.title)}</strong>`, "right", zebra(i))}</tr>`)
  ) + `<p style="margin:2px 0 16px;font-size:12px;color:${COLORS.muted}">From ${data.simulations.toLocaleString("en-US")} simulations of the bracket (${data.semis === "reseed" ? "reseeded after the first round" : "fixed bracket"}), using each team's projected lineup for every playoff week.</p>`;
}

/** Side-by-side card for one first-round matchup. */
function matchupCard(data, m) {
  const sides = [data.teams[m.higherSeed - 1], data.teams[m.lowerSeed - 1]];
  const week = data.playoffWeeks[0];
  const h = m.headToHead;
  const col = (t, k) => {
    const w = t.projection.weeks[0];
    const lines = [
      `<div style="font-size:15px;font-weight:700">(${t.seed}) ${esc(t.team)}</div>`,
      `<div style="color:${COLORS.muted}">${t.wins}-${t.losses} · ${pts(t.avgPoints)} a week · ±${pts(t.weeklyStdev)}</div>`,
      `<div>Last ${t.recent.weeks.length}: ${t.recent.scores.map(pts).join(", ")} (${t.recent.wins}-${t.recent.losses})</div>`,
      `<div>Wk ${week}: <strong>${pts(w.projectedPoints)}</strong> · <strong>${pct(m.winProbability[k])}</strong> to win</div>`,
    ];
    if (w.keyPlayers.length) {
      lines.push(`<div>⭐ ${w.keyPlayers.map((p) => playerNote(p, ` <strong>${pts(p.projected)}</strong>`)).join("<br>")}</div>`);
    }
    const holes = [
      ...w.coreOnBye.map((p) => `${esc(p.name)} (bye)`),
      ...w.lineupHoles
        .filter((p) => !w.coreOnBye.some((b) => b.name === p.name))
        .map((p) => `${esc(p.name)} (${esc(p.onBye ? "bye" : p.injuryStatus || "projected 0")})`),
      ...w.coreInjured
        .filter((p) => !w.lineupHoles.some((x) => x.name === p.name))
        .map((p) => `${esc(p.name)} (${esc(p.injuryStatus)})`),
    ];
    if (holes.length) lines.push(`<div>⚠️ ${holes.join(", ")}</div>`);
    return `<td valign="top" width="50%" style="padding:0 8px 0 0;font-size:13px;line-height:1.6">${lines.join("")}</td>`;
  };
  const h2h = `Season head-to-head (weeks each outscored the other): <strong>${esc(sides[0].team)} ${h.higherSeedWeeks}</strong>, <strong>${esc(sides[1].team)} ${h.lowerSeedWeeks}</strong>${h.ties ? `, ${h.ties} tied` : ""}`;
  return `<div style="border:1px solid ${COLORS.border};border-radius:8px;padding:12px 14px;margin:8px 0 12px;background:${COLORS.stripe}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${col(sides[0], 0)}${col(sides[1], 1)}</tr></table>
<div style="margin-top:8px;font-size:13px;line-height:1.6">${h2h}</div>
</div>`;
}

function teamCard(t) {
  const o = t.odds;
  const stat = (label, value) =>
    `<td style="padding:4px 18px 4px 0;font-size:12px;color:${COLORS.muted};white-space:nowrap">${label}<br><strong style="font-size:15px;color:${COLORS.text}">${value}</strong></td>`;
  const odds = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 4px"><tr>
${stat("Record", `${t.wins}-${t.losses}`)}${stat("Rank", ordinal(t.rank))}${stat("1st", pct(o.first, t.math.goldenJacket))}${stat("Top 3", pct(o.top3, t.math.top3))}${stat("Playoffs", pct(o.playoffs, t.math.playoffs))}
</tr></table>`;

  const weeks = t.projection.weeks
    .map((w) => {
      const lines = [];
      lines.push(`<strong>Week ${w.week}</strong>: projected <strong>${pts(w.projectedPoints)}</strong> (${ordinal(w.leagueRankThisWeek)} of 16)`);
      if (w.keyPlayers.length) {
        lines.push(`⭐ ${w.keyPlayers.map((p) => playerNote(p, ` <strong>${pts(p.projected)}</strong>`)).join(", ")}`);
      }
      if (w.favorableMatchups.length) {
        lines.push(`<span style="color:${COLORS.up}">▲</span> ${w.favorableMatchups.map((p) => playerNote(p, ` +${pts(p.vsAverage)} vs avg`)).join(", ")}`);
      }
      if (w.toughMatchups.length) {
        lines.push(`<span style="color:${COLORS.down}">▼</span> ${w.toughMatchups.map((p) => playerNote(p, ` ${pts(p.vsAverage)} vs avg`)).join(", ")}`);
      }
      const holes = [
        ...w.coreOnBye.map((p) => `${esc(p.name)} (bye)`),
        ...w.lineupHoles
          .filter((p) => !w.coreOnBye.some((b) => b.name === p.name))
          .map((p) => `${esc(p.name)} (${esc(p.onBye ? "bye" : p.injuryStatus || "projected 0")})`),
      ];
      if (holes.length) lines.push(`⚠️ ${holes.join(", ")}`);
      return `<div style="margin:6px 0 0">${lines.join("<br>")}</div>`;
    })
    .join("");

  return `<div style="border:1px solid ${COLORS.border};border-radius:8px;padding:12px 14px;margin:8px 0 12px;font-size:13px;line-height:1.6;background:${COLORS.stripe}">
<div style="font-size:16px;font-weight:700">${esc(t.team)}${t.manager && t.manager !== t.team ? ` <span style="font-weight:400;color:${COLORS.muted};font-size:13px">${esc(t.manager)}</span>` : ""}</div>
${odds}${weeks}
</div>`;
}

function section(report, s) {
  const { data } = report;
  const tables = {
    stakes: stakesBox,
    money: moneyTable,
    bubble: bubbleTable,
    watch: watchTable,
    reportCard: reportCardTable,
    seeds: seedsTable,
    review: reviewTable,
    bracket: bracketTable,
    titleOdds: titleOddsTable,
  };
  const byName = new Map(data.teams.map((t) => [t.team, t]));
  const cards = (s.teams || []).map((name) => byName.get(name)).filter(Boolean).map(teamCard).join("");
  const matchup = s.matchup != null && data.matchups?.[s.matchup - 1] ? matchupCard(data, data.matchups[s.matchup - 1]) : "";
  const heading = s.heading
    ? `<h2 style="margin:0 0 12px;font-size:19px;color:${COLORS.text}">${esc(s.heading)}</h2>`
    : "";
  return `<tr><td style="padding:22px 24px 6px">${heading}${s.table && tables[s.table] ? tables[s.table](data) : ""}${cards}${matchup}${dialogue(s.dialogue)}</td></tr>`;
}

export function renderSpecialHtml(report, siteUrl) {
  const button = (href, label) =>
    `<a href="${esc(href)}" style="display:inline-block;background:${COLORS.accent};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600;font-size:14px;margin:0 8px 8px 0">${esc(label)}</a>`;
  const base = siteUrl.replace(/\/$/, "");
  // Optional per-report branding: { station, color, banner, bannerColor }.
  const brand = report.brand || {};
  const preheader = report.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(report.preheader)}</div>`
    : "";

  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(report.subject)}</title></head>
<body style="margin:0;padding:0;background:${COLORS.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${COLORS.text}">
${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.bg}"><tr><td align="center" style="padding:24px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background:${COLORS.card};border-radius:12px;overflow:hidden">
${brand.banner ? `<tr><td style="background:${brand.bannerColor || "#111827"};color:#ffffff;padding:8px 24px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">${esc(brand.banner)}</td></tr>\n` : ""}<tr><td style="background:${brand.color || "#7f1d1d"};padding:22px 24px;color:#ffffff">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85">${esc(report.data.leagueName)} · Special Report · ${esc(brand.station || "Channel 4 News")}</div>
<div style="font-size:26px;font-weight:800;margin-top:4px">${esc(report.title)}</div>
${report.subtitle ? `<div style="font-size:14px;opacity:.9;margin-top:4px">${esc(report.subtitle)}</div>` : ""}
</td></tr>
${report.narrative.sections.map((s) => section(report, s)).join("\n")}
<tr><td style="padding:16px 24px 24px">${button(base, "Open the BSFFL site")}${button(`${base}/playoffs`, "Live playoff odds")}</td></tr>
</table>
<p style="font-size:12px;color:${COLORS.muted};margin:12px 0 0;max-width:640px">Standings through week ${report.data.throughWeek}. Odds and projections as of ${esc(report.data.snapshotDate || "the report date")}; projections are Sleeper's half-PPR. <a href="${esc(base)}" style="color:${COLORS.muted}">${esc(base)}</a></p>
</td></tr></table>
</body></html>`;
}

export function renderSpecialText(report, siteUrl) {
  const lines = [
    ...(report.brand?.banner ? [`*** ${report.brand.banner.toUpperCase()} ***`] : []),
    report.title.toUpperCase(),
    report.subtitle || "",
    "",
  ];
  report.narrative.sections.forEach((s) => {
    if (s.heading) lines.push(s.heading.toUpperCase());
    String(s.dialogue || "")
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean)
      .forEach((l) => {
        const m = l.match(/^(\w+)(?:\s+\w+)?\s*:\s*(.*)$/);
        const who = m && CAST[m[1].toLowerCase()];
        lines.push(who ? `${who.name.toUpperCase()}: ${m[2]}` : l);
      });
    lines.push("");
  });
  lines.push(`Live playoff odds: ${siteUrl.replace(/\/$/, "")}/playoffs`);
  return lines.join("\n");
}
