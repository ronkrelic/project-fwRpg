/** Honest doors: a pure menu model, shared with executable contract tests. */
import { CHARACTER_COPY } from './character-ui.js';
export const pages = Object.freeze({
  main: { title: 'First Light', copy: 'A quiet beginning. A real world behind the glass.', actions: [['solo','Solo'],['multiplayer','Multiplayer'],['settings','Settings'],['exit','Exit']] },
  solo: { title: 'Your own horizon', copy: 'This is a start-screen demonstration, not a playable game yet.', actions: [['new-game','Create Character'],['continue','Select Character'],['main','Back']] },
  create: { title: 'Create a traveler', copy: CHARACTER_COPY.create, actions: [['solo','Back']] },
  multiplayer: { title: 'A fire to gather around', copy: 'Two doors. Neither connects to other players yet.', actions: [['coop','Co-op'],['online','Online'],['main','Back']] },
  coop: { title: 'Room beside the fire', copy: 'Co-op is coming. The framework has a peer host; this screen has no connection, lobby or shared game. For now, the light stays on.', actions: [['multiplayer','Back']] },
  online: { title: 'Beyond this horizon', copy: 'Online is coming. An authoritative host exists beneath the framework, but this screen does not connect to a server or create an account. One day, other footsteps.', actions: [['multiplayer','Back']] },
  continue: { title: 'Select a traveler', copy: CHARACTER_COPY.select, actions: [['solo','Back']] },
  settings: { title: 'Make yourself at home', copy: 'Settings last only while this page is open. Background sound is off for now by owner ruling; the ambient code is retained, not enabled.', actions: [['audio','Audio'],['motion','Reduced motion'],['main','Back']] },
  exit: { title: 'Until the next dawn', copy: 'A browser tab belongs to you. Close it when you are ready, or return to the foundation. There is no progress to lose.', actions: [['main','Back']], link: ['../','Return to the foundation'] }
});
