# project-fwRpg

A headless-first, web-based RPG systems framework in plain JavaScript.
The game it will power is untitled; its working title is **PlaceHolder**.

Designed and Made by Relic & Ember Studios

## Principles

- Complete all systems before building any rendering layer.
- The core makes no rendering, camera, or DOM assumptions.
- Keep one authoritative source per kind of state, following a single item ledger pattern. Item definitions identify stackable types; serial IDs identify unique instances. The ledger is implemented in `src/systems/items.js`.
- Prove every system with automated tests.
- Inject time and randomness into consuming systems; never read ambient time or randomness there.

## Networking era: the host boundary

The first piece is [the host contract](src/hosts/contract.js),
[LocalHost](src/hosts/local-host.js) and [TickRunner](src/hosts/tick-runner.js).
The game submits plain-data wishes, receives ordinary events and snapshots,
and advances ticks through one face; it never talks to a network. The direction
in this same repo is LocalHost for solo (in-process, zero network), ConsensusHost
for 2-4 player deterministic P2P co-op, and ServerHost for 30-40 player authoritative
online play. LocalHost is implemented; ServerHost and ConsensusHost are still to come.
No networking or new gameplay system is introduced.

Hosts are not systems and own no durable truth. The census remains **33 systems
and 25 saved authorities**; its Todo remains **None**. Host/session/connection
state is momentary and unsaved. Snapshots use SaveGame.save(); restore uses
SaveGame.restore(), then the game rebuilds the host and callbacks around ALL
fresh authorities. Clock remains unsaved, following the existing calendar policy.

Construct LocalHost with {events, savegame, clock, applyWish, hooks?, validateWish?}.
submit({operation, ...gameData}) returns {accepted, operation}; optional authored
boolean validation names refusals, otherwise every valid wish accepts. tick(ms)
drains its starting batch FIFO, calls public clock.advance(ms), then synchronous
game hooks in authored order. Wishes arriving during a tick wait for the next;
systems still assume no loop. Save between operations. There is no timer,
ambient randomness, DOM, Node API or server dependency. See the modules for
failure/reentry rules and [real-system proofs](tests/hosts.test.js).

The second build adds [replication](src/hosts/replication.js) and ephemeral
[sessions](src/hosts/sessions.js), with [fake-client proofs](tests/replication-sessions.test.js)
including 40 concurrent sessions. Sessions own **no world truth** and never enter
SaveGame or its manifest. Clean and unclean disconnects only end a view; reconnect
binds the same existing character and starts a fresh receiver with a snapshot.

SessionManager takes {entities, snapshot, receiveWish, view?}; snapshot returns an
array of game-authored projection records at an idle boundary. The pure boolean
view(record, binding, kind) predicate filters snapshot records and events BEFORE
sending. Author granular records so private fields never ride in a shared record.
The game explicitly publishes committed events; it also authorizes received wishes.
Trusted authenticated application code supplies join(id, character, transport),
not client-provided identity. The injected seam is only send(message) plus
onReceive(callback) returning unsubscribe; disconnect is explicit. Real transport,
authentication and the hand-written WebSocket adapter are still to come.

Version-one frozen JSON envelopes carry monotonically increasing global sequence
numbers. Events link to the previous SENT sequence for that view, so intentional
interest omissions do not masquerade as packet loss. ReplicationReceiver requires
one initial snapshot and rejects gaps, duplicates and reordering before applying
any torn message; errors require reconnect with a fresh receiver. Events published
during snapshot delivery queue behind it; no historical event log is replayed.
All callbacks are synchronous. A broken send ends only its session; already
accepted wishes remain the host's responsibility. There are no timers, sockets,
platform APIs or external dependencies. This is machinery, not ServerHost or
ConsensusHost, and does not change the **33 systems / 25 saved authorities** census.

## Core transaction coordinator

[src/core/transactions.js](src/core/transactions.js) is stateless core machinery,
not a gameplay system: no manifest entry, snapshot, save-format label or new
transaction-level event. Import `runTransaction` and pass an ordered array of
`{name, authority, request}` operations. Names identify refusals. An empty array
is a successful no-op. `{validateOnly: true}` plans and discards without installing
or publishing. Calls are synchronous; nesting during planning, installation or
publication refuses clearly.

