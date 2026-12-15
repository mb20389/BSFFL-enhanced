// lib/special/playoffRace.js
//
// Data for the "playoff race" special report: where every team stands with
// the regular season nearly over, and what the remaining weeks hold for them.
//
// BSFFL stakes:
//   • Top 8 in all-play make the playoffs (total points break ties).
//   • The top 3 pick their first-round opponents.
//   • The final regular-season top 3 are paid 40% / 20% / 10% of the pot,
//     and 1st wins the Golden Jacket.
//
// For every team this gathers the standings, simulated odds for each paid
// place and the playoffs, what is mathematically settled, and — for each
// remaining week — the best lineup its current roster can field by Sleeper's
// projections, with key players, favorable and unfavorable matchups, starters
// on bye and injury flags.

import { DEFAULT_SIMULATIONS, PLAYOFF_TEAMS, allPlayWeek } from "../playoffOdds";
import { loadOddsInputs, oddsThroughWeek } from "../seasonOdds";
import {
  getLeague,
  getLeagueRosters,
  getNflPlayers,
  getSeasonStats,
  getWeekProjections,
} from "../sleeper";
import { NON_STARTING_SLOTS, optimalLineup, playerInfo } from "../recap/data";

export const PAYOUTS = [0.4, 0.2, 0.1];

// Sleeper's abbreviations for the current NFL teams.
const NFL_TEAMS = [
  "ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE", "DAL", "DEN", "DET", "GB", "HOU", "IND", "JAX", "KC",
  "LAC", "LAR", "LV", "MIA", "MIN", "NE", "NO", "NYG", "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WAS",
];

const round1 = (x) => Math.round(x * 10) / 10;
const round3 = (x) => Math.round(x * 1000) / 1000;

// A player counts as a regular contributor if he averages at least this many
// points; byes and injuries for anyone below it aren't worth a mention.
const CORE_PLAYER_AVERAGE = 7;
const INJURY_FLAGS = new Set(["Out", "IR", "Doubtful", "Questionable", "PUP", "Sus", "NA"]);

/**
 * Whether a team has locked up, or lost all chance at, a top-k finish.
 * Each remaining week a team can win at most (teams − 1) all-play games.
 * Conservative: ties in wins (broken by points) never count as settled.
 */
function settledForTopK(wins, i, k, maxGain) {
  let canReach = 0;
  let alreadyAhead = 0;
  for (let j = 0; j < wins.length; j++) {
    if (j === i) continue;
    if (wins[j] + maxGain >= wins[i]) canReach++;
    if (wins[j] > wins[i] + maxGain) alreadyAhead++;
  }
  if (canReach < k) return "clinched";
  if (alreadyAhead >= k) return "eliminated";
  return "alive";
}

/** Best projected lineup for one roster in one week, with the stories behind it. */
function projectWeek({ roster, slots, players, projections, seasonStats, byeTeams }) {
  const reserved = new Set([...(roster.reserve || []), ...(roster.taxi || [])]);
  const ids = (roster.players || []).filter((id) => !reserved.has(id));

  const candidates = ids.map((id) => {
    const info = playerInfo(players, id, null, projections);
    const season = seasonStats?.get(String(id));
    const average = season?.average != null ? round1(season.average) : null;
    return {
      ...info,
      // optimalLineup ranks by .points, so rank by projection here.
      points: info.projected ?? 0,
      seasonAverage: average,
      gamesPlayed: season?.gamesPlayed || 0,
      onBye: byeTeams.has(info.nflTeam),
    };
  });

  const lineup = optimalLineup(slots, candidates).map((p, i) => (p ? { slot: slots[i], ...p } : null));
  const starters = lineup.filter(Boolean);
  const projectedPoints = round1(starters.reduce((s, p) => s + p.points, 0));

  // Players ruled out (projected 0 or listed Out/IR) are lineup holes, not matchups.
  const ruledOut = (p) => p.points <= 0 || ["Out", "IR", "PUP", "Sus", "NA"].includes(p.injuryStatus);
  const vsAverage = starters
    .filter((p) => !ruledOut(p) && p.seasonAverage != null && p.gamesPlayed >= 3)
    .map((p) => ({ ...p, vsAverage: round1(p.points - p.seasonAverage) }));

  const core = candidates.filter((p) => (p.seasonAverage ?? 0) >= CORE_PLAYER_AVERAGE);

  return {
    projectedPoints,
    emptySlots: lineup.map((p, i) => (p ? null : slots[i])).filter(Boolean),
    // Best available starter is out or projected for nothing: a hole the owner must fill.
    lineupHoles: starters.filter(ruledOut),
    keyPlayers: [...starters].sort((a, b) => b.points - a.points).slice(0, 3),
    favorableMatchups: vsAverage.filter((p) => p.vsAverage >= 2).sort((a, b) => b.vsAverage - a.vsAverage).slice(0, 3),
    toughMatchups: vsAverage.filter((p) => p.vsAverage <= -2).sort((a, b) => a.vsAverage - b.vsAverage).slice(0, 3),
    coreOnBye: core.filter((p) => p.onBye).sort((a, b) => b.seasonAverage - a.seasonAverage),
    coreInjured: core
      .filter((p) => p.injuryStatus && INJURY_FLAGS.has(p.injuryStatus))
      .sort((a, b) => b.seasonAverage - a.seasonAverage),
    starters: starters.map((p) => ({
      slot: p.slot,
      name: p.name,
      pos: p.pos,
      nflTeam: p.nflTeam,
      opponent: p.opponent,
      projected: p.points,
      seasonAverage: p.seasonAverage,
      injuryStatus: p.injuryStatus,
    })),
  };
}

