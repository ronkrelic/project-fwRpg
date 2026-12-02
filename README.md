# project-fwRpg

A headless-first, web-based RPG systems framework in plain JavaScript.
The game it will power is untitled; its working title is **PlaceHolder**.

Designed and Made by Relic & Ember Studios

## Principles

- Complete all systems before building any rendering layer.
- The core makes no rendering, camera, or DOM assumptions.
- Keep one authoritative source per kind of state, following a single item ledger pattern. Item definitions identify stackable types; serial IDs identify unique instances. The ledger itself belongs to a later phase.
- Prove every system with automated tests.
- Inject time and randomness into consuming systems; never read ambient time or randomness there.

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

InventoryLedger's fifth additive amendment follows importInstance, transact,
and updateInstanceData. Its planner accepts ordered commands `add`, `remove`,
`removeInstance`, `importInstance`, `changeCurrency` and
`{type:'updateInstanceData', serial, data}`. It reuses disposable ledger drafts,
normal validation, and copy/freeze replacement semantics. No arbitrary mutation
callback or identity-allocating create command is accepted. Existing direct
APIs retain their shapes; the legacy two-ledger transact wrapper retains its
original command vocabulary and delegates ordering to the coordinator.

Banking transfer now enrolls source and destination ledger plans directly plus
a stateless final receipt notification. The bank's own proposal rules, receipt,
ledger event order and `bank.transferred` event stay the same. Banking's existing
tests remain untouched. Coordinator and cross-authority proofs, including one
clearly labeled minimal non-production counter authority, live in
[tests/transactions.test.js](tests/transactions.test.js).

## Status

Twenty-seventh gameplay system: hotbar (abilities and items on the belt, free rebinding, volatile selection, referential integrity) joins targeting (game-asserted directed sight, LOS-enforced acquisition, volatile by design; unsaved like summons) joins groups (exclusive membership, explicit lifecycle, authored roles; leader is a role) joins achievements (authored catalog, per-character earned registry, permanent by design) joins banking (cross-ledger transfers; vaults are ordinary ledgers) joins summons (independent temporary packages; deliberately unsaved) joins consumption (stateless; cooking rides crafting recipe data) joins calendar (stateless) joins conditions joins character identity joins gathering/harvesting joins learned abilities joins factions/reputation joins crafting joins talents/choice joins the save coordinator joins encounters/turn structure joins trading/vendors with authored prices and persistent finite stock joins dialogue with live conditions, ordered effects and persistent story flags joins quests with explicit progression and deferred reward claims, combat resolution, d20-style, resource pools, damage/healing and ability costs, abilities and effects, leveling, equipment, stats and the headless item and inventory ledger, implemented and tested on the Phase 0 core. Worn gear is capacity-free. Remaining gameplay systems come before rendering. No UI, HTML, or Pages deployment is included.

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
instance for the game. All eighteen saved authorities remain unchanged.
`tests/targeting.test.js` proves the lifecycle and this real save/restore path.

Groups is the eighteenth saved authority, after achievements and immediately before encounters in both save orders. Subgroups are deferred to a game that wants them.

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

Fishing is authored gathering data, not a twenty-fourth system, just as cooking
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

Mail is authored data composed through items + banking, not a twenty-fourth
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
The direct single-ledger verb remains unchanged. The fifth additive amendment
also stages this replacement through the core coordinator; legacy two-ledger
transact commands retain their original vocabulary.

## Durability and repair ride instance data

Durability composes through items + equipment + savegame, not a twenty-fifth
system. See [tests/durability.test.js](tests/durability.test.js). The ledger is
the sole wear authority: a game mints a unique sword with authored JSON data
such as {durability: 3, maximum: 3, inscription: {text: 'Keep me'}}. Wear reads
its current data, decrements durability and calls
`items.updateInstanceData(serial, { ...item.data, durability: next })`.
Every tick is a FULL data replacement/copy/freeze, not an incremental framework
wear verb. Games preserve other fields explicitly and validate their own wear
shape, bounds, maximum and action policy; JSON validation does not impose those
domain rules. Immutable old read views stay old; read again for current wear.

Broken means durability <= 0 on the ITEM, not a condition on the character.
The example gate resolves `equipment.get('hand')` to a serial, then reads
`items.getInstance(serial).data` before allowing a swing. Missing gear or spent
wear refuses without writes. Like fishing's equipped-rod convention, this is
game policy, not an automatic combat hook. Broken gear stays equipped, retains
its modifiers and capacity exemption, and can still be used by an ungated
caller. Games must route the relevant actions through their chosen policy.
No duplicate broken flag or character condition is maintained.

Repair reads the original instance and replaces its data with durability reset
to the authored maximum. Key, serial, inscription and equipped assignment
survive; no destroy/re-mint is involved. Wear and repair both publish synchronous
frozen `item.updated` records after commit. Listeners may read committed state,
not mutate linked authorities; listener failure is not rollback. Worn and broken
instances survive JSON save/restore through the existing items manifest entry
beside all seventeen default authorities, with no durability adapter or new
save-format label. Swap the restored graph together as usual.

**Atomic material-cost repair is closed.** The appended paid-repair pattern in
[tests/durability.test.js](tests/durability.test.js) reads a game-authored material
table and enrolls one ledger operation in one `runTransaction`:

```js
[{ name: 'Repair ' + serial, authority: items, request: [
  ...rule.materials.map(({ item, quantity }) => ({ type: 'remove', item, count: quantity })),
  { type: 'updateInstanceData', serial, data: completeRepairedData }
] }]
```

The complete replacement spreads unrelated current instance data, removes the
example's wear field, sets the authored repaired durability and clears broken.
It does not mint a serial, replace the item, touch equipment, or derive a second
stat authority. The ledger plans every material debit and the whole payload
before installation. Insufficient materials or invalid data name the repair and
leave the broken sword, materials, equipment and stats untouched, with no events.
Success installs once, then publishes ordinary `item.removed` events in authored
material order followed by `item.updated`. Recording observers see the materials
debited AND the sword already repaired from the very first notification; the old
two-commit window never opens. The repaired payload and original serial still
round-trip through the existing ledger snapshot/restore path.

The earlier direct remove-then-update test remains an explicit counterexample:
those separate calls are still TWO commits. The new compound repair, not that
counterexample or a generic transaction dry run, proves the closure. Free repair
and the original wear/broken/gate/persistence tests remain unchanged. Crafting
still exchanges stacks; unique outputs and existing-serial edits are not recipe
vocabulary. Repair required no production change; only gathering gained additive
transaction participation for the fishing closure. No save-format version or
migration, manifest entry, dependency, or transaction-level event was added.
