# Vendored three.js: second fenced dependency exception

Pinned component: three.js **0.187.0** (upstream release **r187**), MIT licensed.
Reserved for the rendering era; no production code imports or uses it today.
This notice covers this subtree only, not a framework license grant.

## Official provenance and exact bytes

Retrieved 2026-12-03 from the official npm registry distribution:
https://registry.npmjs.org/three/-/three-0.187.0.tgz
Release: https://github.com/mrdoob/three.js/releases/tag/r187
Registry metadata: https://registry.npmjs.org/three/0.187.0
The registry latest tag and GitHub latest stable release both identified this pin.
The downloaded tarball matched the registry's published SHA-512 integrity:

    sha512-Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==

Files extracted verbatim, retaining upstream paths below package/:

| Local file | Bytes | SHA-256 |
| --- | ---: | --- |
| LICENSE | 1081 | 8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc |
| build/three.module.js | 658900 | 104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341 |
| build/three.core.js | 1474799 | 613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578 |

No upstream bytes, license headers, exports or version identification are edited.
The core retains upstream const REVISION = '187'; the exact package version
0.187.0 comes from package/package.json in the same verified tarball.
LICENSE is the complete upstream file, not a new repository-wide LICENSE.

## Mechanical subset and reproduction

Upstream package.json designates ./build/three.module.js as its ESM entry.
Its only relative dependency is ./three.core.js (imported and re-exported);
that core has no imports. The complete transitive local module closure is thus
these two files: 2,133,699 bytes, plus the 1,081-byte license. This deliberately
keeps the standard readable module build and its required upstream companion.
The tarball ships no minified or source-map companion for these files. Excluded:
CommonJS, TSL/WebGPU variants, examples, editor, source trees, fonts and tools.
The upstream package.json is not copied: it describes that larger npm package,
including development tooling, not this closed two-module shelf. Nothing is
installed, bundled, adapted, or fetched from a CDN.

To reproduce, download that exact tarball, verify its SHA-512 against the value
above, extract only package/LICENSE, package/build/three.module.js and
package/build/three.core.js, remove the package/ prefix and verify the table.
On upgrade, repeat the relative-import closure decision and update all pins,
lengths and hashes together; never substitute an unpinned URL at runtime.

## Fence, tests and deliberately absent wiring

Like vendor/sqlite/, this is an explicit local exception, not permission to add
npm dependencies. Unlike SQLite's canon adapter, three.js has NO production
importer. Every file under src/, server/ and docs/ is scanned for renderer
references; integrity tests alone import the vendored module. The original
SQLite importer restriction remains intact. Both package.json files remain
zero-dependency, including development, optional and peer dependencies.

The node:test integrity suite checks exact file inventory, byte lengths and
SHA-256, the pin/revision and license. Importing the ESM entry in Node is feasible:
module evaluation requires neither DOM nor WebGL; only constructing a renderer
would need a graphics environment. A real dynamic import verifies parsing and
linking of both files and the REVISION export without creating a renderer.
Negative fixtures exercise the scanner as well as the actual repository scan.
This does not prove WebGL operation or browser rendering compatibility.

The rendering-era ruling remains: three.js is THE renderer, start screen first,
HTML/CSS menu, Web Audio synth, vendored import map, no bundler. This build does
not begin that era. No renderer, HTML import map, page wiring, src/ or docs/
usage is introduced. No new system, saved authority, or save-format version.
The census remains 33 systems / 25 saved authorities. Stocked, not wired.
