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
a rendered client or a change to the default manifes# project-fwRpg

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
