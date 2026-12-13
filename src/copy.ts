// Every message the site shows, in one place. Edit freely.
//
// - Plain strings are text. Ones marked HTML may contain simple tags like <a> or <strong>.
// - Entries written as functions, like (limit) => `… ${limit} …`, get values filled in
//   by the code; keep the ${…} parts and reword around them.
// - Long-form pages (Privacy, Terms) live in their own files under src/pages/.

export const SITE_NAME = 'Algopedia'

export const site = {
  description: 'A wiki of twisty-puzzle algorithms.',
  pageTitle: (page: string) => `${page} · ${SITE_NAME}`,
  nav: {
    allSets: 'All alg sets',
    puzzles: 'Puzzles',
    submit: 'Submit an algorithm',
    recentChanges: 'Recent changes',
    privacy: 'Privacy',
    terms: 'Terms'
  },
  /** Names the trail of links above group and case pages, for screen readers. */
  breadcrumbs: 'Breadcrumbs',
  /** The search box in the header. */
  search: {
    label: 'Search',
    placeholder: 'Search algs, cases, sets and methods',
    submit: 'Search'
  },
  /** HTML */
  footerLicense: `Community text is <a href="/terms">CC BY-SA 4.0</a>, by ${SITE_NAME} contributors.`
}

/** Shown, with a 503, when analysis is still being brought up to date after an update. */
export const updating = {
  title: 'Updating',
  message: 'Algopedia is updating its analysis of every alg. Please try again in a minute.'
}

/** The search results page. Search is described in docs/design-spec.md. */
export const searchPage = {
  title: (query: string) => (query === '' ? 'Search' : `Search for ${query}`),
  heading: 'Search',
  /** Shown when nothing has been searched for yet. */
  prompt: 'Search by name, alias, description or move sequence. Put a sequence in quotes, like "R U R′ U′", to find algs that contain exactly those moves in that order.',
  resultsFor: (query: string) => `Results for “${query}”`,
  /** Shown when nothing matches. */
  noResults: (query: string) => `Nothing matches “${query}”.`,
  kinds: { puzzles: 'Puzzles', sets: 'Alg sets', cases: 'Cases', methods: 'Methods', algs: 'Algs' },
  /** Names the kind of page next to each result's name. */
  kindLabels: { puzzle: 'Puzzle', set: 'Set', case: 'Case', method: 'Method', alg: 'Alg' },
  /** When a kind has more hits than are listed. */
  showing: (shown: number, total: number) => `Showing ${shown} of ${total}. Add more words to narrow it down.`
}

export const submitPage = {
  heading: 'Submit an algorithm',
  lede: 'Enter a 3×3×3 alg. If it’s one we’ve never seen before we’ll figure out which alg sets it belongs to.',
  inputLabel: 'Algorithm',
  inputPlaceholder: 'R U R′ U R U2 R′',
  submit: 'Analyze', // only shown when JavaScript is off
  checking: 'Checking whether it’s on the site…',
  exists: `This alg already has a page on ${SITE_NAME}.`,
  goToPage: 'Go to its page',
  unsubmitted: `This alg isn’t on ${SITE_NAME} yet.`,
  submitAlg: 'Submit this alg',
  viewWithoutSubmitting: 'View its page without submitting',
  submittingDisabled: 'Submitting algs is turned off for now.'
}

/** The analysis panel on the submit page and on every alg page. */
export const analysis = {
  emptyPrompt: 'Type an alg to see what it does.',
  tooShort: 'Too short to belong to an alg set: algs under 3 moves (STM) match none.',
  noMatch: 'Not a clean match for F2L, OLL or PLL.',
  lengthLabel: 'Length',
  length: (stm: number) => `${stm} STM`,
  setsLabel: 'Alg sets',
  noSets: 'None',
  analyzerLabel: 'Analyzer',
  analyzerVersion: (v: number) => `v${v}`,
  /** Under each set's diagram: a link to the case this alg solves, by its name when it has one. */
  caseLink: (caseId: string, name?: string) => name ?? `Case ${caseId}`,
  /** Above the three-quarter view of the cube after doing the alg on a solved cube. */
  patternHeading: 'On a solved cube',
  /** Toggle for that view on algs that belong to a set, where it starts hidden. */
  showPattern: 'Show it on a solved cube',
  patternLabel: (alg: string) => `The cube after doing ${alg} on a solved cube`
}

