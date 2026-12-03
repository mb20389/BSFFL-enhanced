// lib/special/reports/index.js
//
// Registry of written special reports, keyed by slug. Each report is a JSON
// file in this folder: { slug, type, subject, title, subtitle, preheader,
// data, narrative }. Importing them here (rather than reading the folder at
// runtime) bundles them into the serverless function.

import week13PlayoffRace from "./2026-week13-playoff-race.json";

export const REPORTS = Object.fromEntries([week13PlayoffRace].map((r) => [r.slug, r]));
