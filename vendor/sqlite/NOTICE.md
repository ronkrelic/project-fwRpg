# Vendored SQLite runtime: the sole dependency exception

Pinned component: sql.js **1.13.0**, wrapping SQLite WASM, MIT licensed;
SQLite itself is public domain. This notice covers this fenced subtree only,
not a license grant for the framework. No repository LICENSE is introduced.

Upstream: https://github.com/sql-js/sql.js/releases/tag/v1.13.0
Documentation: https://github.com/sql-js/sql.js/blob/v1.13.0/README.md
Official alternative evaluated: https://sqlite.org/wasm/doc/trunk/about.md

## Scope and choice

Only src/storage/canon.js may import the engine. It builds an in-memory database
from trusted checked-in canon/*.sql, then enables PRAGMA query_only. Gameplay and
all three hosts use the read contract, never SQL or the engine. No filesystem
persistence, OPFS, IndexedDB, network database, save-format code or runtime CDN is
part of this exception. Do not import this subtree from gameplay systems.

Official SQLite WASM is browser-first (non-browser runtimes are not a primary
supported target). sql.js explicitly documents both Node and browser in-memory
use. That shared, small API and an embedded WASM payload fit this headless canon
better than the official worker/OPFS facilities. This is a pinned choice, not a
claim that 1.13.0 is the latest release. Nothing is installed by npm. No other
third-party runtime/library is added.

## Provenance and reproducible packaging

Original distribution files (retrieved from the version-pinned npm mirror):

- https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/sql-wasm.js
  - 48,788 bytes
  - SHA-256: 694ca5b36aa3e6e71f417819d7df390b65343665fcfa5c69015ca33d93d291b3
- https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/sql-wasm.wasm
  - 659,806 bytes
  - SHA-256: 0734155c83e493983d1f2ff5b09a4fab6e35a32e9449c7e4e545756439f62d73

wasm-base64.mjs is the unmodified WASM bytes encoded as one base64 ES-module
string (not another authored source). Decode it to reproduce the second hash;
the Node integrity test does exactly that. No binary file upload or external
asset lookup is needed at runtime.

sql-wasm.mjs is upstream sql-wasm.js with these narrowly fenced packaging edits:

1. Replace the generated aa/ba/ca environment-probe declaration with
   var aa=false,ba=false,ca=false; to disable ambient filesystem/browser loaders.
2. Replace the current-script DOM lookup expression with (D=""). The supplied
   wasmBinary is the sole executable byte source; no DOM is accessed.
3. Declare the upstream module-shadow assignment as var module = undefined;
   rather than an undeclared assignment, for strict ES modules.
4. Append export default initSqlJs; (and an explanatory comment).

The SQLite WASM itself is not modified. Generated internals are not project
style examples. Its memory-filesystem names/entropy are private implementation
details, not game identities, simulation randomness or saved state. On an engine
upgrade reapply only these explicit edits, verify both upstream hashes, and run
all tests in Node plus a browser module smoke test.

## Upstream notice (verbatim)

MIT license
===========

Copyright (c) 2017 sql.js authors (see AUTHORS)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.



# Some portions of the Makefile taken from:
Copyright 2017 Ryusei Yamaguchi

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

