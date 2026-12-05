# project-fwRpg

A headless-first, web-based RPG systems framework in plain JavaScript.
The game it will power is untitled; its working title is **PlaceHolder**.

Designed and Made by Relic & Ember Studios

We wake worlds.

## Principles

- Complete all systems before building any rendering layer.
- The core makes no rendering, camera, or DOM assumptions.
- Keep one authoritative source per kind of state, following a single item ledger pattern. Item definitions identify stackable types; serial IDs identify unique instances. The ledger is implemented in `src/systems/items.js`.
- Prove every system with automated tests.
- Inject time and randomness into consuming systems; never read ambient time or randomness there.

## Public canon and the storage seam

The public canon is authored as **literal SQLite-dialect SQL** in [canon/](canon/),
shared by solo, co-op and online play. These hand-editable files are the sole
source of authored content, in the world-database tradition: the framework owns
the shape of the world, not an invented game world. No test example is public
canon. This is not a save format and creates **no system or saved authority**:
the census stays **33 systems / 25 saved authorities**. Live state remains with
its existing STAT/ledger authorities; no save manifest or serialized shape changes.

[The storage seam](src/storage/canon.js) is a plain-JavaScript ES-module contract:
`canon.get(kind, id)`, `canon.has(kind, id)`, `canon.ids(kind)` and `canon.kinds()`.
Required missing content throws an error naming kind/id. Reads are parameter-bound,
detached, deeply frozen JSON; identifiers are never SQL fragments.
`canonRegistry(canon, kind)` supplies a read-only get/has view to systems that
already consume registries. Systems never speak SQL. Existing registration and
validation APIs remain available for isolated unit fixtures and game composition;
they are not a second shipped public canon. The seam is an adapter, not another
truth/state owner or saved-state store.

[The production loader](src/storage/default-canon.js) loads the explicit
[schema-first file list](src/storage/canon-files.js) once at module initialization.
Node reads module-relative SQL using its built-in filesystem API; browsers fetch
module-relative SQL from the same origin. WASM is embedded locally, so neither
path downloads an engine. Initialization is asynchronous (top-level await), then
gameplay reads stay synchronous. Serve the repository module/SQL paths with the
proper MIME types; this does not deploy a playable browser client.

LocalHost, ServerHost and ConsensusHost expose the same read-only `host.canon`
reference, backed by the same loader. The submit/subscribe/tick/snapshot contract
is unchanged. Hosts do not copy, save, replicate or close canon. Restore rebuilds
live authorities as before; canon is authored input, not a save authority.
A real server application/external database is a later build, in its own in-repo
directory and package.json. No such application or rendering work is added here.

### Canon layout and migration

- `canon/schema.sql` defines a kind/id primary key and complete JSON-object
  payload, preserving arbitrary existing fields, arrays, numbers and nulls.
- `canon/factions.sql` preserves the five original rank thresholds/labels
  (including the null lower-bound sentinel), initial standing and bounds from
  `src/systems/factions.js`.
- `canon/talents.sql` preserves the original one-point-per-level default
  (including level one) from `src/systems/talents.js`.
- `items.sql`, `mounts.sql`, `pets.sql`, `npcs.sql`, `skills.sql` and `abilities.sql`
  are explicitly empty production domains, ready for authored inserts. No
  production rows existed to migrate in these domains.

The exported DEFAULT_RANKS and DEFAULT_POINTS_BY_LEVEL remain compatible frozen
views, now read from SQL rather than duplicate literals. Faction initial/bounds
also resolve through the seam. Framework policy constants (protocols, scheduler,
save manifest) stay code, not world content. No standalone plain-data canon files
existed to delete. Existing test-local definitions and behavioral assertions are
untouched. To add content, hand-edit domain SQL and register new domain paths in
the file list; do not generate a second JSON/JS catalog.

### Fenced SQLite dependency exception

The repo's **only third-party dependency** is vendored **sql.js 1.13.0 / SQLite
WASM**, confined to [vendor/sqlite/](vendor/sqlite/NOTICE.md). It exists solely for
in-memory loading and querying of canon SQL in Node and browsers. Only the storage
adapter imports it; game systems and hosts may not import the engine or execute
SQL. After trusted SQL loading/validation, the database is query-only and its
handle is private. No persistence, OPFS, IndexedDB, runtime CDN, npm dependency,
lockfile or other library is introduced. The zero-dependency rule remains in
force everywhere outside this explicitly approved exception.

The official SQLite WASM build was evaluated: it is browser-first, whereas sql.js
explicitly documents Node and browser in-memory operation with the same API. That
fits this build without worker/OPFS machinery. The exact pin, upstream hashes,
base64 packaging of unmodified WASM, narrowly documented ES-module/no-DOM-loader
adaptations and full upstream MIT notice are in the vendor notice. That third-party
notice is not a framework license; no LICENSE file has been added.

[Canon/engine tests](tests/canon.test.js) exercise real vendored WASM in Node,
SQL loading, exact migrated values, source-named SQL failures, missing IDs,
immutable reads and lifecycle. [Three-host proofs](tests/canon-hosts.test.js)
construct each host and check the same canon without adding snapshot state.
Browser runtime initialization/query-only was smoke-tested during packaging;
full served-repository browser asset loading/deployment is not an automated
browser integration proof yet. No rendering is needed to add that later proof.

## Networking era: the host boundary

The first piece is [the host contract](src/hosts/contract.js),
[LocalHost](src/hosts/local-host.js) and [TickRunner](src/hosts/tick-runner.js).
The game submits plain-data wishes, receives ordinary events and snapshots,
and advances ticks through one face; it never talks to a network. The direction
in this same repo is LocalHost for solo (in-process, zero network), ConsensusHost
for 2-4 player deterministic P2P co-op, and ServerHost for 30-40 player authoritative
online play. LocalHost, ServerHost and ConsensusHost are implemented.
No new gameplay system is introduced; the Node-only transport is separate below.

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
onReceive(callback) returning unsubscribe; disconnect is explicit. Authentication
and application authorization remain the game server's responsibility.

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

The third build adds a hand-rolled [RFC 6455 WebSocket transport](src/hosts/transport/websocket.js)
with [codec and real localhost socket proofs](tests/websocket.test.js). The whole
transport preserves the zero-dependency law; the sole repo-wide exception is the
vendored canon engine documented above. package.json has no dependencies. This is
the first deliberately **Node-only, server-side** module; nothing browser-facing
imports it. Browser clients use the platform's **native WebSocket**, never this
Node connector. The fourth and fifth builds below supply the two network hosts.

The transport exports pure frame/fragmentation codecs, HTTP upgrade acceptance,
attachWebSocketServer(httpServer, onConnection, options), a bounded connection
wrapper, and connectWebSocket(wsUrl, options) for Node testing/tooling. Use
jsonTransport(connection) for the existing synchronous send/onReceive seam.
Application code owns origin/authentication policy (the authorize callback),
trusted session identity and disconnect wiring. No transport state is saved.
The default message limit is 1 MiB, the outbound queue is bounded at 4 MiB,
and incomplete close handshakes have a one-second destruction deadline. Masks
and handshake nonces use injectable Node cryptographic entropy; codecs remain
pure. This minimal connector supports ws://, not TLS, extensions, compression or
subprotocol negotiation; put production TLS termination in front of the server.
The census remains **33 systems / 25 saved authorities**.


The fourth build adds [ServerHost](src/hosts/server-host.js), the authoritative
**online** host: one Node.js process, one world, initially **30-40 concurrent
players**. It composes the same contract and TickRunner with SessionManager,
replication envelopes and the hand-written WebSocket JSON adapter. It is not an
organ or another saved authority. The separate **2-4 player peer-to-peer
deterministic lockstep co-op** leg is ConsensusHost in the fifth build below; it
is NOT this authoritative online build.

Construct ServerHost with {events, savegame, clock, entities, applyWish, hooks?,
validateWish, snapshotRecords, view, topics?}. Its submit/subscribe/tick/snapshot
face matches LocalHost. Every client wish passes the synchronous authored
validateWish(wish, binding) lane before FIFO enqueueing; trusted in-process submit
uses binding=null. Wishes are detached/frozen. The game must authorize operations,
amounts and actor ownership, and recheck time-sensitive permissions when applying
if needed. A real deployment **authors validation and interest policy; never trust
client claims**. Missing validation/view callbacks are constructor errors.

The caller owns its HTTP server and calls host.attach(server, {identify,
transport?}). identify(req) must authenticate and return authorized {id, character}
for an EXISTING character; this is not a wire join command. Author origin/TLS,
authentication, rate limiting and deployment resource policy on the game side.
Connections bind to SessionManager; clean/unclean death never deletes characters.
Reconnect uses the same trusted identity, a fresh ReplicationReceiver, a current
filtered snapshot, and subsequent visible tail (not replay of disconnected history).

snapshotRecords() projects granular records, and pure boolean
view(record, binding, kind) filters them and events BEFORE transmission. Use
host.publish(committedPicture), or select explicit ordinary bus topics via topics
(which replicates {topic,payload}); host.subscribe still sees ordinary bus events.
Refusals travel only to the submitting socket as {type:'refusal',operation}; route
these separately from versioned replication messages. Policy exceptions expose no
internal error text. A bad connection cannot change another session's authority.

There is **no host timer or framework loop**. Future game-side server main chooses
when to call tick(ms); the starting FIFO batch runs, public clock.advance(ms) runs,
then hooks. New wishes submitted during a tick wait for its successor. Finish the
wanted ticks, call stop() (default RFC close 1001, going away), then snapshot().
Stop detaches upgrades/submissions and replication subscriptions, leaving the HTTP
listener caller-owned and world savable. Accepted pending wishes are not silently
cancelled: explicit tick remains available after stop to drain them without taking
new submissions. Transport close-handshake deadlines belong to the transport only.

ServerHost.restore(save, {savegame, services?, compose}) delegates to public
SaveGame.restore and constructs a NEW host from compose(restoredAuthorities).
The game rebuilds ALL closures, SaveGame and linked services against the fresh
graph, just as for LocalHost; sessions, queued wishes and sequence cursors do not
survive. There is no save-manifest extension: still **33 systems / 25 saved
authorities**, and clock/random restoration remains authored game policy.
[Real-socket ServerHost proofs](tests/server-host.test.js) exercise FIFO, private
refusals, sender filtering, reconnect, death during ticks, a 40-client online smoke,
Node's native WebSocket, save round trips and seeded byte-identical snapshots.
This smoke is not an Internet load/latency, TLS, persistence or deployment benchmark.


The fifth build adds [ConsensusHost](src/hosts/consensus-host.js), the **2-4 player
peer-to-peer deterministic lockstep co-op** leg. These are **true peers**: every
machine processes the canonically sorted roster's frozen input batches, and every
live peer confirms the same complete observation vector before a tick executes.
After each tick the peers exchange collision-free canonical fingerprints derived
from SaveGame serialization (including transient replay clock/RNG metadata).
Agreement is silent. No peer is a permanent server or can authorize a tick alone.

The referee rule is explicit: on desync, rewind to the last snapshot everyone
agreed on; the strict majority's snapshot wins and the minority resyncs through
public SaveGame.restore plus fresh composition. Repeated dissent reaches the
**authored maxDisagreements threshold** and drops that peer, with surviving peers
confirming the new membership. A 2-2 split has no majority. Persistent 1-1
(two-player) disagreement ends the session loudly and honestly: **no winner**.
Thresholds are constructor policy, not hardcoded gameplay values.

Construct with {id, session, peers, maxDisagreements, restore, events, savegame,
clock, random, applyWish, hooks?, validateWish?}. random is the existing
SeededRandom public snapshot/restore service; starting seed contributions combine
in roster order and every peer confirms the shared starting snapshot. restore(save,
{time, random}) returns an entirely fresh composed graph, rebuilding all services
and callbacks. Host subscriptions rebind to that graph. Hosts still own **no
durable truth**: **33 systems / 25 saved authorities**, unchanged save manifest.
Checkpoints, seed exchange, roster versions and lockstep state are unsaved.

Bind an authenticated peer ID to the same injected send(message)/onReceive(callback)
seam as ServerHost's JSON transport. Supply a full mesh; no transport or Node module
is imported by ConsensusHost. tick(ms) is explicitly driven: missing inputs return
{waiting:true,...}, not an executed tick. A numeric return counts provisionally
executed wishes; status().agreedTick advances only after every peer confirms the
fingerprint report vector. Do not present provisional system events as irreversible
external effects. Equivocation stops loudly rather than silently authorizing inputs.
No ambient timer elects a leader or removes a stalled player.

For join/departure, membership(nextPeers) produces a ticket from the last agreed
checkpoint. Trusted game code must approve that same ticket locally with
reconfigure(ticket) on EVERY survivor; the joining host receives it as resume.
Never auto-approve a membership from wire data. New membership is versioned and
unanimously confirmed before more inputs execute. Unconfirmed work is abandoned
on reconfiguration; resubmit desired wishes. An unclean departure is not awaited
once the survivors explicitly agree to remove it. The game chooses stall policy.

[Complete-world real-loopback proofs](tests/consensus-host.test.js) cover 2/3/4
peers, opposite arrival orders, shared seed replay, tamper recovery, authored drops,
1-1/2-2 honest termination, join, unclean departure and save-residue exclusion.
There is deliberately **NO WebRTC in this build**: Node cannot run the browser's
WebRTC capability. The **browser-side WebRTC adapter** and **signaling choice**
(small relay over our own WebSocket transport versus copy-paste join codes) are
explicit **future work with the browser era**, not part of this co-op core.
This is not an Internet latency/load, hostile-majority, authentication or deployment
proof; trusted binding and local membership approval remain application policy.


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

Use the latest Node LTS (Node 24 or newer). No installs are needed; the sole
third-party runtime is the already-vendored canon SQLite engine documented above.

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
The original wear example maintains no duplicate broken flag or character
condition; the paid-repair fixture below also carries an explicit game-authored
`broken` data field, not a separate framework authority.

Repair reads the original instance and replaces its data with durability reset
to the authored maximum. Key, serial, inscription and equipped assignment
survive; no destroy/re-mint is involved. Wear and repair both publish synchronous
frozen `item.updated` records after commit. Listeners may read committed state,
not mutate linked authorities; listener failure is not rollback. Worn and broken
instances survive JSON save/restore through the existing items manifest entry
as one of the twenty-five default authorities, with no durability adapter or new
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

## Slayer tasks

Instantiate `SlayerSystem({ events })` from `src/systems/slayer.js`.
`assign({ kind, required, reward })` accepts game-authored JSON; NPC selection is
outside the framework. `recordKill(kind)` counts one matching kill only while
that assignment is live. Unmatched kills and kills without a live task return
false without history or events. Completion retains the same task as
`completed-unclaimed`; a second assign refuses until claim or cancel.
`claim()` returns the detached frozen reward payload, clears the slot and
increments `streak`. It never grants inventory. `cancel()` abandons either task
status and resets the streak. Read `task`, `streak`, or a detached `snapshot()`.

For atomic payout capture `slayer.task.reward` first, then call
`runTransaction([{ name: 'claim', authority: slayer, request: { type: 'claim' } },
{ name: 'reward', authority: items, request: [{ type: 'add', item: reward.item,
count: reward.count }] }])` for a game-authored reward of that shape. Slayer is
blind to its meaning: the game translates any other payload into the appropriate
authority requests. Never call ordinary claim before this transaction. Cancel
can similarly enroll `{type:'cancel'}`; assignment and kill support
`{type:'assign',task}` and `{type:'recordKill',kind}`. Planning refuses before
any installation or publication, including a failed inventory reward plan.

Ordinary frozen receipts are `slayer.assigned`, `slayer.progressed`,
`slayer.completed`, `slayer.claimed` and `slayer.cancelled`; transactions
publish these same events only after every participant installs. Assignment,
progress and completion carry the task; claim/cancel carry `{task,streak}`.
Claim and cancel observers see the open slot. The twentieth default saved
authority preserves live/completed-unclaimed task data and streak without
replaying kills or paying rewards. Restore services are `slayer: {}`; the
savegame coordinator supplies the staged events bus.

The one TODO capability above remains unbuilt. See [FEATURE_MATRIX](FEATURE_MATRIX.md)
for the implementation coverage index and [slayer tests](tests/slayer.test.js)
for executable lifecycle and transaction contracts.

## Entity registry (spawning)

Instantiate `EntityRegistry({ events })` from `src/systems/entities.js` once per
world. `spawn(kind)` always mints for game-authored plain JSON kinds (usually
strings); no definition table or gameplay gate is consulted. It returns a new
identity. `retire(identity)` removes it, refusing unknown identities with the
operation name. Records are exactly `{identity, kind}`: variation is a kind,
not a payload. The ordinary frozen `entity.spawned` and `entity.retired`
receipts carry that skeletal record after the population changes.

`lookup(identity)` returns the immutable record or null; `exists(identity)`,
`count()` and `countsByKind()` read only the current population. Counts by kind
are a plain-data array of `{kind, count}`, structurally grouping JSON kinds
without coercing them into object keys. Nothing counts or retains the dead.

The twenty-first default saved authority, `entities`, persists the population
and the core serial generator's prefix/nextSerial, even for an empty world.
Fresh restore is silent and runs first, before potential reference holders;
all prior relative orders and encounters-last are preserved. Supply restore
services `entities: {}`. As with item serials, the allocator never wraps and
invalid non-JSON input is outside the data contract. Never share its generator
with another authority or rewind a saved lineage's counter.

The entity authority deliberately adds no transaction enrollment, targeting/encounter/
summons integration, placement, respawn timer, payload or exit reason. Minds live
in their separate authority described below.
Games author every birth and exit. Future systems can reference these identities
without becoming a second existence authority. See [entity tests](tests/entities.test.js)
and the [whole-world save contracts](tests/savegame.test.js).

## Minds: explicit perception, static intent

Import `MindSystem` and `registerBehavior` from `src/systems/minds.js`.
Behaviors follow the existing validated registration-helper/DefinitionRegistry
pattern, not a new per-call definition table. A behavior key IS the entity kind.
DefinitionRegistry uses string keys; missing behavior (including non-string kinds)
refuses loudly when thought with. States may be an array or a key-to-state map,
with each map key equal to its state's key, like dialogue nodes.

`registerBehavior(registry, { key: 'rat', entry: 'idle', states: [
  { key: 'idle', intent: { verb: 'wait' }, transitions: [
    { next: 'alert', conditions: [{ type: 'flag', flag: 'danger' }] }
  ] },
  { key: 'alert', intent: { verb: 'attack' } }
] })` authors a graph. Construct `new MindSystem({ registry, entities, events })`
and call `think(identity, { flags: { danger: true } })` to receive
`{ verb: 'attack' }`. Minds choose the verb; the world chooses the object.
Intents are exactly the state's static JSON, copied and frozen: no templates,
fact substitution, effects, combat/dialogue execution, memories, timers, random
choices or framework loop. The game authors facts and explicitly calls think.

First think starts at entry and may follow the first matching transition.
Each call takes at most one edge, conditions ANDed; no matching edge retains the
current state. Self edges do not emit duplicate transition receipts. The plain
data guard dialect matches dialogue: flag, statAtLeast/statAtMost, hasItem,
currencyAtLeast, questActive/questCompleted/questNotStarted. Perception supplies
`flags`, `stats`, `items`, `currencies` maps and `activeQuests`,
`completedQuests` arrays. Missing facts do not match; questNotStarted requires
both arrays, so absent knowledge never asserts a negative world fact. Flag
values compare strictly; an omitted comparison means true, not truthy.
Minds consult only the entity population, never other gameplay authorities.

