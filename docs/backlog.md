# Backlog

This is work planned for after the MVP. The MVP is analyzer layers 0 and 1 (see [design-spec.md](design-spec.md)).

## Analyzer layers

- **Layers 2 and 3** (cases, set pages and case pages) are built; see the design spec. Still to do there:
  - **Case names:** community-edited aliases for each case id ("T-perm", "OLL 27", "Sune").
  - **Community text on set and case pages,** with the same history and revert as alg pages.
  - **Nicer canonical diagrams.** Today's is the AUF whose masked view sorts first, which is arbitrary.
  - **Case families,** such as J-perm covering Ja and Jb, and their pages.
  - **Big set pages.** ZBLL's page draws 493 diagrams inline (about 1 MB). Group its cases (by OCLL, say) or paginate.
- **Layer 4, relations between algs:** inverses, mirrors, rotations and alternates, with a way to browse an alg's relatives.

## Alg set definitions

- **A language for alg-set predicates, editable by users.** Invent a clear, readable language for defining alg-set predicates, so they can be authored as data instead of code. Someone inventing a new method, with steps nobody has used before, should be able to submit a new predicate and start adding algs to the site under it.
- **Case division, defined in a similar language.** A first version is built without a language: each set's cases come from its diagram mask plus pre- and post-AUF (see the design spec's Layer 2). A language would make the mask and the equivalences (AUF, and maybe others such as M-slice moves for Roux steps) part of the editable definition. Besides saying which algs belong to a set, a definition also says how the set divides into cases: which cube states count as the same case. For example, in PLL, a state and its rotation around U (pre- and post-AUF) are the same case, but a mirror is a separate case.
  - From those rules, the site works out the cases itself, deterministically. For PLL it should arrive at the 21 known cases (22 counting solved), which is a good check that the language and the engine are right.
  - It also works out each case's probability from how many states fall into it (for example, the H-perm comes up 1 time in 72).
  - Each case gets a deterministic identifier, derived from the rules rather than assigned by hand, so it stays stable as long as the definition does.
  - Editors can give a case any number of aliases (for example "Aa", "A-perm a", "A1"). This answers Layer 3's open question about a numbering and naming source: the identifier comes from the engine, and the names come from the community.
  - Open questions: How is the identifier derived, for example from a canonical state? What happens to identifiers and aliases when a definition's rules change?

## Learning sets

A learning set is someone's choice of one alg per case of a set, such as "Feliks's PLLs" or "the beginner's 2-look OLL". It is different from the alg set itself, which holds every alg for the step. Cubers often say "my ZBLL set" for this, the same way they say "the J-perm" for an alg. A learning set would be a list of alg pages, one per case, that anyone can follow or copy.