A system joins by implementing three methods on the enrolled authority:

- `planTransaction(request, previousPlan)` validates NOW and returns a frozen,
  opaque token. It never mutates live state, consumes identities or publishes.
  On repeated enrollment of that authority, the coordinator passes its previous
  token; the new plan stages cumulative state without modifying the old plan.
- `installTransaction(plan)` installs that validated cumulative state without
  events, callbacks or further refusals. **Planning never mutates; installing
  never refuses.** An install exception is a BUG: it propagates loudly, state may
  be partially applied, and there is no catch-and-compensate or silent undo.
- `publishTransaction(plan)` publishes only that operation's normal events,
  using deeply frozen payloads and synchronous EventBus observer isolation.
  Every install completes in enrollment order BEFORE any publication begins;
  publications then follow enrollment order. No `tx.committed` is emitted.

This is invisible atomicity: normal event order and payloads are unchanged, but
no observer sees some authorities committed and others not. Throwing observers
do not undo committed installs. Observers must not mutate linked authorities.
Each authority guards its ordinary mutation entry points with
`assertTransactionWritable(this)`; the coordinator holds all participant guards
through the final publication. Tokens are authority-private, transient, and
only for the immediate synchronous call, never saved or replayed.

InventoryLedger participates alongside its direct importInstance, transact,
and updateInstanceData APIs. Its planner accepts ordered commands `add`, `remove`,
`removeInstance`, `importInstance`, `changeCurrency` and
`{type:'updateInstanceData', serial, data}`. It reuses disposable ledger drafts,
normal validation, and copy/freeze replacement semantics. No arbitrary mutation
callback or identity-allocating create command is accepted. Existing direct
APIs retain their shapes; the legacy two-ledger transact wrapper retains its
original command vocabulary and delegates ordering to the coordinator.

Banking transfer now enrolls source and destination ledger plans directly plus
a stateless final receipt notification. The bank's own proposal rules, receipt,
ledger event order and `bank.transferred` event stay the same. Banking's existing
tests cover its transfer contracts. Coordinator and cross-authority proofs, including one
clearly labeled minimal non-production counter authority, live in
[tests/transactions.test.js](tests/transactions.test.js).

## Status

The 33 systems in `src/systems/` are implemented and tested on the Phase 0 core.
The patterns below compose those systems; they are not additional gameplay systems.
The transaction coordinator is core machinery, not a gameplay system.
Remaining gameplay systems come before rendering. No UI, HTML, or Pages deployment is included.

### DONE

- **mounts** — Durable one-owner-per-live-mount bonds, unlimited owner stables, opaque editable cargo and silent retirement cleanup; riding remains game-side.
- **battle pets** — Durable owner bonds to live population pets, opaque editable cargo, saved swappable active selection and silent retirement cleanup; combat remains game-side.

- **minds** — Kind-authored deterministic behavior states emit static intents from game-authored perception; per-entity cursors save and retire silently with the population.

