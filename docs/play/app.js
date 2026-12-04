/**
 * First Light — example project 01 for makers, not a finished game.
 * Edit index.html's SVG symbols and style.css to reskin the native menu panels.
 * This module translates input into the existing honest doors. Presentation must
 * never invent an entity: world.js owns authority and scene.js observes its events.
 * Audio is synthesized only after a gesture. Only plain character-birth records persist;
 * the injected character store owns validation, never this DOM coordinator.
 */
import { pages } from './menu.js';
import { createAudio } from './audio.js';
const title = document.querySelector('#menu-title'), copy = document.querySelector('#menu-copy');
const choices = document.querySelector('#choices'), status = document.querySelector('#world-status');
const evidence = document.querySelector('#evidence');
// Temporary owner ruling: flip this one switch to restore gesture-gated ambience.
const AMBIENT_PAD_ENABLED = false;
const audio = createAudio();
let page = 'main', reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let characterUI, characters, world, view, createWorld, frameDelta, previous, lastEvidence = -1, frame, disposed = false;
// Symbol IDs are local fragments: the artwork makes no asset requests.
const panelIcons = { solo: 'traveler', multiplayer: 'companions', settings: 'gear', exit: 'door', 'new-game': 'quill', continue: 'key', coop: 'companions', online: 'horizon', audio: 'sound', motion: 'leaf' };
/** Dress a native control without replacing its semantics or accessible label. */
function decoratePanel(control, icon, label) {
  const panel = document.querySelector('#menu-panel').content.cloneNode(true);
  panel.querySelector('.panel-label').textContent = label;
  panel.querySelector('use').setAttribute('href', '#icon-' + icon);
  control.replaceChildren(panel);
  return control;
}
/** Keep CSS transitions in step with the same setting the renderer reads. */
function syncMotion() { document.documentElement.dataset.reducedMotion = String(reduced); }
syncMotion();
/** Rebuild only the menu. Heading focus announces a door without trapping Tab. */
function menu(key, focus = true) {
  page = key; const model = pages[key];
  title.textContent = model.title; copy.textContent = model.copy; choices.replaceChildren();
  for (const [action, label] of model.actions) {
    const button = document.createElement('button'); button.type = 'button'; button.dataset.action = action;
    button.textContent = action === 'audio' ? 'Audio: ' + (audio.enabled ? 'on' : 'off') : action === 'motion' ? 'Reduced motion: ' + (reduced ? 'on' : 'off') : label;
    decoratePanel(button, label === 'Back' ? 'back' : panelIcons[action] || 'back', button.textContent);
    if (action === 'audio' || action === 'motion') button.setAttribute('aria-pressed', String(action === 'audio' ? audio.enabled : reduced));
    if (action === 'new-game') button.disabled = !world;
    if (action === 'audio' && !AMBIENT_PAD_ENABLED) { button.disabled = true; decoratePanel(button, 'sound', 'Audio: off for now (unavailable)'); button.setAttribute('aria-pressed','false'); }
    choices.append(button);
  }
  if (model.link) { const link = document.createElement('a'); link.href = model.link[0]; decoratePanel(link, 'door', model.link[1]); choices.append(link); }
  if (focus) title.focus();
  // The stepped creator supplies its own Back at every step.
  if (key === 'create' && characterUI) choices.replaceChildren();
  characterUI?.render(key);
}
/** A gesture requests sound; unsupported or suspended audio is reported honestly. */
async function sound() {
  if (!AMBIENT_PAD_ENABLED) { document.querySelector('#sound-status').textContent = 'Background sound is off for now.'; return; }
  const running = await audio.interact();
  document.querySelector('#sound-status').textContent = !audio.enabled ? 'Sound off' : running ? 'Soft synthesized sound on' : 'Sound silent · interact to enable (if supported)';
}
/** Restart the real local authority; this is not a saved or playable campaign. */
function restart(character = null) {
  world = createWorld(character); view.bind(world);
  world.host.submit({ operation: 'spawn', kind: 'traveler' });
  world.host.tick(0);
  status.textContent = world.character
    ? world.character.name + ' has arrived · fresh demo world · browser-only character record · no gameplay progress saved'
    : 'A real traveler has arrived · demo world running · no gameplay progress saved';
  status.dataset.state = 'running';
  previous = undefined; lastEvidence = -1;
  menu('solo', false);
}
choices.addEventListener('click', async event => {
  const action = event.target.closest('button')?.dataset.action;
  if (!action) return;
  if (action === 'new-game') { if (world) menu('create'); return; }
  if (action === 'audio') { if (!AMBIENT_PAD_ENABLED) return; await audio.toggle(); menu(page, false); choices.querySelector('[data-action=audio]').focus(); await sound(); return; }
  if (action === 'motion') { reduced = !reduced; syncMotion(); menu(page, false); choices.querySelector('[data-action=motion]').focus(); return; }
  if (pages[action]) menu(action);
});
document.addEventListener('pointerdown', sound);
document.addEventListener('keydown', event => { if (!event.repeat) sound(); if (event.key === 'Escape' && page !== 'main') menu('main'); });
document.addEventListener('visibilitychange', () => { previous = undefined; if (document.hidden) audio.pause(); });
menu('main', false);
/** Load the unchanged world and renderer, then adapt frame time to whole host ticks. */
async function boot() {
  try {
    const [model, graphics, records, forms, publicCanon, figures] = await Promise.all([import('./world.js'), import('./scene.js'), import('./characters.js'), import('./character-ui.js'), import('../runtime/src/storage/default-canon.js'), import('./figure-view.js')]);
    if (disposed) return;
    createWorld = model.createWorld; frameDelta = model.frameDelta;
    view = graphics.createScene(document.querySelector('canvas'), () => reduced);
    // Delay browser storage access until an operation; denial must not break scenery.
    characters = records.createCharacters({ canon: publicCanon.canon, storage: {
      getItem: key => globalThis.localStorage.getItem(key),
      setItem: (key, value) => globalThis.localStorage.setItem(key, value)
    } });
    characterUI = forms.createCharacterUI({ store: characters, choices, copy, title, decoratePanel,
      createFigure: figures.createFigure, onBack: () => menu('solo'),
      ready: () => Boolean(world), onBirth: record => { restart(record); menu('solo'); } });
    restart(); menu('main', false);
    function animate(now) {
      if (disposed) return;
      if (!document.hidden) {
        world.host.tick(frameDelta(now, previous));
        previous = now;
        // Keep authority ticking, but do not repaint the hidden landscape behind the isolated stage.
        if (page !== 'create') view.render();
        const second = Math.floor(world.clock.now() / 1000);
        if (second !== lastEvidence) {
          lastEvidence = second;
          evidence.textContent = 'LocalHost · ' + world.entities.count() + ' entity · ' + view.count + ' view · clock ' + second + ' s';
          evidence.dataset.entities = String(world.entities.count()); evidence.dataset.views = String(view.count);
        }
      }
      frame = requestAnimationFrame(animate);
    }
    addEventListener('resize', () => view.resize());
    frame = requestAnimationFrame(animate);
  } catch (error) {
    status.dataset.state = 'unavailable';
    status.textContent = 'The live backdrop could not start. WebGL and locally served module/SQL files are required. The menus remain available; no world is being claimed.';
    evidence.textContent = 'Backdrop unavailable · no live-world claim';
    console.error('First Light could not start:', error);
  }
}
addEventListener('pagehide', () => { disposed = true; cancelAnimationFrame(frame); view?.dispose(); characterUI?.dispose(); audio.dispose(); }, { once: true });
boot();