/** One line per alg set, saying what its algs do. Shown on set pages. */
export const setDescriptions: Record<string, string> = {
  F2L: 'Algs that keep the cross and change something in the first two layers. The last layer can end up in any state.',
  OLL: 'Algs that keep the first two layers and orient the last layer. Permutation is ignored.',
  EOLL: 'The first look of 2-look OLL: orient the last-layer edges. Corners are ignored.',
  OCLL: 'The second look of 2-look OLL: with the edges oriented, orient the last-layer corners.',
  PLL: 'With the last layer oriented, permute it.',
  CPLL: 'The first look of 2-look PLL: permute the last-layer corners. Edges may move too.',
  EPLL: 'The second look of 2-look PLL: with the corners in place, permute the edges.',
  ZBLL: 'With the last-layer edges oriented, solve the whole last layer.',
  COLL: 'With the last-layer edges oriented, orient and permute the corners. Edge permutation is ignored.',
  CMLL: 'Roux’s corner step: keep both 1×2×3 blocks and solve the last-layer corners. The other six edges are ignored.'
}

export const setsIndex = {
  heading: 'Alg sets',
  intro: 'Each alg set is a step of a solving method. An alg is in every set whose step it can do, and each set divides into cases: states that count as the same once you allow a U turn before and after.',
  caseCount: (n: number | null) => (n === null ? 'Cases listed as algs are added' : `${n} cases`),
  algCount: (n: number) => `${n} ${n === 1 ? 'alg' : 'algs'} on the site`
}

export const setPage = {
  title: (name: string) => `${name} cases`,
  /** e.g. "57 cases. The step is already done 1 time in 216." */
  summary: (cases: number, skip: string) => `${cases} cases. The step is already done (a skip) ${skip} of the time.`,
  f2lSummary: 'F2L has too many states to list every case, so its cases appear here as algs for them are added.',
  howCasesWork: 'Two states are the same case when a U turn before and after makes their diagrams match. Mirrors are different cases. Each case gets a permanent id when it first exists, and it keeps it. Anyone can give a case a name.',
  /** Over the list of cases of a set that has no case groups. */
  casesHeading: 'Cases',
  /** The heading of the group of cases that are no case of the grouping set, such as "CPLL skip". */
  skipGroup: (groupingSetName: string) => `${groupingSetName} skip`,
  /** On a group's card and under a group page's heading. */
  caseCount: (n: number) => `${n} ${n === 1 ? 'case' : 'cases'}`,
  /** The title of the second and later pages of a set too long for one. */
  titlePage: (name: string, page: number) => `${name} cases, page ${page}`,
  /** Names the links between those pages, and is shown before them. */
  pagesLabel: 'Pages',
  noAlgs: 'No algs yet',
  probability: (p: string) => `Probability ${p}`,
  algCount: (n: number) => `${n} ${n === 1 ? 'alg' : 'algs'}`,
  titleEditing: (setName: string) => `${setName} (editing)`,
  titleHistory: (setName: string) => `${setName} (history)`,
  /** Above the heading of a set page, linking to its puzzle. */
  puzzleLine: 'Puzzle',
  /** Under the heading of a set whose name isn't its id; the id is shown after it. */
  idLine: 'Set id',
  tabs: { set: 'Set', edit: 'Edit', history: 'History' },
  aboutHeading: 'About this set',
  /** Over the list of methods that use the set. */
  methodsHeading: 'Methods',
  /** Plain text. Shown when no method uses the set and editing is turned off. */
  noMethods: 'no method uses this set yet.',
  /** HTML. Shown instead of noMethods when editing is on; `createUrl` opens the form for a new method. */
  noMethodsInvite: (createUrl: string) =>
    `no method uses this set yet. <a href="${createUrl}">Create one</a>.`,
  emptyBody: 'Nobody has written about this set yet.',
  /** HTML. Follows emptyBody for people who can edit. */
  emptyBodyInvite: (editUrl: string) =>
    `<a href="${editUrl}">Name it or write something</a>: which method it belongs to, how people learn it, where to start.`,
  protectedNotice: 'This page is protected.',

  // Editing
  nameLabel: 'Name',
  nameHint: (setId: string) => `(shown wherever the set appears; without one it’s shown as ${setId}. No other set may use it)`,
  aliasesLabel: 'Also known as',
  aliasesHint: '(other names for it, one per line)',
  /** Field labels in diffs. */
  diffLabels: { name: 'Name', aliases: 'Also known as', body: 'Description' }
}