- **items** — Item definitions, stack counts, unique serials, currencies and capacity in one inventory ledger.
- **stats** — Authoritative base values and modifier recipes, with computed values derived on read.
- **equipment** — Slot assignments linking ledger instances to stat effects; worn gear is capacity-free.
- **leveling** — XP, authored level thresholds and ordered growth of stat bases.
- **abilities** — Authored abilities and effects, timed lifetimes, cooldowns and preflighted pool costs.
- **pools** — Current resources, explicit damage/healing, regeneration and payment against stat-derived maxima.
- **combat** — Stateless d20 attack and saving-throw resolution over injected stats, pools and randomness.
- **slayer** — Game-authored target assignments, thin kill progress, deferred reward claims and consecutive-task streaks.
- **quests** — Explicit objective progression, stage transitions and deferred ordered reward claims.
- **dialogue** — Per-character conversations with live conditions, ordered effects and persistent story flags.
- **trading** — Authored vendor prices, buying/selling and persistent finite stock.
- **encounters** — Initiative, turn order and encounter lifecycle without duplicating combat or health.
- **savegame** — Ordered snapshot composition and fresh-authority restore through an editable manifest.
- **talents** — Authored choices, points and prerequisites, with effects owned by stats.
- **crafting** — Stateless stack exchanges through authored recipes and live prerequisite gates.
- **factions** — Explicit reputation changes and standings, with ranks derived from authored thresholds.
- **learned** — Permanent per-character ability knowledge with authored learning gates.
- **gathering** — Authored stack yields, live prerequisites and explicit remaining-cooldown state.
- **character** — Permanent name, race and class identity with flat stat packages.
- **conditions** — Per-character affliction/blessing lifetimes and stacks, with explicit settlement and round advancement.
- **calendar** — Stateless authored day, season and phase interpretation of the injected clock.
- **consumption** — Stateless item consumption applying authored pool and condition packages.
- **banking** — Atomic cross-ledger transfers; vaults and guild banks are ordinary game-owned ledgers.
- **achievements** — Authored catalogs and permanent per-character earned trophy cases, not progress counters.
- **groups** — Exclusive party/raid membership, explicit lifecycle and authored roles; leader is a role.
- **targeting** — Volatile target intent and game-asserted directed sight, required for acquisition; deliberately unsaved.
- **hotbar** — Ability/item pointers with free rebinding and referential integrity; bindings persist, selection does not.
- **entities (entity registry)** — Game-authored births/exits, skeletal identities and kinds, durable population and serial continuation; no automatic spawning.
- **summons** — Independent temporary runtime packages using existing authorities; deliberately unsaved.
- **Fishing pattern** — Gathering data with rod gates, deterministic catches and atomic bait/catch/cooldown composition.
- **Mail pattern** — Unique letter data and atomic banking packages between ordinary mailbox ledgers.
- **NPC player-level scaling pattern** — Game-authored level-event policy re-authors NPC bases through stats; no scaling authority.
- **World interaction pattern** — Game-owned spatial selection and effects compose live entities with dialogue-gated mind intents; no dispatcher authority.
- **Durability pattern** — Game-authored instance wear, action gates and free or atomic material-cost repair without replacing serials.
- **Cooking-as-crafting-data pattern** — Ordinary recipes produce edible stacks consumed through authored packages.
- **Core transaction coordinator** — Synchronous plan/install/publish ordering, cumulative authority plans, dry runs and guarded publication without new saved state.

- **settlements** — Independently minted towns, live many-to-many population rosters, authored records and gated service catalogs with opaque cargo; durable silent restore.

### TODO

None. Every capability from the original feature census is built or dissolved
as a composition pattern.

The detailed pattern sections below retain their deferred work: fishing rarity,
depletion/respawn, skill/XP, calendar-driven weather/time gates and the minigame;
mail delay policy and presentation; and crafting unique outputs or existing-serial
edits. Durable storage adapters, save-coordinator versioning and the rendering
era remain deferred. Subgroups remain game-owned deferred work.

Targeting records intent and asserted facts, never measurements: the game owns
hostility, raycasts, geometry, range and stealth. Declare directed sight with
`declareSight(observer, target)` before `acquire(attacker, target)`; unseen and
self-target acquisition refuse before mutation. Acquiring replaces the previous
target (re-acquiring the same key is allowed, with sight still required).
`clear(attacker)` explicitly removes intent; clearing absent intent refuses.
`revokeSight(observer, target)` removes only that fact: a standing target with
revoked sight is legal and the game must explicitly clear or re-validate it.
Duplicate sight declarations and revoking absent sight refuse. Read with
`currentTarget(combatant)`, `targetedBy(target)`, `canSee(observer, target)` and
`sightLines()`; all reads are pure, with frozen detached collections.
Events `target.acquired` (including `previousTarget`), `target.cleared`,
`sight.declared` and `sight.revoked` are synchronous frozen post-commit receipts;
observer errors do not undo commits, reentrant verbs refuse, and observers must
not mutate linked authorities. No implicit clear event accompanies switching or
sight revocation. The game re-validates sight/hostility/range, then passes the
current target key to `combat.resolve(attackKey, attacker, target)`; combat is
unchanged and does not read targeting automatically.