- **Users can publish their own,** curated by hand. A published learning set is one person's subjective idea of the best alg for each case: the best fingertricks, the easiest to recognize, or whatever they think makes an alg better. Nothing on the site can rank algs that way, so these sets are a place for that judgment to live.
- **Public learning sets get their own pages,** credited to their author, and can be browsed from the set they cover (PLL's page could list the published PLL learning sets, for example).
- **This needs accounts,** so each set has an owner who alone can change it.

Open questions:

- **Must a learning set cover every case?** Someone might publish a partial set, such as "the PLLs I'd teach a beginner".
- **How are public learning sets ranked** on a set's page, once there are many? Followers or copies may be one signal.

## Notation and display

- A user preference to display `Rw` moves as `r`.
- A user preference for how the solver holds the cube (the default is green in front, yellow on top), with every diagram redrawn to match.
- A user preference for the cube's whole color scheme, not just its orientation: custom colors for each face, for solvers whose cubes don't use the standard Western scheme (for example, the Japanese scheme with blue opposite white), or who just want different colors. Every diagram is redrawn to match. This and the orientation preference likely share one settings UI.
- Move counts: HTM, STM, QTM and ETM.

## Cancelling moves

Some algs contain moves that cancel, so the same moves can be written as a shorter sequence. For example, two Sunes in a row, `R U R′ U R U2 R′ R U R′ U R U2 R′`, have `R′ R` at the join, which cancels away. That leaves `U2 U` next to each other, which merges to `U′`. The 14 moves simplify to the 11-move `R U R′ U R U′ R′ U R U2 R′`.

- **Such algs are still valid.** The long form is often useful, for example when two well-known algs strung together do something useful, and a solver may well learn it that way.
- **The page always says so, clearly.** It notes that the alg contains cancelling moves, highlights them in the alg, and links prominently to the shorter alg.
- **It is a second-class page, much like a redirect on Wikipedia.** It keeps its own page and its own community text, which is the natural place to explain why the long form is worth knowing. But the shorter alg is the primary page:
  - Search results and alg-set listings show the shorter alg, not the long form.
  - The shorter alg's page lists the longer forms that simplify to it.
- **This is an exception to the rule** (in the design spec's Alternates section) that alternates have equal prominence. A long form and its shorter alg are still different pages, but one is subordinate to the other, because the shorter form is purer.
- **Detection is cheap.** cubing.js's `simplify()` merges and cancels adjacent moves on the same axis, including across a commuting move on that axis, as in `R L R′` becoming `L`. The analyzer compares the input to its simplified form.
- **Always link to the fully simplified alg**, not to a partly simplified one.

Open questions:

- **What counts as a cancel?**
  - Same-axis merges such as `R R` to `R2`, and `R R′` to nothing, clearly count.
  - What about a face move and a wide move combining into a slice move, such as `R′ Rw` becoming `M′`?
  - What about rotations that cancel, such as `x … x′` around moves that could be rewritten without them?
- **When the shorter alg has no page yet,** should the site create it automatically when the long form is added?

## Triggers

Triggers are short, well-known sequences that algs are built from, such as `R U R′ U′` (the "sexy move") and `R′ F R F′` (the "sledgehammer"). Marking them makes an alg much easier to read and learn. The common convention is to put them in parentheses, as in `(R U R′ U′) (R′ F R F′)`.

Picking out triggers is somewhat subjective: the same moves can often be grouped more than one way, and grouping too much makes an alg harder to read, not easier. So this needs thought before we build it.

- **Parentheses never change an alg's identity.** `(R U R′ U′) R′ F R F′` and `R U R′ U′ R′ F R F′` are the same alg and the same page. The stored identity is the plain move sequence, and the grouping is display information kept separately.
- **Proposal: a curated trigger list plus community overrides.**
  - Keep a list of named triggers as data, like the alg-set definitions.
  - The site suggests a default grouping by matching an alg against that list.
  - Editors can adjust an alg's grouping, with the same history and revert as community text.
- **Possible later addition:** trigger names shown on hover, and a page per trigger listing the algs that use it.

Open questions:

- **The trigger list:** which triggers go on it, who can change it, and what are they called?
- **Overlaps:** when an alg matches two triggers that overlap, which grouping does the site suggest?
- **Where grouping comes from:** should the parentheses an editor types when entering an alg become its grouping, or should grouping only ever be edited separately?

## Commutators and conjugates

The site should recognize when an alg is a pure commutator (`[A, B]`, that is `A B A′ B′`) or a commutator inside a conjugate (`[C: [A, B]]`, that is `C A B A′ B′ C′`), say so on the alg's page, and show it in that notation.

- **This is probably not an alg-set definition.** Alg-set predicates look only at an alg's net effect on the cube (see `src/lib/analyzer/sets.ts`), while being a commutator is a property of the move sequence itself. Two algs with the same effect can differ here. So this likely needs its own analyzer step over the moves, maybe alongside Layer 4's relations between algs. A "commutators" listing could still be built on top of it, like an alg set.
- **The notation is lost on input.** Commutators and conjugates typed in brackets are expanded to plain moves (see the design spec's notation section), so detection has to find the structure in the flat sequence. Keeping what the editor typed as display information, as proposed for trigger grouping, could help.

Open questions:

- **How loose is the match?** Should it allow moves that cancel at the joins, or only exact `A B A′ B′`?
- **Which split to show** when a sequence can be written as a commutator more than one way?

## Shifts

Sometimes the first move of an alg can be moved to the end and the alg still has the same net effect. For example, `X A` and `A X` can both solve the same case. The site should recognize when two algs are related this way.

- **Both versions are equal citizens,** like other alternates (see the design spec's Alternates section). Neither is subordinate to the other, unlike [cancelling moves](#cancelling-moves).
- **The relationship is made clear.** Each page says the other is the same alg shifted, and links to it. This likely belongs with Layer 4's relations between algs.
- **Why it works:** `A X` is `X A` conjugated by `X` (`X′ (X A) X`), so the two have exactly the same effect only when that conjugation changes nothing. More often the shifted move is a `U` move and the two differ only by AUF, so they solve the same case. Detection probably depends on case identification (Layer 2) for that reason.

Open questions:

- **Is "shift" the real name?** Sam suggested it, but we haven't confirmed it's the term the community uses. A quick search found nothing definitive.
- **How far does it go?** Only one move from the front to the back, or also from back to front, or several moves, which amounts to any cyclic rotation of the alg?

## Solve reconstructions

Ingest reconstructions of important solves, such as world records and top competitors' solves, detect which algs were used in each, and surface that on alg pages.

- **On alg pages,** show usage, for example "Feliks Zemdegs uses this alg in 87% of solves involving this PLL case."
- **At minimum, feed the ranking of algs.** If per-solver detail is too much, usage data from real solves can still help decide which algs show first for a case.
- **Maybe make the reconstructions browsable,** each solve with its steps linked to the alg pages it uses.
- **This depends on case identification (Layer 2),** to know which case each step of a solve was solving.

Open questions:

- **Sources:** where do reconstructions come from, and what are their licenses?
- **Matching:** reconstructions often include AUFs, rotations and moves that cancel into the next step. How strictly does a step have to match a known alg to count?

## Domino reduction corner cases (FMC)

A request from Calvin, a friend of Joey's who does fewest moves (FMC):

> Can you have a list of all corner cases (agnostic of pre-post ABF) that would then show how you would progress to HTR/force what corner subset of cases you would get? (Solved corners, checkerboard corners, slash, etc)?

Our understanding so far, to check with Calvin:

- **Domino reduction (DR)** gets the cube into a state that can be solved with only `U`, `D`, `R2`, `L2`, `F2` and `B2`. **Half-turn reduction (HTR)** is the next step: getting to a state solvable with half turns only. FMC solvers sort DR states by what their corners look like, and the corner case decides how hard HTR will be and which corner state it ends in.
- **"ABF" is probably the DR version of AUF:** turns of the `U` and `D` faces before and after, which don't change the case. We haven't confirmed the term.
- **"Solved corners, checkerboard corners, slash"** sound like names for the corner states HTR can end in ("subsets"). We don't know the full list or how they're defined yet.
- **So the request has two parts.** First, a set page listing every DR corner case, the way PLL's page lists its 21. Second, for each case, which HTR corner subsets you can reach from it and how to force a particular one. The second part is new: it's a relationship between cases (this case leads to that subset), not just a list of algs for one case.

How it fits what's built:

- **Enumeration looks feasible,** like the last-layer sets. In DR, every corner is already oriented, so the corner states are just the 40,320 corner permutations, grouped by pre- and post-turns of `U` and `D`.
- **It needs things the case engine doesn't have yet:** an equivalence other than AUF (`U` and `D` turns, maybe more), a corners-only diagram that isn't a last-layer view, and a predicate that isn't about the last layer. These are what the [case-division language](#alg-set-definitions) is meant to provide, so this is a good test case for it. Once that language exists, Calvin may be able to define the set himself.

Open questions for Calvin:

- **What exactly is ABF,** and are there other moves that don't change the case (whole-cube rotations about the DR axis, say)?
- **How are the corner cases named,** and is there a standard list to check our enumeration against, as PLL's 21 is for PLL?
- **What are the HTR corner subsets,** and what decides which one a case can lead to?

## More alg sets and puzzles

- More 3×3×3 step sets: OLLCP, WV, VLS, ZBLS, ELL, and so on.
- 2×2×2, by projecting 3×3×3 algs onto corners only. Examples: Ortega OLL, CLL and EG-0.
- Other puzzles.

## Accounts and community

- **User accounts.** The MVP has none (see the design spec's Accounts section). They may come soon after it, especially if spam forces the issue.
  - Sign-in would use Firebase Auth, eventually with every provider it supports.
  - Accounts bring back the levers that need a known editor: reverting everything one editor did, per-editor rate limits, and requiring an account to add a new alg.
  - With accounts, bulk revert of one editor's edits could be opened to trusted editors, instead of being an admin-only script. That fits the wiki idea of deputizing everyone.
  - An admin web UI, replacing the MVP's repo files, environment variable and scripts.
  - Earlier proposal, worth revisiting then: back anonymous editors with Firebase anonymous auth, so their edits are credited to a stable anonymous ID, like Wikipedia's 2025 temporary accounts. Linking it to a real account on sign-up keeps their edit history.
  - Revisions already have an empty editor ID column ready for this.
- **Upvoting algs.** This needs accounts, because without them anyone can vote as many times as they like.
- **Personal alg libraries.** Users mark the algs they know and use, and maybe the ones they're learning. These could live in browser storage before accounts exist, but they wouldn't follow someone to another device.
- **Pins.** As alg sets and algs multiply, lists will get long. Anywhere the site shows a list, a user can pin items so they stay at the top of it: the alg sets that matter to them, their favorite algs for a case, and so on. Like personal libraries, pins could start in browser storage and move to accounts.
- **Finer-grained permissions and roles,** if open editing needs them.