/** The page of a case group that divides into more groups. */
export const groupPage = {
  /** Its heading and title, such as "ZBLL: T". */
  heading: (setName: string, groupName: string) => `${setName}: ${groupName}`
}

export const methodsIndex = {
  heading: 'Methods',
  intro: 'A solving method strings alg sets together, one step after another. Each method page lists the sets it uses, in order; how its intuitive steps work goes in its text.',
  empty: 'No methods yet.',
  noSets: 'No alg sets yet',
  aliases: (names: string) => `Also known as ${names}`,
  create: 'Create a method',
  createHeading: 'Create a method',
  /** Next to each method in the list, so same-named methods of different puzzles can be told apart. */
  onPuzzle: (puzzle: string) => `on ${puzzle}`,
  titleCreate: 'Create a method'
}

export const methodPage = {
  /** The preview's heading while the name field is empty. */
  unnamed: 'Unnamed method',
  titleEditing: (name: string) => `${name} (editing)`,
  titleHistory: (name: string) => `${name} (history)`,
  tabs: { method: 'Method', edit: 'Edit', history: 'History' },
  setsHeading: 'Alg sets',
  noSets: 'This method doesn’t list any alg sets yet.',
  aboutHeading: 'About this method',
  emptyBody: 'Nobody has written about this method yet.',
  /** HTML. Follows emptyBody for people who can edit. */
  emptyBodyInvite: (editUrl: string) =>
    `<a href="${editUrl}">Write something</a>: its steps, which of them are intuitive, who uses it and where to learn it.`,
  protectedNotice: 'This page is protected.',
  allMethods: 'All methods',
  notFound: 'No such method',
  /** HTML */
  notFoundBody: (name: string, createUrl: string | null) =>
    `No method is called “${name}”.${createUrl !== null ? ` <a href="${createUrl}">Create it</a>.` : ''}`,

  // Editing
  nameLabel: 'Name',
  idLine: 'Method id',
  nameHint: '(also its address; no other method may use it)',
  aliasesLabel: 'Also known as',
  aliasesHint: '(other names for it, one per line; each also leads to this page)',
  puzzleLabel: 'Puzzle',
  puzzleChoose: 'Choose a puzzle',
  puzzleHint: '(the one it solves; changing it clears the alg sets, which belong to a puzzle)',
  setsLabel: 'Alg sets',
  setsHint: '(tick the ones it uses, and drag them into the order it uses them)',
  moveUp: (set: string) => `Move ${set} up`,
  moveDown: (set: string) => `Move ${set} down`,
  /** Field labels in diffs. */
  diffLabels: { name: 'Name', puzzle: 'Puzzle', aliases: 'Also known as', sets: 'Alg sets', body: 'Description' },
  /** Under the heading of a method page, linking to its puzzle. */
  puzzleLine: 'Puzzle',
  noPuzzleSets: 'This puzzle has no alg sets yet.'
}

/** The list of every puzzle, at /puzzle. */
export const puzzlesIndex = {
  heading: 'Puzzles',
  intro: 'Every method and alg set belongs to one puzzle. Anyone can add a puzzle, and the community edits its name, other names and description.',
  empty: 'No puzzles yet.',
  aliases: (names: string) => `Also known as ${names}`,
  create: 'Create a puzzle',
  createHeading: 'Create a puzzle',
  titleCreate: 'Create a puzzle',
  counts: (methods: number, sets: number) => `${methods} ${methods === 1 ? 'method' : 'methods'} · ${sets} ${sets === 1 ? 'alg set' : 'alg sets'}`
}

