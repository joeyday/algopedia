// The standard names of each case, for scripts/seed-case-names.ts (issue #34).
// Each entry gives the set, the canonical name, its aliases and a well-known alg
// that solves the case; the script finds the case by analyzing the alg, so a
// name can't land on the wrong case.

import type { AlgSetName } from '../../src/lib/analyzer/sets'

export interface CaseNameEntry {
  /** The set's name, which the script turns into its id. */
  set: AlgSetName
  name: string
  aliases: string[]
  alg: string
}

const oll = (n: number, aliases: string[], alg: string): CaseNameEntry => ({ set: 'OLL', name: `OLL ${n}`, aliases, alg })

export const CASE_NAMES: CaseNameEntry[] = [
  // Dots
  oll(1, ['Blank'], 'R U2′ R′ (R′ F R F′) U2′ (R′ F R F′)'),
  oll(2, ['Zamboni'], 'F (R U R′ U′) F′ Fw (R U R′ U′) Fw′'),
  oll(3, [], 'Fw (R U R′ U′) Fw′ U′ F (R U R′ U′) F′'),
  oll(4, [], 'Fw (R U R′ U′) Fw′ U F (R U R′ U′) F′'),
  oll(17, ['Slash'], 'R U R′ U (R′ F R F′) U2 (R′ F R F′)'),
  oll(18, ['Crown'], '(Rw U R′ U R U2 Rw′) (Rw′ U′ R U′ R′ U2 Rw)'),
  oll(19, ['Bunny'], 'M U (R U R′ U′) M′ (R′ F R F′)'),
  oll(20, ['X', 'Super Lip'], '(Rw U R′ U′) M2 (U R U′ R′) U′ M′'),
  // Squares
  oll(5, ['Lefty Square'], 'Rw′ U2 R U R′ U Rw'),
  oll(6, ['Righty Square'], 'Rw U2 R′ U′ R U′ Rw′'),
  // Lightning bolts
  oll(7, ['Lightning'], 'Rw U R′ U R U2 Rw′'),
  oll(8, ['Reverse Lightning'], 'Rw′ U′ R U′ R′ U2 Rw'),
  oll(11, ['Downstairs'], 'Rw′ R (R U R′ U R U2 R′) U Rw R′'),
  oll(12, ['Upstairs'], 'Rw R′ (R′ U′ R U′ R′ U2 R) U′ Rw′ R'),
  oll(39, ['Lefty Big Lightning'], 'R U R′ F′ U′ F U R U2 R′'),
  oll(40, ['Big Lightning'], 'R′ F (R U R′ U′) F′ U R'),
  // Fishes
  oll(9, ['Kite'], '(R U R′ U′) R′ F R (R U R′ U′) F′'),
  oll(10, ['Anti-Kite'], 'R U R′ U R′ F R F′ R U2′ R′'),
  oll(35, ['Fish Salad'], 'R U2′ R′ (R′ F R F′) R U2′ R′'),
  oll(37, ['Mounted Fish'], 'F R U′ R′ U′ R U R′ F′'),
  // Knight moves
  oll(13, ['Gun'], 'F U R U2 R′ U′ R U R′ F′'),
  oll(14, ['Anti-Gun'], 'R′ F R U R′ F′ R F U′ F′'),
  oll(15, ['Squeegee'], 'Rw′ U′ Rw (R′ U′ R U) Rw′ U Rw'),
  oll(16, ['Anti-Squeegee'], 'Rw U Rw′ (R U R′ U′) Rw U′ Rw′'),
  // OCLL (cross oriented)
  oll(21, ['H'], 'R U2 R′ U′ R U R′ U′ R U′ R′'),
  oll(22, ['Pi'], 'R U2 R2 U′ R2 U′ R2 U2 R'),
  oll(23, ['U'], 'R2 D R′ U2 R D′ R′ U2 R′'),
  oll(24, ['T'], 'Rw U R′ U′ Rw′ F R F′'),
  oll(25, ['L'], 'F′ Rw U R′ U′ Rw′ F R'),
  oll(26, ['Antisune'], 'R U2 R′ U′ R U′ R′'),
  oll(27, ['Sune'], 'R U R′ U R U2 R′'),
  // Corners oriented
  oll(28, ['Arrow'], '(Rw U R′ U′) Rw′ R (U R U′ R′)'),
  oll(57, [], '(R U R′ U′) R′ Rw (U R U′ Rw′)'),
  // Glider shapes
  oll(29, ['WTF'], '(R U R′ U′) R U′ R′ F′ U′ F R U R′'),
  oll(30, ['Anti-WTF'], 'F U R U2 R′ U′ R U2 R′ U′ F′'),
  oll(41, ['Poodle'], '(R U R′ U R U2 R′) F (R U R′ U′) F′'),
  oll(42, ['Anti-Poodle'], '(R′ U′ R U′ R′ U2 R) F (R U R′ U′) F′'),
  // P shapes
  oll(31, ['Couch'], 'R′ U′ F (U R U′ R′) F′ R'),
  oll(32, ['Anti-Couch'], 'R U B′ U′ R′ U R B R′'),
  oll(43, ['Inverse P'], 'R′ U′ F′ U F R'),
  oll(44, ['P'], 'Fw (R U R′ U′) Fw′'),
  // T shapes
  oll(33, ['Key'], '(R U R′ U′) (R′ F R F′)'),
  oll(45, [], 'F (R U R′ U′) F′'),
  // C shapes
  oll(34, ['City'], 'Fw R Fw′ U′ Rw′ U′ R U M′'),
  oll(46, ['Seein’ Headlights'], 'R′ U′ (R′ F R F′) U R'),
  // W shapes
  oll(36, ['Wario'], '(R′ U′ R U′ R′ U2 R) (R U R′ U′) (R′ F R F′)'),
  oll(38, ['Mario'], 'R U R′ U R U′ R′ U′ (R′ F R F′)'),
  // L shapes
  oll(47, ['Anti-Breakneck'], 'R′ U′ (R′ F R F′) (R′ F R F′) U R'),
  oll(48, ['Breakneck'], 'F (R U R′ U′) (R U R′ U′) F′'),
  oll(49, ['Back Squeezy'], 'Rw U′ Rw2′ U Rw2 U Rw2′ U′ Rw'),
  oll(50, ['Front Squeezy'], 'Rw′ U Rw2 U′ Rw2′ U′ Rw2 U Rw′'),
  oll(53, ['Frying Pan'], 'Rw′ U2 R U R′ U′ R U R′ U Rw'),
  oll(54, ['Anti–Frying Pan'], 'Rw U2 R′ U′ R U R′ U′ R U′ Rw′'),
  // Lines
  oll(51, ['Ant'], 'Fw (R U R′ U′) (R U R′ U′) Fw′'),
  oll(52, ['Rice Cooker'], 'R′ F′ U′ F U′ R U R′ U R'),
  oll(55, ['Highway'], 'R U2′ R2′ U′ R U′ R′ U2 F R F′'),
  oll(56, ['Streetlights'], 'Rw U Rw′ (U R U′ R′) (U R U′ R′) Rw U′ Rw′')
]