`mind.transitioned` is an ordinary frozen post-commit receipt
`{ identity, kind, previous, state }`; initial entry has previous:null. The
ordinary `entity.retired` subscription silently deletes that identity's cursor.
Unknown, retired and non-population identities refuse with `minds.think` named.
A kind without behavior or a saved state removed from edited behavior data also
refuses instead of silently resetting or repeating an old action.

The twenty-second saved authority, `minds`, stores only
`{ states: [[identity, stateName], ...] }`. It restores fresh and silently after
entities and before the final encounters binding; all earlier relative manifest
orders remain unchanged. Supply `services.minds = { registry, events }` with the
ordinary subscription bus. The coordinator binds the freshly restored entity
authority, not an old population supplied by the game. Like hotbar, future
subscriptions use that ordinary bus while restore publication stays silent.
Swap restored world references together, as for the other authorities.
Thinking touches one authority, so no transaction-coordinator enrollment.
See [minds tests](tests/minds.test.js) and [whole-world tests](tests/savegame.test.js).


## Settlements

Instantiate `SettlementSystem({ entities, events })` from
[src/systems/settlements.js](src/systems/settlements.js). A settlement is not a
population entity: `found({ name, kind, ...cargo })` mints its own durable
identity and returns it. `update(identity, data)` replaces authored record data
without changing identity, roster or catalog. `lookup(identity)` reads that record.
`dissolve(identity)` removes all live state and emits one ordinary receipt,
never retaining a tombstone or reusing a serial.

`join(settlement, entity)` and `leave(settlement, entity)` own unweighted
many-to-many belonging. Only live EntityRegistry identities may join; missing
memberships refuse on leave. No ranks, roles, exclusivity or primary residence.
`members(settlement)` and `settlements(entity)` read both directions;
`count()` counts towns, `count(settlement)` counts its members, and
`counts()` derives current settlement/membership-edge/service totals.
Ordinary entity retirement silently removes memberships everywhere.

`offer(settlement, { name, gate?, providers?, parameters? })` copies an
immutable catalog entry; duplicate names refuse. Remove with
`remove(settlement, name)` before reauthoring it. `gate` is an ANDed array
of dialogue-dialect conditions. `services(settlement, facts)` uses the same
plain fact maps/quest arrays as minds, hiding entries with unsatisfied gates.
Provider references are names only, never dereferenced. Parameters and record
cargo are opaque plain JSON: preserved in value, never interpreted or templated.
Readers and receipts are frozen; snapshots are detached plain data.

The twenty-third default saved authority restores after entities with fresh
population links and an ordinary future-retirement subscription, silently.
Allocator continuation survives even empty saves. No transaction enrollment or
other gameplay system's state is involved. Contracts live in
[settlement tests](tests/settlements.test.js) and the
[whole-world save fixture](tests/savegame.test.js).

## Mount bonds

Import `MountSystem` from `src/systems/mounts.js` and construct it with
`{ entities, events }`. A mount is a live population individual; the owner is
opaque game-authored plain data, not a population lookup. `bond(owner, mount, cargo)`
refuses an unknown or already-bonded mount. Any number of mounts may share an
owner. `update(mount, cargo)` replaces cargo in place; no framework operation
interprets trust, names or other cargo fields. `release(mount)` removes the whole
bond without history, leaving the living mount free to bond again.

`lookup(mount)` returns a frozen `{ owner, mount, cargo }` record or null;
`ownerOf(mount)` returns its owner or null (use lookup to distinguish a null
owner). `mounts(owner)` returns frozen bond records in bond order; `count()`
counts all bonds and `count(owner)` counts that owner's stable. Owner comparison
is structural plain-data equality without coercion. Inputs and snapshots are
detached; authored cargo survives JSON save/restore verbatim.

Ordinary frozen `mount.bonded`, `mount.released` and `mount.updated` receipts
follow committed state. Update receipts contain `{ mount, previous, data }`;
bond/release receipts contain the bond record. Retirement silently drops only
the retired mount's bond. The twenty-fourth saved authority restores after
entities with fresh population links and the ordinary subscription bridge.
There is no riding state, motion/space, pet behavior, allocator, transaction
enrollment or history here: battle pets are a separate authority.
[Contract tests](tests/mounts.test.js) and [whole-world proofs](tests/savegame.test.js).

## Battle pets

Import `PetSystem` from `src/systems/pets.js` with `{ entities, events }`.
Taming is the game's name for `bond(owner, pet, cargo)`: the pet must be a
living population individual and may have only one owner; owners are opaque
plain data and may bond any number of pets. Cargo is authored data, copied
verbatim and never interpreted. `update(pet, cargo)` re-authors it in place.

`select(owner, pet)` requires that owner's bond and swaps freely. Unlike
hotbar selection, `active(owner)` is a saved fact returning an identity or null.
`lookup(pet)` returns the frozen `{ owner, pet, cargo }` bond or null;
`ownerOf(pet)`, `pets(owner)` and `count(owner)` derive owner views;
`count()` counts all bonds. Use lookup to distinguish an authored null owner.
`release(pet)` permits rebonding without history. Release and ordinary entity
retirement clear the active fact with its bond without a selection receipt.

Frozen ordinary `pet.bonded`, `pet.updated`, `pet.released` and `pet.selected`
receipts observe committed state. Update uses `{ pet, previous, data }`;
selection uses `{ owner, pet, previous }`, where previous is an identity or null.
The twenty-fifth default saved authority restores after entities, preserving
all earlier dependencies and encounters-last. Fresh restore is silent and
rejects orphan selections or multiple active pets for one owner. No combat,
progression policy, DOM, dependencies or transaction enrollment lives here.
[Contract tests](tests/pets.test.js) and [whole-world proofs](tests/savegame.test.js).

## NPC player-level scaling rides leveling and stats

NPC player-level scaling is a dissolved pattern, not a new system. See
[tests/npc-scaling-pattern.test.js](tests/npc-scaling-pattern.test.js). Population
identities belong to entities, numbers belong only to stats, and intent belongs
to minds. The game subscribes to `level.gained` on its player event lane and
uses an authored plain-data level/kind table to call NPC `StatBlock.setBase`.
The formula stays game-side; no framework scaling writer or module is added.

The proofs cover two independent population NPCs, preserved modifier recipes,
reader results, multiple crossed levels, unsubscribing, and JSON snapshot/restore
of entities, player level/stats and game-bound NPC blocks. Restore saves already
authored bases, not policy history; rebind game subscriptions to the fresh graph.
Save between operations, never during the level event. The player-linked block
is not mutated by this observer. Events identify a curve, not a player: games
with several players must explicitly route their event lanes.

This remains 33 systems and twenty-five default saved authorities. The example
composes existing snapshot/restore APIs; it does not add a default per-NPC save
entry, automatic spawn scaling, combat rebalance, or a multiplayer router.

## World interaction pattern

World interaction dispatcher is a dissolved pattern, not a new system. See
[tests/world-interaction-pattern.test.js](tests/world-interaction-pattern.test.js).
Input and space are game-owned: the game resolves the live population identity
from its own spatial data. Registered minds choose authored intent data (the
verb), one edge per explicit think. Permission uses the dialogue condition
dialect against game-supplied facts, the same lane as settlement service gates;
the proof uses those guards in minds and rechecks current permission game-side.
The looked-at object is an unsaved moment, following targeting, not a bond,
roster or ledger. Effects are game-side; prompts belong to the rendering era.

The proof routes two kinds to different game handlers by verb data alone,
refuses effects when permission is absent or revoked, checks ordinary frozen
mind receipts and repeated interactions without accumulation, then restores
population and mind cursors through their existing JSON snapshot/restore APIs.
Neither selection, perception, prompts nor effect history enters those saves.
Only the ordinary population and mind cursor persist: no interaction-owned
truth, snapshot, manifest entry or new production module is needed.
This remains 33 systems and twenty-five default saved authorities.

## Private server leg and accounts

The online application now has its own [server/](server/) package boundary and
package.json. Both packages remain dependency-free. Accounts are **online-only
private server truth**, not canon and not a framework system or saved authority.
The census remains **33 systems / 25 saved authorities**. No rendering or save
format changed, and ServerHost login integration is deliberately not started.

### Engine and runtime

CI previously selected floating `lts/*`, with no root Node version file. CI now
pins the Node **24.x** line, matching server/package.json (>=24 <25), and prints
`node --version`. Its built-in `node:sqlite` DatabaseSync supports the needed
prepared statements and transactions without an npm dependency. No version bump
was required for capability; the floating selection was made reproducible by
major. The framework package gains no dependencies. The existing sql.js exception
remains confined to the canon reader and is never imported by this server leg.

Version evidence: the [Node 24 SQLite documentation](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)
records node:sqlite added in 22.5.0, unflagged in 22.13.0/23.4.0, and release
candidate since 24.15.0. **The Node 24 documentation labels it stability 1.2
(release candidate), not stable**; using the built-in engine does not imply a
stronger stability guarantee. No better-sqlite3 dependency is needed.

### SQL-authored private database and writable ledger face

[server/sql/accounts.sql](server/sql/accounts.sql) is the hand-editable schema:
`accounts(id, username, created_at, credential_salt, credential_hash)` and
`private_records(kind, id, data)`. There are no seeded accounts. The latter is a
private-record persistence primitive for later character/ledger composition, not
a new character authority or a replacement for existing gameplay ledgers.

Calling `openServer()` from server/index.js starts the headless services and
creates server/data/private.sqlite if needed; it returns `{ accounts, ledger,
close }`. All server/data runtime files are ignored by Git. SQLite files never
belong in canon/ or source control. The application owns shutdown and backups.
Directories are created mode 0700 and database files restricted to 0600 on POSIX.

[server/ledger.js](server/ledger.js) defines the ES-module persistence contract:
`create(kind,id,value)`, `get(kind,id)`, `update(kind,id,value)`,
`delete(kind,id)` and `transaction(write)`. Reads/writes return detached JSON;
missing get/update return null; delete returns a boolean. A transaction receives
the ledger synchronously, commits together or rolls back on throw. Async and
nested transactions are refused. The adapter also provides its private username
index and close lifecycle. Only trusted server composition code receives this
write capability; no SQL execution, database handle or ATTACH escapes it.