export const puzzlePage = {
  /** The preview's heading while the name field is empty. */
  unnamed: 'Unnamed puzzle',
  titleEditing: (name: string) => `${name} (editing)`,
  titleHistory: (name: string) => `${name} (history)`,
  tabs: { puzzle: 'Puzzle', edit: 'Edit', history: 'History' },
  methodsHeading: 'Methods',
  noMethods: 'No method is on this puzzle yet.',
  /** HTML. Shown instead of noMethods when editing is on; `createUrl` opens the form for a new method. */
  noMethodsInvite: (createUrl: string) => `No method is on this puzzle yet. <a href="${createUrl}">Create one</a>.`,
  createMethod: 'Create a method',
  setsHeading: 'Alg sets',
  noSets: 'This puzzle has no alg sets yet.',
  aboutHeading: 'About this puzzle',
  emptyBody: 'Nobody has written about this puzzle yet.',
  /** HTML. Follows emptyBody for people who can edit. */
  emptyBodyInvite: (editUrl: string) => `<a href="${editUrl}">Write something</a>: what it is, how it turns, who solves it.`,
  protectedNotice: 'This page is protected.',
  allPuzzles: 'All puzzles',
  notFound: 'No such puzzle',
  /** HTML */
  notFoundBody: (name: string, createUrl: string | null) =>
    `No puzzle is called “${name}”.${createUrl !== null ? ` <a href="${createUrl}">Create it</a>.` : ''}`,

  // Editing
  nameLabel: 'Name',
  idLine: 'Puzzle id',
  nameHint: '(also its address; no other puzzle may use it)',
  aliasesLabel: 'Also known as',
  aliasesHint: '(other names for it, one per line; each also leads to this page)',
  /** Field labels in diffs. */
  diffLabels: { name: 'Name', aliases: 'Also known as', body: 'Description' }
}

export const casePage = {
  title: (setName: string, caseId: string) => `${setName} case ${caseId}`,
  /** When the case has a name, e.g. "T-perm (PLL)". */
  namedTitle: (setName: string, name: string) => `${name} (${setName})`,
  titleEditing: (page: string) => `${page} (editing)`,
  titleHistory: (page: string) => `${page} (history)`,
  /** Under the heading of a named case; the id is shown after it. */
  idLine: (setName: string) => `${setName} case`,
  aliasesLabel: 'Also known as',
  tabs: { case: 'Case', edit: 'Edit', history: 'History' },
  diagramNote: 'This is one way of holding the case; any U turn of it is the same case.',
  probability: (p: string) => `Comes up ${p} of the time at this step.`,
  aboutHeading: 'About this case',
  emptyBody: 'Nobody has written about this case yet.',
  /** HTML. Follows emptyBody for people who can edit. */
  emptyBodyInvite: (editUrl: string) =>
    `<a href="${editUrl}">Name it or write something</a>: how to recognize it, what it’s called, which algs people use.`,
  protectedNotice: 'This page is protected.',
  algsHeading: 'Algs for this case',
  algsNote: 'Each alg is shown with its own case state, since algs can start from different U turns of the case.',
  noAlgs: 'No algs for this case have been added yet.',
  notFound: 'No such case',
  notFoundBody: (setName: string) => `${setName} has no case with that id.`,

  // Editing
  nameLabel: 'Name',
  nameHint: (setName: string) => `(the one shown wherever the case appears; no other ${setName} case may use it)`,
  aliasesHint: '(other names for it, one per line)',
  /** Field labels in diffs. */
  diffLabels: { name: 'Name', aliases: 'Also known as', body: 'Description' },
  noName: '(no name)'
}

