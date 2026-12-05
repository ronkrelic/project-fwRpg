null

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
