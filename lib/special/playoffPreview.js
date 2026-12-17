// lib/special/playoffPreview.js
//
// Data for the playoff preview special report.
//
// BSFFL playoffs: the regular-season all-play top 8 make it, the top 3 pick
// their first-round opponents, and games are head-to-head, single
// elimination, one week per round (quarterfinals, semifinals, championship).
// The regular-season top 3 have already been paid 40% / 20% / 10%.
//
// Sleeper's own bracket uses its default seeding, not BSFFL's, so the
// first-round matchups are passed in as seed pairs.
//
// For each playoff team this gathers its season profile (record, points,
// consistency, recent form, best and worst weeks) and its best projected
// lineup for each playoff week; for each matchup, the teams' season-long
// head-to-head as a weekly what-if and a win probability; and a seeded
// simulation of the whole bracket.

import { allPlayWeek, fitModel, hashString, makeNormal, mulberry32 } from "../playoffOdds";
import { loadOddsInputs, standingsThrough } from "../seasonOdds";
import { getNflPlayers, getWeekMatchups } from "../sleeper";
import { PAYOUTS, projectRosters, summarizeProjectedWeek } from "./playoffRace";

export const PLAYOFF_TEAMS = 8;
export const BRACKET_SIMULATIONS = 20000;

const round1 = (x) => Math.round(x * 10) / 10;
const round3 = (x) => Math.round(x * 1000) / 1000;
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const stdev = (xs) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};

/** Standard normal CDF (Abramowitz–Stegun 7.1.26), accurate to ~1e-7. */
function normalCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Chance team A outscores team B in one week, given each side's expected score. */
export function winProbability(meanA, meanB, weeklySd) {
  return normalCdf((meanA - meanB) / (Math.SQRT2 * weeklySd));
}

/**
 * Parse "1-6,2-8,3-5,4-7" (or [[1,6],…]) into seed pairs, higher seed first.
 * Every seed 1–8 must appear exactly once.
 */
export function parseMatchups(value) {
  const pairs = Array.isArray(value)
    ? value
    : String(value || "")
        .split(",")
        .map((p) => p.split(/[-v\s]+/i).filter(Boolean).map(Number));
  const clean = pairs.map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);
  const seen = clean.flat();
  const ok =
    clean.length === PLAYOFF_TEAMS / 2 &&
    seen.every((s) => Number.isInteger(s) && s >= 1 && s <= PLAYOFF_TEAMS) &&
    new Set(seen).size === PLAYOFF_TEAMS;
  if (!ok) throw new Error(`Matchups must pair seeds 1–${PLAYOFF_TEAMS} once each, e.g. 1-6,2-8,3-5,4-7`);
  return clean;
}

/**
 * Who meets whom after the first round.
 *   "fixed":  winners of matchups 1 & 2 meet, and of matchups 3 & 4 (in the order given).
 *   "reseed": the best remaining seed plays the worst, the other two meet.
 */
function semifinalPairs(winners, semis) {
  if (semis === "reseed") {
    const s = [...winners].sort((a, b) => a - b);
    return [
      [s[0], s[3]],
      [s[1], s[2]],
    ];
  }
  return [
    [winners[0], winners[1]],
    [winners[2], winners[3]],
  ];
}

/**
 * @param {object} config
 * @param {object} opts
 * @param {Array<[number, number]>} opts.matchups  first-round seed pairs
 * @param {"fixed"|"reseed"} [opts.semis]          how the semifinals pair up
 */
