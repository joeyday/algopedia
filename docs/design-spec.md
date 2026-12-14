# Algopedia design spec

Status: draft, started 2026-11-28. This file records the decisions made so far and the questions still open. Planned work that is out of MVP scope lives in [GitHub Issues](https://github.com/joeyday/algopedia/issues).

## Vision

Algopedia is a wiki where anyone can collaborate on an encyclopedia of twisty-puzzle algorithms. Its main feature is the analyzer. When someone enters an alg, the site works out what it does by applying the alg's inverse to a solved puzzle. It then reports which steps of which methods the alg is useful for.

## Vocabulary

- **Alg.** A specific move sequence. **This is the atomic unit of the site.** `R U R′ F′ R U R′ U′ R′ F R2 U′ R′` is *an* alg. It is not "the J-perm".
- **Case state.** The exact cube state an alg solves. You get it by running the alg backward from solved. Every alg has exactly one case state, and two algs that solve the "same case" from different angles have *different* case states.
- **Step.** A stage of a solving method, such as "orient the last layer". A step is defined by the states you can face at it (everything before it solved) and what it ignores. One step can appear in several methods: CFOP and others both have OLL.
- **Alg set.** All the algs that can do a step, named after the step: F2L, OLL, PLL and so on. **An alg set and its step are one-to-one (decided 2026-11-30),** so one page and one id cover both. That's safe because membership is defined by the step: an alg is in the set when its case state is one of the step's states (see [Layer 1](#layer-1-alg-set-membership-and-diagrams)). It is not the same thing as someone's chosen list of one alg per case, which is a *learning set* (see [#9](https://github.com/joeyday/algopedia/issues/9)).
- **Case** (layer 2, built 2026-11-30). A class of states that a step treats as the same. Cases belong to the step, not to any alg: an alg *solves* a case, and a case has many algs. Case names like "T-perm" are names for cases, never for algs.
- **Unsubmitted alg** (working name, 2026-11-30; may change). A valid alg nobody has submitted yet. Its page still works at its usual URL and shows the analysis, which is worked out on the fly, but it has no record, community text or history until someone submits it.
- **Case group** (built 2026-12-05). Some of one set's cases, gathered by the case each makes in another set: PLL's cases grouped by the CPLL case their corners make. See [Case groups](#case-groups-built-2026-12-05).
- **Case family** (a later layer). A named group of cases that the same alg can solve, such as J-perm, which includes its rotations and mirrors. It is not a case group.

## Page ids (#37)

Every page (alg, set, case, method and puzzle) has an id, so there is always one rock-solid anchor under everything else. What a page is known by otherwise can change: a set's name, an alg's canonical sequence, a case's key.

- **Assigned, not derived.** A page's id is assigned when it is created, never recomputed from its content, and never reused. Eight random characters, each one of a–z and 0–9 (36⁸ ≈ 2.8 trillion ids). The `pages` table (migration 010) holds every id on the site and its kind; its primary key is the unique constraint that catches a clash, and `assignPageId` (`src/lib/server/page-ids.ts`) just picks another random id when the insert finds the first taken (`on conflict do nothing`, so no savepoint is needed, and it gives up after 100 tries, which would mean a broken generator).
- **One id space.** No two pages share an id, whatever their kind, so an id on its own identifies exactly one page. `algs.page_id` and `methods.page_id` hold theirs (the bigint ids stay for the tables' own use), `set_pages.set_id` and `case_pages.case_id` are page ids, and all four are foreign keys to `pages`.
- **Continuity is never broken.** No deleting a page and creating a copy. Deleting would leave a tombstone that keeps the id, and a merge would redirect the other id to the surviving page. The site can't delete or merge pages yet, so these two rules are for whatever builds that later; `pages` rows are never deleted, which is what keeps an id from being used again.
- **Built-in sets** have fixed ids, assigned once at random and written into `SET_ID` in `src/lib/analyzer/sets.ts`; a set's record is linked to its definition by that id. Until [#7](https://github.com/joeyday/algopedia/issues/7) a new set is added by writing a random id there, with a migration that records it (and `ensureBuiltInPages`, which runs at startup, gives each listed case a row).
- **Case ids are stored, and kept.** Every case is a page with a `case_pages` row, holding its key and its id (see [Layer 2](#layer-2-cases-built-2026-11-30)), made when the case first exists and never changed. Algs and methods got new ids from migration 010; cases kept the ids they had, computed one last time with the old rule inside that migration (for a set the engine lists from its keys, for F2L from the algs that solve its cases, by reanalyzing them to recover the keys). Edited cases' rows gained their keys, and a case no longer needs an edit to have a row.
- **Analyses store the resolved id, not the key.** The analyzer reports each set's case by key (`caseKey`). When an analysis is stored (`createAlg`, reanalysis), the server resolves each key to the case's stored id, making the case if it has none (F2L), and writes `caseId` in its place, so every query that matches `{id, caseId}` in `analysis->'sets'` (set and case pages, `algsInSet`, search, `existingCases`) is unchanged, and reanalysis resolves the same key to the same id. A page that shows an alg nobody has submitted resolves ids without making any, so an F2L case no alg has yet shows no link. The submit page's live preview analyzes in the browser, so it has keys only: it asks `/api/alg-status`, which it already asks about whether the alg has a page, for the cases' ids, names and URLs, and its case links appear when that answers.
- **Stored references to sets** (`set_pages`, `case_pages`, `case_addresses`, the `set_ids` of method revisions, and the sets of alg analyses) were moved from the sets' old ids (their names) to the new ones by migration 010, so history, diffs and restores still work. Analyses were rewritten in place, in the same transaction, so they were right as soon as the migration committed. `ANALYZER_VERSION` is *not* bumped: the stored analyses have the same shape and content as before (only the set ids differ, which the migration moved), and a bump would send every alg through the post-deploy reanalysis, with every many-alg page waiting on it, for nothing. A row from an *older* analyzer than the running one is the exception: the migration, which analyzes every alg anyway to recover F2L's case keys, brings each such row fully up to date (the current analysis, with the new set ids and stored case ids, at the current version), so that nothing is stale after it, and the release still serving between the migration and the deploy, at the same version, has nothing to reanalyze that would write the old set names back. Reanalysis (`reanalyzeStale`, run after each deploy under an advisory lock, and `reanalyze` for one alg) resolves each case key to its stored id through `storedAnalysis`, so it produces the same analysis the migration left. Case rows are made only where analysis is stored: `reanalyze` locks the alg's row and checks its version before it makes any, so a reanalysis that lost a race makes none, and showing an alg that a newer analyzer wrote (recomputed in memory) makes none either; an F2L case with no row there keeps the id the stored analysis gave it.
- **The canonical URL is the name.** A page's pretty URL, built from its name, stays canonical: a set's `/puzzle/3x3x3/set/PLL`, a case's `/puzzle/3x3x3/set/PLL/T-perm`, a method's `/puzzle/3x3x3/method/CFOP`, a puzzle's `/puzzle/3x3x3`. An alg's canonical URL is its sequence's, since algs have no names yet (#31). A page's id URL is canonical only while the page has no name (a case with none is at `/puzzle/3x3x3/set/<set>/<case id>`). After a page is named, the id URL keeps working and loads the page in place, with a `<link rel="canonical">` to the name's URL, like every other alias ([#49](https://github.com/joeyday/algopedia/issues/49)). No redirect.
- **Two kinds of id URL, both loading in place.** Each kind keeps its own id path: `/alg/<id>`, `/puzzle/<id>`, `/puzzle/<puzzle>/set/<id>`, `/puzzle/<puzzle>/method/<id>` and, for a case, `/puzzle/<puzzle>/set/<set>/<id>` (the `<puzzle>` segment is the puzzle's name, alias or id as for any puzzle path). `/page/<id>` takes any id, finds its kind and serves that kind's page in place (`Astro.rewrite`, so the URL stays as typed; a method is served below its puzzle's id, a set and a case below the 3×3×3's). It only reads; a page's forms post to its own id URLs (`/alg/<id>`, `/puzzle/<id>`, `<puzzle path>/set/<id>`, `<puzzle path>/set/<set id>/<id>`, `<puzzle path>/method/<id>`), which keep meaning the page however it is renamed. An id nobody has, or one that isn't of the right shape, is a 404.
- **Names can't look like ids, in either order.** No name or alias of a set, case, method or puzzle may be the id of any page, the page's own included (compared as names are, so `ABCD1234` is `abcd1234`), on saves and restores alike: the check is in the save functions, which every path goes through. And id assignment skips any id that a set, case, method or puzzle is named now (`assignPageId`, against the search index's folded names and the sets' records), so a name that was legal when it was written can't later become a page's id. A name that is eight letters and digits (`Antisune`) is fine until a page has it as its id.
- **Protected pages are listed by id** in `config/protected-pages.txt` (see [Abuse controls](#abuse-controls-mvp)).
- **Out of scope:** carrying case ids across a re-division ([#8](https://github.com/joeyday/algopedia/issues/8) decides), and alg names ([#31](https://github.com/joeyday/algopedia/issues/31)). Puzzles ([#83](https://github.com/joeyday/algopedia/issues/83)) added `puzzle` as a kind (see [Puzzles](#puzzles-83)). The site is pre-launch, so no old URL was kept for its own sake: `/method/…` and `/set/…` are gone (404s, with no redirect), and `/set` alone still lists every set.
- **Tests:** `tests/page-ids.test.ts` (shape, the fixed set ids, that nothing in the code derives a case id, the protected-pages file), `tests/page-ids-db.test.ts` (assignment, the clash retry, the one id space, names that are ids, every listed case getting a row, a new F2L case getting a random stored id with a forced generator, the same case reached again resolving to the same id, and the migration run over data in the old shape: ids kept, every case with a row and a key) and `tests/case-http.test.ts` (`/revision/<id>` and `/diff/<id>` for each kind of page, a renamed page and the 404s, `/page/<id>`, each kind's id path, the canonical links, the submit preview resolving case ids through `/api/alg-status`). Tests with no database stand a fixed id in for each listed case (`tests/case-registry.ts`); a listed case with no stored id is an error, never an id made up. The database tests need `SEARCH_TEST_DATABASE_URL`, as the search tests do.

## Analyzer pipeline

Each layer depends only on the layers below it. They are built and shipped in order. **The MVP is layers 0 and 1.**

### Layer 0: run the alg backward

- **Input:** an alg, in canonical notation.
- **Output:**
  - the alg's net effect;
  - its case state, which is the alg's inverse applied to a solved cube;
  - the closing rotation, if one is needed (see [Closing rotation](#closing-rotation-decided-2026-11-29)).
- No normalization, no AUF handling and no comparison to known cases.

### Layer 1: alg-set membership and diagrams

Each alg set is a predicate on the alg's net effect, evaluated for every set. **A predicate says only what the alg preserves and what it orients or permutes (decided 2026-11-29).** It never says what the alg solves: which case or cases an alg solves is worked out afterward, from its case state.

- **F2L:**
  - The net effect preserves the cross.
  - It orients or permutes at least one corner or edge in the first two layers.
  - The U layer can end up in any state.
  - It is one set, not one per slot. An alg may affect several slots, and which slots it affects is derived information, like the case it solves.
- **ZBLS (decided 2026-12-01):** insert the last F2L pair while orienting the U-layer edges.
  - The net effect preserves the cross and the FL, BL and BR slots.
  - It orients or permutes the FR corner or edge.
  - The U layer can end up in any state.
  - It is the FR slot only, as ZBLS is usually taught. An alg for another slot (`y R U R′ [y′]`, say) is still an F2L but not a ZBLS, since a `y` isn't an AUF.
  - Edge orientation isn't in the predicate, because an alg's case state is whatever it solves: every last-slot F2L alg for FR is a ZBLS, for the case whose edges it happens to orient, just as every PLL is a ZBLL. The mask is what tells cases apart by edge orientation.
- **OLL:**
  - The net effect fixes everything outside the U layer.
  - It changes the orientation of at least one U-layer piece.
  - Permutation is ignored.
- **PLL:**
  - The net effect fixes everything outside the U layer.
  - It leaves the orientation of every U-layer piece unchanged.
  - It changes the permutation of at least one of them.
- **EOLL and OCLL (decided 2026-11-30)** are the two looks of 2-look OLL, so every alg in either is also an OLL, and every OLL is in exactly one of them:
  - Both fix everything outside the U layer.
  - EOLL changes the orientation of at least one U-layer edge. Corners and permutation are ignored.
  - OCLL leaves every U-layer edge's orientation unchanged and changes the orientation of at least one U-layer corner. Permutation is ignored.
- **CPLL and EPLL (decided 2026-11-30)** are the two looks of 2-look PLL, so every alg in either is also a PLL, and every PLL is in exactly one of them:
  - Both fix everything outside the U layer and leave the orientation of every U-layer piece unchanged.
  - CPLL changes the permutation of at least one U-layer corner. Edge permutation is ignored, because the usual corner algs, such as the T-perm and Y-perm, also swap edges.
  - EPLL leaves every U-layer corner where it is and changes the permutation of at least one U-layer edge.
- **ZBLL (decided 2026-11-30):**
  - The net effect fixes everything outside the U layer.
  - It leaves the orientation of every U-layer edge unchanged.
  - It changes the permutation of at least one U-layer piece.
  - Corner orientation is ignored. So every PLL is a ZBLL, and so is every OLL that preserves edge orientation and permutes something, such as a Sune. An OCLL that twists corners in place without moving any piece is not a ZBLL.

- **COLL:**
  - The net effect fixes everything outside the U layer.
  - It leaves the orientation of every U-layer edge unchanged.
  - It changes the orientation or permutation of at least one U-layer corner.
  - Edge permutation is ignored. Every OCLL and CPLL is a COLL, including a pure corner twist; edge-only PLLs are not.

- **CMLL:**
  - The net effect preserves both Roux 1×2×3 blocks: all four D-layer corners and the DR, DL, FR, FL, BR and BL edges.
  - It changes the orientation or permutation of at least one U-layer corner.
  - The six remaining edges (UF, UR, UB, UL, DF and DB) are unrestricted, including their orientation. Every COLL is a CMLL.

- **Clean matches only.** An alg that disturbs something its set must preserve is not in that set.
- **Minimum length (decided 2026-11-29).** An alg shorter than three moves is never a member of any alg set. Moves are counted in the slice turn metric (STM), after cancelling moves are simplified away, and rotations don't count. So `U2 U2 U` counts as one move, `M2 U2` as two, and `y R U R′ [y′]` as three. Such algs are still allowed on the site; they just match no set. The shortest real F2L algs are three-move triggers such as `R U R′`, and one- and two-move sequences only come up in intuitive steps like the cross or Roux blocks.
- **One diagram per matching set.** For each set the alg belongs to, render a diagram of **this alg's exact case state**, masked for that set:
  - F2L: the cross and slots, with the U layer greyed out.
  - ZBLS: the cross and slots, plus the orientation of U-layer edges; U-layer corners are greyed out.
  - OLL and OCLL: last-layer orientation only.
  - EOLL: the orientation of last-layer edges only; last-layer corners are greyed out.
  - PLL, EPLL and ZBLL: last-layer colors.
  - CMLL: last-layer corner colors, with all edge stickers and the U center greyed out.
  - CPLL and COLL: last-layer corner colors, with the side stickers of last-layer edges greyed out.
- **F2L view (decided 2026-11-30).** Use a three-quarter cube view showing the top, front, and right faces. Last-layer diagrams retain their top-down view.
- **Diagram orientation (decided 2026-11-29).** The diagram shows the case state you get by applying the alg's inverse to a solved cube held with **green in front and yellow on top**. Because every alg's canonical form ends with a closing rotation, the cube is in the same orientation at the start and end of every alg. So every diagram has green in front and yellow on top.
- **Never a canonical picture.** Two algs that solve the same case from different angles show different diagrams, because they are different.
- **Membership allows for AUF (decided 2026-11-30).** An alg is in a set when some pre- and post-AUF of it (`U^a alg U^b`) passes the set's predicate, and it solves one of the set's cases (see Layer 2): its masked diagram isn't already solved up to AUF. So a Z-perm written so it ends a `U` away from solved is an EPLL, an H-perm followed by `U2` is an EPLL but not a CPLL, and a pure corner twist is a ZBLL. This is the same rule the case enumeration uses, so every alg in a set lands on one of the set's cases.
- **Sets overlap.** An alg is listed under every set it matches. A Sune is an OLL, an OCLL, a ZBLL, a COLL and a CMLL, and a T-perm is a PLL, a CPLL, a ZBLL, a COLL and a CMLL.
- **Diagram layout (decided 2026-11-30, while building).** The view is from above, with green at the bottom. Last-layer sets (OLL, PLL and their subsets, and ZBLL) show U plus the top row of each side face. F2L shows U with all four side faces folded out around it, which covers every first-two-layer piece, including back slots that an isometric view would hide. D is never drawn: F2L algs preserve the cross.
- **Pattern diagram (added 2026-11-30).** Every alg page also shows an unmasked three-quarter view of U, F and R, the same view as F2L: the state you get by doing the alg on a solved cube (its net effect, not its case state). It's there for pattern algs like the checkerboard, which belong to no set. It is drawn from the stored net effect at render time rather than stored. For algs in a set it starts collapsed behind a "Show it on a solved cube" toggle: those algs are rarely pretty patterns, but the view still shows which case an alg leaves you in, which helps when chaining cases (a PLL attack, say).
- **Masks go by piece, not position.** A piece is greyed out because of which piece it is, wherever it sits. In an F2L diagram, the U-layer pieces are grey, so an F2L pair sitting in the U layer still shows its colors.
- **We draw our own SVG diagrams (decided 2026-11-29),** with our own masks. cubing.js's stickering masks (`F2L`, `OLL`, `PLL`, `LL`, `COLL`, `ZBLL`, `CMLL` and others) are a useful reference for which stickers each step greys out. Owning the renderer also makes the later "how you hold your cube" preference straightforward.

### Layer 2: cases (built 2026-11-30)

**A set's cases come from its diagram mask and AUF, with no extra definition.** Two case states are the same case of a set when some pre-AUF and post-AUF make their masked diagrams identical. That is what cubers mean by "the same case": the stickers the step cares about match, from the angle you'd hold it after a U turn. Mirrors and inverses are different cases.

- **The case key.** Compute the alg's 16 AUF variants (`U^a alg U^b`), write each one's masked view as a string, and take the smallest. The masked view records exactly what the diagram shows: a piece's identity and orientation when its mask is regular, only its orientation when top-only, and nothing when dim.
- **The case id** is a page id (see [Page ids](#page-ids-37)): 8 characters from a–z and 0–9, one id space with every other page. It is assigned once, when the case first exists for the site, and **stored**: every case has a `case_pages` row holding its set, its **key** (the masked-state key above, unique within the set) and its id, from the moment it exists, whether or not anyone has written about it. The analyzer, which runs in the browser too, knows a case only by its key; the server turns a key into the stored id, and never works an id out. The ids that exist are the ones the site had before they were stored (a short hash of the set's name at the time and the key), carried over unchanged by migration 010, which is the only code that still knows that rule. A new case gets a random id from `assignPageId`, like any other page's. When a case first exists: for a set the engine lists, when its cases are registered (migration 010 for the ones there are, and at server startup, `ensureListedCases`, for any a set gains later); for an unlisted set (F2L), when `createAlg` or reanalysis first sees an alg that solves it. Reading a page never makes one. Changing a mask, or how the masked view is written, would change the keys, which is for [#8](https://github.com/joeyday/algopedia/issues/8) to decide; carrying ids across a re-division is out of scope here.
- **Canonical diagram.** The AUF variant whose masked view sorts first. It is deterministic but arbitrary: a T-perm's headlights may not face the way a given tutorial draws them. Choosing nicer canonical angles is open.
- **Enumerating cases.** Every last-layer set's cases are listed by enumerating all 62,208 last-layer states, grouping them by AUF, and keeping the groups where any state passes the set's predicate. This reproduces the known counts, which is the check the [case-division issue](https://github.com/joeyday/algopedia/issues/8) asked for: OLL 57, PLL 21, ZBLL 493 (472 plus the 21 PLLs), COLL and CMLL 42, OCLL 7, EPLL 4, EOLL 3 and CPLL 2. It takes about half a second for all of them, once per server process.
- **Enumerating ZBLS (added 2026-12-01).** Its states have the cross and three slots solved, with the FR pair anywhere in the U layer or its slot: over nine million of them. But its mask hides U-layer corners and U-edge permutation, so only 1,200 distinct pictures exist (where the FR edge and corner are and how they're turned, and how each U edge is oriented), and each stands for the same 7,776 full states. Enumerating those 1,200 gives 302 cases, the known ZBLS count, and a skip of 1/1193. A state with the pair solved but edges unoriented is neither a case nor the skip: ZBLS has nothing to do there.
- **Probabilities** come from the same enumeration: a case's states divided by the step's states (every case plus the skip). H-perm comes out at 1/72, and the OLL skip at 1/216.
- **F2L isn't enumerated.** Its cases are listed only as algs for them are added. Different slots are different cases, since a `y` isn't an AUF.
- **Every member solves a case.** Because membership allows for AUF (see Layer 1), an alg in a set always has a case there.

### Layer 3: set and case pages (built 2026-11-30)

- `/set` lists every set, and the alg entry form lives at `/submit`. `/puzzle/3x3x3/set/PLL` shows the set's cases with their canonical diagrams, probabilities and how many algs on the site solve each, in [case groups](#case-groups-built-2026-12-05) if the set has them, and otherwise as one list. In each list, named cases come alphabetically by canonical name, ignoring case and with numbers by value (`OLL 2` before `OLL 10`), then unnamed cases, most likely first (for F2L, whose probabilities aren't known, by their shortest alg) ([#62](https://github.com/joeyday/algopedia/issues/62)). Cases with and without algs aren't listed apart. Every case page and group page has [breadcrumbs](#group-pages-and-their-urls-5). `/puzzle/3x3x3/set/PLL/T-perm` shows one case and every alg on the site for it, each with its own exact diagram; a case with no name yet lives at `/puzzle/3x3x3/set/PLL/<case id>`.
- Alg pages link each set diagram to its set and to the case the alg solves, and each set in the facts list's "Alg sets" row to its set page ([#41](https://github.com/joeyday/algopedia/issues/41)).
- Set and case pages both have community names, aliases and text (see [Set names](#set-names-built-2026-11-30) and [Case names](#case-names-built-2026-11-30)).
- Methods sit one level above sets: the home page (`/`) lists them and `/puzzle/3x3x3/method/CFOP` shows one (see [Methods](#methods-built-2026-12-01)).

#### Case groups (built 2026-12-05)

A set page can show its cases in case groups, a level between the set and its cases ([#4](https://github.com/joeyday/algopedia/issues/4)). Big sets such as ZBLL need it to be browsable; smaller ones get meaningful groupings.

- **A group is a case of another set.** A set's definition (`src/lib/analyzer/sets.ts`) may list the sets its cases are grouped by, outermost first, any number of them: each one after the first divides the groups before it again. Groups use the grouping set's predicate, mask and case division, with AUF factored out as for alg sets: a case goes in the group of the grouping set's case that its states make. Only the states the grouping set can face (its cases and its skip) decide that, which matters for CMLL: it ignores the edges that OCLL needs oriented.
- **The grouping set's solved state is a group too,** the skip, so every case lands in exactly one group at each level. PLL's "CPLL skip" holds the cases whose corners are already permuted; nothing checks that they're EPLLs. Building the groups fails if a case would be in two groups or none.
- **The groupings so far,** written in code until the community can define them along with predicates ([#7](https://github.com/joeyday/algopedia/issues/7)):

  | Set | Grouped by | Groups (cases in each) |
  | --- | --- | --- |
  | PLL | CPLL | adjacent swap 12, diagonal swap 5 (including E-perm), CPLL skip 4 |
  | ZBLL | OCLL, then COLL | H 40; Pi, U, T, S, AS and L 72 each; OCLL skip 21. T is six COLL groups of 12, and OCLL skip divides as PLL does |
  | COLL, CMLL | OCLL | H 4; Pi, U, T, S, AS and L 6 each; OCLL skip 2 |
  | OLL | EOLL | the three EOLL cases, and EOLL skip 7 |

  F2L, ZBLS, EOLL, OCLL, CPLL and EPLL aren't grouped.
- **Names come from the grouping set.** A group is called what the grouping set's case is called, or shown as an unnamed case is ("CPLL case" and its id). The skip group is named for the grouping set, such as "CPLL skip", using the set's current name.
- **Order.** Named groups come first, alphabetically as cases are, then unnamed ones (most likely first), and the skip group last. A group with no cases isn't shown. The cases in a group are in the same order as an ungrouped set's.
- **On the page,** a group is shown one of two ways, which decides whether it has its own page:
  - **A group with sub-groups is a link to its own page,** a card with the group's name, its count of cases and its diagram. It has no section of cases on the page above it.
  - **A group without sub-groups is a section** on the page it's in: a heading with its count of cases, and its cases' diagrams. It has no diagram of its own.

  The groups on a page are all at one level, so a page is either all links or all sections. ZBLL's page is eight links (H, Pi, U, T, S, AS, L and OCLL skip) and draws no case diagrams, where it used to draw 493 (about 1 MB). Each ZBLL group's page shows its COLL groups as sections: T is six sections of 12. PLL, OLL, COLL and CMLL have one level, so they stay single pages of sections. A set grouped three levels deep has a set page and a page for each group of the first two levels, and its second-level groups' pages show the third level as sections. A case's URL goes through its groups that have pages (`/puzzle/3x3x3/set/ZBLL/S/23`; see "Case addresses" below).

##### Group pages and their URLs ([#5](https://github.com/joeyday/algopedia/issues/5))

- **A group page** has a heading naming the set and the group ("ZBLL: T") and its count of cases, then its groups as links or sections. It has no record of its own, so no Edit or History tabs and no group diagram in its header. Editable group names and descriptions are [#74](https://github.com/joeyday/algopedia/issues/74).
- **A group's diagram** is the canonical diagram of the grouping set's case it's named for (ZBLL's T group shows OCLL's T), drawn as that set draws its cases. The skip group shows the grouping set's solved state.
- **Group URLs** add a segment for each group, down from the set: `/puzzle/3x3x3/set/ZBLL/T`, and one level deeper `/puzzle/3x3x3/set/X/a/b`. A segment is any address of the grouping case in its own set (see "Case addresses"), looked up in that set's table: its canonical address, an alias's address, a former address, or its id. Canonical and alias addresses load the page in place with the canonical `<link>`; another spelling of the canonical one redirects (301), and a former address with a 302, as for a case, so `/puzzle/3x3x3/set/ZBLL/t` redirects to `/puzzle/3x3x3/set/ZBLL/T` and a name the grouping case has since dropped to its new one. If any segment of a path redirects, the whole path goes to the canonical one, with a 302 if any segment was a former address. The skip group is `/puzzle/3x3x3/set/ZBLL/skip`. A grouping case whose address would be "skip" is spelled by its id instead, so as not to be taken for the skip group. A segment that is no group of its parent, or a path longer than the set has levels with pages, is a 404, and so is any group URL for a set with no group pages (`/puzzle/3x3x3/set/PLL/<CPLL case>`). A case's id beats a group when a single segment is both.
- **Breadcrumbs** above a group page or case page show the set and every group page above it, then the page itself, unlinked: "ZBLL › T" on the T page and "ZBLL › T › *the case*" on one of its cases. Only levels that have pages appear, so a PLL case shows "PLL › *the case*": its CPLL group is a section, not a page. This replaces the "All PLL cases" link a case page had.

##### Long sets ([#5](https://github.com/joeyday/algopedia/issues/5))

- **An ungrouped set of more than 96 cases is split into pages** (`src/lib/set-pagination.ts`): ⌈n ÷ 96⌉ of them, each holding n ÷ pages rounded up to a multiple of 12, with what's left on the last. ZBLS (302 cases) is 84, 84, 84 and 50. A set of 96 or fewer stays on one page, and grouped sets aren't split ([#72](https://github.com/joeyday/algopedia/issues/72)). From 97 to 672 cases no page is over 96 and the last has at least 12 (a test checks every length).
- **Page URLs:** page 1 is `/puzzle/3x3x3/set/ZBLS` and the rest `/puzzle/3x3x3/set/ZBLS?page=2` and on. `?page=1` redirects (301) to `/puzzle/3x3x3/set/ZBLS`, and a page number past the end, or anything but a plain number, is a 404. Each page has its own canonical link, and shows the case list's page numbers above and below it, linking all the pages. Everything else on the set page (about, methods) is the same on every page.

#### Methods (built 2026-12-01)

A method (CFOP, Roux, ZB…) collects the alg sets it uses ([#39](https://github.com/joeyday/algopedia/issues/39)). Algopedia is about algs, not full solutions, so a method doesn't model its steps: intuitive steps and how the method fits together go in its community text.

- **Anybody can create or edit one.** Unlike sets and cases, a method doesn't come from the engine. `/?action=create` makes one (with `&puzzle=<puzzle id>` to preselect its puzzle), writing its first revision ('create') with its `methods` row; a page for a method that doesn't exist offers to create it.
- **A method revision is the whole record:** its puzzle, its name and aliases, the ids of the alg sets it uses in order, and its community text. A method belongs to exactly one puzzle (see [Puzzles](#puzzles-83)). History, diffs and restore work on all of it, as for sets and cases.
- **Only its puzzle's sets.** The edit form lists the sets of the method's puzzle (all of them for the 3×3×3, none for any other puzzle yet), the method's own first and in order; ticking one adds it, and dragging (or the arrow buttons, from the keyboard) orders them. Without JavaScript the ticks still work, but not the reordering. A set the method needs that the site doesn't have gets created first ([#7](https://github.com/joeyday/algopedia/issues/7)).
- **One name and any number of aliases,** like a case: CFOP is also known as Fridrich. The page is shown by its name everywhere, and lists its aliases under the heading and on the home page, which lists every method.
- **Pages live at the name, Wikipedia style:** `/puzzle/3x3x3/method/CFOP`, `/puzzle/3x3x3/method/Petrus_method`. A method's id (`/puzzle/3x3x3/method/<id>`, `/page/<id>`) loads it in place, with its name's URL as the canonical link. So a name is required, and every name and alias is at most 60 characters, can't contain a slash or be only dots, and is unique among the methods of its puzzle (no method's alias can be another's name either), compared the way case names are with an underscore counting as a space. There are at most 30 aliases. Other spellings of the name redirect to the page (301). An alias loads the page in place, with no redirect ([#49](https://github.com/joeyday/algopedia/issues/49)): `/puzzle/3x3x3/method/Fridrich` shows CFOP's page and the URL stays as typed, in any capitalization or with underscores for spaces. The page's canonical link and its tabs point at the name's URL (its history rows link `/diff/<id>`), and its edit and restore forms post to `/puzzle/3x3x3/method/<id>`, which keeps meaning the method however it is renamed, so editing from an alias lands back on the canonical page. A name or alias the method used to have redirects there (302, since an alias can be dropped and another method may then take it, and then it's theirs). Renaming is an edit.
- **A set's page lists the methods that use it** ([#40](https://github.com/joeyday/algopedia/issues/40)): under the community text, in the normal view only (not edit, history or a diff), each method linked to its page by its current name, sorted by name. Only a method's current record counts, so one that dropped the set isn't listed. A set no method uses has no such section at all.

#### Puzzles ([#83](https://github.com/joeyday/algopedia/issues/83))

A puzzle is a wiki page, like a method, at the top of the site's hierarchy: every method and every alg set belongs to exactly one puzzle, and its page lives below the puzzle's. **There is no puzzle logic yet**: every puzzle is treated as a 3×3×3 until puzzle definitions are community data ([#21](https://github.com/joeyday/algopedia/issues/21)), and the built-in sets, which are still defined in code ([#7](https://github.com/joeyday/algopedia/issues/7)), all belong to the 3×3×3. Any other puzzle has methods but no sets.

- **Puzzle pages.** `/puzzle` lists every puzzle (with how many methods and sets each has) and `/puzzle?action=create` makes one. `/puzzle/3x3x3` shows a puzzle's text, its methods and its sets, each linked, and has edit and history tabs, revisions, diffs, recent changes, restore and protection like any page (`src/pages/puzzle/[puzzle]/index.astro`; `src/lib/server/puzzles.ts` reads and writes them as `methods.ts` does methods). A puzzle's revision is its name, its aliases and its text; it lives in the `revisions` table (`puzzle_id`) with a `puzzles` row, and has a page id of kind `puzzle`. Migration 012 creates the 3×3×3 (id `SET_PUZZLE_ID` in `src/lib/analyzer/sets.ts`, which never changes however it is renamed) and puts every existing method on it, history included. Puzzles are in search (`search_docs` kind `puzzle`), where `3x3x3` is read as `3×3×3`.
- **Names follow the rules for methods:** required, at most 60 characters, no slash, not only dots, at most 30 aliases, unique across puzzles (no alias is another puzzle's name), compared with an underscore as a space, and never a page id. A name an alias or an earlier name of a puzzle leads to its page (an old one with a 302), as for methods.
- **× and x.** Like a prime in an alg, a puzzle's multiplication sign is stored and shown as `×` and spelled `x` in a URL. An `x` typed between two digits in a name or alias is stored as `×` (only there, so Pyraminx keeps its x; `puzzleKey` also compares them case-insensitively). A puzzle's canonical path is `/puzzle/3x3x3`; `/puzzle/3×3×3` (and `3X3X3`) redirect to it (301), as does any other spelling of the name, and an alias or the id loads the page in place with the canonical `<link>`. All of this is in `src/lib/puzzle-names.ts`.
- **Methods and sets nest under their puzzle:** `/puzzle/3x3x3/method/CFOP`, `/puzzle/3x3x3/set/PLL`, and below a set its groups and cases as before (`/puzzle/3x3x3/set/ZBLL/S/23`). The puzzle segment may be the puzzle's name, an alias or its id; the other spellings of its name redirect (`src/lib/server/puzzle-route.ts`). A set under any puzzle but the 3×3×3 is a 404. Names are unique within a puzzle (method names and aliases: a method of another puzzle can share them), and search lists same-named methods of different puzzles as it does same-named cases. The old `/method/…` and `/set/<set>…` paths do not redirect (the site is pre-launch), but `/` and `/set` still list every method and every set.
- **A method's puzzle is part of its revision** (`method_puzzle_id`). The create and edit forms choose it; the edit form lists only that puzzle's sets, and saving with a different puzzle clears the method's sets (they belong to the old puzzle's), so they are chosen again afterwards. A method's old path (on its old puzzle) leads to the new one with a 302, as a former name's does, unless another method of that puzzle has taken the name since. `/page/<id>` of a method is served below its current puzzle.
- **Links.** Every link to a set, case, group or method uses the new paths: alg pages (which list the sets an alg is in), breadcrumbs (a puzzle crumb leads each trail), search, recent changes, history and diffs, and the pages of methods, sets and puzzles themselves. Code that builds one passes the puzzle's path (`puzzlePath(name)`), and the sets' puzzle's current name is read where a page lists sets (`setsPuzzle`).
- **Out of scope:** puzzle logic and community-defined puzzle data ([#21](https://github.com/joeyday/algopedia/issues/21)), user-defined sets ([#7](https://github.com/joeyday/algopedia/issues/7)), a method that reduces one puzzle to another, filtering search, submit and recent changes by puzzle, and what the home page and `/set` list.

#### Set names (built 2026-11-30)

A set's id and definition come from the engine (its id is a random page id written once in `src/lib/analyzer/sets.ts`, see [Page ids](#page-ids-37)); its name, aliases and text come from the community ([#2](https://github.com/joeyday/algopedia/issues/2), [#36](https://github.com/joeyday/algopedia/issues/36)). Each set also has the name it was built with (`PLL`), which is what it's called until it has a name of its own.

- **Every set can be edited.** A set's first edit creates its record (a `set_pages` row).
- **One name and any number of aliases per set,** like a case: the name is shown wherever the set appears: the sets list, the home page's methods, the set page heading, case pages, the alg page's set headings (on the submit page too, which is sent every set's name) and recent changes. Without one, pages fall back to the name the set was built with. A set page always shows its id under the heading, and its aliases ("Also known as") follow. Aliases need a name, as a case's do, and are at most 60 characters each, at most 30 of them, cleaned and de-duplicated (including against the set's own name). A set's name, aliases and text are searched (see [Search](#search-built-2026-12-01)).
- **A name or alias is unique across sets:** none may match another set's name or alias, the name another set was built with included (that name stays one of the set's addresses after it is renamed). No name may be any page's id either (see [Page ids](#page-ids-37)). Names are cleaned and compared the way method names are (ignoring case and extra spaces, with an underscore counting as a space, since URLs spell spaces that way), and are at most 60 characters. Writers to any set take turns (a transaction-scoped advisory lock), and a save or restore that would reuse another set's name or alias is refused with a link to that set.
- **Set pages load at their names and aliases** ([#53](https://github.com/joeyday/algopedia/issues/53)): a set's canonical URL is its name's, `/puzzle/3x3x3/set/PLL` or, once it has a community name, `/puzzle/3x3x3/set/Permute_Last_Layer`. The name it was built with, any alias and the set's id (`/puzzle/3x3x3/set/<id>`, or `/page/<id>`) load the page in place, with no redirect, and the URL stays as typed; the page's canonical link, and every link to the set, point at the name's URL, so a rename moves the canonical URL and leaves the others working. Another spelling of the name it is shown by redirects (301), as a method's does. The edit and restore forms post to `/puzzle/3x3x3/set/<id>`, which doesn't change. Since every name is an address, a name or alias can't contain a slash or be only dots. An unknown name is a 404. The sets list shows each set's aliases under its heading.
- **Edits are atomic.** A set revision holds the whole record: name, aliases and community text. History, diffs and restore work on all of it, so restoring an old revision brings its aliases back, and a diff shows an aliases field when they changed.
- Set revisions live in the same `revisions` table as alg and case revisions, so the abuse controls cover them unchanged. A set's predicate isn't editable yet ([#7](https://github.com/joeyday/algopedia/issues/7)).

#### Case names (built 2026-11-30)

A case's id is assigned once, when the case first exists, and stored (see [Layer 2](#layer-2-cases-built-2026-11-30)); a case's names and text come from the community ([#1](https://github.com/joeyday/algopedia/issues/1)).

- **Every case the engine lists can be edited,** including cases no alg on the site solves yet. There's no submit step: a case's first edit writes its first revision (its `case_pages` row, which holds its id, was made when the case first existed). F2L cases are listed only once an alg solves them, so only those can be edited.
- **One canonical name and any number of aliases.** The canonical name is shown wherever the case appears: the case page heading, the set page's list of cases, the alg page's link to the case it solves, and recent changes. Without one, pages fall back to the case id. Aliases need a canonical name. Different conventions can each claim the canonical name; for now only one is canonical and the others are aliases.
- **A name is unique within its set,** canonical or alias, but the same name can appear in different sets (an H-perm in PLL and in EPLL). Names compare ignoring case and extra spaces, with an underscore counting as a space (as method and set names do, since URLs spell spaces that way), so "H perm", "h PERM" and "H_perm" clash. Writers to one set take turns (a transaction-scoped advisory lock), and a save or restore that would reuse another case's name is refused with a link to that case. Names are plain text, at most 60 characters, with at most 30 aliases.
- **Case pages live at their names** ([#32](https://github.com/joeyday/algopedia/issues/32)): `/puzzle/3x3x3/set/PLL/T-perm`, written as method URLs are (spaces as underscores). Which paths reach a case, and how, is "Case addresses" below. A case with no name has `/puzzle/3x3x3/set/<set>/<case id>` as its canonical URL. The case's id loads the page in place with no redirect, and the page's `<link rel="canonical">` points at the canonical URL. The set segment may be the set's name, alias or id too (`/puzzle/3x3x3/set/Permute_Last_Layer/T-perm`, `/puzzle/3x3x3/set/<set id>/T-perm`); links use the set's current name. The case's id loads it at `/puzzle/3x3x3/set/<set>/<id>` and `/page/<id>`. Every link to a case (set and group pages, alg pages, search, recent changes, history, diffs, breadcrumbs, tabs and the canonical link) uses its current canonical URL, whichever URL the page loaded at; the edit and restore forms post to the case's id URL under its set's id, which never change, and a save lands back on the (possibly new) canonical URL. Since every name is an address, a case name or alias can't contain a slash, be only dots or only underscores, or match the id of another case in the set or any page's id (compared as the lookup does, so in any capitalization), whether the change is a save or a restore. The URL's set and case segments are each decoded once before ids are checked, so `/puzzle/3x3x3/set/OLL/%37vvq4v7q` opens the case by its id. Case pages are listed in `config/protected-pages.txt` by id.
- **Edits are atomic.** A case revision holds the whole record: canonical name, aliases and community text. History, diffs and restore work on the whole record, so restoring an old revision brings back its names too. Diffs show each field that changed.
- Case revisions live in the same `revisions` table as alg revisions (each revision belongs to exactly one page), so the abuse controls cover them unchanged.

#### Case addresses ([#73](https://github.com/joeyday/algopedia/issues/73), built 2026-12-08)

Case URLs go through a set's group pages ([#5](https://github.com/joeyday/algopedia/issues/5)): ZBLL's S23 is at `/puzzle/3x3x3/set/ZBLL/S/23`, not `/puzzle/3x3x3/set/ZBLL/<name>`. This replaces the short-form rules of [#60](https://github.com/joeyday/algopedia/issues/60), which derived every URL from name history at request time (`pastClaims`, `setShortFormClash` and the claim precedence in `findCaseByName` are gone). Addresses are stored instead, and fewer of them work. The two issues ship together.

- **The table.** `case_addresses` (`db/migrations/009_case_addresses.sql`) has a row per address: the set, a lookup key (the case's path below `/puzzle/3x3x3/set/<set>/`, compared as case names are: an underscore is a space and capitalization is ignored, with the segments of a path joined by slashes), the case it leads to, its spelling, whether it's current or former, and whether it's the case's canonical one (so a lookup knows whether a spelling is the canonical's or an alias's without another query). A key has at most one row, so it leads to exactly one case. Ids aren't in it: they are stored with the case, and no address may end in another case's id (as for names, in any capitalization): an id is a whole path at the top of a set, and below its groups it is the last segment of the path through them.
- **Looking a case up is one query on the table** (`findCase` in `src/lib/server/case-addresses.ts`), which returns the case and the redirect its path calls for (none, 301 or 302). The route then loads the set's canonical addresses to build the redirect's target. Nothing reads revision histories at request time. A path that isn't an address as written may go through a group by another name (looked up in the grouping set's table), or end in a case's id.
- **A case's current addresses** are its canonical one (its name's short form, or its name when it has none; a case with no name has only its id) and one for each alias, in the same form. Each is the name with the set's names cut from the front where it starts with one, and then each group's names on the path, a level at a time (below). A name that leads to an address another of the case's names already has adds nothing.
- **Short forms need no separator** (`stripPrefix` in `src/lib/case-urls.ts`). A name that starts with one of the set's names (its name or an alias, never its id) has a short form whether or not a space or underscore follows: "OLL A", "OLL_A" and "OLLA" in a set called OLL all give `A`, with spaces and underscores at the front of the rest dropped. Letters and digits are treated alike, so a word that merely starts with a prefix is cut too ([#75](https://github.com/joeyday/algopedia/issues/75)). A name that is only the prefix has none, a rest of only dots has none, and when several prefixes match the longest wins. Prefixes and addresses compare as case names do.
- **Which URLs work.** The canonical URL spelled exactly loads (200). Another spelling of it (`/puzzle/3x3x3/set/PLL/t-perm`) redirects for good (301). An alias's address loads in place in any spelling, with the canonical `<link>`. A former address redirects to the case's canonical URL (302, since another case may take it). The id (`/puzzle/3x3x3/set/OLL/<id>`) loads in place, as does a path through the groups ending in it. **No longer reached:** a full name or alias that has a short form (`/puzzle/3x3x3/set/OLL/OLL_1`): that's a 404 unless it's also a former address. Everything else is a 404 too.
- **When an address stops being current,** because a case or set was renamed or an alias removed, it becomes former and still leads to its case, until another case claims it: a current claim beats a former one, so claiming a former address takes it over.
- **Clashes are uniqueness.** A case save or restore is refused if any of its new addresses is another case's current address, or the id of another case. A set save or restore recomputes the set's cases' addresses and is refused if they wouldn't all be unique, naming one clash. Only a claim the table doesn't already hold counts, so a case's own unchanged addresses clash with nothing. A clash can't stand in the table, since the migration and the rebuild refuse to write one; whoever changes the groupings in code reruns the rebuild, which lists any clash to fix by hand. Full names stay unique across the set, as before. The writers of a set (and of the sets whose cases are its groups) take turns with an advisory lock, and the addresses are written in the same transaction as the revision, by `applyAddresses`, which case and set saves and restores and `scripts/bulk-revert.ts` all go through.
- **Group paths.** A case's path goes through every group of it that has a page (the groups its breadcrumbs show): ZBLL S23 is at `/puzzle/3x3x3/set/ZBLL/S/23`. Its COLL group is only a section on the S page, so it's not in the path. A set without group pages keeps flat paths, `/puzzle/3x3x3/set/PLL/T-perm`.
  - A group's segment is its grouping case's canonical address in the grouping set (OCLL's S case at `/puzzle/3x3x3/set/OCLL/S` gives `S`), or the case's id if it has no name, or if the address would be "skip". The skip group's is `skip`.
  - Prefixes are stripped a level at a time, the same way as the set's: the set's names ("ZBLL S23" → "S23"), then each group's names on the path ("S23" → "23"). A group's names are its grouping case's name and aliases, in full and as short forms in the grouping set. So "ZBLL S23" is at `/puzzle/3x3x3/set/ZBLL/S/23` while ZBLL has group pages, and would be at `/puzzle/3x3x3/set/ZBLL/S23` with one level of grouping or none. A case named only "S" in the S group is at `/puzzle/3x3x3/set/ZBLL/S/S`. The skip group has no names to cut.
  - Addresses need only be unique within a path, so `S/23` and `T/23` can both exist. Groups and cases can't clash, since a group's cases are below it.
  - Group URLs come from the same table: any current or former address of the grouping case in its own set leads to the group (`/puzzle/3x3x3/set/ZBLL/Sune` if Sune is an alias of OCLL's S), redirecting as a case address would. A case path under a group's alias, id or former segment redirects to its canonical path (301, or 302 for a former one).
  - Renaming a grouping case moves the cases under it. A save or restore of OCLL's S case, or of OCLL's own names, recomputes the addresses of the cases under every group it names, in the same transaction, and the old ones become former. It's refused if that would make two addresses the same. (The grouping set is assumed to have no group pages of its own, as is true of every set that groups another.)
- **The table can be rebuilt from history** (`scripts/rebuild-addresses.ts`, `npm run admin:rebuild-addresses`): it replays every case and set revision in order to give current and former addresses, under the groupings in `src/lib/analyzer/sets.ts` as they are now. The migration fills the table with it (`db/migrations/009_case_addresses.ts` runs after the SQL, in the same transaction); if today's data has a clash under these rules, the migration fails and lists the clashes, to fix by hand. Where two cases claimed one address in the middle of history (which the rules wouldn't have allowed), the first to claim it kept it. A test checks that a rebuild matches the table that saves maintained.
- **Changing the groupings in code** adds no history: whoever changes them reruns the rebuild script, and the paths that only the old groupings gave are dropped, not kept as former. The community-defined groupings of [#7](https://github.com/joeyday/algopedia/issues/7) will have their own history.
- **Which names can be routed.** Astro decodes a path repeatedly and refuses one that takes more than ten decodes; names of only dots are read as another path. Anything else reaches the case route, which reads the raw path (`routable` in `src/lib/case-urls.ts`, held to the built server's behaviour by `tests/case-http.test.ts`, at the top of a set and below its groups). A short form whose rest can't be routed doesn't exist, and a full name that can't is refused.

#### Search (built 2026-12-01)

One search covers every kind of page ([#33](https://github.com/joeyday/algopedia/issues/33)). The header has a search box, a plain `GET /search?q=` form that works without JavaScript, with a visually hidden label.

- **What's searched:** cases (canonical name, aliases, community text), sets (name, aliases, community text, the site's one-line description of the set, and the name it was built with), methods (name, aliases, text) and algs (move sequence and community text; alg names will join them with [#31](https://github.com/joeyday/algopedia/issues/31): the hit type already has a `name`).
- **Keywords.** The words outside quotes must *all* appear, as whole words, in one page's fields, in any order. A word is a run of letters, digits and apostrophes, with case and accents folded away (`unaccent`, NFKC and lowercase). There are no stop words and no stemming, so `R`, `U`, `F2`, `the` and `a` all count. Every kind of prime is an apostrophe, and `R′` is the word `r'`, different from `r` (a word that ends in an apostrophe is also indexed without it, so a quoted word is still found). A word is cut to its first 100 characters, on the index and the query side alike, since a longer one can't go in a GIN entry (a page's text may hold any length of unbroken characters). A query with no words matches nothing. Keywords are case-insensitive, so unquoted `r` means R moves, not `Rw`. A case's id and its set's names (the name it was built with, its community name and its aliases, as the set itself is searched by) count as words of the case, so `OLL 27` finds case 27 of OLL even when `OLL 27` isn't one of its names. The set's names are added at query time, from the set, so renaming a set needs no reindexing.
- **One tokenizer.** The query's keywords are never split or folded in JavaScript: the page sends the unquoted text as typed to Postgres, and `search_terms` does it as it did the index, so what counts as a word can't differ (Greek final sigma, symbols like `☃`, and so on). JavaScript only finds the quoted runs. Control characters in a query, a NUL above all (which Postgres refuses), count as spaces.
- **Quoted sequences.** `"R U R' U'"` finds algs that contain that exact run of adjacent moves in order. The quoted text is parsed and canonicalized exactly as an alg is (`'` and `′` alike, `r` becoming `Rw`), and compared case-sensitively to the alg's full sequence, closing rotation included. **A closing rotation typed in brackets at the end of a quoted run is dropped before matching**, since the analyzer works that rotation out itself and ignores the typed one (`y L' U L [x]` is stored as `y L′ U L [y′]`); so an alg quoted whole, as it was submitted, finds that alg, and the run is matched as the moves before the rotation. Every other rotation in a quoted run is literal, so a plain fragment such as `"x R U"` must match an `x` in the alg. Keywords may sit next to quoted sequences (all must match), and a sequence limits the results to algs. A quoted run that isn't an alg (`"hello"`), or that would expand to more than 300 moves (`"((R U)99999)99999"`: the repeats are counted before anything is expanded, nested ones included, and the same guard protects alg submission), is read as keywords. A query is cut to 200 characters and 3 sequences.
- **Going straight to a page.** An unquoted query that, ignoring case, accents, extra spaces and underscores, is exactly one page's name or alias (including the name a set was built with) redirects there (302) to the page's canonical URL. If two pages share it (`Sune` in two sets), the results list them. Punctuation counts: `T-perm` is a name, and `T perm` is only a keyword search.
- **Results** are grouped by type: sets, cases, methods, then algs. Each shows its type, name (or, for an unnamed case, "OLL case 27"), and a diagram for cases (the case's canonical diagram, as on set pages) and algs (the diagram of the first set the alg belongs to, otherwise its pattern on a solved cube). Hits with the query in a name come before hits in text. Algs are shortest first. Each type shows at most 40 hits, saying how many more there are. An empty query shows a prompt, and no results shows an empty state. **Only cases that have a page count:** a case is listed, counted or redirected to only if the engine lists it (or, for F2L, an alg on the site solves it), the rule the case page uses, so search never links to a 404.
- **The index** is the `search_docs` table (migration 008): one row per alg, case or method page, holding its folded names, the terms of its names, every term of its text and (for algs) its sequence, with a GIN index on the terms, and the id of the revision it was built from. Triggers keep it current for every write path (edits, restores, bulk revert, direct SQL): an insert on `revisions` rewrites the page's row unless the row was built from a newer revision (a writer that waited on a lock, such as a bulk revert, can't overwrite a newer edit); an update or delete of revisions rebuilds the row from the latest revision left, or removes it when none is; and deleting a page's row removes its document. Queries join to the live page, so a document with no page can never be a hit or a redirect. Sets aren't in the table: there are few, and one with no record still has a name, id and description, so search matches them directly with the same SQL functions. Cases with no record aren't searchable by name (they have none), only by set and case id once someone has edited them. Quoted sequences use the index to narrow to algs that have the right words, then check the exact run in the stored sequence.
- **Tests.** The database tests build a throwaway schema from the migrations and run only when `SEARCH_TEST_DATABASE_URL` is set, so a plain `npm test` never touches a shared database. Each connection has its `search_path` pinned (as a startup `options` setting, which Neon honours and a bare `search_path` startup parameter it ignores), and schemas a crashed run left behind are dropped, once an hour old, by the next run.
- **Later:** names for algs (#31), matching a prefix, snippets of the matched text, paging past 40 hits, and ranking beyond "name first".

### Later layers (see [GitHub Issues](https://github.com/joeyday/algopedia/issues))

4. **Relations between algs:** inverses, mirrors, rotations (the same alg from a different angle) and alternates (wide moves vs. face moves plus a rotation). Each alg page gets a way to browse its relatives.
   - Different move sequences are always different algs with their own pages, even when they do the same thing from a different angle. Those are alternates (see below). The one exception is an alg with cancelling moves, which is subordinate to its shorter form (see [#13](https://github.com/joeyday/algopedia/issues/13)).
   - Layer 2 already groups many alternates together: two algs that solve the same case are candidates. For example, Joey's E-perm and the common `x′` E-perm below solve the same PLL case.

#### Alternates (decided 2026-11-30)

- **Alternates have equal prominence.** An alternate form of an alg can't claim to be the one true form of it. Every alternate keeps its own page, and none is primary, even in a case as simple as `R U R′` vs. `y F U F′ [y′]`.
- **Unlike an alg with cancelling moves.** That alg is more like an alias. The form with the cancels removed is purer, so it is primary. The long form is kept because it may be easier to learn or may teach something about the alg, but it is secondary (see [#13](https://github.com/joeyday/algopedia/issues/13)).
- **Pages are keyed by the canonical sequence,** including the closing rotation, not by a normalized form. So the MVP needs no normalization to decide page identity.
- **The corpus will never hold every alternate,** only the algs editors submit and the site keeps. Once the analysis can recognize two algs as alternates, their pages are linked together as alternates.

#### Recognizing alternates

- **The simple case:** `R U R′` and `y F U F′ y′` are the same moves, done from a different angle.
- **It gets much harder than that.** Joey's E-perm, `F′ Rw U R′ U′ Rw′ F R U2 Rw U R′ U′ Rw′ F R F′`, turns out to be the same as the most common E-perm, `x′ R U′ R′ D R U R′ D′ R U R′ D R U′ R′ D′`.
  - Joey's is easier to remember, because it is two OLL algs joined by a `U2`.
  - The `U2` in the middle does make the move sequence different. It turns out not to matter, because of AUF.
- **A naive starting point:** normalize every alg to a canonical sequence, then compare those sequences.
  1. Rewrite wide and slice moves as their outer-turn equivalents plus a rotation.
  2. Pull out every rotation, rewriting each move that comes after it as if it were done from the starting orientation.
- More will be needed than that, as the E-perm example shows, but this is the general idea. Recognizing in general that two sequences are the same will be very tricky.

## MVP scope

- Puzzle: 3×3×3 only.
- Alg sets: F2L, OLL, PLL and ZBLL, plus the 2-look steps EOLL, OCLL, CPLL and EPLL.
- **Alg pages.** Each page shows the alg and which sets it belongs to, with a diagram of its exact case state for each set, alongside the community text.
- **Set and case pages** (added 2026-11-30, beyond the original MVP): both have community names and text; both also have aliases (sets since [#36](https://github.com/joeyday/algopedia/issues/36)).

## Content model

Each alg page has two parts:

1. **Generated data**, from the analyzer layers. It is not community-editable and not stored inside the Markdown. It is deterministic, so it can be recomputed at any time.
2. **Community text.** Free-form Markdown, licensed CC BY-SA.

- **Algs themselves** are treated as public domain or common knowledge, like equations.
- **Imports.** We will seed from SpeedCubeDB, AlgDB and Birdflu. Each alg page links to the matching page on each source site.
  - Before bulk-importing, check each site's terms and robots.txt, and ideally contact the maintainers. Individual algs aren't copyrightable, but scraping a whole database can run into a site's terms of service and, in the EU, database rights.

### Wiki mechanics

- **Permissions:** for the MVP, everyone can do everything in the web UI, with no sign-in (see [Accounts](#accounts-decided-2026-11-29)). That covers editing community text, adding algs and reverting a single edit. Joey is the only admin, and the admin tools have no web UI (see [Abuse controls](#abuse-controls-mvp)).
- **History and revert** are critical. Every text edit is a stored revision, with per-page history, diffs and one-click revert.
- **Page URLs (decided 2026-11-30, while building).** An alg page lives at its canonical sequence with spaces as underscores and an ASCII apostrophe for primes: `/alg/y_R_U_R'_[y']`. Any other spelling of the same alg (`/alg/y R U R′`, `/alg/y_r...`) redirects there. The alg's id loads it in place too (`/alg/<id>`, `/page/<id>`), with the sequence's URL as the canonical link; the sequence stays the alg's canonical URL until algs can be named ([#31](https://github.com/joeyday/algopedia/issues/31)), since it is the alg's pretty URL. Views follow MediaWiki: `?action=edit` and `?action=history`; a revision has its own URLs (see Revision links, below).
- **Submitting an alg** writes an empty first revision, so the submission appears in history and recent changes and carries the IP hashes like any edit. An unsubmitted alg's page shows the analysis with a "Submit this alg" button, like a red link. The submit page checks as you type and offers either a link to the existing page or Submit (the default) plus a quieter link to the unsubmitted page.
- **Edit conflicts.** An edit is saved only if nobody else saved since the editor loaded the page; otherwise the editor gets their text back with a diff against the current version.
- **Restoring** any old revision writes a new revision with its text ("Restored revision N"). A page's history has a restore button on each revision but the latest, and so do an old revision's own pages, `/revision/<id>` and `/diff/<id>`, unless it is the latest revision.
- **Revision links are stable** ([#90](https://github.com/joeyday/algopedia/issues/90)). `/revision/<id>` shows revision `<id>` as an old version of its page, and `/diff/<id>` shows what it changed, for an alg, set, case or method page alike, like Wikipedia's `index.php?oldid=N`. Every revision of every kind of page is in the one `revisions` table, so an id names exactly one revision of one page, and the route finds the page from the id alone (`findRevisionTarget` in `src/lib/server/revision-target.ts`): the link keeps working however the page is renamed, even after another page takes its old name. The page it belongs to is shown as it is now (its tabs link to its current version and its history), with the revision's own text and, in `/revision/<id>`, the names it had then. These are the only revision URLs: a page's own URL ignores `?oldid` and `?diff`. They are canonical, so every link the site makes to a revision or a diff (history, recent changes, the link between a revision and its diff) uses them, as will a future "copy permanent link". An id that isn't a revision, or isn't a plain number (no sign, decimal point, exponent or leading zero), is a 404. The site is pre-launch, so the old `?oldid=N` and `?diff=N` links were allowed to break.

### Accounts (decided 2026-11-29)

- **The MVP has no user accounts and no sign-in.** Every edit is anonymous. Accounts may come soon after the MVP (see [#22](https://github.com/joeyday/algopedia/issues/22)), so the design leaves room for them, but nothing in the first iterations depends on them.
- **Why:**
  - There's nothing to build or maintain for sign-in.
  - The site holds less personal data: no emails or profiles, and no requests to delete or export an account.
- **What we still collect: IP addresses.** They appear in request logs and are stored with each edit for abuse handling. IP addresses are personal data under GDPR, so this is minimal data, not no data:
  - The site needs a short privacy notice that says what is kept, why (preventing abuse), and for how long.
  - **IPs stored with edits are hashed (decided 2026-11-30).** Edits from the same address get the same hash, so all of one spammer's edits can still be found, but the address itself is never stored.
    - Use a keyed hash (HMAC) with a secret key, not a plain hash. There are only about four billion IPv4 addresses, so anyone could hash them all and reverse a plain hash.
    - Also store a hash of the address's network prefix (/24 for IPv4, /64 for IPv6), so bulk revert can still target an IP range.
    - A hash is still personal data under GDPR, because it singles out one address, so hashes are deleted after about 30 days.
- **Admin access** is only through things Joey controls on the back end: files in the repo, the Cloud Run configuration and scripts run against the database. There is no admin web UI and no separate admin service in the MVP.
- **Attribution.** Community text is credited to "Algopedia contributors", and the terms of use say so. That satisfies CC BY-SA without per-editor credit.
- **No editor identity in page history (decided 2026-11-30).** Each revision shows its time, its diff and an optional edit summary, but not who made it. The IP hash is used only by admin tools.
- **Leave room for accounts.** Each revision has an editor ID column that stays empty for now, so adding accounts later needs no migration of existing revisions.

### Abuse controls (MVP)

Without accounts, the levers that need a known editor aren't available: reverting everything one editor did, per-editor rate limits, and requiring an account to add a new alg. The analyzer's output can't be edited, so the only thing open to vandalism is community text, and every edit can be reverted. The main threat is link spam from bots rather than vandals. Small wikis with no accounts have run for decades with levers like these (see [Research notes: wikis with no accounts](#research-notes-wikis-with-no-accounts-2026-11-29)). The MVP builds these levers:

- **Links in community text** are allowed only to a short list of sites (for example YouTube and the import sources), and every link is marked `rel="ugc nofollow"`. This removes most of what spammers want.
- **Rate limits** per IP address: 60 changes per 10 minutes, and 120 new pages (algs or methods) per hour. They're counted from the revisions table by IP hash, so they need no extra storage.
- **A recent-changes feed.**

**Admin-only tools, with no web UI (decided 2026-11-30).** Opening these to everyone would hand them to vandals too, because with no accounts a vandal and a patroller look the same. So in the MVP only Joey can use them, through the back end:

- **Bulk revert** of every edit from one IP address, IP range or time window: a script run against the database (`npm run admin:bulk-revert`). It finds edits by their IP hashes and writes ordinary revert revisions, so the reverts show up in history and in recent changes like any other edit.
  - It works like a rollback: for each page whose latest edit matches, it restores the newest revision by anyone else. A page someone else edited afterward is skipped and reported, to check by hand.
  - It reports by default and writes only with `--apply`.
  - Algs can't be deleted yet, so an alg added by the matched editor has its text blanked.
  - Case, set and method pages roll back their whole record (name, aliases or alg sets where there are any, and text). A case or set page whose record the matched editor created goes back to no name, aliases or text. Methods can't be deleted yet, so a method the matched editor created keeps its name and has its sets and text blanked, like an alg. A rollback that would reuse a name another page has taken since is skipped and reported.
- **Page protection** for a single page: `config/protected-pages.txt` lists protected pages by id, one per line, whatever kind of page (an alg, set, case or method; see [Page ids](#page-ids-37)). Since an id never changes, renaming a page can't unprotect it, and a protected method no longer needs a rule against renaming. A line that isn't an id is an error when the file is loaded (every page that checks protection fails), so a stale entry can't silently protect nothing. Changing it takes a deploy, and git keeps its history.
- **A global kill switch** for all editing, as a last resort: the `EDITING_DISABLED` environment variable on the Cloud Run service. Changing it starts a new revision within a minute or so, with no build, which matters in an emergency.
- **The link allowlist** is `config/link-allowlist.txt`. Edits with other links are rejected with a message naming them, and community text can't contain raw HTML or images.
- **IP hashes are cleared** after 30 days by a query run on every write, so no scheduled job is needed.

Letting everyone bulk-revert one editor's edits waits for accounts (see [#22](https://github.com/joeyday/algopedia/issues/22)).
- **If bots get through:** add a proof-of-work challenge on submit. Prefer it over a third-party CAPTCHA, which would bring in another data processor.

## Puzzle engine

### Representation

- Track **pieces, not stickers**: each piece's position (permutation) and orientation, grouped by piece type.
- Centers are tracked as pieces. This makes whole-cube rotations, wide moves and slice moves first-class, with no assumption of a fixed orientation.

### Future puzzles (decided 2026-11-29)

- **In scope eventually:** Square-1 and Clock.
  - Square-1 has permutation and orientation like the cube. What's different is that a move can be illegal: `/` only works when the slice line is clear. So the engine must allow a move sequence to be rejected partway through.
  - Clock has orientation (dial positions) but no permutation.
- **Out of scope:** bandaged puzzles.
- We don't need to design for these now, only avoid ruling them out.

### Library: cubing.js (evaluated 2026-11-28, v0.66.1)

Recommendation: **use cubing.js** behind a thin adapter of our own. It is licensed MPL-2.0 OR GPL-3.0-or-later; MPL-2.0 is file-level copyleft and fine to use as a dependency.

What I verified:

- Its puzzle model (KPuzzle) is piece-based, with groups of pieces called orbits. For 3×3×3 they are `EDGES` (12 pieces × 2 orientations), `CORNERS` (8 × 3) and `CENTERS` (6 × 4).
- Rotations, wide moves and slices all apply correctly.
- `r` and `Rw` produce identical states.
- `r U r′` and `x L U L′ x′` produce identical states.
- The parser handles repeats, commutators and conjugates. It provides `invert()`, `expand()`, `simplify()` and a check for whether two states are identical.
- It ships definitions for many other puzzles.

Gaps we fill in the adapter:

- It rejects `′` and `’`. We normalize both to `'` before parsing.
- It keeps `r` as `r`. We rewrite `r` to `Rw` ourselves.
- It has no mirror operation. That is only needed at layer 4.
- It has no alg-set predicates. That is our core work.
- Most helper APIs are marked `experimental`. Pin the version and keep cubing.js usage behind the adapter.

### Notation

- **Stored and displayed form:** `Rw`, with a true prime (`′`).
- **Accepted input:** `r` (normalized to `Rw`) and any of `'`, `′` or `’`.
- **Normalizing amounts (decided 2026-11-30, while building).** Amounts are reduced mod 4: `R3` becomes `R′`, and `R2′` becomes `R2`, since both turn the face the same way in the end. A move that does nothing, such as `R4`, is rejected.
- **Expanded on input (decided 2026-11-30, while building).** Repeats, commutators and conjugates (`(R U R′ U′)2`, `[R, U]`, `[R: U]`) are expanded to a flat move sequence, and comments are dropped. The stored identity is the plain move sequence, as with trigger parentheses (see [#14](https://github.com/joeyday/algopedia/issues/14)).
- **3×3×3 moves only.** Face moves, `Rw`-style wide moves, `M`, `E`, `S` and `x`, `y`, `z`. Layer numbers such as `2R` or `3Rw` are rejected.

### Closing rotation (decided 2026-11-29)

- **Every alg returns the cube to the orientation it started in.** If an alg's moves leave the whole cube turned, the system appends the rotation that turns it back, in square brackets. For example, `y R U R′` becomes `y R U R′ [y′]`.
- **This is the canonical form.** It is both how the alg is stored and how it is shown to users.
- **Rotations an editor types at the end are folded into the closing rotation.** They only change how the cube is held afterward, so they don't change the alg:
  - `R U R′ y` becomes `R U R′`.
  - `y R U R′ y` becomes `y R U R′ [y′]`.
  - `y R U R′ y′` becomes `y R U R′ [y′]`, so it is the same alg and the same page as `y R U R′`.
- **Wide moves and slice moves count too,** because they turn the centers. `Rw` is an `L` plus an `x`, so `R U Rw′` becomes `R U Rw′ [x]`.
- **Why:**
  - The alg runs correctly backward from a solved cube held green in front and yellow on top, so every diagram has green in front.
  - The net effect always leaves the centers home, so the alg-set rules can compare every piece to its home position, with no extra step to undo a rotation.
- **Computing it needs no cube simulation.** Only three kinds of move turn the whole cube:
  - rotations;
  - wide moves (`Rw` = `L` + `x`);
  - slice moves (`M` = `R` + `L′` + `x′`, `E` = `U` + `D′` + `y′`, `S` = `F′` + `B` + `z`).

  Map each move to the whole-cube rotation it carries (none for a face move), then compose those rotations in order. The result is one of the 24 orientations of the cube, and the closing rotation is its inverse. The order matters (`x y` is not `y x`), but that is a 24-entry lookup table, not a full simulation.
- **Spelling:** most of the 24 orientations can be written more than one way (`y2 x` is the same as `x′ y2`). Use the fewest moves, and break ties by comparing the spellings move by move, preferring `y`, then `x`, then `z`.
- **Parsing:** cubing.js reads square brackets as a commutator (`[A, B]`) or a conjugate (`[A: B]`). A bracket with no comma or colon is not valid in either, so the adapter can recognize the closing rotation and strip it before parsing.

## Architecture (decided 2026-11-29)

- **Language and runtime:** TypeScript on Node.js, with one analyzer codebase shared by the browser and the server.
- **Hosting:** GCP, with the app on Cloud Run.
- **Analysis runs in two places:**
  - **In the browser, while someone types an alg.** This gives instant feedback, which also makes the site a fun way to explore new algs before submitting anything. Browser results are never trusted or stored.
  - **On the server, when an alg is submitted.** This is the official analysis. It is cached, so pages that show analysis load quickly.
- **Web framework: Astro (decided 2026-11-30).** Alg pages are built on the server on each request, so search engines can index them. Astro runs on Node on Cloud Run and sends no JavaScript to the browser by default. Interactive parts, such as the alg entry form with live analysis, are opt-in "islands" written in plain TypeScript.
- **Versioned analyzer (decided 2026-11-30).** Store the analyzer version alongside each cached result, and show it on the alg page next to the analysis. When the analyzer changes, for example a bug fix or a new alg set, recompute every alg's analysis. That's cheap, because analysis is deterministic.

## Infrastructure

### Budget and traffic (decided 2026-11-30)

- **Expect little traffic.** It's a long shot that the site ever gets popular.
- **Scale to zero, so it costs little or nothing while it's quiet.** Cloud Run runs no instances when there are no requests, and Neon suspends an idle database. The cost is a slower first request after a quiet spell (a cold start).
- **The site isn't expected to make a profit.** The best case is covering expenses. If it gets popular, we'll decide then between advertising and asking for donations. Joey might eventually register it as a nonprofit.

### Database: Postgres (decided 2026-11-29)

- Start on **Neon**: the free tier during development, the Launch plan at go-live.
  - The project is `algopedia` in `aws-us-east-1` (Northern Virginia), on Postgres 17 (created 2026-11-30). Neon has no GCP regions, so run Cloud Run in `us-east4`, also in Northern Virginia, to keep the two close.
  - Migrations are plain SQL files in `db/migrations`, applied in order by `npm run db:migrate`.
  - **Branches (decided 2026-11-30):** `main` is production. `dev` is a child of `main` for local development, and `npm run db:refresh` resets it to a fresh copy of production. Production has to stay the parent, because Neon resets a branch only from its parent.
  - **At go-live, check** whether the free tier is enough to launch on, given the scale-to-zero budget.
- Put a CDN or page cache in front of rendered pages, so crawler traffic doesn't keep the database awake.
- Use only plain Postgres features, so moving to Cloud SQL stays a `pg_dump` and restore.
- Move to Cloud SQL if and when the site gets busy enough that Cloud SQL (about $50/month always on) would cost less.

### Cloud Run (set up 2026-11-30)

- One GCP project per environment, both in the `joeyday-org` organization and both in `us-east4`, each with a Cloud Run service named `algopedia` (decided 2026-11-30):
  - **Dev:** project `algopedia-dev`, served at `dev.algopedia.wiki` through a Cloud Run domain mapping, on the Neon `dev` branch (shared with local development). `alpha.algopedia.wiki` is an alias: its record is proxied through Cloudflare, and a Cloudflare redirect rule sends it to `dev.algopedia.wiki` with a 301, keeping the path and query.
  - **Production:** project `algopedia`, on the Neon `main` branch. Only its `run.app` URL until go-live, when `algopedia.wiki` gets mapped to it.
- DNS is on Cloudflare. Records that point at Cloud Run must be DNS-only, so Google can issue the certificate.
- Each project keeps its own secrets (`database-url`, `database-url-direct`, `ip-hash-key`) in Secret Manager. The runtime service account `algopedia-run` can read only `database-url` and `ip-hash-key`.
- `TRUSTED_PROXY_HOPS=1`: Cloud Run appends the real client IP as the last `X-Forwarded-For` entry (checked 2026-11-30).
- **Continuous delivery:** GitHub Actions deploys a push to `main` to dev, and a `v*` release tag to production. It tests, builds the image into the project's Artifact Registry repo `algopedia`, applies migrations, and deploys. It authenticates through Workload Identity Federation (pool `github` in each project), so no keys are stored. Each project's provider accepts tokens only from this repo (by repository ID) and only from its own refs: `main` for dev, `v*` tags for production. The deploying service account `algopedia-deploy` has Cloud Run admin, can push images, can act as `algopedia-run`, and can read `database-url-direct` for migrations.

## Research notes: Wikipedia and anonymous editing

English Wikipedia has allowed anonymous edits to existing articles for its entire history. It has added narrow restrictions rather than banning them:

- **2005:** after the Seigenthaler hoax, anonymous users can no longer *create* new articles. Semi-protection, which locks individual vandalized pages, dates from the same era.
- **2012:** "pending changes". New and anonymous users' edits to certain vandalism-prone pages are held for review.
- **2017–18:** the ACTRIAL experiment made creating articles require an "autoconfirmed" account (from memory, not re-verified).
- **2025-11-04:** temporary accounts. Anonymous editors are no longer shown publicly by IP address.

Portuguese Wikipedia went further:

- It banned IP editing outright in October 2020.
- The Wikimedia Foundation's impact report found no significant harm, plus fewer reverts, blocks and page protections.
- A 2025 analysis found net non-reverted content edits down about 22% from four years earlier, but couldn't separate the ban from a general decline across wikis.

Takeaways for us:

- Keep anonymous editing on.
- Build the narrow levers early: protecting a single page, rate limits, reverting every edit by one user in bulk, and a recent-changes feed.
- Keep the global kill switch as a last resort.
- Consider requiring an account to **add a new alg** while still letting anyone edit text.
- The MVP has no accounts (decided 2026-11-29), so it builds only the levers that don't need one; see [Abuse controls](#abuse-controls-mvp).

Sources:

- [Portuguese Wikipedia](https://en.wikipedia.org/wiki/Portuguese-language_Wikipedia)
- [WMF impact report on turning off IP editing on ptwiki](https://upload.wikimedia.org/wikipedia/commons/e/e4/Impact_of_turning_off_IP_editing_on_ptwiki_(Updated).pdf)
- [Phabricator T393056](https://phabricator.wikimedia.org/T393056)
- [Phabricator T261133](https://phabricator.wikimedia.org/T261133)
- [Login Required Experiment](https://meta.wikimedia.org/wiki/IP_Editing:_Privacy_Enhancement_and_Abuse_Mitigation/Login_Required_Experiment)
- [Signpost 2005-12-05](https://wikipedia.com/wiki/Wikipedia:Wikipedia_Signpost/Single/2005-12-05)
- [InformationWeek, 2005](https://www.informationweek.com/software-services/wikipedia-tightens-rules-for-posting)
- [CongressEdits (temporary accounts date)](https://en.wikipedia.org/wiki/CongressEdits)

## Research notes: wikis with no accounts (2026-11-29)

In the early years of wikis, having no accounts was the norm. Several well-known wikis ran that way for a long time:

- **WikiWikiWeb (c2.com),** Ward Cunningham's original wiki from 1995, never had registration. You edited under any name you liked and could make a page about yourself under that name.
  - It ran that way for almost 20 years.
  - Repeated vandalism in December 2014 and January 2015 got it locked. It has been read-only since February 1, 2015, and Cunningham moved on to a new design called Federated Wiki.
- **MeatballWiki,** a wiki about online communities, ran on UseModWiki, a wiki engine with no login.
  - It partly avoided needing accounts with an edit throttle that caps how many pages one host can edit in a time window.
  - It still shut down in July 2012 because of spam. A wiki directory says it reopened in March 2021 after the spam was cleaned out; its current state is not verified.
- **EmacsWiki** runs on Oddmuse, a descendant of UseModWiki with the same no-login approach.
  - It relies on two pages anyone can edit: one lists banned content patterns, the other banned hosts.
  - In 2011 its maintainer, Alex Schroeder, said that with no login, fighting spam was "an unfortunate requirement".
- **Counterpoint: accounts may not have saved them.**
  - The Octave project's wiki allowed anonymous edits. In 2012 one of its maintainers said most of the spam they deleted came from registered accounts.
  - MediaWiki's own anti-spam guide notes that spambots create accounts automatically.

Takeaways for us:

- **A no-accounts wiki can run for decades.** These sites used much the same tools we're planning: lists of banned content, blocks by host, edit throttles and a maintainer reverting edits.
- **What wore them down was spam and maintainer fatigue, not lack of identity.** Both closures follow a spam or vandalism wave that a small group couldn't keep up with.
- **The cost of having no accounts may be smaller than it seems,** since accounts don't stop bots either.
- **Our link allowlist is stronger than what they had.** Their banned-content lists had to name each bad link one by one. An allowlist rejects every link that isn't on it, which removes the reason to spam the site in the first place.
- **No large, busy wiki has stayed fully anonymous,** as far as this research found. The examples are all small, specialist sites run by one or two people, which is also Algopedia's situation.

Sources:

- [WikiWikiWeb (Wikipedia)](https://en.wikipedia.org/wiki/WikiWikiWeb)
- [C2.com (Wikipedia)](https://www.wikipedia.com/wiki/C2.com)
- [C2 on WikiIndex](https://wikiindex.org/C2)
- [MeatballWiki on WikiIndex](https://wikiindex.org/w/MeatballWiki)
- [MeatballWiki: EditThrottle](https://meatballwiki.org/wiki/EditThrottle)
- [MeatballWiki: ShotgunSpam](https://meatballwiki.org/wiki/ShotgunSpam)
- [Alex Schroeder on EmacsWiki spam, 2011](https://yhetil.org/emacs/87y5yrawil.fsf@gnu.org)
- [Octave wiki and Oddmuse banning pages, 2005](https://sourceforge.net/p/octave/mailman/message/4559971)
- [Octave maintainers on spam from accounts, 2012](https://mail.gnu.org/archive/html/octave-maintainers/2012-01/msg00249.html)
- [MediaWiki: Combating spam](https://www.mediawiki.org/wiki/Manual:Combating_spam)

## Open questions

- **What to call unsubmitted algs.** "Unsubmitted" is a placeholder. Ideas so far: ghost, virtual, uncatalogued, latent, shadow, wild.
