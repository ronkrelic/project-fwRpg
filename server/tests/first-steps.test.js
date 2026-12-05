/** Durable genesis receipts prove one-time scene shipping against real SQLite. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openSceneStore} from '../scene-store.js';
import {FIRST_LEVEL,FIRST_LEVEL_ID} from '../../docs/admin/first-level.js';
function scratch(t){const dir=mkdtempSync(join(tmpdir(),'first-steps-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return join(dir,'scenes.sqlite');}
test('First Steps genesis: first initialization ships default scene once',t=>{const path=scratch(t),s=openSceneStore(path);assert.deepEqual(s.get(FIRST_LEVEL_ID),{id:FIRST_LEVEL_ID,revision:1,scene:FIRST_LEVEL});s.close();const reopened=openSceneStore(path);assert.equal(reopened.list().length,1);assert.equal(reopened.get(FIRST_LEVEL_ID).revision,1);reopened.close();});
test('First Steps genesis: admin edits and renamed room persist across startup',t=>{const path=scratch(t),s=openSceneStore(path),r=s.get(FIRST_LEVEL_ID);r.scene.name='Maker room';r.scene.spawn.x=4;r.scene.entities[0].position.y=-1;const edited=s.save(r);s.close();const reopened=openSceneStore(path);assert.deepEqual(reopened.get(FIRST_LEVEL_ID),edited);reopened.close();});
test('First Steps genesis: explicit deletion is never reseeded on repeated initialization',t=>{const path=scratch(t),s=openSceneStore(path);s.remove(FIRST_LEVEL_ID,1);s.close();for(let i=0;i<3;i++){const reopened=openSceneStore(path);assert.equal(reopened.get(FIRST_LEVEL_ID),null);assert.deepEqual(reopened.list(),[]);reopened.close();}});
test('First Steps genesis: pre-existing default row is not overwritten during migration',t=>{const path=scratch(t),db=new DatabaseSync(path),scene=JSON.parse(JSON.stringify(FIRST_LEVEL));scene.name='Existing admin work';db.exec('CREATE TABLE editor_scene (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, definition TEXT NOT NULL CHECK(json_valid(definition))) STRICT;');db.prepare('INSERT INTO editor_scene VALUES (?,7,?)').run(FIRST_LEVEL_ID,JSON.stringify(scene));db.close();const s=openSceneStore(path);assert.deepEqual(s.get(FIRST_LEVEL_ID),{id:FIRST_LEVEL_ID,revision:7,scene});s.remove(FIRST_LEVEL_ID,7);s.close();const reopened=openSceneStore(path);assert.equal(reopened.get(FIRST_LEVEL_ID),null);reopened.close();});