export async function buildPlayoffPreviewData(config, { matchups, semis = "fixed" }) {
  const regular = config.regularSeasonWeeks || 14;
  const inputs = await loadOddsInputs(config, regular);
  if (inputs.weekScores.length < regular) throw new Error(`Week ${regular} has no scores yet`);

  const n = inputs.teamIds.length;
  const { wins, losses, points, teamScores } = standingsThrough(inputs, regular);
  const order = wins.map((_, i) => i).sort((a, b) => wins[b] - wins[a] || points[b] - points[a] || a - b);
  const model = fitModel(teamScores);
  const weeklySd = model.weeklySd;

  // Each team's finish (1 = high score) in every regular-season week.
  const finishes = inputs.weekScores.map((scores) => {
    const ranked = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
    const f = new Array(n);
    ranked.forEach((team, pos) => {
      f[team] = pos + 1;
    });
    return f;
  });

  const seedIndex = order.slice(0, PLAYOFF_TEAMS); // seed s → team index seedIndex[s - 1]
  const playoffWeeks = [regular + 1, regular + 2, regular + 3];
  const { projectedByTeam } = await projectRosters(
    config,
    seedIndex.map((i) => inputs.teamIds[i]),
    playoffWeeks
  );

  /* ---- team profiles ---- */
  const teams = seedIndex.map((i, k) => {
    const id = inputs.identities[i];
    const scores = teamScores[i];
    const best = scores.reduce((b, x, w) => (x > scores[b] ? w : b), 0);
    const worst = scores.reduce((b, x, w) => (x < scores[b] ? w : b), 0);
    const recentWeeks = [regular - 2, regular - 1, regular].filter((w) => w >= 1);
    let recentWins = 0;
    let recentLosses = 0;
    recentWeeks.forEach((w) => {
      const r = allPlayWeek(inputs.weekScores[w - 1]);
      recentWins += r.wins[i];
      recentLosses += r.losses[i];
    });
    const proj = projectedByTeam[k].map(summarizeProjectedWeek);

    return {
      seed: k + 1,
      rank: k + 1,
      roster_id: id.roster_id,
      team: id.custom_team_name,
      manager: id.manager_name,
      wins: wins[i],
      losses: losses[i],
      pointsFor: round1(points[i]),
      avgPoints: round1(mean(scores)),
      weeklyStdev: round1(stdev(scores)),
      modelMean: round1(model.teams[i].mean),
      bestWeek: { week: best + 1, points: round1(scores[best]) },
      worstWeek: { week: worst + 1, points: round1(scores[worst]) },
      highWeeks: finishes.filter((f) => f[i] === 1).length,
      lowWeeks: finishes.filter((f) => f[i] === n).length,
      recent: {
        weeks: recentWeeks,
        scores: recentWeeks.map((w) => round1(inputs.weekScores[w - 1][i])),
        wins: recentWins,
        losses: recentLosses,
      },
      payout: k < PAYOUTS.length ? PAYOUTS[k] : 0,
      goldenJacket: k === 0,
      projection: { weeks: proj },
    };
  });

  // Rank each playoff team's projected score among the eight, week by week.
  playoffWeeks.forEach((_, w) => {
    [...teams]
      .sort((a, b) => b.projection.weeks[w].projectedPoints - a.projection.weeks[w].projectedPoints)
      .forEach((t, pos) => {
        t.projection.weeks[w].playoffRankThisWeek = pos + 1;
      });
  });

  // Expected score per team and playoff week: the projected lineup, or the
  // team's season level when Sleeper has no projection for that week.
  const expected = teams.map((t, k) =>
    t.projection.weeks.map((w) => (w.projectedPoints > 0 ? w.projectedPoints : model.teams[seedIndex[k]].mean))
  );

  /* ---- first-round matchups ---- */
  const pairs = parseMatchups(matchups);
  const matchupData = pairs.map(([a, b], m) => {
    const ia = seedIndex[a - 1];
    const ib = seedIndex[b - 1];
    let aWins = 0;
    let bWins = 0;
    let ties = 0;
    let aBest = null;
    let bBest = null;
    const margins = [];
    inputs.weekScores.forEach((scores, w) => {
      const margin = scores[ia] - scores[ib];
      margins.push(margin);
      if (margin > 0) {
        aWins++;
        if (!aBest || margin > aBest.margin) aBest = { week: w + 1, margin: round1(margin) };
      } else if (margin < 0) {
        bWins++;
        if (!bBest || -margin > bBest.margin) bBest = { week: w + 1, margin: round1(-margin) };
      } else ties++;
    });
    const pA = winProbability(expected[a - 1][0], expected[b - 1][0], weeklySd);
    return {
      matchup: m + 1,
      higherSeed: a,
      lowerSeed: b,
      teams: [teams[a - 1].team, teams[b - 1].team],
      headToHead: {
        higherSeedWeeks: aWins,
        lowerSeedWeeks: bWins,
        ties,
        avgMargin: round1(mean(margins)), // + favors the higher seed
        higherSeedBiggestWin: aBest,
        lowerSeedBiggestWin: bBest,
      },
      projected: [round1(expected[a - 1][0]), round1(expected[b - 1][0])],
      winProbability: [round3(pA), round3(1 - pA)],
    };
  });

  /* ---- bracket simulation ---- */
  const rand = mulberry32(hashString(`${config.leagueId}:playoffs:${pairs.flat().join("-")}:${semis}`));
  const normal = makeNormal(rand);
  const score = (seed, round) => expected[seed - 1][round] + normal() * weeklySd;
  const play = (a, b, round) => (score(a, round) >= score(b, round) ? a : b);

  const counts = teams.map(() => ({ semis: 0, final: 0, title: 0 }));
  for (let s = 0; s < BRACKET_SIMULATIONS; s++) {
    const qf = pairs.map(([a, b]) => play(a, b, 0));
    qf.forEach((seed) => counts[seed - 1].semis++);
    const sf = semifinalPairs(qf, semis).map(([a, b]) => play(a, b, 1));
    sf.forEach((seed) => counts[seed - 1].final++);
    counts[play(sf[0], sf[1], 2) - 1].title++;
  }
  // Reaching the semifinals is a single game, so use its exact win chance
  // (matching the bracket table) rather than the simulated share.
  const firstRound = new Map();
  matchupData.forEach((m) => {
    firstRound.set(m.higherSeed, m.winProbability[0]);
    firstRound.set(m.lowerSeed, m.winProbability[1]);
  });
  teams.forEach((t, k) => {
    t.odds = {
      semis: firstRound.get(t.seed),
      final: round3(counts[k].final / BRACKET_SIMULATIONS),
      title: round3(counts[k].title / BRACKET_SIMULATIONS),
    };
  });

  return {
    season: config.season,
    leagueName: config.name || "BSFFL",
    snapshotDate: new Date().toLocaleDateString("en-US", {
      timeZone: "America/New_York",
      weekday: "long",
      month: "long",
      day: "numeric",
    }),
    throughWeek: regular,
    playoffWeeks,
    semis,
    simulations: BRACKET_SIMULATIONS,
    weeklySd: round1(weeklySd),
    payouts: PAYOUTS,
    regularSeason: {
      champion: teams[0].team,
      paid: teams.slice(0, PAYOUTS.length).map((t) => ({ seed: t.seed, team: t.team, payout: t.payout })),
      missedPlayoffs: order.slice(PLAYOFF_TEAMS).map((i) => ({
        team: inputs.identities[i].custom_team_name,
        wins: wins[i],
        losses: losses[i],
      })),
    },
    teams,
    matchups: matchupData,
  };
}

