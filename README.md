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

Twenty-third gameplay system: banking (cross-ledger transfers; vaults are ordinary ledgers) joins summons (independent temporary packages; deliberately unsaved) joins consumption (stateless; cooking rides crafting recipe data) joins calendar (stateless) joins conditions joins character identity joins gathering/harvesting joins learned abilities joins factions/reputation joins crafting joins talents/choice joins the save coordinator joins encounters/turn structure joins trading/vendors with authored prices and persistent finite stock joins dialogue with live conditions, ordered effects and persistent story flags joins quests with explicit progression and deferred reward claims, combat resolution, d20-style, resource pools, damage/healing and ability costs, abilities and effects, leveling, equipment, stats and the headless item and inventory ledger, implemented and tested on the Phase 0 core. Worn gear is capacity-free. Remaining gameplay systems come before rendering. No UI, HTML, or Pages deployment is included.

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

