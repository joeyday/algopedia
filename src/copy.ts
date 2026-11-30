// Every message the site shows, in one place. Edit freely.
//
// - Plain strings are text. Ones marked HTML may contain simple tags like <a> or <strong>.
// - Entries written as functions, like (limit) => `… ${limit} …`, get values filled in
//   by the code; keep the ${…} parts and reword around them.
// - Long-form pages (Privacy, Terms) live in their own files under src/pages/.

export const SITE_NAME = "Algopedia";

export const site = {
  description: "A wiki of twisty-puzzle algorithms.",
  pageTitle: (page: string) => `${page} · ${SITE_NAME}`,
  nav: {
    recentChanges: "Recent changes",
    privacy: "Privacy",
    terms: "Terms",
  },
  /** HTML */
  footerLicense: `Community text is <a href="/terms">CC BY-SA 4.0</a>, by ${SITE_NAME} contributors.`,
};

export const home = {
  heading: "Submit an algorithm",
  lede: "Enter a 3×3×3 alg. If it’s one we’ve never seen before we’ll figure out which alg sets it belongs to.",
  inputLabel: "Algorithm",
  inputPlaceholder: "R U R′ U R U2 R′",
  submit: "Analyze", // only shown when JavaScript is off
};

/** The analysis panel on the home page and on every alg page. */
export const analysis = {
  emptyPrompt: "Type an alg to see what it does.",
  tooShort: "Too short to belong to an alg set: algs under 3 moves (STM) match none.",
  noMatch: "Not a clean match for F2L, OLL or PLL.",
  lengthLabel: "Length",
  length: (stm: number) => `${stm} STM`,
  setsLabel: "Alg sets",
  noSets: "None",
  analyzerLabel: "Analyzer",
  analyzerVersion: (v: number) => `v${v}`,
  pageLink: "Go to this alg’s page →",
};

/** Shown when the alg someone typed can’t be read. Quoted parts are what they typed. */
export const parseErrors = {
  noMoves: "Enter at least one move.",
  onlyRotations: "An alg needs at least one move that isn’t a rotation.",
  closingBracketRotationsOnly: "Only rotations (x, y, z) can go in the closing bracket.",
  unexpected: (text: string) => `Unexpected “${text}”.`,
  layerNumbers: (move: string) => `“${move}”: layer numbers aren’t supported on 3×3×3.`,
  notAMove: (move: string) => `“${move}” isn’t a 3×3×3 move.`,
  doesNothing: (move: string) => `“${move}” does nothing.`,
  unreadable: "Couldn’t read that alg.", // fallback when the notation library gives no reason
};

export const algPage = {
  notAnAlgTitle: "Not an alg",
  notAnAlgHeading: `That isn’t an alg ${SITE_NAME} can read`,
  tryAnother: "Try another alg",
  /** The search-result description; `sets` is e.g. "OLL, OCLL". */
  metaDescription: (alg: string, sets: string) => `${alg}: ${sets || "3×3×3 alg"} on ${SITE_NAME}.`,
  titleEditing: (alg: string) => `${alg} (editing)`,
  titleHistory: (alg: string) => `${alg} (history)`,
  tabs: { alg: "Alg", edit: "Edit", history: "History" },

  // An alg nobody has added yet
  notAdded: `This alg isn’t on ${SITE_NAME} yet. Add it to give it a page that anyone can write about.`,
  addingDisabled: "Adding algs is turned off for now.",
  addButton: `Add to ${SITE_NAME}`,

  // Viewing
  aboutHeading: "About this alg",
  emptyBody: "Nobody has written about this alg yet.",
  /** HTML. Follows emptyBody for people who can edit. */
  emptyBodyInvite: (editUrl: string) =>
    `<a href="${editUrl}">Write something</a>: what it’s good for, how to fingertrick it, where it came from.`,
  protectedNotice: "This page is protected.",

  // Editing
  bodyLabel: "Community text",
  bodyHint: "(Markdown; links only to YouTube and alg databases)",
  summaryLabel: "Edit summary",
  summaryHint: "(optional)",
  /** HTML */
  licenseNotice: `Your text is published under <a href="/terms">CC BY-SA 4.0</a>, credited to ${SITE_NAME} contributors.`,
  save: "Save",
  cancel: "Cancel",
  currentVersionHeading: "Current version",

  // History and old versions
  historyHeading: "History",
  restoreButton: "restore this version",
  revisionInfo: (id: number, time: string, summary: string) =>
    `Revision ${id}, ${time}${summary ? `: “${summary}”` : ""}.`,
  viewThisVersion: "View this version",
  whatChanged: "What changed",
  /** Saved as the edit summary when someone restores an old version. */
  restoredSummary: (id: number) => `Restored revision ${id}`,
};

/** Shown above the page when a save, add or restore is refused. */
export const writeErrors = {
  editingOff: "Editing is turned off for now. Please try again later.",
  tooManyEdits: "You’ve made a lot of changes in the last few minutes. Please wait a bit and try again.",
  tooManyNewAlgs: "You’ve added a lot of algs in the last hour. Please wait a bit and try again.",
  notAdded: `This alg isn’t on ${SITE_NAME} yet.`,
  protected: "This page is protected, so it can’t be edited right now.",
  bodyTooLong: (limit: number) => `The text is too long (the limit is ${limit.toLocaleString()} characters).`,
  summaryTooLong: (limit: number) => `The edit summary is too long (the limit is ${limit} characters).`,
  disallowedLinks: (links: string) =>
    `Links can only go to a few sites, such as YouTube and alg databases. Remove: ${links}`,
  editConflict:
    "Someone else saved a change while you were editing. Your text is below; compare it with the current version before saving again.",
  noChange: "You didn’t change anything.",
  revisionMissing: "That revision doesn’t exist.",
  historyConflict: "The page changed since you loaded its history. Check the history again.",
  alreadyCurrent: "That revision’s text is already the current text.",
};

export const recentChanges = {
  heading: "Recent changes",
  intro: (count: number) => `The latest ${count} changes to any page, newest first.`,
  empty: "Nothing yet.",
};

/** How each kind of change is labeled in page histories and Recent changes. */
export const changeKinds = { create: "Added", edit: "Edited", revert: "Restored" } as const;