const slim = (p) => ({
  name: p.name,
  pos: p.pos,
  nflTeam: p.nflTeam,
  opponent: p.opponent ?? null,
  projected: p.points ?? p.projected ?? null,
  seasonAverage: p.seasonAverage ?? null,
  ...(p.vsAverage != null ? { vsAverage: p.vsAverage } : {}),
  ...(p.injuryStatus ? { injuryStatus: p.injuryStatus } : {}),
  ...(p.onBye ? { onBye: true } : {}),
});

/** A projected week (from projectRosters) as stored in report data. */
export function summarizeProjectedWeek(w) {
  return {
    week: w.week,
    projectedPoints: w.projectedPoints,
    leagueRankThisWeek: null, // filled in by the caller
    emptySlots: w.emptySlots,
    keyPlayers: w.keyPlayers.map(slim),
    favorableMatchups: w.favorableMatchups.map(slim),
    toughMatchups: w.toughMatchups.map(slim),
    lineupHoles: w.lineupHoles.map((p) => ({ slot: p.slot, ...slim(p) })),
    coreOnBye: w.coreOnBye.map(slim),
    coreInjured: w.coreInjured.map(slim),
    starters: w.starters,
  };
}

/**
 * Best projected lineup for every roster in each of `weeks`, from the current
 * rosters and Sleeper's projections.
 * Returns { projectedByTeam: [teamIndex][weekIndex], byeTeamsByWeek: Set[] },
 * with teams in the order of `teamIds`.
 */
export async function projectRosters(config, teamIds, weeks) {
  const [rosters, league, players, seasonStats, ...weekProjections] = await Promise.all([
    getLeagueRosters(config),
    getLeague(config),
    getNflPlayers().catch(() => ({})),
    getSeasonStats(config.season),
    ...weeks.map((w) => getWeekProjections(config.season, w)),
  ]);
  const slots = (league?.roster_positions || []).filter((s) => !NON_STARTING_SLOTS.has(s));
  const rosterById = new Map(rosters.map((r) => [Number(r.roster_id), r]));

  // A team is on bye if none of its players has an opponent that week. Start
  // from the current 32 teams (stale player records still carry old
  // abbreviations like OAK) plus any team the projections mention.
  const allNflTeams = new Set(NFL_TEAMS);
  weekProjections.forEach((proj) =>
    proj?.forEach((v) => {
      if (v.team) allNflTeams.add(v.team);
    })
  );
  const byeTeamsByWeek = weekProjections.map((proj) => {
    const playing = new Set();
    proj?.forEach((v) => {
      if (v.opponent && v.team) playing.add(v.team);
    });
    return new Set([...allNflTeams].filter((t) => playing.size && !playing.has(t)));
  });

  const projectedByTeam = teamIds.map((rid) => {
    const roster = rosterById.get(rid) || {};
    return weeks.map((week, k) => ({
      week,
      ...projectWeek({
        roster,
        slots,
        players,
        projections: weekProjections[k],
        seasonStats,
        byeTeams: byeTeamsByWeek[k],
      }),
    }));
  });

  return { projectedByTeam, byeTeamsByWeek };
}

/**
 * @param {object} config     a season config from lib/leagues.js
 * @param {number} throughWeek the last finished regular-season week
 */
