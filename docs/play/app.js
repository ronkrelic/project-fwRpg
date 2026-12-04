import { pages } from './menu.js';
import { createAudio } from './audio.js';
const title = document.querySelector('#menu-title'), copy = document.querySelector('#menu-copy');
const choices = document.querySelector('#choices'), status = document.querySelector('#world-status');
const evidence = document.querySelector('#evidence');
const audio = createAudio();
let page = 'main', reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let world, view, createWorld, previous, lastEvidence = -1, frame, disposed = false;
function menu(key, focus = true) {
  page = key; const model = pages[key];
  title.textContent = model.title; copy.textContent = model.copy; choices.replaceChildren();
  for (const [action, label] of model.actions) {
    const button = document.createElement('button'); button.type = 'button'; button.dataset.action = action;
    button.textContent = action === 'audio' ? 'Audio: ' + (audio.enabled ? 'on' : 'off') : action === 'motion' ? 'Reduced motion: ' + (reduced ? 'on' : 'off') : label;
    if (action === 'audio' || action === 'motion') button.setAttribute('aria-pressed', String(action === 'audio' ? audio.enabled : reduced));
    if (action === 'new-game') button.disabled = !world;
    choices.append(button);
  }
  if (model.link) { const link = document.createElement('a'); link.href = model.link[0]; link.textContent = model.link[1]; choices.append(link); }
  if (focus) title.focus();
}
async function sound() {
  const running = await audio.interact();
  document.querySelector('#sound-status').textContent = !audio.enabled ? 'Sound off' : running ? 'Soft synthesized sound on' : 'Sound silent · interact to enable (if supported)';
}
function restart() {
  world = createWorld(); view.bind(world);
  world.host.submit({ operation: 'spawn', kind: 'traveler' });
  world.host.tick(0);
  status.textContent = 'A real traveler has arrived · local world running · nothing saved';
  status.dataset.state = 'running';
  previous = undefined; lastEvidence = -1;
  menu('solo', false);
}
choices.addEventListener('click', async event => {
  const action = event.target.closest('button')?.dataset.action;
  if (!action) return;
  if (action === 'new-game') { if (world) { restart(); status.textContent = 'A fresh world · one real traveler · no gameplay or save created'; } return; }
  if (action === 'audio') { await audio.toggle(); menu(page, false); choices.querySelector('[data-action=audio]').focus(); await sound(); return; }
  if (action === 'motion') { reduced = !reduced; menu(page, false); choices.querySelector('[data-action=motion]').focus(); return; }
  if (pages[action]) menu(action);
});
document.addEventListener('pointerdown', sound);
document.addEventListener('keydown', event => { if (!event.repeat) sound(); if (event.key === 'Escape' && page !== 'main') menu('main'); });
document.addEventListener('visibilitychange', () => { previous = undefined; if (document.hidden) audio.pause(); });
menu('main', false);
async function boot() {
  try {
    const [model, graphics] = await Promise.all([import('./world.js'), import('./scene.js')]);
    if (disposed) return;
    createWorld = model.createWorld;
    view = graphics.createScene(document.querySelector('canvas'), () => reduced);
    restart(); menu('main', false);
    function animate(now) {
      if (disposed) return;
      if (!document.hidden) {
        world.host.tick(previous === undefined ? 0 : Math.min(100, Math.max(0, now - previous)));
        previous = now; view.render();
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
addEventListener('pagehide', () => { disposed = true; cancelAnimationFrame(frame); view?.dispose(); audio.dispose(); }, { once: true });
boot();
