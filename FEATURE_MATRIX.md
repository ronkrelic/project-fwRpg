# Feature matrix

Coverage is headless framework capability, not a rendered game or promised API.
The repository had no feature-matrix file at the build baseline; this index uses
Done/Todo labels matching the README. Patterns are composition, not extra systems.

| Capability | Status | Authority / coverage |
| --- | --- | --- |
| Slayer tasks | Done | [SlayerSystem](src/systems/slayer.js): authored assignments, thin matching kills, completed-unclaimed status, claim/cancel, streak, transaction participation, twenty-two-entry save manifest; [tests](tests/slayer.test.js) and [whole graph](tests/savegame.test.js). |
| items | Done | Item definitions, stack counts, unique serials, currencies and capacity in one inventory ledger. |
| stats | Done | Authoritative base values and modifier recipes, with computed values derived on read. |
| equipment | Done | Slot assignments linking ledger instances to stat effects; worn gear is capacity-free. |
| leveling | Done | XP, authored level thresholds and ordered growth of stat bases. |
| abilities | Done | Authored abilities and effects, timed lifetimes, cooldowns and preflighted pool costs. |
| pools | Done | Current resources, explicit damage/healing, regeneration and payment against stat-derived maxima. |
| combat | Done | Stateless d20 attack and saving-throw resolution over injected stats, pools and randomness. |
| quests | Done | Explicit objective progression, stage transitions and deferred ordered reward claims. |
| dialogue | Done | Per-character conversations with live conditions, ordered effects and persistent story flags. |
| trading | Done | Authored vendor prices, buying/selling and persistent finite stock. |
| encounters | Done | Initiative, turn order and encounter lifecycle without duplicating combat or health. |
| savegame | Done | Ordered snapshot composition and fresh-authority restore through an editable manifest. |
| talents | Done | Authored choices, points and prerequisites, with effects owned by stats. |
| crafting | Done | Stateless stack exchanges through authored recipes and live prerequisite gates. |
| factions | Done | Explicit reputation changes and standings, with ranks derived from authored thresholds. |
| learned | Done | Permanent per-character ability knowledge with authored learning gates. |
| gathering | Done | Authored stack yields, live prerequisites and explicit remaining-cooldown state. |
| character | Done | Permanent name, race and class identity with flat stat packages. |
| conditions | Done | Per-character affliction/blessing lifetimes and stacks, with explicit settlement and round advancement. |
| calendar | Done | Stateless authored day, season and phase interpretation of the injected clock. |
| consumption | Done | Stateless item consumption applying authored pool and condition packages. |
| banking | Done | Atomic cross-ledger transfers; vaults and guild banks are ordinary game-owned ledgers. |
| achievements | Done | Authored catalogs and permanent per-character earned trophy cases, not progress counters. |
| groups | Done | Exclusive party/raid membership, explicit lifecycle and authored roles; leader is a role. |
| targeting | Done | Volatile target intent and game-asserted directed sight, required for acquisition; deliberately unsaved. |
| hotbar | Done | Ability/item pointers with free rebinding and referential integrity; bindings persist, selection does not. |
| summons | Done | Independent temporary runtime packages using existing authorities; deliberately unsaved. |
| Fishing pattern | Done | Gathering data with rod gates, deterministic catches and atomic bait/catch/cooldown composition. |
| Mail pattern | Done | Unique letter data and atomic banking packages between ordinary mailbox ledgers. |
| Durability pattern | Done | Game-authored instance wear, action gates and free or atomic material-cost repair without replacing serials. |
| Cooking-as-crafting-data pattern | Done | Ordinary recipes produce edible stacks consumed through authored packages. |
| Host boundary (networking-era foundation) | Done | [Contract](src/hosts/contract.js), [LocalHost](src/hosts/local-host.js) and [TickRunner](src/hosts/tick-runner.js): plain-data FIFO wishes, authored validation/hooks, ordinary events and SaveGame snapshots; zero networking. Hosts are not systems and own no truth: still 33 systems / 25 saved authorities. [Replication](src/hosts/replication.js) and [sessions](src/hosts/sessions.js) add frozen sequenced envelopes, gap detection, snapshot/live-tail catch-up, exclusive entity binding/reconnect and sender-side authored interest filtering through injected send/onReceive callbacks. Session state is unsaved and owns no truth. [Hand-written RFC 6455 transport](src/hosts/transport/websocket.js) adds a Node-only built-in-module server/client and JSON seam adapter, with [real loopback/codec proofs](tests/websocket.test.js); browser clients use native WebSocket. The whole repo remains zero-dependency. [ServerHost](src/hosts/server-host.js) composes the authoritative Node-only online host for the initial 30-40 concurrent-player target: required game validation, trusted identity binding, private operation-named refusals, sender filtering, reconnect snapshots/tail and graceful close; explicit ticks and SaveGame-only truth. [Real-socket host proofs](tests/server-host.test.js) include 40 concurrent players and Node native WebSocket. [ConsensusHost](src/hosts/consensus-host.js) adds the 2-4 player true-peer deterministic lockstep co-op core: unanimous input observations, canonical batches, seed/start handshake, SaveGame fingerprints, majority resync from the last agreed boundary, authored persistent-dissent drops and honest no-majority termination. Versioned join/departure requires explicit local approval and unanimous confirmation. [Complete-world IPv4 proofs](tests/consensus-host.test.js). No host owns durable truth. The browser WebRTC adapter and signaling (our WebSocket relay versus copy-paste codes) remain browser-era future work. [Host tests](tests/hosts.test.js); [session proofs including 40 fake clients](tests/replication-sessions.test.js). |
| Core transaction coordinator | Done | Synchronous plan/install/publish ordering, cumulative authority plans, dry runs and guarded publication without new saved state. |
| Spawning (entity registry) | Done | [EntityRegistry](src/systems/entities.js): explicit spawn/retire, skeletal identity/kind records, current-population readers, ordinary events and durable serial continuation; twenty-first saved authority, restored first. No automatic placement/respawn policy or minds. [Tests](tests/entities.test.js) and [whole graph](tests/savegame.test.js). |
| AI/NPC behavior | Done | [MindSystem](src/systems/minds.js): kind-keyed registered behavior graphs, deterministic plain-fact guards, static intent data only, explicit think, per-entity saved cursors and silent retirement cleanup. Twenty-second saved authority, after entities; no autonomous actions or memories. [Tests](tests/minds.test.js) and [whole graph](tests/savegame.test.js). |
| Settlements | Done | [SettlementSystem](src/systems/settlements.js): independently minted identities, editable authored records, live many-to-many population rosters, silent retirement cleanup and immutable dialogue-gated service catalogs with opaque parameters/provider names. Twenty-third saved authority, after entities; no tombstones or transaction enrollment. [Tests](tests/settlements.test.js) and [whole graph](tests/savegame.test.js). |
| Mounts | Done | [MountSystem](src/systems/mounts.js): durable one-owner-per-live-population-mount bonds, unlimited owner stables, opaque editable cargo, frozen ordinary receipts and silent retirement cleanup. Twenty-fourth saved authority, after entities, with fresh silent restore; riding/motion remain game-side and battle pets separate. [Tests](tests/mounts.test.js) and [whole graph](tests/savegame.test.js). |
| Battle pets | Done | [PetSystem](src/systems/pets.js): one owner per live population pet, unlimited owner collections, opaque editable cargo, saved swappable active selection, ordinary frozen receipts and silent retirement cleanup. Twenty-fifth saved authority after entities, fresh silent restore with corrupt-selection refusal; battles remain game-side. [Tests](tests/pets.test.js) and [whole graph](tests/savegame.test.js). |
| NPC player-level scaling pattern | Done | Dissolved into entities + leveling events + stats, with game-authored policy only. [Proofs](tests/npc-scaling-pattern.test.js): independent NPC bases, existing modifiers, level-event subscription, readers and JSON restore; no new system or saved authority. |
| World interaction dispatcher | Done | Dissolved into entities + minds with dialogue-dialect fact gates and game-owned spatial selection, verb routing and effects. [Proofs](tests/world-interaction-pattern.test.js): two kinds, permission/refusal, one edge per think, no accumulation and JSON restore; no new system or saved authority. |