The adapter confines filenames to server/data/*.sqlite, rejects path/URI,
symlink and hardlink targets, and rejects reserved canon record kinds. It never
opens or writes public canon. The read-only src/storage seam remains unchanged
for solo, co-op and online. A dependency-fence test scans **all src/**, including
systems and browser-path modules, to prevent imports of the private leg or native
SQLite. The server never imports sql.js or core source. This is a code capability
boundary, not a sandbox against malicious same-user filesystem races or code.

### Accounts API

`createAccounts(ledger, { now, id } = {})` exposes:

- `await register(username, password)`: durable stable UUID and ISO timestamp;
  duplicate usernames fail clearly, enforced by SQLite UNIQUE even under races.
- `await authenticate(username, password)`: verify salted scrypt credentials;
  wrong passwords, absent users and invalid credential inputs share the exact
  failure `Invalid username or password`. Unknown users also perform scrypt.
- `getById(id)` and `getByUsername(username)`: identity or null.
- `delete(id)`: durable deletion, returning whether an account existed.

Usernames are 3-32 ASCII letters/digits/underscores, stored lowercase; case
variants identify the same account. No trimming or Unicode folding is hidden.
Passwords are 8-1024 UTF-8 bytes, never normalized. Node crypto scrypt uses
N=16384, r=8, p=1, a random 16-byte per-account salt, and a 64-byte derived key.
Salt/hash are lowercase hex (32/128 characters), with timingSafeEqual comparison.
Public results contain only `id`, `username`, `createdAt`; credentials are
neither returned nor logged. The private ledger itself is privileged and can
read stored hashes for authentication; it must never be exposed as a public API.

### Executable proofs and honest limits

CI separately runs `node --test --test-reporter=tap tests/*.test.js` for the
framework and `npm --prefix server test` for the server. Named server tests
exercise registration, case/racing duplicates, successful/failed login, missing
users, durable reopen/deletion, salt/hash formats, no plaintext in stored records
or the database file, CRUD, transaction rollback, closed state, path/link/canon
isolation, startup, dependency fences and zero dependencies.

No network, HTTP, sockets, sessions, browser involvement or ServerHost online
login flow ships here. No character service, password reset/change, email,
rate limiter, MFA, authorization policy, migration runner, encryption-at-rest or
production deployment/backup automation is claimed. SQLite and scrypt calls
serve a headless single-process composition; transaction callbacks must be
synchronous trusted code. General private-record values must be JSON-serializable.
Future credential parameter changes require explicit schema/migration design.


## Private characters and the ledger of everything

This section supersedes the earlier account-only build's deferred-character cap.
Characters add **no gameplay system or saved authority**: **33 systems / 25 saved
authorities**, unchanged. Public canon stays read-only.

### Owner policy and mechanical character names

The owner explicitly chose **at most 3 characters per account**, enforced at
creation with `Character limit is 3 per account`. Deletion frees a slot. Character
canonical names are **globally unique across this server**, not per account.
Account usernames remain globally unique in their own, separate namespace:
an account username and character name may be identical. Deleting a character
releases its name; no reservation, rename or transfer feature is provided.

Mechanical rules differ from usernames: names are 2–32 ASCII characters after
trimming outer whitespace and collapsing runs of ASCII spaces. Words contain
letters only, separated by one space, apostrophe or hyphen; no leading/trailing
separator, adjacent separators, digits, underscores, controls or Unicode letters.
The display form preserves letter case; canonical form lowercases ASCII. This
avoids pretending to implement Unicode case folding/confusable policy. Display
and canonical forms live in private metadata, not a new STAT authority. Registration
names do not rewrite CharacterSystem's identity; the embedding game authors that
correspondence and the authority graph explicitly.

### Headless service and account isolation

`openServer(filename)` now returns `{ledger, accounts, characters, close}`.
Every character operation requires a trusted authenticated account ID supplied by
the embedding application, **not an authentication endpoint**. Never accept an
account ID directly from an unauthenticated client.

- `characters.create(accountId, displayName)`: under an existing account; returns
  `{id, accountId, displayName, canonicalName, createdAt}`. No save is synthesized.
- `characters.list(accountId)`: only that account's characters, in ID order.
- `characters.getById(accountId, characterId)`: owned identity or null.
- `characters.delete(accountId, characterId)`: owned deletion boolean.
- `characters.save(accountId, characterId, savegame)`: calls existing
  `SaveGame.save()` and atomically replaces the whole opaque save; returns boolean.
- `characters.load(accountId, characterId)`: detached whole save or null.
- `characters.restore(accountId, characterId, savegame, services = {})`: delegates
  to existing `SaveGame.restore(save, services)`, returning fresh authorities or null.
  The embedding game must swap/recompose ALL returned references together.

Foreign and absent characters return the same null/false; denied access invokes
no save/restore callback. SQL predicates scope reads, deletes, replacement writes
and enumeration by account. The raw ledger remains a privileged **server
composition capability**, never a client API; its existing account CRUD is not an
authorization service. Generic private-record kinds `character` and `character_save`
are now reserved against shadow records. Accounts deletion cascades characters
and saves through foreign keys; character deletion also removes its save.

### Survey result and exact authority mapping

`src/systems/savegame.js` already provides a whole-save face: `SaveGame.save()`
walks the authored save order, returning detached lossless JSON exactly
`{authorityKey: snapshot}`. Restore checks exact keys and stages fresh built-ins
in dependency order. LocalHost, ServerHost and ConsensusHost `snapshot()` all
reuse this save face. ServerHost's granular session projections are NOT full
saves; ConsensusHost's clock/random/fingerprint checkpoint envelope is NOT the
character ledger. Those host protocols are unchanged.

Hand-editable `server/sql/characters.sql` defines character identity and
`character_saves(character_id, data)`: **one whole-save JSON blob per character**,
not 25 independently mutable rows. Each of the 25 authority keys maps directly
to its original complete snapshot inside that blob. No authority is split,
duplicated into SQL stat columns, interpreted, repaired or migrated by storage.
There are no partial authority queries. Lossily serializable values are rejected,
not transformed; JSON encoding is transport only. Framework shape, serialization,
validation and meaning remain exclusively SaveGame's. The server imports no
framework source: the embedding game injects its existing SaveGame object.

Compose a character-scoped SaveGame in game-owned embedding code, call
`characters.save(accountId, characterId, savegame)` between operations with a stable
injected clock, then later `characters.restore(accountId, characterId, savegame,
services)` and compose around the fresh references. Persistence is explicit,
not autosave. A whole-save includes any population/world state the game puts in
its manifest: the server **does not filter/project a shared world into a character**.
The embedding must supply the intended graph and authored services.

### Honest caps and execution coverage

SQLite FK cascades physically remove saves, UNIQUE enforces the independent
global character namespace, and an SQL trigger also enforces the owner's
3-character cap across connections. Creation uses a synchronous immediate
transaction. Save replacement is one ownership-checked SQL statement. Snapshot
side effects retain SaveGame's caveat: failure does not undo live authority
mutations, but it leaves the previous persisted save intact.

No rendering, HTTP, sockets, network login, ServerHost login/session wiring,
automatic world slicing, rename/transfer, account recovery, format versioning or
migration ships here. Node remains pinned to 24.x in CI (built-in node:sqlite,
stability 1.2 release candidate as documented above). No dependency or LICENSE
was added. The database stays private runtime state in gitignored server/data.

Run `npm test` and `npm --prefix server test` (TAP in CI). Named character tests
cover lifecycle, normalization, globally unique separate namespaces, cap,
account isolation, physical cascades, rollback, file-backed close/reopen deep
equality, opaque replacement, rejected lossy JSON, a real 25-authority fresh restore,
canon-write refusal and unchanged 33/25 census. The existing recursive src/server
dependency fence also covers the new service. This storage is never a 26th authority.

## Online HTTP wire: the shared world remembers itself

This section extends the earlier storage-only milestones above. **Solo
(LocalHost) and co-op (ConsensusHost) keep the per-character ledger of everything;
online, the shared world remembers itself, and characters live in it as entities.**
There is one ServerHost and one authority composition, not one world per login.
No new system or saved authority: the census remains **33 systems / 25 saved
authorities**, and existing host contracts and SaveGame shapes are unchanged.

### Composition, entity mapping and persistence

Import `openHttpServer` from `server/http.js` and `openServer` from
`server/index.js`. This Node-only layer uses node:http, crypto, node:sqlite and
the existing RFC 6455 transport, with no new dependencies or rendering.

`await openHttpServer(server, {world, host='127.0.0.1', port=0})` returns
`{host, listener, address, adminAvailable, adminUnavailableReason, saveWorld, close}`.
`address.port` is the assigned port; choose a configured port for deployment.
`close()` is asynchronous and idempotent and owns the listener AND the supplied
server/database. Await it, including from the embedding process's signal handler.
No process-global signal handlers or tick loop are installed by the library.

The game supplies this synchronous composition service (not client data):

- `world.fresh()`: ServerHost constructor options, with existing live authorities,
  authored wish validation, applyWish, snapshotRecords and visibility policy.
- `world.savegame`, `world.services`, `world.compose(restored)`: the existing
  ServerHost.restore options. compose must rebuild ALL callbacks, adapters and
  SaveGame references around the fresh restored graph, not retain old services.
- `world.entityForCharacter(metadata, host)`: return an existing entity identity,
  creating the game-authored entity if necessary. The game owns the correspondence
  between private character metadata and public entity identity, and MUST remember
  it through existing world authorities. This server does not invent a payload
  system, stat schema, character slice or second mapping authority. The minimal
  integration fixture demonstrates an authored population kind correspondence.

At startup a missing world save calls fresh(); otherwise the wire calls
`ServerHost.restore(save, world)` once. Login NEVER replaces the world. Hand-editable
`server/sql/wire.sql` defines singleton `world_save(singleton,data)`; the data is
one complete opaque SaveGame object, lossless-JSON checked and replaced in one
SQLite statement. It is not a 26th authority or a versioned save envelope.

An explicit play save, explicit unbind/logout with a binding, and graceful close
save the WHOLE live world. close rejects new requests/upgrades, closes sockets,
waits for HTTP requests, drains the accepted wish batch once via tick(0), stops
the host and saves. Abrupt termination/crash loses changes since the last save;
there is no periodic world autosave or crash-recovery guarantee. Expired sessions
release their bindings without saving: the shared world continues running.

Online metadata creation does not synthesize a character_saves blob. The wire
never reads or writes that slot, even if trusted embedding previously populated
it for solo/co-op. It is NOT online truth, nor an automatic export. The existing
embedding per-character SaveGame API remains available with its original meaning.

### JSON endpoint surface

All ordinary responses are JSON, no-store; errors use `{error}`. Mutating routes
that accept data require an application/json object, limited to 16 KiB. Credentials,
SQL errors and stack traces are never logged or returned by this layer.

| Method | Path | Input / result |
| --- | --- | --- |
| POST | /register | {username,password}; creates PLAYER only; 201 public account |
| POST | /login | {username,password}; 200 {token,expiresAt,account,kind:'player'} |
| GET | /session | Bearer; public account, kind, creation/expiry time, bound characterId |
| POST | /logout | Bearer; saves if bound, closes binding, revokes token |
| GET | /characters | Player Bearer; own metadata only |
| POST | /characters | Player Bearer; {name}; 201 own metadata |
| GET | /characters/:id | Player Bearer; owned metadata, otherwise 404 |
| DELETE | /characters/:id | Player Bearer; delete own metadata; 409 while bound |
| POST | /play/bind | Player Bearer; {characterId}; reserves own character and returns entity, /play path |
| GET upgrade | /play | RFC 6455 with same Authorization: Bearer header; existing host replication/wishes |
| POST | /play/save | Bound player Bearer; whole-world checkpoint, {ok:true} |
| POST | /play/unbind | Player Bearer; save whole world if bound, close socket and release binding |
| POST | /admin/login | {username,password}; separate admin token, or 503 if bootstrap unavailable |
| GET | /admin/session | Admin Bearer only; minimal authenticated admin identity |
| POST | /admin/logout | Admin Bearer; revoke admin session |

No admin registration or administrative powers are exposed. Missing/foreign
characters are indistinguishable (404); an account ID in a client body never
selects ownership. Character cap 3, global canonical-name uniqueness and the
independent username namespace are inherited unchanged from the character service
and SQL constraints. Registration failures are generic 400; bad credentials and
missing/unknown/expired tokens are generic 401; wrong account population is 403;
conflicting bindings/character creation are 409. Unexpected exceptions become
500 Request failed, without their internals.

### Session and binding mechanics

Tokens are 32 crypto.randomBytes bytes (43 base64url characters), returned only
by successful login. Only SHA-256 digests are stored, indexed by digest and
verified with timingSafeEqual. Entries hold account ID, population, createdAt and
expiresAt, in process memory, never in SQLite or a framework save. Default absolute
lifetime is 12 hours, no sliding refresh; `sessionLifetimeMs` is configurable.
There is one shared bound of 4,096 concurrent credentials by default
(`maxSessions` configurable), and an unref'ed one-second expiry sweep. HTTP and
upgrade authorization check expiry immediately; an already-open expired socket
is destroyed by the next sweep (up to about one second). Logout/restart revoke
credentials. No token recovery, persistent session store or refresh endpoint.

Bind checks account ownership and refuses a second credential binding that
character/entity. A successful bind is a reservation; /play upgrades perform the
actual existing `ServerHost.attach(...,{identify})` join. identify trusts ONLY
the Bearer-derived account and server-side binding, not query strings. A raw
socket drop leaves the reservation available to that same credential to reconnect.
Explicit unbind/logout or token expiry frees it. Host session IDs are stable per
entity, so a new authenticated credential reuses SessionManager's existing
disconnected entity reservation rather than fighting its lifetime invariant.
No framework session or multiplayer protocol contract is modified.

### Structurally separate admin population

The first interactive launch, while no admin exists, prompts for a username and
password in the operator console. Password entry uses raw input with no echo,
restores terminal mode on completion/cancellation, and reuses the account service's
scrypt credential handling through an adapter that can access ONLY
`admin_accounts`. A distinct singleton SQL table/namespace and population-checked
sessions prevent a player account/token from becoming an admin; this is NOT a role
column. Equal spellings can exist in the two independent username namespaces,
with unrelated identities and credentials. Admin IDs cannot own characters.

There is no public bootstrap/registration endpoint, seed-password fallback or
environment-secret fallback. If no admin exists and the console is noninteractive,
the PLAYER listener can start but the admin face stays closed: adminAvailable=false,
adminUnavailableReason explains that interactive first launch is required, and
/admin/login returns 503. Interactive launch can then create the first admin.
Once present, bootstrap never prompts again. SQL also forbids a second admin,
including concurrent bootstrap attempts. Additional admins/users via an admin
panel are a LATER build: no additional-admin creation ships here. Public PLAYER
self-registration remains available. No admin powers or panel were added.

### Honest operational caps and executing proofs

This is a single-process, single-world composition seam, not a shipped game or
public production deployment. No TLS, rate limiting, password reset, account
verification, CORS policy, origin allowlist, reverse-proxy configuration or
browser sign-in client is supplied. Native browser WebSocket cannot set a Bearer
header; a browser-compatible credential transport remains future work. A client
that can send the Authorization header can use the existing wire now; never put
Bearer tokens in a URL. Loopback is the default. Do not expose this directly to
an untrusted network without deployment protections. Scrypt login work and world
composition are not a denial-of-service protection. No multi-process binding
coordination or live shared database writers are supported.

The embedding owns ticks, gameplay policies, entity creation/mapping and entity
retirement. Deleting metadata does NOT retire a world entity automatically; games
must author cleanup, and may retain an orphan entity. Game composition must not
return a missing or wrong entity; host join still checks existence. No online
per-character restore/import, world projection or automatic migration is invented.
Only the minimal fixture is exercised end to end here; no real game, load test,
30–40 concurrent-player stress test, terminal automation/security audit or
production shutdown-under-failure guarantee is claimed.

`npm --prefix server test` includes `server/tests/http.test.js`: real ephemeral
loopback fetch tests cover authentication, generic failures, expiry, character
CRUD/cap/uniqueness/isolation, real Bearer WebSocket upgrades, two sessions viewing
one world, mutation through ServerHost, explicit save/unbind/rebind/restart deep
equality, double-bind refusal, shutdown drain, admin bootstrap/login/separation,
noninteractive refusal and bounded JSON parsing. Existing framework tests retain
the census and dependency fence. Node 24.x stays pinned; no LICENSE was added.

## Website admin panel: founder-led account management

This build extends (and supersedes the earlier milestone's statements that no
admin powers, CORS policy or browser panel ship). It adds no framework system or
saved authority: **33 systems / 25 saved authorities** remain unchanged. Player
and admin accounts remain structurally separate populations with unrelated
credentials, even when usernames have the same spelling. Admins own no characters.
No framework save envelope, save-format versioning, dependency or LICENSE is added.

### One permanent founder, not a player role

The admin created by the protected interactive first-launch bootstrap is the
**founder**, forever the sole admin allowed to create further admin accounts.
The existing unique bootstrap marker is retained as the nullable UNIQUE
admin_accounts.singleton column: the founder has 1; every subsequent admin has
NULL. SQL refuses a second bootstrap founder, forbids changing the marker, and
forbids deleting the founder. Additional-admin insertion itself requires the
authenticated founder ID to match the marker in SQL. Client fields such as
isFounder, singleton or kind cannot grant this power. The marker is a distinction
inside the admin population, never a role on a player account.

Existing single-admin private databases are transactionally upgraded in place,
preserving the original admin identity and scrypt credential. Bootstrap still
never prompts again once an admin exists. A noninteractive launch without one
still leaves admin login unavailable (503); there is no public admin-registration
or bootstrap endpoint. Ordinary admins can read both account lists and create
players, but POST /admin/admins returns **403 Founder required** for them.

### Endpoint surface and mechanical choices

All three new endpoints require a live **admin Bearer** session. Missing/expired
credentials are refused; player tokens are refused with 403, and admin tokens
still cannot use player sessions, characters or play routes. Reads and mutations
are no-store JSON. Bodies retain the shared 16 KiB application/json-object limit.
Body streaming and asynchronous password hashing cannot extend a revoked session.

| Method | Path | Input / result |
| --- | --- | --- |
| GET | /admin/accounts | {players:[{username,createdAt,characterCount}],admins:[{username,createdAt}]}; sorted by username |
| POST | /admin/accounts | {username,password}; any authenticated admin creates a player; 201 {account,kind:'player'} |
| POST | /admin/admins | {username,password}; founder only creates an ordinary admin; 201 {account,kind:'admin'} |

Creation returns public identity only (id, normalized username, creation time),
never salt, hash or password. The admin **supplies** a password; the server does
not generate or reveal one. Usernames retain 3–32 ASCII letters, digits or
underscores, normalized lowercase; passwords retain 8–1024 UTF-8 bytes. Duplicate
and invalid creation share 400 Account creation failed; unexpected errors are
500 Request failed. No credential material or raw SQL errors are logged.
Lists expose **character counts only**, not names, saves or credential columns.

Existing POST /admin/login, GET /admin/session and POST /admin/logout are reused.
Admin login/session public account identities additionally contain the
server-derived isFounder boolean. This is display information, not client
authorization. There are no new world operations.

**Registration fork: the owner chose to keep open player self-registration.**
POST /register remains exactly as built and tested; the panel is an additional
account-creation path, not the only door.

### Explicit origin allowlist, closed by default

The operator adds the website's **origin**, not its repository path, to the
trusted composition option:

    const wire = await openHttpServer(server, {
      world,
      // Other existing bind/session options are unchanged.
      allowedOrigins: ['https://ronkrelic.github.io']
    });

The default is allowedOrigins: []: every request carrying an Origin header
is refused unless that exact serialized HTTP(S) origin is configured. Wildcards,
opaque null, paths, trailing slashes and URL credentials are invalid config;
origins are never reflected arbitrarily. Requests without Origin (e.g. trusted
non-browser clients) retain the existing Bearer contract. CORS is not a replacement
for authentication and does not stop a non-browser client forging a header.
The same origin gate covers WebSocket upgrade identification.

Allowed preflight OPTIONS requests return 204 with the exact
Access-Control-Allow-Origin, allowed methods GET/POST/DELETE and allowed headers
Authorization/Content-Type. Other preflight methods/headers are refused. Responses
vary by Origin (preflights also vary by requested method/headers); allowlisted
origins can read API errors too. The panel uses credentials: 'omit', not cookies:
Bearer headers do not need Access-Control-Allow-Credentials, so **no ACAC header**
is enabled. No wildcard ACAO and no cookie authentication are added.

### Static page, live server truth

The GitHub Pages /the-rpg-foundation/admin/ page replaces only the admin placeholder.
All other website pages, including /play, stay unchanged. Static HTML/CSS/JS uses
the existing dark/amber language, native labeled controls and live status text;
there is no framework, build step, remote asset, analytics or automatic API request.
The only network calls are to the server origin explicitly entered for login.

The page itself is **public static content**. An unauthenticated visitor sees
only the login interface and explanatory text, never account data or working
admin controls. Every truth and authorization check lives in the HTTP server.
The panel offers login, session/expiry display, logout, safe account lists,
create-player, and a create-admin form shown only for the founder's server-derived
session. Ordinary admins see a plain explanation instead. Hiding a form is not
a security boundary; the API and SQL independently enforce the founder rule.

Tokens stay **in tab memory only** (no localStorage/sessionStorage). Reloading
forgets the token but does not revoke it on the server. Logout attempts server
revocation and always clears local state; on a network failure the page says that
server logout is unconfirmed and that the token may remain valid until expiry.
Default server lifetime remains 12 hours in process memory. Entered passwords are
cleared from controls after use, never saved by the panel or returned by the API;
share the supplied password securely outside this panel. Generic failures do not
echo raw server error text. Server text is rendered as text, not injected HTML.

### Honest caps and executing proofs

- Plain node:http and loopback remain the server defaults: **no TLS** is added.
  A remote API needs operator-provided HTTPS/reverse-proxy protection for this
  HTTPS website; browsers normally block remote HTTP mixed content. Local/private
  network permission and reachability are browser/deployment concerns, not a
  guarantee made by this panel. No API hosting, certificate or proxy is deployed.
- No deletes, bans, password resets/recovery, world controls, pagination, audit
  trail, rate limiter or production deployment/security audit ships here.
  Unbounded account lists and scrypt work still need deployment protections.
- Existing single-process session, world and native-browser WebSocket credential
  limitations above remain. The admin panel uses HTTP fetch only, not a new play
  client. /play stays the same placeholder. No rendering era is introduced.
- Real loopback tests exercise each new route, safe list scoping, supplied
  credentials, both populations, founder-only minting, client-flag refusal,
  generic errors, JSON limits, revocation and CORS/default closure. SQLite tests
  execute legacy migration and immutable/permanent-founder guards. The actual
  inline panel script also executes against DOM/transport doubles for login,
  founder/nonfounder UI, Bearer wiring, safe text, generic failures and logout.
  These UI doubles are not a claim that an owner's deployed server was exercised.
  Existing framework census and dependency fencing tests remain unchanged;
  CI stays on Node 24.x and raw runner output is the execution evidence.


## three.js stocked for the rendering era (second fenced exception)

three.js **0.187.0**, upstream **r187**, is vendored under
[vendor/three/](vendor/three/NOTICE.md) as the **second fenced exception** after
sql.js 1.13.0 in vendor/sqlite/. Earlier "sole exception" wording describes the
SQLite build at that point in history; this section records the second ruling.
Both package.json files still declare zero dependencies; nothing is installed.

**No code uses it yet. It is stocked, not wired.** The standard ESM build and
its required shared core, upstream license and exact provenance/hashes wait
locally. Only integrity tests import it. No file under src/, server/ or docs/
imports or references three.js; fences scan all three trees. There is no new
renderer, HTML import map, docs/ page change, rendering code or runtime request.

The rendering-era ruling is unchanged: **three.js is THE renderer**, vendored;
**start screen first**, an **HTML/CSS menu**, **Web Audio synth**, a **vendored
import map**, and **no bundler**. None of that wiring is implemented by this
vendoring build. The rendering era has **not started**. The census remains
**33 systems / 25 saved authorities**; no new authority or save-format version,
and no framework LICENSE is introduced. The upstream LICENSE belongs only to
the fenced third-party subtree.

[Integrity and fence proofs](tests/three-vendor.test.js) verify exact upstream
bytes, license and revision, import the real ESM entry in Node without creating
a renderer, and reject representative static/dynamic/URL/page references. This
is not a browser/WebGL rendering test. CI remains pinned to Node 24.x.

## Official framework name: The RPG Foundation

The framework is **The RPG Foundation**, by Relic & Ember Studios.
Its repository is [ronkrelic/the-rpg-foundation](https://github.com/ronkrelic/the-rpg-foundation)
and its builder front door is [the live website](https://ronkrelic.github.io/the-rpg-foundation/).
The original heading above is retained as historical text under the README's
append-only convention; it is not the current public framework name. Package
names and internal module identifiers remain unchanged. Future games fork this
foundation and receive their own names.

The current headless architecture is render-ready by design, not a package of
rendering tools: hosts are shells around state authorities, the headless core
has no DOM dependency, and state is separate from a picture. Basic render parts
are on the roadmap; no rendered game client is included today.

Designed and Made by Relic & Ember Studios

We wake worlds.

## Licensing

The studio-authored framework is free for personal, noncommercial, and learning
use, including publicly releasing free noncommercial works made with it.

Any release, public distribution, or published work made with or derived from
the framework must include clear credit in a reasonably visible place (a title
or credits screen, README, or about page):

> Built with The RPG Foundation by Relic & Ember Studios

Any commercial use, distribution, sale, or product built with the framework
requires prior written permission from Relic & Ember Studios. Contact the
[repository owner](https://github.com/ronkrelic) for permission.

The third-party libraries in `vendor/sqlite/` (sql.js 1.13.0) and `vendor/three/`
(three.js r187) remain unedited by this licensing change and remain free to use
under their own upstream licenses committed alongside them. The framework
license does not apply to them or restrict the rights their upstream terms grant.

See [LICENSE](LICENSE) for the full framework terms. This section supersedes
earlier milestone statements in this append-only README that no framework
license is included or that licensing remains undecided.

## Start here: your first world

New to The RPG Foundation? Follow the one-page [quickstart](QUICKSTART.md)
from clone to tests to a running headless world, then open the commented
[LocalHost example](examples/first-world.js). It queues a birth, explicitly
ticks the world, observes the ordinary event and prints a SaveGame snapshot.
This is a minimal composition of existing authorities, not shipped game canon,
a rendered client or a change to the default manifest.

## Measured online loopback journeys: 40 and 80 clients

This section supersedes the earlier milestone's untested 30–40 player load
statement only for the bounded workload below. It does not turn the existing
40-client smoke proof into a production or Internet-scale guarantee.

### Reproduce and inspect the evidence

Run node loadtest/run.js 40 80 on Node 24, or dispatch
[Player load benchmark](.github/workflows/loadtest.yml) from Actions on main.
The new workflow is workflow_dispatch only, on ubuntu-latest / Node 24;
load testing is not part of the push/daily suite. The manual workflow also runs
the unchanged framework and private-server test commands, separately from the
benchmark. The existing test.yml and all existing tests remain untouched.
There are no new dependencies, production-code changes or performance gates.
A green benchmark job means execution completed: inspect the failure counters,
not just the badge. Observation deadlines (30 seconds) and process/job watchdogs
bound failed runs; they are not latency pass/fail thresholds.

Primary measured run: [December 3, 2026, run 2](https://github.com/ronkrelic/the-rpg-foundation/actions/runs/47239448779),
harness revision 3d7b104. [Raw job logs](https://github.com/ronkrelic/the-rpg-foundation/commit/3d7b104d47e0413d87821736b88b0047b2ae360e/checks/144726940693/logs)
contain CONDITIONS, readable phase summaries and complete LOADTEST_RESULT JSON,
including every client's event/snapshot/close/refusal counts, every error,
latency distributions and server RSS. Timings below are rounded to 3 decimals;
memory is exact bytes. The run timestamp is December 4 UTC / December 3 EST.

### Conditions, not a deployment claim

Shared GitHub Actions runner: Ubuntu image ubuntu26, image version
20261129.15.1; Linux 7.0.0-1020-azure; INTEL(R) XEON(R) PLATINUM 8573C;
4 logical CPUs; 16,758,394,880 bytes RAM; Node v24.22.3.
One server child process and a separate load-generator process share that runner.
The server boots through openServer/openHttpServer on ephemeral IPv4 loopback.
Each cohort starts a fresh process and private SQLite database; cleanup closes
and removes it. Default libuv thread-pool configuration is unchanged.

The real journey registers and logs in all players, creates valid named
characters, binds them, opens concurrent authenticated RFC 6455 sockets, sends
20 barrier rounds of one wish per connected player, receives ordered event
streams, explicitly saves, and unbinds. The tiny game-authored policy mutates
the existing entity population and broadcasts one committed receipt per birth;
it is not a workload for all 33 systems. Final populations are 840 / 1,680
entities respectively. The embedding authors a 10 ms tick interval; this is
not a guaranteed real-time cadence. Server ticks observed: 169 / 274, applying
800 / 1,600 wishes, with zero tick errors.

No TLS, no Internet traffic, no rate limiter, no autosave, one world/process.
Authorization: Bearer is sent in the node:http upgrade header, never a URL.
The harness reuses the existing WebSocketConnection client codec, like the wire
proof; it does not use the global native WebSocket constructor, whose
browser-compatible API cannot set arbitrary Authorization headers. This is a
native Node HTTP socket client, not an independent WebSocket implementation or
a browser-credential solution. The native-browser Bearer limitation remains.

### What happened

All 40 and all 80 clients connected concurrently before wishes began. Each
register, login, create, bind, connect (including first snapshot), save and unbind
phase succeeded for every member, with zero failed operations. All 800 / 1,600
wishes returned their own applied-event echo. Every client received one snapshot
and all 800 / 1,600 ordered events (32,000 / 128,000 event deliveries).
ReplicationReceiver checked each visible predecessor chain. Broadcast-drain
observations succeeded for every client. There were zero receive/socket/cohort
errors, refusals, unexpected closes or tick errors. Each client observed one
expected close during unbind. These are observed outcomes, not resilience claims.

| Phase | 40 successes/failures | 40 wall ms | 40 p95 ms | 80 successes/failures | 80 wall ms | 80 p95 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Register | 40/0 | 729.846 | 682.198 | 80/0 | 1319.190 | 1266.933 |
| Login | 40/0 | 641.845 | 609.977 | 80/0 | 1291.335 | 1250.449 |
| Character create | 40/0 | 103.855 | 94.984 | 80/0 | 201.896 | 190.287 |
| Bind | 40/0 | 23.138 | 17.054 | 80/0 | 46.438 | 40.933 |
| Connect + snapshot | 40/0 | 86.258 | 75.997 | 80/0 | 141.742 | 133.780 |
| Wish applied echo | 800/0 | 731.691 | 47.653 | 1600/0 | 1437.486 | 68.826 |
| Broadcast drain | 40/0 | 0.148 | 0.033 | 80/0 | 0.061 | 0.045 |
| Save | 40/0 | 177.883 | 168.025 | 80/0 | 560.516 | 530.476 |
| Unbind | 40/0 | 156.325 | 155.864 | 80/0 | 562.459 | 562.009 |

Overall wall time, including boot and cleanup: 2,944.473 ms / 5,831.811 ms.
Aggregate successful operation/observation checks: 1,120 / 2,240; failed: 0 / 0
(these totals include the per-client broadcast-drain observations).
Wish applied-echo throughput: 1,093.357 / 1,113.055 wishes/s over the short
wish phases, not a sustained service rate. Wish RTT min/p50/p95/max ms:
40 clients: 4.461 / 22.483 / 47.653 / 68.315;
80 clients: 6.728 / 41.472 / 68.826 / 104.049.
These timings include tick scheduling, broadcast work and the client's 2 ms
observation polling, not just network latency. Phase wall time is concurrent
batch duration, not a sum of per-operation latencies.

| Server process RSS (bytes) | 40 clients | 80 clients |
| --- | --- | --- |
| Start, after imports and before server boot | 103165952 | 110444544 |
| Peak, sampled every tick | 212447232 | 216207360 |
| End, after server close | 212447232 | 216207360 |
| OS process high-water RSS | 212447232 | 216207360 |

The generator is excluded from these RSS figures. Sampling can miss short spikes;
the OS high-water figure is also printed. No forced GC or leak/soak analysis was
performed; retained end RSS is not evidence of a leak or of memory recovery.

### Where it bent, and what remains unknown

Doubling the cohort nearly doubled register/login wall time, increased wish
p95 from 47.653 to 68.826 ms, and increased save wall time from 177.883 to
560.516 ms (unbind also writes the whole world: 156.325 to 562.459 ms).
Peak RSS rose from 212447232 to 216207360 bytes; starting RSS differed between
fresh processes. These are observations, not attribution to a particular
bottleneck. Scrypt queuing, growing snapshots, serial SQLite work and scheduling
all belong to this workload; no profiling isolates their contributions.
Nothing failed in these corrected short cohorts, but 80 is not a proven limit.
No higher count, sustained/soak load, WAN/TLS latency, hostile traffic, reconnect
storm, crash recovery, production game workload or multi-process scaling was
measured. No production server code was tuned to improve the numbers.

The [first harness run](https://github.com/ronkrelic/the-rpg-foundation/actions/runs/47239249998)
registered/logged in 40 and 80 users but created zero characters: harness names
contained digits and correctly received HTTP 409 under characterName's letter-only
rules. That was a harness-input defect, not server collapse; only the harness
names were corrected. Its green execution badge did not prove completed journeys.
The real measurements above come from the corrected run, with every phase reached.


## First Light: the rendering era opens (December 3, 2026)

[First Light](https://ronkrelic.github.io/the-rpg-foundation/play/) is now the real
start-screen face at docs/play/, superseding the historical stocked-not-wired
and placeholder statements above. Designed and Made by Relic & Ember Studios.
We wake worlds.

A low-poly night landscape holds hills, stones, slender trees, stars and a small
warm campfire. A slow, seamless five-minute amber dawn breathes at the horizon.
One traveler walks a gentle view-only path. HTML and CSS live over the locally
vendored renderer; Web Audio synthesizes a soft pad after a user gesture.
Reduced motion follows the device preference and can be toggled in Settings.

The world behind the glass is not decorative population: world.js composes the
actual EventBus, ManualClock, EntityRegistry, SaveGame and LocalHost, following
examples/first-world.js and its exact spawn/traveler wish/apply policy. The view
subscribes to entity.spawned before submitting and ticking the birth, checks the
real entity authority each frame, and removes a retired identity. The path and
stride are presentation derived from the injected clock, not a movement system
or new saved authority. The census remains 33 systems / 25 saved authorities.

Main menu: Solo, Multiplayer, Settings, Exit. Solo opens New Game, Continue, Back.
New Game genuinely replaces the tiny in-memory world and its subscriptions; it
does not start gameplay. Continue explains that no browser save exists.
Multiplayer opens Co-op and Online, each an honest, cared-for coming-soon door:
neither connects, logs in nor pretends to find players. Settings switches real
synthesized audio on/off and reduced motion. Exit explains browser ownership of
the tab and offers a normal link back to the foundation; it cannot force-close
a user-opened tab. Escape returns to the main menu.

### The narrow fence and Pages packaging ruling

Renderer wiring is sanctioned **only under docs/play/**. All other docs/, src/
and server/ files remain forbidden from importing or referencing the renderer,
except the four inert, exact-byte renderer assets at docs/vendor/three/. The
local import map targets docs/vendor/three/build/three.module.js; its relative
core import resolves beside it. vendor/three/ remains the sole source of truth:
its upstream bytes, license and NOTICE are unchanged.

Pages serves only docs/. Therefore docs/runtime/ also mirrors src/, canon/ and
vendor/sqlite/ without editing a byte. This is necessary for the real LocalHost's
production canon loader and SaveGame module graph; no stub host or substitute
canon is introduced. Every mirror's inventory and bytes are pinned by executable
tests against its original. Update originals first, recopy their corresponding
Pages tree, and run both suites; never hand-edit a mirror. There is no bundler,
installed package, CDN, external asset, sample or automatic off-origin request.

Initial loading still requests **local, same-origin module and SQL files**.
Serve docs/ with an ordinary static HTTP server (including on an offline device);
opening index.html directly with file: is not supported by browser module/CORS
rules. No service worker or cache is installed, so a cold disconnected visit to
GitHub Pages is not claimed. This is offline-capable locally served code, not a
claim that an uncached remote page can load without a network.

### Proof and honest limits

The existing tests/three-vendor.test.js retains all upstream hash, revision, ESM
and dependency checks and recursively scans the three protected trees with the
deliberately narrow exception. New negative fixtures cover neighboring paths,
headless mirrors, path traversal and unsanctioned vendor files.
tests/first-light.test.js executes mirror-byte/inventory checks, import-map
resolution, local-only client structure, actual queue/event/authority behavior,
retirement, fresh-world independence, exact menu doors and silent audio startup.

There is no gameplay, authored game content, browser persistence, save loading,
account flow or multiplayer connection. Audio is gesture-gated, optional and
subject to browser support; WebGL is required for the live backdrop. If graphics
or local assets fail, menus remain and the screen explicitly withdraws its live
world claim. Background tabs pause advancement; visible-frame deltas are capped
to avoid an elapsed-time jump. Nothing in src/, server/, canon/, the census or
the two established CI workflows changed to make this picture possible.

### Canon propagation law: live public truth (December 3, 2026)

Public canon is LIVE, not baked into client JavaScript. On every page load,
the actual LocalHost module initializes the unchanged production SQL canon
loader: it fetches every schema-first public .sql file over HTTP from
docs/runtime/canon/ on this same site and hands those sources to loadCanon.
Normal HTTP semantics apply; no service worker, application cache or long-term
canon cache is installed. The world uses the read-only canon that this load
pulled. Offline play runs on whatever canon that load pulled; the next online
page load takes the fresh public truth. No browser save or cold-remote offline
launch is claimed.

Whenever any authored canon file changes, its byte-pinned docs/runtime/canon/
mirror MUST change in the same commit. There is no separate client build or
embedded SQL catalog to regenerate: the exact-inventory/byte tests reject a
served mirror that lags the repository. Ordinary Pages publication still has
to finish before an updated file is available at the site. New canon domains
also belong in the existing schema-first CANON_FILES list and its pinned Pages
copy in that same commit.

Only public canon crosses this boundary. Private server accounts, characters,
credentials, saves and database files never cross to the client; server/ is not
part of the Pages runtime mirror. The added live-canon test ties this rule to
the real host/loader import chain, every SQL file and the absence of persistent
client caches. Browser inspection must additionally confirm the actual HTTP
requests; a source test alone is not an HTTP trace.


## First Light — the first example project, dressed for makers

First Light is example project 01 for this JavaScript web-based game maker, not
a finished game or a fixed facade. Open docs/play/index.html, style.css and
app.js, make a copy, and change them in an afternoon. A future game fork can
replace this skin without replacing the foundation underneath it.

The classic fantasy title lockup centers THE RPG FOUNDATION in a system serif,
with CSS gold, an original inline-SVG flourish and the quiet line “We wake worlds.”
Stone-dark panels have beveled gold borders, original local SVG door icons and
a warm focus/hover glow. The centered menu sits over the same low-poly night,
traveler, campfire and 300-second amber dawn. An inert corner frame and radial
vignette compose the shot; they own no input and add no world authority. There
are no external fonts, images, samples or ornament requests.

### A small reskin lesson

1. Start with the palette tokens and panel bevels in style.css. The system serif
   stack and gold gradient are replaceable paint, not a dependency.
2. Edit the inline SVG symbols and menu-panel template in index.html. The glyphs
   are original fragment references, hidden from assistive technology; actual
   labels remain text in real buttons and links. No picture acts as a button.
3. Read decoratePanel in app.js: it clones the template without changing native
   Enter/Space behavior, disabled states, aria-pressed toggles or heading focus.
   Tab remains native and Escape still returns to the main menu.
4. Keep scenery separate from authority. world.js, scene.js, menu.js and audio.js
   are byte-identical to the original First Light revision 4d6af0a. New design
   tests pin those bytes so a presentation refactor cannot silently rewrite them.

Both the operating-system reduced-motion preference and the existing Settings
toggle suppress the new CSS transitions. There is no decorative pulse loop.
The existing setting still controls the renderer in exactly the same way.

All honest doors remain: Solo opens New Game, Continue and Back; New Game only
restarts the real local example world, not a campaign; Continue explains that
nothing is persisted. Multiplayer opens Co-op and Online, each an explicit
coming-soon door with no connection. Settings changes audio and reduced motion.
Exit explains browser-tab ownership and offers the real foundation link. Sound
is still silent until a user gesture and synthesized with Web Audio only.

The previous laws remain in force: public canon is pulled on every page load
through the production SQL loader, byte-pinned serving mirrors must change in
the same commit as their sources, and private server data never crosses into
the client. Offline play uses whatever canon that load pulled; the next online
load takes the fresh truth. No service worker or long-term canon cache is added.
The renderer fence remains sanctioned only within docs/play/. No gameplay,
browser persistence or multiplayer has been added by this reskin.


## First Light — Solo door names (December 3, 2026)

The owner’s rename ruling changes New Game to Create Character and Continue to
Select Character. These are names only: Create Character still births one fresh
traveler and resets the local world clock, with no save created. Select Character
explains that no characters are saved and nothing on this screen is persisted.
There is no name entry, character list, account, persistence or new system. Solo
has no account behavior or account character limit implied by these doors.
The menu shape, icons, styling, keyboard behavior and all other laws stay intact.


## First Light — solo characters live in this browser

Create Character now opens a native name form. Accepted names birth a fresh
traveler and reset the demo clock, then remain available to Select Character.
Names follow the existing server spelling rule: 2–32 ASCII letters, with internal
spaces, apostrophes or hyphens; ends are trimmed, repeated spaces normalized,
digits rejected, and this browser's names are unique without regard to case.
Solo has no account. The form and saved list say so in browser-local terms.

### Canon owns the slot policy

The only public canon addition is a canon_definition row in schema.sql:
kind character-slots, id default, JSON {"default":3}. The existing schema-first
production loader fetches that SQL on every page load, without embedding the
value in client JavaScript. Solo reads and validates that row on creation; there
is no JavaScript fallback. Future canon changes require the docs/runtime/canon
serving mirror in the same commit; existing exact-byte/inventory tests enforce
that rule. A lower cap retains existing names and blocks additional creation.
The rule is available through the shared canon face to every mode, but the
existing server's hardcoded three-per-account enforcement is deliberately
untouched in this build. A future server migration is needed before an admin
canon edit changes that server enforcement too. Private server data never
crosses to this client.

### A portable record, not a gameplay save

The namespaced Storage key is the-rpg-foundation:solo-characters:v1. Its plain
JSON value has the shape {"version":1,"characters":[{"id":"opaque-uuid",
"name":"Aster","createdAt":"2026-12-04T02:00:00.000Z"}]}. No account ID, password,
canon copy, entity ledger, equipment or gameplay progress is stored. Makers can
export or synchronize this plain data later without treating a DOM node as state.
The small characters.js module takes a getItem/setItem storage interface and
injected time/ID functions for headless proofs. The thin character-ui.js layer
uses native labels, text inputs, buttons and an explicit remove confirmation.
Corrupt/unavailable/quota-failed storage fails honestly without overwriting it.
Browser clearing, private-mode policies or another person editing local data
can remove/change these records; this is not an authenticated account store.

Select Character lists names and created timestamps. Selecting one names the
fresh local birth; it does not restore a previous world or progress. Framework
EntityRegistry records intentionally stay skeletal {identity,kind}. The selected
record is detached, frozen world.character birth context, not a new entity
field, invented race/class package, or competing population authority. The real
EventBus/LocalHost spawn event still causes the renderer's traveler to appear.
The initial anonymous demonstration still runs without selecting a record.

Removal names the character and asks for confirmation before deleting only that
browser record. Cancel leaves it intact. There is no cross-device save, account,
server sync, file export, playable campaign or saved gameplay progress yet.
Audio remains gesture-gated, assets and SQL stay same-origin, and the renderer
fence, byte-pinned mirrors and append-only documentation laws remain in force.


## Backend tie-up: one public cap and a temporary local founder

The server now reads character-slots/default.default through the unchanged
production SQL canon loader, just as solo does. There is no server-side numeric
fallback. openServer(filename, {canon}) passes the same read-only facade to the
character service and private SQLite adapter; the option is a trusted composition
and test seam, never a request field. Normal startup uses the shared public canon.
Canon is loaded when the Node process imports the production loader: restart the
server after a canon deployment. The browser continues pulling canon on each load.
No canon bytes or byte-pinned serving copies changed in this backend leg.

Both creation boundaries enforce that value: the synchronous account service and
the SQLite BEFORE INSERT trigger. Every managed connection registers a
character_slots() SQL function that reads the same canon policy. Startup replaces
the old literal-cap trigger atomically, without rewriting any character or save.
An unmanaged connection lacking that function fails closed on insertion. Missing,
zero, negative, fractional or malformed policy refuses new characters, never
invents a default. Reducing the cap retains existing identities and opaque saves;
new creation stays refused until the account has fewer characters than the cap.
Names, global uniqueness, sessions and the public wire API remain unchanged.

### TEMPORARY dev-only tAdmin fixture — remove before shipping an example server

There was no existing development-mode convention. Admin startup now has an
explicit double opt-in: set NODE_ENV=development (or test) AND RPG_DEV_ADMIN=1
in the environment of the embedding Node process. For example, prefix the
existing server-entry invocation with NODE_ENV=development RPG_DEV_ADMIN=1.
The normal openServer/openHttpServer composition remains the same: the asynchronous
openHttpServer admin initialization seeds before the interactive bootstrap, so no
terminal ritual is needed. openServer alone is headless and does not initialize
any admin; trusted headless tests can await initializeAdmin(ledger) explicitly.
No CLI entry point, running public backend or account service was invented here.

With both switches, an empty admin database gets temporary founder login tAdmin,
password admin. Usernames use the existing lowercase canonical storage (tadmin);
login is case-insensitive. It is an admin, not a player account. Its credential is
salted and scrypt-hashed normally, never stored as plaintext. The short-password
exception is confined to this exact guarded founder and its persisted hash:
ordinary player and additional-admin passwords still require 8–1024 UTF-8 bytes.
Existing admin populations are skipped, never duplicated, overwritten or hijacked,
even if their founder is already named tAdmin. Concurrent initializers recheck
inside the SQLite transaction after hashing. Repeated starts keep the same ID.

Without RPG_DEV_ADMIN=1 there is no seed and no short-password exception. Setting
that flag with NODE_ENV missing, production, or anything except development/test
aborts admin startup. Configuration is captured at startup; restart to change it.
The founder marker remains immutable and unique. Disabling the guard does NOT
delete a persisted tAdmin founder: its weak login is denied on the next startup,
but the row remains and prevents a new founder bootstrap. Use a disposable local
database; retire/reset that development database deliberately, not automatically.
If an actual deployment is MISCONFIGURED with both development switches, the
known admin password WILL work there and grants founder privileges. This guard
cannot recognize a real deployment falsely labelled development: never enable
these switches on a real/shared deployment or expose the test database publicly.

To remove this temporary fixture, delete server/dev-admin.js and its explicit
imports/startup/authentication hooks in server/admin.js, plus the associated tests;
normal interactive bootstrap and normal password policy remain independent.
The seed is local development plumbing, not a backdoor enabled by default.
Executing server proofs vary actual loaded SQL to 1 and 4, exercise direct ledger
and multi-connection limits, invalid-policy refusal, retained saves, legacy-trigger
migration, both dev modes, disabled/production guards, founder preservation,
concurrent seeding, normal password rules, and the real HTTP login/session route.

Backend tie-up execution evidence: the Node 24 assembly ran all 1,036 framework
proofs and all 87 server proofs (73 retained plus 14 added) successfully. The
self-removing assembly scaffold is absent from the final tree; the ordinary CI
suite independently executes these same proofs on the documentation commit.


## First Light: canon-authored character birth labels and open additive tables

The first example project now teaches a small race/class/stat creation form.
Every list, label and number comes from the public SQL pulled on this page load:
birth-stat rows carry label/base; birth-race and birth-class rows carry label and
an adjustments object keyed by stat ID. Edit canon/schema.sql and its byte-pinned
docs/runtime/canon/schema.sql mirror in the SAME commit. No JavaScript choice
list is a second source of truth. Rename display labels, add rows, remove rows,
and fill every current stat's adjustment cell to author a different game.
Extra cells for removed stats are ignored; missing required cells, empty lists,
malformed numbers or unsafe sums fail honestly without creating a character.

Default table columns: strength, intelligence, wisdom, endurance, agility, vitality.
Base:     10, 10, 10, 10, 10, 10.
Human:     0,  0,  0,  0,  0,  0.
Orc:       3, -2, -1,  2,  0,  0.
Elf:       0,  2,  0, -1,  2, -1.
Dwarf:     1,  0,  0,  2, -1,  2.
Warrior:   2,  0,  0,  2,  0,  1.
Hunter:    0,  0,  2,  1,  2,  0.
Rogue:     0,  1,  1,  0,  3,  0.
Mage:     -1,  3,  2,  0,  0,  0.
Birth stat = base + race adjustment + class adjustment, shown term by term.
These are canon defaults at birth: no rolling and no point spending. Native
labelled race/class selects update the open arithmetic preview; native name input,
Enter submission, Tab focus, Back and explicit removal retain their semantics.
Choices are sorted by canon ID; the initial native selection is the first authored
option, not a hardcoded race or class. No name, cap or uniqueness law changed.

The storage namespace remains the-rpg-foundation:solo-characters:v1 so existing
browser data is found. The JSON envelope is now version 2 on the next successful
create/remove write: {version:2,characters:[{id,name,createdAt,race,class,birthStats}]}.
For example race is an authored ID, class is an authored ID, and birthStats is a
plain map such as {strength:15,...}, not a framework authority or saved progress.
Version 1 name-only records are read compatibly, without writing on read, and are
retained unchanged inside a mixed version 2 envelope. The list marks these as
legacy names with no assigned race/class/stats: no retrospective defaults are
invented. They can still be selected and removed. New birth records snapshot the
then-current values; later canon changes/removals do not rewrite historical births.
No account, cross-device sync, file export or browser-storage security is implied.

Creation says: Save a character name, race, class and birth stats in this browser
only, then birth a fresh traveler. No gameplay or progress is saved.
The preview explicitly says: Nothing in the demo consumes these stats yet.
Race and class are labels at birth only. Selection still births a fresh demo world;
the actual LocalHost/event/authority renderer contract is unchanged. The record is
detached immutable birth context, not a new src/ system. No gameplay consumes stats.
The small headless birth.js lesson owns reading and addition; characters.js owns
portable validation/storage; character-ui.js remains the native-DOM adapter.
Public canon still pulls each load, private server data never crosses to the
client, audio remains gesture-gated and all ornament/assets remain local.

Character-birth execution evidence: Node 24 assembled and passed 1,046 framework
proofs and 87 server proofs, including all ten new birth contracts. The temporary
assembly scaffold removed itself; ordinary CI and Pages run on this appended
documentation commit for independent exact-HEAD verification.


## First Light — stepped procedural creator (December 3, 2026)

This first example project is a lesson to open and change, not a fixed facade.
Creation now has three native-control steps: choose race, choose class, then name
and dress. Race/class pros and cons are the actual signed additive stat cells in
plain words, not invented abilities. The last step keeps the full base + race +
class ledger. Back preserves the draft; accepting saves only in this browser.
The success popup explicitly calls entering the game a placeholder: the waking
world does not show this person yet. No gameplay or progress is saved.

The preview is a separate, plain dark stage: no environment and no idle motion.
Drag rotates and stays where left; Left/Right arrows rotate and Home faces front.
Color controls snap to front and hold while picking; leaving them frees rotation.
No animation was added, and the existing reduced-motion law still applies.
All geometry is local Three.js primitives. Human is medium/plain; orc tall/broad
with a jutting jaw and tusks; elf lean/long-eared; dwarf short/sturdy/bearded.
Warrior adds sword/shield, hunter a bow, rogue a hood, mage a staff and robe.
Kit scales with its body. Shirt, pants and boots are colorable geometry layers.
There are no models, images, fonts, samples, cloaks or extra accessories fetched.

Maker map: appearance.js validates portable data and reads offerings; figure.js
is a pure choices-to-primitive-description lesson; creator-flow.js owns honest
step copy; creator-ui.js is the native DOM adapter; figure-view.js owns Three.js
meshes, input and disposal. Pure modules import neither DOM nor Three.js. The
preview never owns framework entities. world.js, scene.js and the real queued
spawn/event/authority composition remain unchanged; the preview is not that
world's traveler and does not claim to be gameplay.

Public canon now authors creator-hair rows (short, long, topknot, bald), a shared
creator-palette/default for all four channels, and creator-look/default as the
explicit initial suggestion. Ten shipped swatches are #000000, #1c1c1c, #383838,
#555555, #717171, #8d8d8d, #aaaaaa, #c6c6c6, #e2e2e2 and #ffffff. Initial colors:
hair #383838, shirt #8d8d8d, pants #555555, boots #1c1c1c; initial hair is short.
Every channel also has a native color picker and an exact six-digit hex field.
Randomize suggests only hair and colors, never name, race, class or birth stats;
every suggestion remains adjustable. Missing/malformed appearance data refuses
creation rather than inventing defaults. Canon edits change offered IDs, labels
and swatches on next load. Hair rows select supported primitive shape recipes;
a new silhouette/kit or a new hair geometry recipe requires adding readable code
in figure.js/appearance.js. Unknown visual recipes refuse honestly, never silently
show another race/class. Existing birth canon lists/tables are unchanged.

Storage key remains the-rpg-foundation:solo-characters:v1. New writes use envelope
version 3 with plain JSON records shaped as:


the shape is {id,name,createdAt,race,class,birthStats,appearance}, where appearance
is {hair: "short", colors: {hair:"#383838",shirt:"#8d8d8d",pants:"#555555",boots:"#1c1c1c"}}.
Hair is an authored ID; colors are normalized six-digit hex. No meshes, handles,
random generator, DOM nodes or renderer state enter the record. Versions 1 and 2
read without writes or retrospective appearance defaults. On a later explicit
create/remove, unchanged legacy records can live beside new records in a version
3 envelope. Historical data validates independently of today's offered lists.
Existing selection/removal stays honest and browser-local; no account, cloud
sync, cross-device saves, export UI or storage security is implied.

Canon and its serving mirror change in the same commit and remain byte-pinned.
Public SQL is still fetched each load, never embedded in creator code or held by
a service worker. Private server data never crosses to the client. Audio remains
silent until a gesture. Renderer imports remain fenced to docs/play only.

Creator execution note: the self-removing assembly ran the complete framework
and server suites before committing the creator. The ordinary main-branch suite
and Pages deployment also gate the published revision. No established workflow
was changed; the temporary assembly scaffold is removed.


## First Light — plain clothes, authored color and sleeping sound (December 3, 2026)

Owner revision: all classes now show only the race body, hair and basic shirt,
pants and shoes during creation. Sword, shield, bow, hood, staff and robe geometry
are removed, not merely hidden. Short hair uses small tufts rather than a cap.
Class still changes the real signed birth-stat ledger, never equipment or gameplay.
The class step says: Choose a class label. The figure stays in plain clothes.
These are the real class stat adjustments; no equipment or gameplay effects are granted.

Skin is the first color control. creator-skin rows hold per-race shelves and explicit
initial colors. Human, elf and dwarf each offer #f6dfcc, #eac4a6, #d8a37f, #c58b64, #ad714b, #8d5536, #693d29, #45291f.
Orc offers #b1c88d, #8dac70, #668954, #426b4b, #2b5144, #75b6ad, #4b929c, #326a8c.
Initial human/elf/dwarf/orc skin is respectively #c58b64, #eac4a6, #ad714b, #668954.
Changing race changes the shelf and resets skin to that race's canon suggestion;
custom six-digit skin hex remains allowed. No skin tone changes any stat or ability.

The shared creator-palette/default is now a 24-color rainbow shelf for hair,
shirt, pants and shoes: #111111, #3b2417, #70452b, #a66a3f, #d9b382, #fff2d5, #ffffff, #b8bec7, #646b78, #3b263f, #6f2545, #b8393f, #e05a35, #ee8b32, #f3c84b, #b8c94a, #6b9b45, #2f6e50, #2c9b8f, #55c4c6, #3979b8, #304c86, #6652a3, #a367b1.
The smaller 24px chips retain accessible labels and pressed/focus states. Every
palette and initial suggestion is plain public canon, pulled each load. Makers can
edit counts/colors/defaults; missing or malformed selected skin policy fails closed.
The initial shared look is short hair, hair #3b2417, shirt #3979b8, pants #646b78,
shoes #70452b. Native color pickers and exact six-digit custom hex fields remain.
Randomize includes skin, drawn from the selected race's shelf, as well as hair style
and all four other colors. This follows the standing all-colors ruling and can be
revised to hand-chosen skin later. Name, race, class and birth stats never roll.

New writes use version 4 at the unchanged storage key
 the-rpg-foundation:solo-characters:v1. The envelope is {version:4,characters:[...]};
each new record is {id,name,createdAt,race,class,birthStats,appearance}, with appearance
{hair,colors:{skin,hair,shirt,pants,shoes}} using normalized six-digit hex strings.
Version 1 names, version 2 births and version 3 appearances remain readable without
writes or invented skin. Version 3 keeps its original boots field; it is not renamed
inside historical data. An explicit create/remove can write a version 4 envelope
containing unchanged legacy objects beside new skin/shoes records. No game progress,
account, cloud sync or cross-device persistence is implied. The world still does
not show the created person; the success popup continues to say so explicitly.

Background sound is OFF FOR NOW, not deleted forever. audio.js remains unchanged
and asleep. app.js holds the single AMBIENT_PAD_ENABLED=false switch; both gesture
and toggle paths refuse to start the pad while false. Settings disables the audio
control and labels it Audio: off for now (unavailable). The status says Background
sound is off for now. Restoring the switch restores the existing gesture-gated
synthesizer, never autoplay. Reduced motion, native keyboard controls, front snap,
rotation, authority ticks and byte-pinned/live-canon serving laws remain intact.

Revision execution note: the self-removing Actions assembly proved the README
prefix, all unrelated canon lines, the serving mirror and protected boundaries,
then ran the complete framework and server suites before committing this revision.
The ordinary main-branch suite and Pages deployment verify the final published HEAD.


## First Light — two-screen creator ruling

The first example project is a maker lesson to open and change. Creation now has
only **Choose your traveler** and **Dress your traveler**; the separate class
step is removed. Choices keeps a small ornate primitive preview at the top left,
real race adjustments and the compact Base/Race/Class/Birth ledger below it,
and native name, race and class controls on the right. The first silhouette is
a labelled suggestion, not a silently selected race. Class remains a stat label,
not equipment. Every figure stays in plain shirt, pants and shoes.

Circular native arrow buttons sit at the bottom corners. Choices Back returns
to Solo; its forward arrow is disabled until a name and explicit race and class
choices exist, then the unchanged name, duplicate and canon-cap laws preflight
without saving. Dressing Back preserves the draft and returns to choices.
The dressing forward arrow still saves to this browser and opens the existing
honest success popup; its ultimate game-entry action remains deferred.

Hair and Randomize look sit at the top of the dressing panel (a placement choice
open to owner revision). Skin, hair, shirt, pants and shoes have compact canon-
driven shelves with a gear chip last, opening the native color chooser. Hex text
fields and preview bars are gone: the figure is the preview. Randomize changes
only appearance, including skin drawn from the selected race shelf. There are
no new canon rows or record changes: version 4 saves and untouched readable
versions 1, 2 and 3 retain the earlier compatibility law. No gameplay or progress
is saved, no account or cross-device sync exists, and the world does not yet
show this person. Sound remains off for now. Live canon and byte pins stand.

Documentation coverage for this leg: creator-ui, creator-flow, characters, CSS
and the touched native-control tests include purpose headers and intent comments.
The preview, storage and canon modules stay separate so makers can restyle the
form without changing birth authority. Browser layout and native OS picker
rendering are not claimed by the headless DOM seam.


### Two-screen creator execution and documentation note

The assembly suite executed 1,067 framework tests plus 87 server tests (1,154
total, zero failures). Native-control regressions include explicit arrow gating,
Back draft retention, live arithmetic and gear-to-native-picker access; the
regular main workflow remains the final-HEAD gate. No canon, runtime mirrors,
renderer bytes or server/framework sources changed in this redesign.

Coverage pass: creator-ui.js, creator-flow.js, characters.js, style.css and the
five touched creator/character test files carry purpose headers and inline
intent comments. Existing birth.js, appearance.js, figure.js and figure-view.js
were spot-checked: their headers explain the data/geometry/adapter boundaries.
Thin spots outside this leg were deliberately left untouched: audio.js, world.js
and menu.js have terse module summaries; app.js still has an old general audio
header although its explicit disabled-pad switch is authoritative. These are
documentation caveats, not a claim that all older client files are fully taught.

## The maker’s desk — visual workshop leg (December 4, 2026)

The public /admin/ page now carries the full tabbed visual plan after the existing
separate admin sign-in. This is the UI/UX leg, not a completed canon editor.
The latest owner ruling explicitly defers backend approval/writing. No approved
canon or serving-mirror bytes are changed by this panel in this build.

The desk has 26 real tabs: overview; stat bases; races and adjustments; classes
and adjustments; character slots; curated swatches; race skin palettes; hair
styles; initial clothing colors; review drafts; accounts and access; name rules;
sessions and origins; server and storage; abilities; factions; items; mounts;
NPCs; pets; skills; talents; framework systems; world and saved state; First Light
and sound; panel preferences. Empty canon shelves say they have no authored rows.
Unwired areas have labelled, disabled visual controls, not pretend operations.

The seven character/appearance dial areas read actual canon and can rehearse
in-memory drafts. Review shows canon kind/ID, field, current value and proposed
value. Drafts are a batch preview only; the “Approve & write canon — not wired
yet” button is disabled. Adding/removing entries and SQL persistence are deferred.
Reloading canon, logging out or reloading the page discards draft previews.
Only the light/dark preference is saved in browser storage. No credential, token
or draft is persisted. Dark stone-gold is default; the persistent header button
switches to warm-paper light. Native keyboard focus and reduced-motion rules
apply to both. No framework, bundler, remote font, image, renderer or sound added.

The future approval law remains: explicit batch approval, literal canon/*.sql
writes and identical docs/runtime/canon mirrors together in the local working
tree, then owner diff review and commit in GitHub Desktop. The repository remains
canon truth. That writer, crash handling and deep write round-trips belong to
the wiring leg, not this visual plan. Existing account operations are clearly
labelled LIVE ACCOUNT OPERATIONS and remain real; they are not draft operations.

### Walk it locally from the deployed page

Use Node 24.x and a disposable local database, never a real/shared deployment.
No install is required for this launcher. From the repository root, on POSIX:

```sh
NODE_ENV=development RPG_DEV_ADMIN=1 node server/local-admin.js
```

On PowerShell, set $env:NODE_ENV='development' and $env:RPG_DEV_ADMIN='1',
then run node server/local-admin.js. The launcher binds only 127.0.0.1:8787
and allows the existing https://ronkrelic.github.io Pages origin. Open
https://ronkrelic.github.io/the-rpg-foundation/admin/ in the browser; enter
http://127.0.0.1:8787 as Server API origin, then tAdmin / admin. This reuses the
existing login, Bearer session and account view; it does not add a second login.
If the browser asks permission for Pages to access the local network, allow it
only for this trusted page. Browser mixed-content/local-network policy may refuse
the request; a local HTTPS reverse proxy is the fallback, with its explicit
origin configuration. No claim is made to bypass browser security policy.

The disposable server/data/workshop-dev.sqlite is deliberately separate from a real
game DB. Existing admins are never replaced: if it already has a founder, use
that founder or stop the server and deliberately retire the disposable DB before
trying a fresh seed. The launcher starts no playable world and refuses character
binding. Ctrl-C closes it. Never enable the known temporary credential on a
shared machine or deployment; see the earlier seed warnings.

Only GET /admin/canon was added: authenticated existing admin, exact allowlisted
Origin, captured NODE_ENV development/test plus RPG_DEV_ADMIN=1, and loopback
bind required. Outside that mode it returns 404. Player/anonymous access is
refused. Every read reloads literal SQL from disk and reports serving-mirror
consistency without repairing it. The public Pages shell stays public and inert
before login; it cannot itself enforce server access. Existing account API
behavior is unchanged. No draft, approval or canon-write API exists.

Lesson boundaries: docs/admin/model.js is portable interface state; ui.js is the
thin DOM adapter; style.css carries both themes. server/canon-workshop.js is a
read-only disk snapshot seam reused by server/http.js. No src/, canon, vendor,
byte-pinned runtime mirror, package.json or existing workflow is changed.
The new node:test cases exercise tab/keyboard state, both themes and persistence,
honest labels, real-data previews, fail-closed inputs, dev refusal, CORS, login,
logout and absent writers. They do not claim future SQL-writer implementation or
prove native rendering on the owner’s machine.

### Workshop visual review and honest limits

The polish pass adds compact stat/hair shelves, a three-column additive-table
layout, labelled read-only canon fields, and a sticky, independently scrollable
detailed area menu. Phones use a grouped native Control area picker rather than
a 26-item horizontal ribbon. Session/connection details stay available in an
explicit disclosure. Both themes include the legacy account forms and tables,
with the same surface tokens, visible focus and readable disabled states.

A private browser fixture loaded the actual committed HTML, UI modules and SQL,
ran the original sign-in UI against an explicitly simulated API, and walked all
26 areas in both themes without horizontal overflow. Separate phone walks
exercised native area selection, draft/review and theme switching. This is a
visual/interaction fixture, NOT proof of real Pages-to-local-server browser
authentication. The deployed public login shell and persisted theme switch were
also inspected. Real loopback HTTP, tAdmin login, Pages-origin CORS and refusal
paths execute in the server tests. The owner’s browser/local-network permissions
and actual local server are not available in this build environment, so that
end-to-end browser step remains for the owner’s local walk. No future SQL writer,
real deployment administration or playable world is claimed.

## Admin approval wiring — December 4, 2026

Approve is wired for the seven existing draft areas: stat bases, race adjustments,
class adjustments, character slots, curated swatches, race skin palettes and hair
styles. Initial clothing colors and world-canon inspectors remain read-only;
other planned control shelves remain honest shelves. No visual redesign is made.

Run locally with Node 24.x, from the repository root:

```sh
NODE_ENV=development RPG_DEV_ADMIN=1 node server/local-admin.js
```

Use the admin panel's explicit Server API origin `http://127.0.0.1:8787`.
The disposable private database remains `server/data/workshop-dev.sqlite`.
The strictly development-only `tAdmin` / `admin` seed is unchanged.
Every `/admin/canon` route requires an authenticated admin session, development
or test mode, `RPG_DEV_ADMIN=1`, a loopback bind and a loopback socket peer.
Outside these development conditions it returns 404. Existing origin allowlisting,
Bearer authentication and session expiry still apply; no cookies are introduced.

GET `/admin/canon` advertises the guarded writer. POST `/admin/canon/draft`
validates a non-empty batch without writing. POST `/admin/canon/approve`
revalidates old/new rows against current disk canon and live birth/appearance
validators, then rewrites the literal SQL inserts in `canon/schema.sql` and its
byte-identical `docs/runtime/canon/schema.sql` mirror. It preserves other SQL,
rejects stale drafts, malformed shapes, unknown rows, unsafe integers and sums,
invalid palettes/recipes, and character-slot values outside 1–3. Submitted SQL,
paths and filenames are not accepted. The writer rejects symlinks, hardlinks,
unknown filenames and pre-existing mirror mismatches. All nine canon files are
loaded to validate the candidate; only the current seven dial kinds are editable.

Success lists the exact changed files. The panel NEVER commits or pushes.
The owner reviews the working-tree diff in GitHub Desktop and commits canon and
mirror together: the human is the commit gate. The running server keeps its
startup canon: restart it to use approved values. Browser canon loads explicitly
use no-store; there is no service worker or durable canon cache added here.

Approve requires genuine changed drafts plus a live, guarded server connection.
The client checks capability on connect, every five seconds and again on submit;
network loss cannot be detected instantaneously. Failed checks disable approval,
and server rejection reasons are shown as plain text. An interrupted approval is
never automatically retried: inspect the local diff before manually retrying.
Hosted Pages alone cannot write files. Drafts remain memory-only until approval.

Implementation decisions for owner overrule: reuse the existing portable
birth/appearance validators without editing the creator screens; retain all
current row/array shapes (no add/remove); cap the admin slot dial at 3 without
changing the production slot API; serialize approvals and reject stale data.
The paired writes are not a filesystem transaction: targets are all preflighted
and opened first, with best-effort restoration on write failure. Back up/review
the tree after disk failure; cross-process external editors must not race approval.

CI (Node 24.x, raw TAP) executes draft accept/reject, guard, HTTP/session, safe-path,
byte-identical mirror, fresh-process startup and stubbed-client submission tests.
CI proves the API and writer; the owner's Pages-to-local browser walk on the
owner's machine remains the true end-to-end acceptance test. No Codespace,
launcher split, examples, First Light or creator-screen edits are part of this leg.


## Restructure move leg — 2026-12-04 (supersedes earlier launcher instructions)

The RPG Foundation now has **one local operator door**: `server/local-admin.js`.
The former examples/dev-admin-server.js composition is folded into it, and
examples/first-world.js has moved to [tools/first-world.js](tools/first-world.js).
The examples/ directory is removed. Equal-depth tools/ keeps its ../src imports.
QUICKSTART.md and its executable welcome-mat tests use the new tools/ path.

### One door in Windows PowerShell (Node 24.x, repository root)


```powershell
$env:NODE_ENV="development"
$env:RPG_DEV_ADMIN="1"
node server/local-admin.js
# Stop with Ctrl+C before switching modes:
node server/local-admin.js --disposable
# Headless teaching tool (no server setup):
node tools/first-world.js
```

Real operation is the default: restore the saved world, bind character identity,
accept the original birth wishes, spawn entities and expose population. This is
the previous tiny teaching composition, not a claim of production game readiness.
Fresh first run initializes **server/data/local-world.sqlite**; subsequent runs
reuse it. This deliberately new basename does not inspect, copy, migrate or open
the old dev database. That old local scratch file is the owner's alone to delete;
this move does not touch it. Back up the new persistent database while stopped.

The explicit --disposable flag selects the prior workshop behavior: separate
server/data/workshop-dev.sqlite, deny-all wishes, empty records, no character
binding and non-interactive admin initialization. Disposable means scratch-grade,
not automatic deletion on exit: this preserves the prior workshop data lifecycle.
Data selection is outside world policy; composition knows no database filenames.
Both modes retain the dev/test plus RPG_DEV_ADMIN=1 opt-in, guarded empty-admin
seed, bearer sessions, founder-only admin creation, startup canon loading and the
canon-workshop review/approval boundary. Neither mode bypasses approval.
Ctrl+C (or SIGTERM) drains accepted work, saves the world and closes the ledger.
The development fixture admin is never substituted for an existing admin.

### Explicit operator choices, open to overrule

- Port remains **8787**, not the old example's 3742. RPG_DEV_PORT is retained with
  the old integer-only 1–65535 validation. A changed port also changes the exact
  allowed local API origin. Binding remains 127.0.0.1 only.
- Origins remain exactly https://ronkrelic.github.io and http://127.0.0.1:8787
  (or the validated override). No localhost, wildcard or extra docs ports added.
- Persistent basename is local-world.sqlite, confined by the existing ledger to
  server/data. No migration is intended. The default mode is real local operation,
  but still development-only, with the existing development bootstrap credentials.
- No automatic reset of workshop-dev.sqlite, no world-policy/canon edits, no
  retirement of server/dev-admin.js and no move of loadtest/run.js.

### Historical README corrections (append-only)

Earlier examples/ links and instructions remain historical text, not current paths:
the first-world link formerly around line 1430 now means tools/first-world.js;
the First Light policy note around line 1572 points to the composition now in
server/local-admin.js (no First Light screens changed); generic examples wording
around line 2222 does not imply an examples/ directory remains. The workshop-only
current-door instructions around lines 2106–2179 are superseded above: default
is persistent real operation, and the former behavior now needs --disposable.
The actual local Windows/browser walk remains the true end-to-end test; CI proves
headless composition, guards and persistence, not the owner's local environment.

## Movement authority — December 4, 2026

The engine now has a headless **MovementSystem** in `src/systems/movement.js`: one
instance per world is the single authority for entity position and in-flight
transit. EntityRegistry remains the sole population authority; it still stores
only skeletal identities and kinds. Hosts schedule systems, never own movement.
This leg does **not** connect First Light's traveler or change any renderer.
Rendering must eventually reflect these views, never assign their positions.

### Authority and intents

Construct `new MovementSystem({ entities, events, clock, policy? })` with the
world's existing services. Trusted spawn composition calls
`register(identity, { controller, position: { x, y, z }, maxSpeed? })` once for an
existing entity. Reenrollment refuses, so enrollment cannot reposition an actor.
There is deliberately no controller-transfer or teleport operation. Controllers
are opaque nonempty strings supplied by trusted authenticated composition, not
identity claims copied from a client wish. ServerHost's existing binding and
validation guards remain mandatory; no new authentication scheme is introduced.

A controller submits either:

`move(controller, { identity, id, destination: { x, y, z }, speed? })`

`move(controller, { identity, id, waypoints: [{ x, y, z }, ...], speed? })`

Both return frozen `{ accepted: true }` or `{ accepted: false, reason }`. The
controller must own that enrolled identity. Unknown/retired movers, non-JSON
input, extra fields, malformed/nonfinite/out-of-range coordinates, empty or
oversized routes, invalid speeds, replayed intent IDs and active-route conflicts
refuse with plain reasons. Accepted IDs are retained per entity for its lifetime
and saved, so replaying an older completed or cancelled journey also refuses.
That history grows with accepted journeys; sequence-based compaction is a future
policy decision, not silently weakened replay protection. Rejected IDs are not
consumed. To replace an active route, cancel it before submitting a new ID.

`cancel(controller, identity)` checks ownership and stops at the last simulated
position, without advancing an un-ticked interval. `setPosition(identity, ...)`
and `setTransit(identity, ...)` always refuse, including calls from hosts or
other systems. `lookup(identity)` returns a detached deeply frozen view of
position, speed bound, transit (ID, remaining waypoints, speed) and accepted-ID
history, or null. Editing a view, enrollment input, route input or snapshot
cannot mutate the authority. Private fields and a frozen instance prevent direct
position assignment. Construct/restore services and enrollment are trusted
composition capabilities; do not expose the authority object as a client RPC.

### Time, plain-data defaults and events

All points explicitly use x/y/z (a 2D game supplies z:0). World units are
game-defined; speeds are units/second and clock deltas are milliseconds. The
exported frozen MOVEMENT_DEFAULTS are plain bootstrap data: defaultSpeed 1,
maxSpeed 10000, maxCoordinate 1000000 (absolute, on each axis), maxWaypoints 256.
An entity's omitted maxSpeed uses defaultSpeed; an omitted intent speed uses its
entity bound. A full explicit policy may override these data within validated
safety ceilings. No canon SQL values were changed or added. A later approved
canon adapter may supply movement policy and per-entity speed data.

Call `tick()` after advancing the injected clock. The system samples it once and
spends at most speed × elapsed-seconds distance per mover, including across
multiple straight-line waypoint segments. It never overshoots, banks unused
distance, or advances twice at the same timestamp. A newly accepted move starts
at the current clock boundary, not at some earlier idle tick. The clock must be
nonnegative safe whole milliseconds, matching host tick guards. There is no
ambient timer, fixed frame rate or hidden random input. Zero-time ticks emit no
progress; coincident waypoints resolve on the next positive elapsed tick.

The ordinary EventBus topics are `movement.started`,
`movement.waypointReached`, `movement.arrived`, `movement.cancelled` and
`movement.rejected`. Payloads are detached/frozen: successful lifecycle events
carry identity and position; started includes transit, waypointReached includes
ID and remaining count, arrival includes ID, cancellation includes ID/reason.
Rejections carry identity (or null for malformed input) and reason. State commits
before notification. Reentrant mutation refuses while notifications run; tick
and snapshot reentry throw. A retired mover disappears immediately from reads
and saves and its in-flight cancellation is published on the next movement tick.

### Host and SaveGame composition

LocalHost and ServerHost accept an **optional** `movement` service. Their existing
FIFO, authorization and callback behavior is unchanged without it. When supplied,
its tick runs after clock advancement and all existing hooks, preserving those
hooks' relative order. Do not also install movement.tick as another hook.
Authored applyWish still owns dispatch: spawn with EntityRegistry, enroll through
movement.register, and route approved wishes through movement.move/cancel. Hosts
do not gain a population, position ledger or permissive network dispatch. The
composition tests spawn through real host wishes and move without any renderer.

Use `withMovement(existingManifest, movement)` with SaveGame to add the movement
entry explicitly. The existing manifest must include entities. This adapter
returns a new manifest: movement saves after existing entries and restores
immediately after the fresh EntityRegistry, using that staged population.
DEFAULT_MANIFEST and all legacy exact-key saves remain unchanged unless a game
opts in; opt-in worlds have one additional system and saved authority.

Movement `snapshot()` captures policy, positions, remaining routes, speeds, bounds,
controllers and accepted-ID history as plain data. Static
`MovementSystem.restore(snapshot, { entities, events, clock })` validates the
whole shape into a fresh authority without replaying movement lifecycle events.
The SaveGame adapter takes its clock from `services.movement.clock`, for example
`savegame.restore(saved, { ...otherServices, movement: { clock: freshClock } })`.
It binds the restored entities, not a running population. Recompose SaveGame and
the host around that fresh graph and its callbacks before continuing. As with
other authorities, save only between operations at a stable clock boundary.
Restore preserves the exact last simulated position, remaining waypoints and
speed, rebases elapsed time to the supplied clock, and performs no offline
catch-up. Round-trip tests continue a mid-flight restored journey to arrival.

### Scope and proof boundaries

This is movement authority and advancement, **not pathfinding**. Only straight-line
and explicit waypoint travel are supported. The headless world has no terrain
representation yet: terrain passability, collision, A*, navigation, combat, NPC
behavior changes and save-version migration are deliberately future legs. No
rendering, First Light/creator/admin changes or workflow changes belong here.
With owner approval, only the changed source files' exact runtime mirrors are
synchronized; the existing byte/inventory parity guard remains unchanged.

The node:test proofs are in tests/movement.test.js and execute under the existing
CI tests/*.test.js glob, not a separate dormant script. Raw GitHub Actions TAP is
the execution evidence; browser editing is not local Node execution. Automated
headless proof does not replace the owner's local walk, which is the true
end-to-end test. These bootstrap/API/timing choices remain open to owner overrule.

Census clarification after this leg: the repository contains 34 system modules.
The unchanged default SaveGame manifest still has 25 saved authorities; opting in
with withMovement adds the movement authority for 26 in that composed manifest.
The two server census assertions now expect 34 modules without relaxing their
25-default-authority or no-canon-write checks.


## Combat leg: generic attack intents (opt-in, December 2026)

This is a maker system, not a game rule set.

### Authorities and compatibility

- New `CombatIntentSystem` in `src/systems/combat-intents.js` owns ONLY per-attacker
  cooldowns and accepted intent/history (the last strike is the engagement view).
  Existing `CombatSystem` in `combat.js` remains the unchanged d20 resolver: no
  existing production API or default save behavior is replaced.
- Survey found the existing vitals authorities: `StatBlock` owns maxima and
  `PoolSystem` owns current resources. They are reused WITHOUT source changes;
  no second health/vitals authority is added. Trusted composition registers a
  pool definition against an authored max stat and explicitly opens that pool.
  The combat option `healthPool` selects its key (default `health`).
- Movement's frozen `lookup(identity)` supplies position AND controller enrollment;
  combat stores neither a second placement nor a second controller mapping.
  Authentication is the host's responsibility: never trust a wire controller ID.
- No HUD/presentation system was found among the 34 pre-leg system modules.
  Hotbar is data/slot management, not a HUD. This leg adds one system module (35
  total), not rendering. All new source is headless plain JS with no dependencies.

### API and data

Construct `new CombatIntentSystem({entities,movement,pools,clock,events,
attacks?,healthPool?})` with the SAME world services used by movement and pools.
`attacks` is a plain keyed object, for example
`{ tap: { damage: 3, range: 2, cooldown: 750 } }`. Omitted fields use exported
`ATTACK_DEFAULTS = {damage:1, range:1, cooldown:1000}`; an omitted catalog provides
key `default`. Units are pool units, movement world units and milliseconds.
Definitions are detached/frozen at construction; canon abilities are NOT read.

`attack(controller, {identity,target,id,attackKey})` returns a frozen accepted
strike or `{accepted:false,reason}`. It validates closed plain intent shape,
known definition, existing/movement-enrolled attacker, ownership, existing target
and both positions, unique per-attacker intent ID, cooldown, safe arithmetic,
Euclidean 3D distance <= range, and positive attacker/target vital current.
Missing pools reject; combat never invents HP. Damage/range accept finite values
0..1e12; cooldown and clock require nonnegative safe integer milliseconds. Zero
damage/range/cooldown are meaningful. No randomness or implicit attack formulas.

`tick()` emits elapsed cooldown readiness once; hosts schedule it explicitly.
An attack may land at its deadline without a prior tick. `lookup(identity)` and
`snapshot()` return detached/frozen combat-only pictures. Accepted IDs persist
for replay protection; rejected IDs do not consume cooldown or history.

### Events and vitals

Only `pools.damage(target, healthPool, amount, source)` applies damage. Its existing
`pool.changed` / `pool.depleted` events publish first; combat observes the
returned zero-current transition rather than writing HP. Healing remains
`pools.heal(...)`, with existing `pool.changed` / `pool.revived` notifications.
External depletion remains a pool event; combat's defeat notification describes
ONLY a defeat caused by this resolver, not a global death/respawn policy.

Then combat publishes `combat.accepted`, `combat.landed`, `combat.damageDealt`,
optional `combat.cooldownStarted`, then `combat.defeated` if that strike depleted
the target. Strike data carries `attacker,target,id,attackKey,poolKey,amount,applied,
attackerPosition,targetPosition` (positions captured at strike time, not live
references). `combat.cooldownReady` carries the last strike and `remaining:0`;
started carries its duration in `remaining`. `combat.rejected` carries available
attacker/target/id and a plain reason. Reentrant mutation is refused; recursive
rejection events are suppressed. No existing `combat.attack` / `combat.damage`
legacy topic payload is changed. Observers must not mutate linked authorities
while any system commits, consistent with existing pool/ability contracts.

### Save and host composition

`withCombat(manifest, combat)` returns a NEW opt-in manifest. Compose movement
with `withMovement` first and include the ordinary fresh stats/pools adapters;
required keys are `entities,movement,pools`. Combat restores AFTER those services
(and before encounters when present), using `services.combat.clock`; movement
uses `services.movement.clock`. Pass the SAME new clock to both. Keep restored
pools bound to restored StatBlocks, not old instances; swap the returned graph
together. HP persists only in the pool save; maxima persist only in stats.
Cooldowns save REMAINING milliseconds and rebase at load: offline time does not
advance them. Restore is silent and rejects malformed records. Default manifests
and old saves stay exact unless explicitly composed; no save-versioning work here.

`LocalHost` and `ServerHost` accept optional `combat` just like `movement`.
Their hooks run existing authored hooks, then movement, then combat. Authored
`applyWish` dispatches attacks using a trusted controller. Hosts own no combat
state, HP, or automatic attack selection. Existing behavior is unchanged when
combat is omitted. New `tests/combat-intents.test.js` executes under the unchanged
Node 24 standard CI glob, including real host/movement/pool round trips.

### Scope and decisions open to overrule

This leg implements attack resolution, range via authoritative positions,
cooldowns, and integration with existing vitals. It does NOT implement abilities
or canon wiring, NPC decisions, aggro, terrain/line-of-sight, respawn, loot, death
consequences, or rendering. No First Light behavior, creator/admin UI or canon
SQL is changed. Every changed/added src file is mirrored byte-identically in
`docs/runtime/src` in the same commit; the parity guard stays untouched.

Judgment calls for owner overrule: a parallel generic resolver rather than a
breaking rewrite of d20 combat; movement enrollment reused for ownership; fixed
damage/always-land valid attacks; Euclidean 3D range; self-targeting allowed (no
implicit team/friendly-fire policy); default health pool key and data/size/time
bounds above; full lifetime accepted-ID retention (unbounded like movement);
last strike as history/engagement view; pool notifications before combat events;
no global defeat relay or implicit regen/respawn. CooldownReady is tick-driven,
so an overdue attack can replace its pending ready notification before a tick.
These choices are explicit bootstrap conventions, not canon or variance.

Proposed NEXT wiring, requiring owner approval: translate selected abilities
shelf rows into a validated plain attack catalog in trusted composition, retaining
stable keys, never embedding SQL/canon reads in combat. Agree on the mapping and
cost/eligibility authority first; do not silently reuse d20 formulas or duplicate
ability cooldowns. NPC decisions and save versioning remain later separate legs.
CI execution proves automated contracts; the owner's local walk is the true test.


## UI rebuild: one headless interface-state authority

The UI system **owns headless interface state and renders nothing**. It is not a
renderer, HUD, layout engine or browser widget library. Makers supply presentation
and input adapters. No DOM reference belongs in src/.


Import `UISystem` and `withUI` from `src/systems/ui.js`. The hotbar is its
first section, not another independent system. Constructor options remain
`{slotCount, ledger, learned: Map<character, LearnedSystem>, events}`.
`ui.hotbar`, `ui.sections.hotbar` and `ui.section('hotbar')` resolve the same
frozen capabilities. They expose `bind(character,slot,binding)`,
`unbind(character,slot)`, `select(character,slot)`, `cycle(character)`,
`list(character)`, `ready(character)`, `occupied(character)` and
`free(character)`. Those same calls also work directly on `ui` for muscle
memory. These are aliases into ONE authority, not copied section state.

Free rebinding, per-character uniqueness, knowledge and watched-ledger serial
gates, zero-based slots, wrapping selection, deeply frozen detached reads,
publication/reentry guards and batch clear-before-notify behavior are unchanged.
UI never casts, owns an item, invents knowledge, places an entity or changes HP.
The ledger still issues serials; UI owns only its serial pointers. Selection is
volatile exactly as before; unbind and departed serials clear a selected slot.

### Clean save contract and composition

`ui.snapshot()` produces exactly:

```js
{ sections: { hotbar: {
  slotCount: 4,
  characters: [{ character: 'hero', bindings: [null, null, null, null] }]
} } }
```

`UISystem.restore(snapshot,{ledger,learned,events})` constructs fresh state,
revalidates all pointers and resets selection without replaying interface events.
The envelope and section records are closed; unknown sections are rejected, not
silently dropped. There is **no old hotbar save or manifest support**, migration,
compatibility shim or fallback. Saves have not shipped: author the clean shape once.

The default SaveGame manifest replaces `hotbar: HotbarSystem` with
`ui: UISystem` in the same save/restore position. It still has 25 authorities;
all other relative ordering and encounters-last remain unchanged. Provide
`services.ui: r => ({learned: new Map([['hero',r.learned]]),events})` so knowledge
comes from restored peers; SaveGame always links the freshly restored item ledger.

For custom manifests `withUI(manifest,ui)` requires `items` and `learned`
entries and a unique `ui` entry, inserting restore before encounters when present.
Compose it alongside `withMovement` and `withCombat`. Its `services.ui`
factory receives the restored dictionary; supply a per-character learned Map and
the ordinary live subscription bus. It never saves services or subscribes during
malformed-state preflight. Like the existing adapter pattern, swap all restored
references and rebuild host callbacks together, between complete verbs.

LocalHost and ServerHost accept optional `ui` alongside movement/combat. UI has
no tick: authored applyWish dispatches to its section verbs, host.snapshot still
delegates to SaveGame, and no host stores interface truth. Passing UI does not
automatically add a save entry or invent network authorization/replication rules.

### Events and future interface seams (explicit choices for overrule)

Keep `hotbar.bound`, `hotbar.unbound`, `hotbar.selected` and
`hotbar.cleared` unchanged, with the same receipts and timing; item departure
still listens to `item.removed`. No duplicate ui.* publications are introduced.
This deliberately preserves subscribed makers' muscle memory rather than renaming
events. The manifest key change, module removal, retained volatile selection,
direct-call aliases and untimed host composition are explicit rebuild judgments.

Future HUD, menu or dialog STATE can join as another named capability in the
section table plus one closed plain-data snapshot/restore section. Give each its
own explicit verbs and validation, capture it from the same UI authority, stage
and validate all sections before attaching live listeners, and keep views detached.
Do not add another system owning interface state or put renderers into this one.
Only hotbar is implemented now; arbitrary plugin registration, HUD/menu features,
layout and rendering are deliberately not promised. The fixed named envelope and
section lookup are the extension seam, not a claim those features already exist.

### Pre-edit hotbar reference census (2773519)

Every tracked text path in the repository tree was read before edits. Matches:
- `FEATURE_MATRIX.md`: lines 35
- `README.md`: lines 371, 421, 730, 806, 2439
- `docs/runtime/src/systems/hotbar.js`: lines 26, 36, 40, 49, 54, 59, 60, 61, 65, 73, 77, 83, 95, 121, 133, 134, 144, 145, 159, 160, 174, 216, 223, 224, 229, 231, 234, 235
- `docs/runtime/src/systems/savegame.js`: lines 68, 98, 129, 166, 177, 245, 246, 250, 258, 260, 261
- `src/systems/hotbar.js`: lines 26, 36, 40, 49, 54, 59, 60, 61, 65, 73, 77, 83, 95, 121, 133, 134, 144, 145, 159, 160, 174, 216, 223, 224, 229, 231, 234, 235
- `src/systems/savegame.js`: lines 68, 98, 129, 166, 177, 245, 246, 250, 258, 260, 261
- `tests/banking-save.test.js`: lines 38, 121, 128, 136
- `tests/durability.test.js`: lines 38, 123, 130, 138
- `tests/fixtures/character-world.js`: lines 34, 116, 128, 134
- `tests/hotbar-save.test.js`: lines 4, 36, 128, 135, 143, 182, 183, 184, 191, 194, 195, 196, 198, 204, 208, 210, 211, 213, 214, 219, 221, 222, 224, 229, 230, 235, 240, 241
- `tests/groups-save.test.js`: lines 36, 128, 135, 143, 187, 188
- `tests/hotbar.test.js`: lines 5, 6, 19, 35, 37, 39, 49, 51, 60, 61, 78, 79, 89, 91, 92, 93, 94, 97, 99, 100, 102, 105, 106, 107, 111, 112, 115, 117, 118, 119, 120, 121, 124, 125, 134, 135, 136, 143, 151, 152, 153, 163, 164, 168, 193, 195, 201, 205, 210, 211, 212, 214, 215, 218, 219, 222, 224, 229, 230, 239, 240, 243, 252
- `tests/mail.test.js`: lines 38, 125, 132, 140
- `tests/savegame.test.js`: lines 38, 130, 142, 150, 542, 543, 563, 564, 584, 585, 609, 610
- `tests/summons.test.js`: lines 38, 374, 381, 389
- `tests/targeting.test.js`: lines 180, 265, 272, 280

No matches in docs/play, docs/admin, server, hosts or QUICKSTART. No live-site
module imports hotbar. The only production importer was SaveGame and its mirror.
Therefore remove src/systems/hotbar.js and its mirror, replacing them with ui.js
in the same commit: **35 system modules before and after**, no re-export shim.
Historical README lines and FEATURE_MATRIX remain historical, not import paths;
this appended section supersedes their hotbar module/default-manifest references.
Existing hotbar proof files are ported to UISystem (their filenames stay useful);
new ui.test.js proves section identity, clean envelopes, SaveGame and both hosts
alongside real movement and combat. GitHub Actions on Node 24 is execution proof;
the maker's local walk remains the true acceptance test.


## NPC behavior execution: an opt-in minds companion

### Survey, ownership and plain data

MindSystem already owns cognition: immutable kind-keyed graphs, one first-matching
transition per think, and saved per-identity cursors. This leg COMPOSES with it,
not a competing state machine. TargetingSystem still owns current targets and
game-declared sight and remains deliberately unsaved. Movement owns position and
transit; CombatIntentSystem owns strikes/cooldowns; PoolSystem owns current HP.
Conditions owns affliction lifetimes, factions reputation, encounters turn order,
and dialogue conversations. None is replaced by an autonomous NPC scheduler.

BehaviorSystem (src/systems/behavior.js) owns only enrollment, intent serials and
patrol indices. It reads live authorities, calls minds.think with measured facts,
and executes its static JSON intent through movement.move / cancel or
combat.attack. It never assigns position, HP or cooldown. Census: **35 to 36
system modules**. DEFAULT_MANIFEST and all existing production methods stay
unchanged; no new service is scheduled unless opted in.

Makers still registerBehavior(mindRegistry,graph). The key equals entity kind;
there are no per-entity graph overrides. Here is a minimal authored graph (the
state/kind names are examples, not a built-in game catalog):

```js
registerBehavior(mindRegistry, {
  key: 'authored-kind', entry: 'watching', states: [
    { key: 'watching', intent: { type: 'wait' }, transitions: [
      { next: 'approaching', conditions: [{ type: 'flag', flag: 'hasTarget' }] }
    ] },
    { key: 'approaching', intent: { type: 'follow', stopDistance: 1 }, transitions: [
      { next: 'escaping', conditions: [{ type: 'statAtMost', stat: 'poolFraction', value: 0.3 }] },
      { next: 'watching', conditions: [{ type: 'flag', flag: 'hasTarget', value: false }] },
      { next: 'striking', conditions: [{ type: 'statAtMost', stat: 'targetDistance', value: 1 }] }
    ] },
    { key: 'striking', intent: { type: 'attack', attackKey: 'authored-strike' }, transitions: [
      { next: 'escaping', conditions: [{ type: 'statAtMost', stat: 'poolFraction', value: 0.3 }] },
      { next: 'watching', conditions: [{ type: 'flag', flag: 'hasTarget', value: false }] },
      { next: 'approaching', conditions: [{ type: 'statAtLeast', stat: 'targetDistance', value: 1.01 }] }
    ] },
    { key: 'escaping', intent: { type: 'retreat', distance: 4 }, transitions: [
      { next: 'watching', conditions: [{ type: 'statAtLeast', stat: 'poolFraction', value: 0.6 }] }
    ] }
  ]
});
const minds = new MindSystem({ registry: mindRegistry, entities, events });
const behavior = new BehaviorSystem({ minds, targeting, entities, movement,
  combat, pools, events, profiles: {
    'authored-kind': { radius: 10, targetKinds: ['authored-eligible-kind'], poolKey: 'authored-vital' }
  }
});
// Spawn population, enroll movement and open vital pools FIRST.
behavior.register(npcIdentity, { controller: npcController });
// Apply game-owned visibility/hostility policy BEFORE declaring directed sight.
targeting.declareSight(npcIdentity, targetIdentity);
behavior.tick();
```

Import MindSystem/registerBehavior from minds.js and BehaviorSystem/withBehavior
from behavior.js. Each profile is exactly {radius,targetKinds,poolKey}: radius
is finite nonnegative world units; targetKinds are unique string keys. All
eligible visible candidates in radius need the real pool opened. Missing
services/graphs/pools fail loudly, not as invented negative world facts.
Facts are flags.hasTarget; stats.poolCurrent, poolMaximum, poolFraction (0..1,
zero for zero maximum); and targetDistance only with a target. The existing mind
guards, authored order and one-transition rule apply. Facts are not saved.

Only opted-in executor intents use these CLOSED shapes. Ordinary minds intents
remain opaque JSON exactly as before:

- {type:'wait'} cancels owned transit and watches without moving.
- {type:'move',destination:{x,y,z}} travels to an authored place, never teleports.
- {type:'follow',stopDistance} approaches the selected target.
- {type:'retreat',distance} requests a straight route away from that target.
- {type:'attack',attackKey} uses the authored combat attack catalog.
- {type:'patrol',waypoints:[{x,y,z},...]} loops an authored home route in order.

All points include z (zero for 2D). Movement retains speed, bound and conflict
validation; combat retains range, damage, controller and cooldown validation.
Refusals remain plain receipts. Target-dependent verbs without targets return a
reason. Dead NPCs cancel transit and do not think/attack. Retired enrollments are
omitted from saves and pruned on tick. unregister(identity) releases enrollment,
owned transit and target, never population or the existing mind cursor.

### Determinism and judgment calls open for overrule

NO randomness, seeded or otherwise, no wall clock, no hidden loop. NPCs tick in
codepoint identity order. Target selection is nearest living eligible entity in
the inclusive radius, with codepoint identity tie-breaks. Sight must ALREADY be
declared: proximity is not a raycast. Kind eligibility is not inferred faction
hostility. Exact overlap retreat chooses positive x. Patrol is deterministic,
not random wandering. Steering is reconsidered at route completion; cursor
changes, non-null target changes/loss, wait and attack cancel owned routes via
movement.cancel. These policies, verb/fact vocabulary and the schedule below
are explicit composition choices, not changes to existing authorities.

Reserve the NPC controller and behavior: intent-ID namespace for this executor.
Opted-in enrollees must have one BehaviorSystem caller of minds.think. Snapshot
and enrollment verbs reject reentry during a tick. There is no cross-authority
transaction: chosen actions are validated AFTER minds.think commits its cursor;
prior authority commits survive later malformed actions/service failures, like
dialogue effects and host ticks. Fix authored data rather than blindly replaying
failed ticks. Pool reads retain their existing lazy maximum-clamp semantics;
the executor never implements a parallel HP ledger.

### Save and host composition

behavior.snapshot() is exactly {profiles,records}, each record exactly
{identity,controller,sequence,waypoint}. The cursor stays ONLY in minds; route
progress stays in movement, cooldown/history in combat, currents in pools and
interface state in UI. Save BETWEEN operations. Static BehaviorSystem.restore
constructs silently against fresh peers, validates progress/controllers and
never replays actions/events. No migration shim or legacy support was added.

withBehavior(manifest,behavior) requires entities,minds,movement,pools,combat,
and appends the opt-in behavior key last. Compose existing withMovement,
withCombat and withUI seams first. services.behavior is {targeting} or a factory
(restored => ({targeting:freshTargeting})); dependencies are ALWAYS rebound to
restored peers. UI retains its existing learned/events factory. The built-in
minds adapter still needs its registry and ordinary subscription bus.

Targeting remains UNSAVED by its standing contract. Restore REQUIRES a fresh
empty TargetingSystem. Game composition must re-declare sight before resuming.
With the same graph and live perception, persistent decisions, serials, patrol
progress, routes, cooldowns and HP continue exactly. Reacquisition from an empty
target authority does not cancel a saved in-flight route. Volatile target events
occur again: exact persistent continuation does not promise identical transient
target-event history. Changed visibility is new input, not a stale saved target.

Both LocalHost and ServerHost accept optional behavior alongside movement,
combat and ui. Schedule: authored hooks, movement, combat, THEN behavior. New
routes advance NEXT tick. UI stays untimed; omitting behavior preserves the old
schedule. Hosts remain composition roots, not gameplay state authorities:

```js
const host = new LocalHost({ events, clock, savegame, applyWish,
  movement, combat, ui, behavior });
host.tick(1000);
// ServerHost also needs its ordinary validation/view/session policies.
```

### Events and exclusions

Existing mind.transitioned, target.acquired/cleared, movement and combat events
remain authoritative. New frozen plain payloads are:

- behavior.started / behavior.changed: {identity,previous,state,reason}.
- behavior.targetAcquired / behavior.targetLost: {identity,target,reason}.
- behavior.decided: {identity,state,action,...authorityReceipt}.

Started means first chosen cursor, not population birth; self-edges do not emit
changed. Waiting, missing-target and cooldown receipts give plain reasons. No
event history is saved in the companion.

Out of scope: pathfinding, terrain, collision, navigation meshes, raycasts,
stealth, faction hostility, encounter scheduling, new damage formulas, DOM or
rendering, game content catalogs and random behavior. Existing Node 24 CI runs
tests/behavior.test.js: real movement.lookup progress, combat-to-pool damage,
authored flee, deterministic replay, mid-behavior SaveGame continuation and both
hosts alongside real movement/combat/UI. The owner's local walk remains the
true acceptance test.

## SaveGame versioning — maker futures, not framework legacy compatibility

SaveGame now writes exactly "{ version: 1, authorities: { key: snapshot } }"
(the quotes here are prose, not part of the saved object). Previously it wrote
the bare authority map. The 25 default authority snapshots and their nested
formats are unchanged; metadata lives outside their namespace. No new system
is added: the census stays 36. DEFAULT_MANIFEST, hosts and the opt-in movement,
combat, UI and behavior adapters retain their ordering and dependency contracts.

Restore accepts only the configured positive safe-integer version, or an older
version with an explicitly declared complete migration route. Missing, invalid,
unknown and newer versions throw plain errors before any adapter preflight or
apply. The envelope is closed: only version and authorities are allowed. After
migration, current manifest keys and existing authority validators still apply.
The return value remains the ordinary key-to-restored-instance map. Existing
savegame.saved and savegame.restored events and payloads are unchanged; there
is no new rejection event. Catch the thrown error for its reason.

### Explicit maker seam (judgment calls available for overrule)

Constructor options are version (default 1) and migrations (default []). Each
step is exactly { from, to, migrate }; steps must be ordered, contiguous and
adjacent (to = from + 1), ending at the configured version. A route may start
later than 1: earlier versions then refuse. No routing, guessing, downgrading,
branch merging, automatic stamping of old inputs or migration on save occurs.
The coordinator stamps new saves with its configured version.

Example using a maker's own small custom manifest (not framework game content):

```js
const savegame = new SaveGame({
  events,
  manifest: makerManifest, // current shape: counter authority expects { value }
  version: 2,
  migrations: [{
    from: 1, to: 2,
    migrate(authorities) {
      // Maker-owned old field becomes the current field before validation.
      return { counter: { value: authorities.counter.oldValue } };
    }
  }]
});
const restored = savegame.restore({
  version: 1, authorities: { counter: { oldValue: 4 } }
}, makerServices);
// restored.counter is the current instance returned by makerManifest's adapter.
```

IMPORTANT JUDGMENT CALL: declarations and snapshots are plain data, but migrate
is synchronous maker-authored JavaScript, not a serialized formula or a built-in
migration language. Arbitrary schema evolution needs maker policy; this seam
passes only detached authority data, never live systems or services. Each step
must return a plain JSON authority record. In-place editing of that detached
input is allowed if it is returned. Async/Promise, accessor, cyclic, lossy and
non-data results fail loudly with the failing from/to step and an error cause.
The original input is never rewritten; each intermediate result is detached
before the next callback. Declaration arrays/records are copied at construction.
Callbacks themselves are trusted maker code: external side effects cannot be
sandboxed or rolled back, so they MUST NOT capture/mutate live authorities.

These choices (two-field envelope, configurable maker version, adjacent ordered
steps, synchronous code callbacks, throwing instead of new events) are explicit
and available for owner overrule. There are NO framework-internal migrations,
no compatibility shims for our unshipped past, no missing-version fallback and
no silent or partial best-effort loading. Existing custom in-place adapter
apply-failure limits still apply after all validation, as documented above.

The unchanged Node 24 CI glob executes the added save-versioning proofs in
tests/savegame.test.js and tests/behavior.test.js, including bad routes/results,
input detachment, rejection before apply, all default authorities and real
mid-transit/mid-behavior/cooldown continuation across movement/combat/UI/minds.
The owner's local walk remains the true acceptance test.


## Rendering leg — SceneSystem and Night Grove

The opt-in render-description authority is [SceneSystem](src/systems/scene.js).
The census is now **37 systems**, still **25 DEFAULT_MANIFEST saved authorities**.
The server census assertions are updated; the parity guard and default manifest
are unchanged. Every changed source file has an identical runtime mirror.

### Ownership and recipe vocabulary

SceneSystem owns only appearance enrollment, primitive recipes, draw order and
pool-key presentation bindings. Entities owns population, MovementSystem owns
all world positions/routes, PoolSystem owns currents (StatBlock owns maxima),
CombatIntentSystem owns cooldowns, MindSystem owns decision cursors and
BehaviorSystem owns execution enrollment/serial progress. Scene never writes to
those peers. PoolSystem.read retains its existing lazy maximum reconciliation
semantics; rendering does not invent a second pool authority.

An appearance is finite plain JSON with a `pieces` array. Each piece has exactly
`{id, geometry, args, position, color, scale, rotation}`; the three vectors are
three-number arrays, args is a finite-number array and IDs are unique within the
recipe. Piece positions are LOCAL shape offsets, not entity world positions.
Geometry names remain renderer vocabulary, not headless constructors. Creator
`composeFigure` output is accepted intact, including hair, colors and the actual
saved sex/form proportions. Unsupported geometry is an explicit renderer error.

### Pull, composition and optional static saves

```js
const scene = new SceneSystem({ entities, movement, pools, combat, minds, behavior });
scene.register(identity, { appearance: recipe, drawOrder: 1, poolKeys: ['vital'] });
scene.setAppearance(identity, replacementRecipe); // never repositions an entity
const frame = scene.pull();                     // detached deeply frozen JSON
scene.unregister(identity);                    // never retires population
```

`pull()` returns `{entities:[...]}` ordered by drawOrder then identity. Each row
contains appearance plus fresh position/transit, selected pools with fractions,
combat lookup, behavior enrollment and mind cursor. Missing optional services
produce null/empty presentation fields; retired entities are omitted from both
pulls and static saves. Call at an idle simulation boundary. LocalHost and
ServerHost accept optional `scene` and expose `sceneSnapshot()`; scene has NO tick.
The existing order stays movement → combat → behavior, then the caller pulls.
No scene event stream or frame cache duplicates committed authority state.

`snapshot()` and static `SceneSystem.restore(state, services)` round-trip ONLY
appearance enrollment/order/pool bindings, not a rendered live frame. Optional
`withScene(manifest, scene)` appends a SaveGame adapter after entities. Inject
`services.scene(restored)` to bind any desired restored movement/pool/combat/mind/
behavior peers; the scene adapter does not save them for the maker. Scene is
intentionally NOT in DEFAULT_MANIFEST: most makers re-derive looks from content.

### The playable lesson

Open [Night Grove](docs/play/night-grove/index.html), a new independent corner,
not a replacement for First Light. It reads the actual creator records at
`the-rpg-foundation:solo-characters:v1` through the existing validation seam;
no saved character is changed. With no traveler it links back to the creator,
never supplies a stand-in. A native picker handles multiple saved travelers.
Enter grove starts the encounter; WASD or the native walk controls issue real
movement wishes on WORLD axes. The keeper has an authored plain-data behavior
graph, explicitly declared sight, real approach routes and combat strikes.
The numeric readout AND meter show the real vital pool falling; depleted targets
are no longer eligible, so attacks stop. Restart builds a fresh unsaved encounter
with the selected birth record. No gameplay progress is persisted here.

The independent three.js adapter lives ONLY under docs/play and uses the pinned
vendor already supplied. Drag/scroll and labeled buttons orbit/zoom. ALL camera
state belongs to that renderer; no game code assumes its orientation. Deliberately
absent: picking, raycasts, click-to-move, terrain, collision, pathfinding, animation
rigging, shadow health, invented stats or a production game world in src/.

Maker edit points: `docs/play/night-grove/data.js` contains spawn data, appearance
recipes, scenery, lighting, behavior graph, perception profiles and attack tuning.
The generic composition reads that data; changing the authored data changes this
lesson without modifying framework code. The HUD uses its configured vital key.

Judgment calls, open to overrule: pull-only/no scene events; optional static
appearance adapter outside DEFAULT_MANIFEST; untimed host scene seam; stable draw
ordering; omission of retired enrollment on save; meter plus numeric pool readout;
explicit Enter before time starts; native saved-traveler picker; world-axis WASD
with normalized diagonals; fresh-world restart, not persisted respawn. Runtime
census rises 36 → 37; default saved authorities remain 25. First Light, creator,
admin, canon SQL, workflows and docs/vendor are untouched by this leg.

Rendering-leg implementation addendum: primitive args preserve finite numbers
and boolean geometry flags (the creator's cylinder recipe uses openEnded:false);
only position/scale/rotation are strict three-number vectors. The owner approved
narrow inventory/scanning updates in tests/first-light.test.js and
tests/first-light-canon.test.js for the isolated lesson and its single read-only
character-storage capability. The byte-parity guard test itself is unchanged,
as are all First Light and creator assets/behavior.


## Stage 1: admin scene editor (December 4, 2026)

The maker's desk retains all 26 existing areas and appends **Scene editor**.
The editor assigns existing recipes; it is not the Stage 2 appearance dressing room.
There are no new framework authorities, src changes, dependencies or vendor edits:
the census remains **37**. The renderer fence now explicitly sanctions docs/admin
as well as docs/play; src, server and runtime mirrors remain renderer-free.

### Storage and API

Survey: the seed canon loader creates a read-only, in-memory SQL.js database from
literal canon/*.sql; it exposes no writable handle. Scene world content therefore
uses a fenced public-canon extension, **canon/scenes.sqlite**, with only the
**editor_scene** table. It is not a private account/world-save database, and is
not a new seed SQL file. SQLite files are already ignored by Git: back this file
up separately and deploy it alongside the server. No seed SQL is rewritten.
Public scene payloads contain only id, revision and authored scene definitions,
never account/credential/private-world records. Existing seed-canon loading is
unchanged: browser clients fetch on load and the server reads at startup.

- GET /canon/scenes — public, current scene records.
- GET /canon/scenes/:id — public, current playable-place definition.
- GET /admin/scenes and /admin/scenes/:id — same content, admin authenticated.
- POST /admin/scenes — admin bearer required; {id:null,revision:0,scene} creates;
  {id,revision,scene} updates/renames. Returns the complete record.
- DELETE /admin/scenes/:id — admin bearer required, JSON {revision}.

Player credentials cannot perform admin CRUD. Origin checks remain exact and
sessions are rechecked after asynchronous body reads. Revision compare-and-swap
refuses stale saves/deletes with 409; reopen before editing again. Invalid data
returns 400. The scene store has no SQL/table/path capability from HTTP input.
Public GETs and editor opens read current storage rather than a startup snapshot.

### Judgment calls, all available for overrule

- One scene is one playable place: entities, existing recipe references, stat/pool
  definitions, behavior graphs/profiles, spawn and timing. It generalizes the
  Night Grove data pattern into an entity array; it is not a game.
- Because seed canon is immutable, its persistent scene table is housed in the
  separate public extension described above, not the private ledger or seed SQL.
- Existing running worlds are **not hot-reloaded**. The next open/playtest reads
  current scene data; an active playtest holds detached data until restarted.
  This editor does not replace the online server's existing world composition.
- Half-unit ground snapping by default, adjustable .05–10 units. Ground-plane
  click placement; select by figure or list; drag moves X/Z; horizontal rotate
  drag changes yaw; numeric XYZ position and rotation fields are authoritative
  authoring inputs. Angles are radians. Camera state belongs only to the view.
- No undo in v1; explicit save, unsaved-discard and delete confirmations. Drafts
  are session-memory only and are discarded on logout/reload.
- V1 bounds: 64 entities and 14,000 JSON characters per scene, inside the existing
  bounded HTTP body. Authored recipe shelves can be hand-edited as plain data;
  the UI assigns them rather than exposing primitive dressing controls.
- Behavior shelf uses existing wait/move/follow/retreat/attack/patrol semantics.
  Profiles and pool wiring remain authored plain data; no new behavior or pool
  maximum semantics are introduced. Stats own maxima, pools own currents.
- Playtest is fresh/local/nonpersistent, with explicitly authored sight eligibility
  rather than inferred GPU visibility. It never writes saved travelers or progress.

### Local acceptance (Node 24.x)

1. Update the working tree to main. From the repository root, run:
   NODE_ENV=development RPG_DEV_ADMIN=1 node server/local-admin.js
   (PowerShell: set $env:NODE_ENV='development'; $env:RPG_DEV_ADMIN='1'; then
   node server/local-admin.js.) No npm install or Codespaces is needed.
2. Open https://thefoundationsofgaming.github.io/the-rpg-foundation/admin/ .
   The existing local runner supplies the API, not a static /admin HTTP server.
   Enter http://127.0.0.1:8787 as the API origin and sign in with the guarded
   temporary development account tAdmin / admin. An existing founder is never
   overwritten; use that account if this local DB already has one.
3. Choose **Scene editor**. New scene; name it; use Place and click ground, or
   Place at origin. Select, move, rotate, assign an existing appearance, a behavior
   profile and pools; set spawn; Save. Reopen and verify numeric values persist.
4. In the creator at the same Pages origin, save a traveler if none exists.
   Return to the editor, reload/sign in, select that traveler and Playtest.
   WASD or native direction buttons move through LocalHost/MovementSystem;
   orbit/zoom and pool readout remain presentation. Escape/Return resumes editing.
5. Save/rename, reopen, delete, restart the local server and confirm persistence
   and deletion. Confirm other 26 tabs still work; log out to discard drafts.
   Back up canon/scenes.sqlite, not private server/data, to transfer scene content.

The browser build environment cannot launch this local Node server. CI proves
portable logic, native SQLite fencing, real loopback CRUD and save→storage→player
round trips; deployed Pages can prove static loading only. Local GPU interaction
and the complete Pages-to-loopback operator flow remain the true acceptance test.

## Scene editor Stage 2 — universal dressing room

The Scene editor's **Appearance dressing room** edits detached figure recipes for
any placed entity, not a character/form subtype. Select an entity and open the
panel to copy its appearance, including an assigned creator figure, or open it
without a selection to author a new library look. Creator records are read-only.

Piece controls add/remove/reorder the existing box, sphere, cylinder, cone and
torus vocabulary; edit primitive arguments (JSON arrays, including boolean flags),
position, rotation in radians, scale, hex/native color and colors already used in
the recipe. Valid edits immediately preview in the existing night-lit viewport.
The renderer still owns the camera. Invalid edits refuse without poisoning data.
Save explicitly, assign explicitly, close the dressing room, then save the scene.
Open a library record to update/rename it, or choose **Edit as new copy** first.
A stale write/delete returns 409: reopen the current record before retrying.

### Public-canon library and API

Judgment call: use the existing fenced public-canon house, canon/scenes.sqlite,
with an editor_appearance table alongside editor_scene. Seed SQL and the private
server database are not appearance write targets. No new dependencies, systems,
src/ changes or runtime mirror changes are required.

- GET /canon/appearances — public {appearances:[{id,revision,name,recipe}]}.
- GET /canon/appearances/:id — public current record, or 404.
- GET /admin/appearances and /admin/appearances/:id — authenticated admin reads.
- POST /admin/appearances — admin {id:null,revision:0,name,recipe} creates (201);
  {id,revision,name,recipe} updates/renames atomically (200).
- DELETE /admin/appearances/:id — admin {revision}; stale revision returns 409.

Origin policy, bounded JSON, admin sessions and post-body authorization checks
are the same as scene CRUD. Invalid records return 400. Player credentials cannot
mutate the library. Public reads intentionally expose authored looks, never
private accounts, creator storage or credentials.

Judgment call: library identity is provenance **outside** the recipe envelope.
Scenes keep their existing inline recipes and optional libraryRefs mapping each
recipe slot to {id,revision}. Assignment pins a detached snapshot; library edits
and deletion never silently alter/break placed scenes or running playtests. New
pins must match the library revision and recipe; unchanged saved pins survive
library deletion. To adopt a new library revision, open it and assign again.
This deliberately favors reproducible scenes over automatic linked-look updates.
Legacy inline scene recipes remain supported. Recipes retain exactly
{pieces:[{id,geometry,args,position,color,scale,rotation}]} and render through the
existing scene/figure primitive path. Limits remain bounded: 200 pieces, 12,000
recipe characters, and the existing 14,000-character scene envelope.

### Local acceptance (API server required)

No local server is launched by browser-only delivery. Actions executes the real
SQLite/HTTP and editor-to-playtest tests; Pages can prove shell/module/CSP loading,
not an authenticated connection to an owner's loopback server.

1. With Node 24.x, from the repository root run:
   NODE_ENV=development RPG_DEV_ADMIN=1 node server/local-admin.js
2. Open https://thefoundationsofgaming.github.io/the-rpg-foundation/admin/ and set
   Server API origin to http://127.0.0.1:8787. Use the local development tAdmin
   credentials described in the local-admin section. Never use these in production.
3. Open Scene editor, create/open a scene, place/select an entity, and open
   Appearance dressing room. Add several primitives; change geometry, arguments,
   boolean flags, color, XYZ position/rotation/scale; reorder and remove pieces.
   Orbit/zoom and confirm every valid edit updates the night-lit preview.
4. Name and save the look. Assign the saved appearance to the selected entity,
   close the panel and save the scene. Reopen it; assign the same library look to
   another entity or scene. Rename/update it, try Edit as new copy, and confirm
   existing pinned scenes are stable until explicitly reassigned.
5. Select a saved creator traveler (create one via the unmodified creator if
   needed), Playtest current draft, and see the authored pieces rendered. Return
   to editing; creator records and private progress must remain unchanged.
6. In a second admin session save an older revision and confirm 409. Verify a
   player session cannot write, and delete a library look: saved scenes still play.

Judgment call: one admin-skinned panel with numeric fields, typed JSON arguments,
native/hex colors and an existing-color palette; no new renderer or form rules.


## Writable canon leg — December 4, 2026

### FLAGGED FIRST FOR OVERRULE: GENESIS ONLY

The nine hand-written canon/*.sql files and their public mirrors are immutable
historical genesis. They seed a living public database once; after its committed
initialization marker exists, the living database is truth and genesis is not
read again for seeding. Layered SQL overrides were considered and not selected.
No SQL-writing workshop remains: its old write entry points fail closed, and
its HTTP draft/approve routes return 410 to authenticated development admins.
Old per-area forms remain previews; use the new **Canon** tab for writes.

### Explicit judgment calls (each open to owner overrule)

* **Location:** canon/living.sqlite, separate from canon/scenes.sqlite. This
  isolates the generic definition lifecycle from the established scene/appearance
  schema and its backups. Both are PUBLIC canon, never private server/data.
  Back up both public SQLite files independently, with the server stopped (or
  SQLite-consistent backup tooling); retain their initialization metadata. Never
  overwrite a living file merely to refresh genesis. Deleting that file is an
  explicit reset to genesis, not a migration or ordinary edit.
* **Identities:** genesis rows may change data, never identity, and cannot be
  deleted. Owner-created identities require revision-pinned explicit deletion
  confirmation; existing saves may reference them. There is no rename endpoint.
* **Propagation:** reads remain frozen get/has/ids/kinds snapshots. A running
  server/world does not hot-reload. Restart the server to adopt edited canon;
  clients pull a fresh public snapshot on their next load.
* **Browser story:** static GitHub Pages has no writable server. The loader
  first requests same-origin /canon/definitions. Only an unconfigured static
  host's 404 falls back to immutable SQL. To use the local living API from an
  unchanged creator/play page, add ?canonOrigin=http://127.0.0.1:8787 to its URL.
  That explicit API must be available and permit the Pages origin; failures never
  silently substitute genesis. The parameter is a public API origin, not a token.
  Mixed-content/local-network browser permissions remain host/browser concerns.
* **UI:** the 28th tab is a generic raw JSON object editor for v1, not game-specific
  forms. Existing identities lock kind/id; genesis provenance and revision are
  visible. Validation is finite plain JSON object validation, not per-kind game
  semantic validation: admins can author data a particular consumer rejects.
* **Legacy workshop:** seed-writing functions are retired, while read-only
  genesis inspection and safe draft-preview validation remain for older tabs.

### API surface and fences

Public GET /canon/definitions returns {kinds,rows}; append /:kind to list one
kind, or /:kind/:id to read a row. Encode each identity as a URL component.
Rows are {kind,id,data,revision,genesis}; no private ledger fields are joined.

Admin GET uses the same paths under /admin/canon/definitions and the same admin
bearer/session/origin checks as scenes and appearances. POST the collection with
exactly {kind,id,data,revision}: revision 0 creates (201), a current positive
revision changes data only (200). Duplicate/stale identities return 409. DELETE
/:kind/:id requires exactly {revision,confirm:true}; protected genesis or invalid
data/envelopes return 400, stale revisions 409. Bodies retain the existing size
bound and JSON media-type rule. Sessions are rechecked after async reads/bodies,
player credentials cannot write, and CORS grants no cookie credentials.

No gameplay SQL or database handle escapes the frozen read facade. The Node
adapter uses a fixed composition-owned public path, bound parameters, a first-run
transaction and an initialization marker. Genesis files and private databases
are never write targets. All changed src files have same-commit runtime mirrors;
there are no new systems, dependencies, workflows or vendor changes. Census:37.

### Proof and local acceptance

The prior baseline is 1,262 framework + 125 server = 1,387 tests. New node:test
proofs cover first-run genesis, subsequent living truth, unchanged SQL trees,
generic CRUD, revision conflicts, validation, public reads, admin/player/origin
fences, session expiry/rechecks, detached snapshots, browser fallback policy and
API-to-reopen persistence. The delivery report records actual CI totals and links,
not an assumed count. Seed-content assertions load fresh genesis, separately
from writable-mechanism tests. No shell or local server was launched remotely.

On Node 24.x, from the repository root:

    NODE_ENV=development RPG_DEV_ADMIN=1 node server/local-admin.js

Open https://thefoundationsofgaming.github.io/the-rpg-foundation/admin/ and enter
API origin http://127.0.0.1:8787; sign in as tAdmin using the existing development
fixture. Open **Canon**. A fresh store has29 rows. Choose a birth-stat row, edit
its base (or edit the character-slot value), save, reload the page and reopen the
row: the edited value and incremented revision must persist. A server restart
must preserve it too. Create a new kind and new id with an object value. Confirm
its owner-created marker; test a guarded deletion and a stale revision conflict
from a second tab. Genesis deletion stays disabled/refused.

Open the existing creator/play page with
?canonOrigin=http://127.0.0.1:8787 and reload after a safe hair/palette/skin edit;
the unchanged creator code must read the edited public definitions. Restart the
server to adopt changes in server-side policies. Existing Scene editor and
appearance flows remain independent. Inspect git diff -- canon/*.sql
 docs/runtime/canon/*.sql: no genesis changes. Never commit the generated SQLite
files or private server/data. CI and the static deployed shell cannot prove local
SQLite persistence or the owner's browser's loopback permissions; those local
acceptance checks remain necessary.


### Public SQLite fence clarification

FLAGGED FOR OVERRULE: the pre-existing private-server import fence now permits
native Node SQLite in exactly src/storage/living-canon.js, the public canon
adapter. The private server import ban remains unconditional across src, and
all other src files still reject native SQLite. The exception asserts the fixed
canon/living.sqlite default and forbids private-ledger references. This is a
public storage adapter, not a new private authority; the parity guard is unchanged.


## First-sense flow: First Steps

The creator's final right arrow saves the same birth record, then opens
`play/first-steps/` on the same origin with its traveler id and any explicit
`canonOrigin`. Standalone entry offers the saved-traveler picker. The page reads
birth records only; movement and restart never persist character or world progress.

The shipped default is plain data in `docs/admin/first-level.js`.
`openSceneStore` validates it and records a durable genesis receipt in the public
scene database in the same transaction as its absent-only insertion. Existing
rows are never overwritten. The receipt survives deletion: restarting the API
does not resurrect an admin-deleted room. A configured API's missing scene shows
a friendly restoration message; only an unconfigured static host's list 404 uses
the shipped scene. Edits are adopted on next page load, not hot-reloaded.

Judgment calls for overrule: page name **First Steps**; warm open-front/roof room
with floor, three walls, bench, rug and lamp; **no inhabitant**; reuse the generic
scene-world and a page-local Night Grove-pattern viewport (no collision authority);
a durable per-seed receipt in the scene store for genesis/deletion semantics;
restore a deleted room by creating an ordinary scene named **First Steps** (the
loader prefers the original id when present). Keep any desired recipe copies
before deletion. A database backup also restores the original identity. Fresh,
local play only; persistent world progress belongs to a later leg. No src or
mirror changes, new dependencies, SQL seed changes or protected lesson changes.
The two First Light inventory tests recognize only the three new page files and
the same single read-only character-storage capability as Night Grove.

### Local acceptance (not a claim of a local-server run)

1. Pull main; with Node 24 run
   `NODE_ENV=development RPG_DEV_ADMIN=1 node server/local-admin.js`.
2. Open
   `https://thefoundationsofgaming.github.io/the-rpg-foundation/play/?canonOrigin=http%3A%2F%2F127.0.0.1%3A8787`.
   Create a fresh traveler; press the dressing room's final right arrow. Check
   arrival as that traveler, WASD, orbit/zoom, pool readout and restart.
3. Open
   `https://thefoundationsofgaming.github.io/the-rpg-foundation/admin/?canonOrigin=http%3A%2F%2F127.0.0.1%3A8787`
   and sign in as the local development admin **tAdmin**. Open the Scene tab,
   select **First Steps**, and click **Open scene**. Move a prop or the spawn
   point, then **Save scene / rename**. Reload the play page and enter again;
   check the new prop placement/spawn is obeyed.
4. Keep a scene/database backup if desired, then delete First Steps. Reload the
   play page; check the friendly Scene-editor restoration message. Restart the
   API too: deletion must still be respected.
5. Restore the database backup, or use **New scene**, name it **First Steps**,
   author the replacement and save. Reload the play page and enter the restored
   room. Static Pages without an API always uses the in-repo genesis scene.

Browser-only verification can prove deployed imports, the static scene, saved
traveler selection and movement. CI proves the SQLite seeding/edit/delete and
public-load contracts. Only the local acceptance above proves the owner's
local API/editor-to-game loop and all environment-specific browser permissions.