/** Shown when the alg someone typed can’t be read. Quoted parts are what they typed. */
export const parseErrors = {
  tooLong: (max: number) => `that alg is longer than ${max} moves once its repeats are worked out.`,
  noMoves: 'Enter at least one move.',
  onlyRotations: 'An alg needs at least one move that isn’t a rotation.',
  closingBracketRotationsOnly: 'Only rotations (x, y, z) can go in the closing bracket.',
  unexpected: (text: string) => `Unexpected “${text}”.`,
  layerNumbers: (move: string) => `“${move}”: layer numbers aren’t supported on 3×3×3.`,
  notAMove: (move: string) => `“${move}” isn’t a 3×3×3 move.`,
  doesNothing: (move: string) => `“${move}” does nothing.`,
  unreadable: 'Couldn’t read that alg.' // fallback when the notation library gives no reason
}

export const algPage = {
  notAnAlgTitle: 'Not an alg',
  notAnAlgHeading: `That isn’t an alg ${SITE_NAME} can read`,
  tryAnother: 'Try another alg',
  /** The search-result description; `sets` is e.g. "OLL, OCLL". */
  metaDescription: (alg: string, sets: string) => `${alg}: ${sets !== '' ? sets : '3×3×3 alg'} on ${SITE_NAME}.`,
  titleEditing: (alg: string) => `${alg} (editing)`,
  titleHistory: (alg: string) => `${alg} (history)`,
  /** The title of /revision/<id>, for any kind of page; `page` is its name. */
  titleRevision: (page: string, id: number) => `${page} (revision ${id})`,
  /** The title of /diff/<id>. */
  titleDiff: (page: string, id: number) => `${page} (changes in revision ${id})`,
  idLine: 'Alg id',
  tabs: { alg: 'Alg', edit: 'Edit', history: 'History' },

  // An unsubmitted alg (valid, but nobody has submitted it yet)
  unsubmitted: `This alg isn’t on ${SITE_NAME} yet. Submit it to give it a page that anyone can write about.`,
  submittingDisabled: 'Submitting algs is turned off for now.',
  submitButton: 'Submit this alg',

  // Viewing
  aboutHeading: 'About this alg',
  emptyBody: 'Nobody has written about this alg yet.',
  /** HTML. Follows emptyBody for people who can edit. */
  emptyBodyInvite: (editUrl: string) =>
    `<a href="${editUrl}">Write something</a>: what it’s good for, how to fingertrick it, where it came from.`,
  protectedNotice: 'This page is protected.',

  // Editing
  bodyLabel: 'Description',
  bodyHint: '(Markdown; links only to YouTube and alg databases)',
  summaryLabel: 'Edit summary',
  summaryHint: '(optional)',
  /** HTML */
  licenseNotice: `Your text is published under <a href="/terms">CC BY-SA 4.0</a>, credited to ${SITE_NAME} contributors.`,
  save: 'Save',
  cancel: 'Cancel',
  currentVersionHeading: 'Current version',

  // History and old versions
  historyHeading: 'History',
  restoreButton: 'restore this version',
  revisionInfo: (id: number, time: string, summary: string) =>
    `Revision ${id}, ${time}${summary !== '' ? `: “${summary}”` : ''}.`,
  viewThisVersion: 'View this version',
  whatChanged: 'What changed',
  /** Saved as the edit summary when someone restores an old version. */
  restoredSummary: (id: number) => `Restored revision ${id}`
}

/** The live preview below the fields on edit pages. */
export const preview = {
  label: 'Preview (not saved yet)',
  needsJavaScript: 'The preview needs JavaScript.'
}