Like summons, targeting is stateful but deliberately UNSAVED: no snapshot,
restore or manifest entry. On load, discard the old targeting authority and
construct a fresh empty `TargetingSystem({ events })` alongside the restored
graph; re-derive hostility and sight. Restore does not clear an unrelated old
instance for the game. Targeting adds no saved authority; the default manifest has twenty-five entries.
`tests/targeting.test.js` proves the lifecycle and this real save/restore path.

Groups is the eighteenth saved authority added; hotbar made nineteen, slayer made twenty, entities made twenty-one, minds made twenty-two, settlements made twenty-three, mounts made twenty-four, and pets makes twenty-five. Slayer follows the quest-side save seam without linked payout state. Both save and restore orders end with achievements, groups, hotbar, minds, settlements, mounts, pets, then encounters. Subgroups are deferred to a game that wants them.

## Run tests

Use the latest Node LTS (Node 24 or newer). No installs or external dependencies are needed.

```sh
node --test
# or
npm test
```

GitHub Actions runs the full suite on every push to main and on pull requests to main, using the latest Node LTS.

## Core contracts

- Events publish synchronously in subscription order against a snapshot. Subscription changes affect the next publish; listener exceptions are returned as errors, never thrown by publish.
- Clocks expose milliseconds. RealClock wraps the runtime time source; ManualClock only moves forward. Pass a clock to every time-dependent system.
- SeededRandom implements Mulberry32 with a 32-bit integer seed. Its state can be saved and restored for replay; output is in [0, 1).
- SerialIdGenerator emits prefix:serial IDs. Persist its nextSerial together with the owning state; use distinct prefixes for independent generators. It is not a globally coordinated ID service.
- DefinitionRegistry stores isolated, deeply frozen JSON data objects by key; duplicate and missing keys throw. Definitions cannot be mutated behind the registry's back.
- StorageAdapter defines an asynchronous save/load/remove contract for JSON values. MemoryStorage copies on both read and write; missing loads return undefined and remove returns whether a key existed. Durable storage adapters come later.

This is original JavaScript work. The Unreal plugin AkumaVenom/Akuma-RPG-Framework-Plugin-UE5 is capability context only, not a code source. No plugin code or license is incorporated.

Licensing remains an owner decision; no LICENSE file has been added.


## Fishing rides gathering

Fishing is authored gathering data, not a separate gameplay system, just as cooking
rides crafting. See [tests/fishing.test.js](tests/fishing.test.js): river shallows
and deep lake are nodes with fixed stackable catch bundles and independent
cooldowns. An equipped rod supplies a plain equipment stat effect; the node's
existing `statAtLeast` prerequisite reads that live capability. Unequipping the
rod closes the gate. Only rods author that capability in the example; this is
not a native item/tool predicate, durability policy, or a duplicate inventory.
The same ledger carries the catch through a grilled-fish crafting recipe into
consumption and health restoration. Probes remain pure; failed multi-yield
catches grant nothing and start no cooldown. Saved remaining cooldowns rebase
onto the injected clock, not elapsed offline time.

**Bait-per-cast is closed at the pattern boundary.** The example's separate
spot policy supplies an optional stackable bait key; it is NOT a gathering node
field. Without bait policy, the example still calls plain `harvest()` unchanged.
With bait policy, one synchronous `runTransaction` enrolls:

```js
[
  { name: 'Cast river inventory', authority: items, request: [
    { type: 'remove', item: spot.baitKey, count: 1 },
    ...node.yields.map(({ item, quantity }) => ({ type: 'add', item, count: quantity }))
  ] },
  { name: 'Cast river harvest', authority: gathering, request: { nodeKey: spot.nodeKey } }
]
```

Read `node` from `gathering.nodes()`, not a second catch table. Gathering's
additive plan/install/publish surface owns ONLY the cooldown transition and its
ordinary frozen `gathering.gathered` receipt. Its low-level plan is one half of
a harvest: callers MUST pair it with ledger commands granting the exact authored
yields in the SAME transaction. The ledger owns all bait and catch state and
validates final capacity, including room freed by spent bait. Gathering validates
the live rod/stat/level/talent gates and cumulative cooldown state. This split
avoids nested transactions and competing ledger drafts; never call `harvest()`
from a planner, and never enroll the cooldown half alone as a complete cast.