/**
 * How a week went compared with what an earlier report projected for it, in
 * the shape the "reportCard" table renders (data.lastWeek). `prevData` is
 * that report's data (a playoff-race report). For the final regular-season
 * week, each team's top-3 and playoff status comes from the final standings;
 * otherwise pass `finalStatus(team)` returning { top3, playoffs } as
 * "clinched" | "eliminated" | "alive".
 */
export async function buildWeekReview(config, prevData, week, { finalStatus } = {}) {
  const regular = config.regularSeasonWeeks || 14;
  const inputs = await loadOddsInputs(config, Math.min(week, regular));
  const scores = inputs.weekScores[week - 1];
  if (!scores) throw new Error(`Week ${week} has no scores yet`);

  if (!finalStatus) {
    if (week !== regular) throw new Error("finalStatus is required before the season's last week");
    const { wins, points } = standingsThrough(inputs, regular);
    const order = wins.map((_, i) => i).sort((a, b) => wins[b] - wins[a] || points[b] - points[a] || a - b);
    const rankByName = new Map(order.map((i, pos) => [inputs.identities[i].custom_team_name, pos + 1]));
    finalStatus = (name) => {
      const rank = rankByName.get(name);
      return {
        top3: rank <= PAYOUTS.length ? "clinched" : "eliminated",
        playoffs: rank <= PLAYOFF_TEAMS ? "clinched" : "eliminated",
        rank,
      };
    };
  }
  const result = allPlayWeek(scores);
  const indexByName = new Map(inputs.identities.map((id, i) => [id.custom_team_name, i]));

  const [matchups, players] = await Promise.all([getWeekMatchups(config, week), getNflPlayers().catch(() => ({}))]);
  const matchupByRoster = new Map(matchups.map((m) => [Number(m.roster_id), m]));
  const nameOf = (pid) => players?.[pid]?.full_name || (/^[A-Z]{2,3}$/.test(pid) ? `${pid} D/ST` : pid);

  const money = new Set(prevData.moneyRaceTeams);
  const focus = [...prevData.moneyRaceTeams, ...prevData.bubbleTeams];
  const prevByName = new Map(prevData.teams.map((t) => [t.team, t]));

  const teams = focus.map((name) => {
    const i = indexByName.get(name);
    const prev = prevByName.get(name);
    const pw = prev.projection.weeks.find((w) => w.week === week) || prev.projection.weeks[0];
    const m = matchupByRoster.get(inputs.teamIds[i]) || {};
    const pp = m.players_points || {};
    const starters = (m.starters || []).filter((p) => p && p !== "0");
    const status = finalStatus(name);
    return {
      team: name,
      manager: prev.manager,
      race: money.has(name) ? "money" : "playoffs",
      projected: pw.projectedPoints,
      projectedRank: pw.leagueRankThisWeek,
      scored: round1(scores[i]),
      wins: result.wins[i],
      losses: result.losses[i],
      rankBefore: prev.rank,
      rankNow: status.rank ?? null,
      top3Before: prev.odds.top3,
      top3Now: status.top3 === "clinched" ? 1 : status.top3 === "eliminated" ? 0 : null,
      top3NowStatus: status.top3,
      playoffsBefore: prev.odds.playoffs,
      playoffsNow: status.playoffs === "clinched" ? 1 : status.playoffs === "eliminated" ? 0 : null,
      playoffsNowStatus: status.playoffs,
      starters: starters
        .map((pid) => ({ name: nameOf(pid), points: round1(pp[pid] || 0) }))
        .sort((a, b) => b.points - a.points),
      topBench: (m.players || [])
        .filter((pid) => !starters.includes(pid))
        .map((pid) => ({ name: nameOf(pid), points: round1(pp[pid] || 0) }))
        .sort((a, b) => b.points - a.points)
        .slice(0, 3),
    };
  });

  return { week, teams };
}
