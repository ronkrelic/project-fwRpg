# Your first world

A small headless world, not a rendered game. Bring **Git and Node 24.x**
(the version used by CI); no npm install, bundler or server setup is needed.
Run these commands in a terminal.

## 1. Get the code

```sh
git clone https://github.com/ronkrelic/the-rpg-foundation.git
cd the-rpg-foundation
```

## 2. Prove the foundation works

From the repository root, run the same two suite commands as GitHub Actions:

```sh
node --test --test-reporter=tap tests/*.test.js
npm --prefix server test
```

Both should finish with zero failures. The first covers the framework (and
this example); the second covers the separate private server leg. Nothing
needs to be installed: the permitted third-party engines are already vendored.

## 3. Run your world

```sh
node tools/first-world.js
```

Expected output:

```text
Before tick: 0 entities
Spawned: entity:1 (traveler)
Applied wishes: 1; time: 1000 ms
Snapshot: {"version":1,"authorities":{"entities":{"identity":{"prefix":"entity","nextSerial":2},"records":[{"identity":"entity:1","kind":"traveler"}]}}}
```

Open [the commented example](tools/first-world.js). It composes an
`EventBus`, `ManualClock`, `EntityRegistry`, `SaveGame` and `LocalHost`.
A plain-data wish queues a birth; `tick(1000)` applies it, advances time and
exposes the ordinary spawn event. The population authority owns the entity;
the host is only a shell. `snapshot()` delegates to SaveGame at an idle boundary.

This world uses only the existing entities authority in its own small manifest,
not all default authorities. It prints a detached save, writes nothing to disk,
and exits: no automatic loop, movement, rendered client or network service.
The traveler is example-local input, not shipped NPC canon.

**Make it yours:** read the example's comments, then change the submitted kind
and its matching validation together. Add existing authorities only as your
game needs them; [the README](README.md) is the reference, and
[the host proofs](tests/hosts.test.js) show richer composition and fresh restore.
Production content belongs in [canon/](canon/), not in a duplicate JS catalog.
See [LICENSE](LICENSE) for noncommercial use, release credit and commercial permission.