export async function buildPlayoffRaceData(config, throughWeek) {
  const inputs = await loadOddsInputs(config, throughWeek);
  if (inputs.weekScores.length < throughWeek) {
    throw new Error(`Week ${throughWeek} has no scores yet`);
  }

  const n = inputs.teamIds.length;
  const regular = inputs.regularSeasonWeeks;
  const remainingWeeks = Array.from({ length: Math.max(regular - throughWeek, 0) }, (_, i) => throughWeek + i + 1);
  const maxGain = remainingWeeks.length * (n - 1);

  const { wins, losses, points, odds } = oddsThroughWeek(config, inputs, throughWeek, DEFAULT_SIMULATIONS, {
    useCache: false,
  });
  const oddsTeams = odds.teams;

  const order = wins.map((_, i) => i).sort((a, b) => wins[b] - wins[a] || points[b] - points[a] || a - b);
  const rankOf = new Array(n);
  order.forEach((team, pos) => {
    rankOf[team] = pos + 1;
  });
  const at = (rank) => order[rank - 1];

  /* ---- remaining weeks: projected best lineups ---- */
  const { projectedByTeam, byeTeamsByWeek } = await projectRosters(config, inputs.teamIds, remainingWeeks);

  // If every team scored its projection, what would the final standings be?
  const projWins = [...wins];
  const projPoints = [...points];
  remainingWeeks.forEach((_, k) => {
    const scores = projectedByTeam.map((weeks) => weeks[k].projectedPoints);
    const r = allPlayWeek(scores);
    scores.forEach((s, i) => {
      projWins[i] += r.wins[i];
      projPoints[i] += s;
    });
  });
  const projOrder = projWins
    .map((_, i) => i)
    .sort((a, b) => projWins[b] - projWins[a] || projPoints[b] - projPoints[a] || a - b);
  const projRank = new Array(n);
  projOrder.forEach((team, pos) => {
    projRank[team] = pos + 1;
  });

  /* ---- per-team summary ---- */
  const teams = order.map((i) => {
    const id = inputs.identities[i];
    const o = oddsTeams[i];
    const dist = o.seedDist;
    const pFirst = dist[0];
    const pSecond = dist[1];
    const pThird = dist[2];
    const above = rankOf[i] > 1 ? at(rankOf[i] - 1) : null;
    const below = rankOf[i] < n ? at(rankOf[i] + 1) : null;

    return {
      rank: rankOf[i],
      roster_id: id.roster_id,
      team: id.custom_team_name,
      manager: id.manager_name,
      wins: wins[i],
      losses: losses[i],
      pointsFor: round1(points[i]),
      avgPoints: round1(points[i] / throughWeek),
      gamesBack: (wins[at(1)] - wins[i] + (losses[i] - losses[at(1)])) / 2,
      winsBehind: {
        first: wins[at(1)] - wins[i],
        third: wins[at(3)] - wins[i],
        eighth: wins[at(PLAYOFF_TEAMS)] - wins[i],
      },
      teamAbove: above == null ? null : {
        team: inputs.identities[above].custom_team_name,
        winsAhead: wins[above] - wins[i],
        pointsAhead: round1(points[above] - points[i]),
      },
      teamBelow: below == null ? null : {
        team: inputs.identities[below].custom_team_name,
        winsBehind: wins[i] - wins[below],
        pointsBehind: round1(points[i] - points[below]),
      },
      odds: {
        first: round3(pFirst),
        second: round3(pSecond),
        third: round3(pThird),
        top3: round3(pFirst + pSecond + pThird),
        playoffs: round3(o.playoffPct),
        avgSeed: round1(o.avgSeed),
        projectedWins: round1(o.projWins),
        expectedPayoutShare: round3(PAYOUTS[0] * pFirst + PAYOUTS[1] * pSecond + PAYOUTS[2] * pThird),
      },
      math: {
        maxPossibleWins: wins[i] + maxGain,
        goldenJacket: settledForTopK(wins, i, 1, maxGain),
        top3: settledForTopK(wins, i, 3, maxGain),
        playoffs: settledForTopK(wins, i, PLAYOFF_TEAMS, maxGain),
      },
      projection: {
        finalRank: projRank[i],
        finalWins: projWins[i],
        weeks: projectedByTeam[i].map(summarizeProjectedWeek),
      },
    };
  });

  // Where each team's projected score ranks league-wide in each remaining week.
  remainingWeeks.forEach((_, k) => {
    const sorted = [...teams].sort(
      (a, b) => b.projection.weeks[k].projectedPoints - a.projection.weeks[k].projectedPoints
    );
    sorted.forEach((t, pos) => {
      t.projection.weeks[k].leagueRankThisWeek = pos + 1;
    });
  });

  const moneyRace = teams.slice(0, 6);
  // On the edge of 8th or outside looking in: anyone from 7th down with a real chance.
  const bubble = teams.filter(
    (t) => t.rank >= 7 && t.math.playoffs !== "eliminated" && t.odds.playoffs >= 0.005
  );
  // Top-6 teams that could still miss the playoffs belong in the bubble talk too.
  const shakyTop6 = moneyRace.filter((t) => t.odds.playoffs < 0.97).map((t) => t.team);

  return {
    season: config.season,
    leagueName: config.name || "BSFFL",
    snapshotDate: new Date().toLocaleDateString("en-US", {
      timeZone: "America/New_York",
      weekday: "long",
      month: "long",
      day: "numeric",
    }),
    throughWeek,
    remainingWeeks,
    maxWinsPerWeek: n - 1,
    playoffTeams: PLAYOFF_TEAMS,
    payouts: PAYOUTS,
    byeTeams: Object.fromEntries(remainingWeeks.map((w, k) => [w, [...byeTeamsByWeek[k]].sort()])),
    teams,
    moneyRaceTeams: moneyRace.map((t) => t.team),
    bubbleTeams: bubble.map((t) => t.team),
    shakyTop6,
    eliminated: teams.filter((t) => t.math.playoffs === "eliminated").map((t) => t.team),
  };
}
