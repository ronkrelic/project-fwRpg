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

## Status

Twenty-fourth gameplay system: achievements (authored catalog, per-character earned registry, permanent by design) joins banking (cross-ledger transfers; vaults are ordinary ledgers) joins summons (independent temporary packages; deliberately unsaved) joins consumption (stateless; cooking rides crafting recipe data) joins calendar (stateless) joins conditions joins character identity joins gathering/harvesting joins learned abilities joins factions/reputation joins crafting joins talents/choice joins the save coordinator joins encounters/turn structure joins trading/vendors with authored prices and persistent finite stock joins dialogue with live conditions, ordered effects and persistent story flags joins quests with explicit progression and deferred reward claims, combat resolution, d20-style, resource pools, damage/healing and ability costs, abilities and effects, leveling, equipment, stats and the headless item and inventory ledger, implemented and tested on the Phase 0 core. Worn gear is capacity-free. Remaining gameplay systems come before rendering. No UI, HTML, or Pages deployment is included.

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

Boundaries remain explicit: gathering gates support level, stat and talent
requirements, not bait-item ownership. Harvest does not consume bait. A normal
crafting recipe can exchange bait for fish atomically, but it has no spot
cooldown; calling crafting and gathering separately is not an atomic cast.
Bait ownership/consumption tied to a cast therefore remains a seam, alongside
rarity rolls (these catches are deterministic, not weighted tables),
depletion/respawn, fishing skill/XP, weather/time gating through the calendar
seam, and the rendering-era minigame. No random policy, new state authority,
save-format label, or fishing production module is introduced here.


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
This is a purely additive single-ledger verb: the transaction/draft command set
is unchanged. Any future two-ledger atomic edit needs a separate owner ruling.
