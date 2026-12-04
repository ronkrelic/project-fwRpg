/** The first example's skin is editable; the authority underneath is not a mock. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
test('First Light design: centered gold title and reusable stone panels are explicit lesson markup', async () => {
  const html = await read('docs/play/index.html'), css = await read('docs/play/style.css');
  assert.match(html, /<h1 aria-label="THE RPG FOUNDATION">/);
  assert.match(html, /<p class="tagline">We wake worlds\.<\/p>/);
  assert.match(html, /<template id="menu-panel">/);
  for (const part of ['panel-icon','panel-label','panel-mark','title-flourish']) assert.ok(html.includes(part));
  assert.match(css, /grid-template-columns:30px 1fr 20px/);
  assert.match(css, /border-top-color:/); assert.match(css, /border-bottom-color:/);
  assert.match(css, /background-clip:text/); assert.match(css, /box-shadow:inset/);
});
test('First Light design: original SVG symbols are local decorative fragments with no asset fetches', async () => {
  const html = await read('docs/play/index.html'), app = await read('docs/play/app.js');
  const ids = [...html.matchAll(/<symbol id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, 10); assert.equal(new Set(ids).size, 10);
  for (const id of [...html.matchAll(/<use href="#([^"]+)"/g)].map(m=>m[1])) assert.ok(ids.includes(id));
  assert.match(html, /class="icon-library" aria-hidden="true" focusable="false"/);
  assert.match(html, /class="panel-icon" aria-hidden="true"/);
  assert.match(html, /class="panel-mark" aria-hidden="true"/);
  assert.doesNotMatch(html, /<img|<image|<iframe|https?:/i);
  assert.ok(app.includes("setAttribute('href', '#icon-' + icon)"));
  assert.doesNotMatch(app, /innerHTML/);
});
test('First Light design: decoration preserves native labels, keyboard focus and both motion controls', async () => {
  const app = await read('docs/play/app.js'), css = await read('docs/play/style.css');
  const source = app.slice(app.indexOf('function decoratePanel('), app.indexOf('/** Keep CSS'));
  const decorate = new Function('document', source + '; return decoratePanel;');
  let label, fragment, replaced, href;
  const panel = { querySelector: selector => selector === '.panel-label' ? {set textContent(value){label=value;}} : {setAttribute(key,value){href=[key,value];}} };
  const document = {querySelector: () => ({content:{cloneNode(deep){assert.equal(deep,true);fragment=panel;return panel;}}})};
  const button = {replaceChildren(value){replaced=value;}};
  assert.equal(decorate(document)(button,'gear','Settings'),button);
  assert.equal(label,'Settings'); assert.deepEqual(href,['href','#icon-gear']); assert.equal(replaced,fragment);
  assert.ok(app.includes("createElement('button'); button.type = 'button'"));
  assert.match(app, /button.disabled = !world/); assert.ok(app.includes("setAttribute('aria-pressed'"));
  assert.ok(app.includes('if (focus) title.focus()')); assert.match(app, /event.key === 'Escape'/);
  assert.ok(app.includes('reduced = !reduced; syncMotion()'));
  assert.match(css, /:focus-visible/); assert.match(css, /outline:3px solid/);
  assert.match(css, /prefers-reduced-motion:reduce/); assert.match(css, /data-reduced-motion="true"/);
});
test('First Light design: vignette and framing are inert, authorities stay byte-identical and menu changes only approved words', async () => {
  const html = await read('docs/play/index.html'), css = await read('docs/play/style.css');
  for (const name of ['veil','frame']) assert.ok(html.includes('class="'+name+'" aria-hidden="true"'));
  assert.ok(css.includes('radial-gradient(ellipse at 50% 43%'));
  assert.match(css, /\.frame\{[^}]*pointer-events:none/);
  const pins = {"world.js":"9349f436e7a613a521f619498694a859a394c3d05f65ef31d28384f5b3453bb4","scene.js":"b2bb9d1de5fe4affc0d2891996f77af7cabe1d0ba3b83dd194528e9cafd8983b","menu.js":"5fd1db1f480f7c4b5ff32d97e127472c02b0b3230274dc7948b40a0ece5db68d","audio.js":"9d8f8e123016bbd7398e5ad3b76d3729f68db745572ba16c4fec204204556e9e"};
  // Reverse only the owner-approved words, then retain the original exact-byte pin.
  const approvedWords = [["New Game","Create Character"],["['continue','Continue']","['continue','Select Character']"],["No footprints saved yet","No characters saved yet"],["There is no browser save to continue.","There are no saved characters to select."]];
  for (const [name, hash] of Object.entries(pins)) {
    let bytes = await readFile(new URL('docs/play/'+name,root));
    if (name === 'menu.js') {
      let text = bytes.toString('utf8');
      for (const [before, after] of approvedWords) { assert.ok(text.includes(after), after); text = text.replaceAll(after, before); }
      bytes = Buffer.from(text);
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,name);
  }
});