/** Shown above the page when a save, add or restore is refused. */
export const writeErrors = {
  editingOff: 'Editing is turned off for now. Please try again later.',
  tooManyEdits: 'You’ve made a lot of changes in the last few minutes. Please wait a bit and try again.',
  tooManyNewAlgs: 'You’ve added a lot of new pages in the last hour. Please wait a bit and try again.',
  unsubmitted: `This alg isn’t on ${SITE_NAME} yet.`,
  protected: 'This page is protected, so it can’t be edited right now.',
  bodyTooLong: (limit: number) => `The text is too long (the limit is ${limit.toLocaleString()} characters).`,
  summaryTooLong: (limit: number) => `The edit summary is too long (the limit is ${limit} characters).`,
  disallowedLinks: (links: string) =>
    `Links can only go to a few sites, such as YouTube and alg databases. Remove: ${links}`,
  editConflict:
    'Someone else saved a change while you were editing. Your text is below; compare it with the current version before saving again.',
  noChange: 'You didn’t change anything.',
  revisionMissing: 'That revision doesn’t exist.',
  historyConflict: 'The page changed since you loaded its history. Check the history again.',
  alreadyCurrent: 'That revision’s text is already the current text.',
  aliasesWithoutName: 'Give the case a name before adding other names for it.',
  setAliasesWithoutName: 'a set needs a name before it can have other names.',
  caseNameBadPath: (name: string) => `“${name}” can’t be a case name: every name of a case is also an address, so it can’t contain a slash, be only dots, or be only underscores.`,
  caseNameIsId: (name: string, caseId: string) => `“${name}” can’t be a name here: it is the id of another case in this set (${caseId}), and an id always opens its own case.`,
  /** HTML. A change of names that would give two cases of a set the same address; the URLs link to them. */
  addressTaken: (address: string, caseLabel: string, caseUrl: string, otherLabel: string, otherUrl: string) =>
    `that would give two cases the same address, “${address}”: <a href="${caseUrl}">${caseLabel}</a> and <a href="${otherUrl}">${otherLabel}</a>.`,
  /** HTML. A change of names that would give a case an address that is another case's id. */
  addressIsId: (address: string, caseLabel: string, caseUrl: string, otherId: string) =>
    `that would give <a href="${caseUrl}">${caseLabel}</a> the address “${address}”, which is the id of another case (${otherId}), and an id always opens its own case.`,
  nameIsId: (name: string, id: string) => `“${name}” can’t be a name: it is the id of a page (${id}), and an id always opens its own page.`,
  setNameBadPath: (name: string) => `“${name}” can’t be a set name: every name of a set is also an address, so it can’t contain a slash or be only dots.`,
  nameTooLong: (name: string, limit: number) => `“${name}” is too long for a name (the limit is ${limit} characters).`,
  tooManyAliases: (limit: number) => `That’s too many other names (the limit is ${limit}).`,
  /** HTML. `caseUrl` links to the case that already uses the name. */
  nameTaken: (name: string, caseLabel: string, caseUrl: string) =>
    `Another case in this set is already called “${name}”: <a href="${caseUrl}">${caseLabel}</a>. Names must be unique within a set.`,
  /** HTML. `setUrl` links to the set that already goes by the name. */
  setNameTaken: (name: string, setLabel: string, setUrl: string) =>
    `Another set already goes by “${name}”: <a href="${setUrl}">${setLabel}</a>. No two sets may share a name.`,
  puzzleNameMissing: 'A puzzle needs a name.',
  puzzleNameBadPath: (name: string) => `“${name}” can’t be a puzzle name: every name of a puzzle is also an address, so it can’t contain a slash or be only dots.`,
  /** HTML. `puzzleUrl` links to the puzzle that already goes by the name. */
  puzzleNameTaken: (name: string, otherName: string, puzzleUrl: string) =>
    `Another puzzle already goes by “${name}”: <a href="${puzzleUrl}">${otherName}</a>. No two puzzles may share a name or an alias.`,
  methodPuzzleMissing: 'Choose the puzzle the method is on.',
  methodNameMissing: 'A method needs a name.',
  methodNameBadPath: (name: string) => `“${name}” can’t be a method name: every name of a method is also an address, so it can’t contain a slash or be only dots.`,
  /** HTML. `methodUrl` links to the method that already goes by the name. */
  methodNameTaken: (name: string, otherName: string, methodUrl: string) =>
    `Another method on this puzzle already goes by “${name}”: <a href="${methodUrl}">${otherName}</a>. No two methods of a puzzle may share a name or an alias.`
}

export const recentChanges = {
  heading: 'Recent changes',
  intro: (count: number) => `The latest ${count} changes to any page, newest first.`,
  empty: 'Nothing yet.'
}

/** How each kind of change is labeled in page histories and Recent changes. */
export const changeKinds = { create: 'Added', edit: 'Edited', revert: 'Restored' } as const
