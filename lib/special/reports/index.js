// lib/special/reports/index.js
//
// Registry of written special reports, keyed by slug. Each report is a JSON
// file in this folder: { slug, type, subject, title, subtitle, preheader,
// brand?, scheduledSend?, data, narrative }. Importing them here (rather than
// reading the folder at runtime) bundles them into the serverless function.

import week13PlayoffRace from "./2026-week13-playoff-race.json";
import week14FinalRace from "./2026-week14-final-race.json";
import playoffPreview from "./2026-playoff-preview.json";

export const REPORTS = Object.fromEntries([week13PlayoffRace, week14FinalRace, playoffPreview].map((r) => [r.slug, r]));