Per the owner's ruling, gathering is the first gameplay system enrolled for this
cast closure because its cooldown and ledger commits are one act. Every install
finishes before any publication. This enrollment order publishes `item.removed`,
the ordinary `item.added` catch events, then `gathering.gathered`; every observer
already sees bait gone, the complete catch, and the spent cooldown. Missing bait
or a failed rod/cooldown/capacity gate names the cast, leaves all state untouched,
and publishes nothing. Repeated gathering enrollment stages cumulative cooldowns;
ordinary harvest mutations are guarded through the final transaction publication.
No transaction-level event or unique-fish import is involved: fish stay stacks.

The appended atomic-cast tests record every relevant notification and assert
outside EventBus callbacks, so observer exception isolation cannot hide a failed
no-window proof. They also cover dry runs, a late refusal after cooldown planning,
a full pack whose bait frees catch space, unchanged unbaited deterministic yields,
and catch/cooldown JSON round-trips. The earlier standalone crafting exchange
remains a boundary counterexample, not the baited-cast implementation.

Remaining seams are rarity rolls (these catches are deterministic, not weighted
tables), depletion/respawn, fishing skill/XP, weather/time gating through the
calendar seam, and the rendering-era minigame. No random policy, new state
authority, save-format label, or fishing production module is introduced here.


## Mail rides items and banking

Mail is authored data composed through items + banking, not a separate gameplay
system, just as fishing rides gathering. See [tests/mail.test.js](tests/mail.test.js).
A sender mints a unique letter with `InventoryLedger.create('letter', data)`
(the public verb is `create`, not `createInstance`). Its isolated JSON object
payload holds at least `{from, body}`, optionally `arrivesAt` and other
game-authored fields. `getInstance(serial).data` and `list()` expose immutable
read views. Letters live beside stacks and coins in the same authority.

A mailbox is an ordinary game-created ledger per owner. Mail owns no ledger,
state, snapshot, or default manifest entry. Deliver with `BankingSystem.transfer`
using the letter's explicit serial; include stacks and currencies in that SAME
request for an atomic package. `preview` validates without delivering. The
original sender-issued serial survives crossings and foreign-prefix persistence.
An intermediate post-office ledger needs two explicit transfers; return-to-sender
is simply a reverse transfer, not a separate verb or delivery mechanism. Games
authorize access before calling banking.

Delivery is instant. An `arrivesAt` field does not delay the transfer or tick
anything: a game compares readable data with its injected manual clock before
presenting the letter. An independently saved mailbox uses a custom ledger
adapter appended to `createDefaultManifest`'s editable output, not a mail
manifest entry. Delivery observers listen to `bank.transferred` or games publish
their own event; there is no native mail event. Presentation is rendering-era.

**Owner-authorized instance-data amendment:** mark a delivered letter read with
`mailbox.updateInstanceData(serial, { ...letter.data, read: true })`.
`InventoryLedger.updateInstanceData(serial, data)` requires an instance held by
that ledger and a valid JSON object. It REPLACES the payload wholesale, never
merges: the game explicitly preserves fields it wants to keep, avoiding hidden
patch policy. Key and serial do not change; identity-like fields inside data
remain only data. Input is deeply copied and returned records/read views are
deeply frozen. Updated data round-trips through the existing ledger snapshot
and mailbox adapter without extra persistence machinery.

The ledger remains the sole identity/data authority for what it holds; read-state
and inscriptions deserve mint-time validation and isolation. The synchronous
`item.updated` event carries frozen `{key, serial, data}` after commit. Observers
must not mutate linked authorities; a throwing listener does not undo the update.
The direct single-ledger verb remains unchanged. Transaction participation
also stages this replacement through the core coordinator; legacy two-ledger
transact commands retain their original vocabulary.

## Durability and repair ride instance data

Durability composes through items + equipment + savegame, not a separate gameplay
system. See [tests/durability.test.js](tests/durability.test.js). The ledger is
the sole wear authority: a game mints a unique sword with authored JSON data
such as {durability: 3, maximum: 3, inscription: {text: 'Keep me'}}. Wear reads
its current data, decrements durability and calls
`items.updateInstanceData(serial, { ...item.data, durability: next })`.
Every tick is a FULL data replacement
