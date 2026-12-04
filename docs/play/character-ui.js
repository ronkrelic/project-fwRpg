/**
 * Thin native-DOM lesson: a name form, a local list and an explicit remove door.
 * The injected store owns validation/persistence; onBirth alone resets the real
 * world. textContent renders saved names, never HTML. No gameplay save is claimed.
 * @module play/character-ui
 */
export const CHARACTER_COPY = Object.freeze({
  create: 'Save a character name in this browser only, then birth a fresh traveler. No gameplay or progress is saved.',
  select: 'Choose a name saved in this browser only. Selection births a fresh demo world; no gameplay or progress is saved.',
  empty: 'No characters are saved in this browser yet. Create Character now saves a name here, not gameplay or progress.',
  remove: 'Remove this character from this browser? This cannot be undone. No gameplay progress is stored.'
});
/** Native elements keep standard labels, Enter submission, Tab order and focus. */
export function createCharacterUI({ store, choices, copy, title, decoratePanel, onBirth, ready }) {
  const element = (tag, text, className) => {
    const node = document.createElement(tag); if (text) node.textContent = text;
    if (className) node.className = className; return node;
  };
  function panel(label, icon, action) {
    const button = element('button'); button.type = 'button'; decoratePanel(button, icon, label);
    button.addEventListener('click', action); return button;
  }
  function render(key) {
    if (!['create', 'continue'].includes(key)) return;
    copy.textContent = key === 'create' ? CHARACTER_COPY.create : CHARACTER_COPY.select;
    const area = element('div', null, 'character-area'); choices.prepend(area);
    const feedback = element('p', null, 'character-feedback'); feedback.setAttribute('role', 'alert'); area.append(feedback);
    function report(error) { feedback.textContent = error.message; }
    function birth(record) {
      if (!ready()) throw new Error('The live demo world is unavailable. No birth was claimed.');
      onBirth(record);
    }
    try {
      if (key === 'create') {
        const hint = element('p', 'Canon limit: ' + store.limit() + ' characters in this browser.', 'character-hint');
        const form = element('form'); form.noValidate = true;
        const label = element('label', 'Character name'); label.htmlFor = 'character-name';
        const input = element('input'); input.id = 'character-name'; input.name = 'character-name'; input.type = 'text';
        input.required = true; input.autocomplete = 'off'; input.setAttribute('aria-describedby', 'character-name-help');
        const help = element('p', 'Use 2–32 letters, with internal spaces, apostrophes or hyphens; no digits.', 'character-hint'); help.id = 'character-name-help';
        const submit = panel('Create Character', 'quill', () => {}); submit.type = 'submit';
        form.append(label, input, help, submit); area.append(hint, form);
        form.addEventListener('submit', event => {
          event.preventDefault(); input.removeAttribute('aria-invalid');
          try {
            if (!ready()) throw new Error('The live demo world is unavailable. No character was created.');
            birth(store.create(input.value));
          } catch (error) { input.setAttribute('aria-invalid', 'true'); report(error); input.focus(); }
        });
        input.focus();
      } else {
        const records = store.list();
        if (!records.length) area.append(element('p', CHARACTER_COPY.empty, 'character-empty'));
        for (const record of records) {
          const row = element('section', null, 'character-row');
          const choose = panel(record.name, 'traveler', () => { try { birth(store.select(record.id)); } catch (error) { report(error); } });
          choose.setAttribute('aria-label', 'Select ' + record.name);
          const time = element('time', 'Created ' + record.createdAt); time.dateTime = record.createdAt;
          const remove = panel('Remove ' + record.name, 'door', () => {
            const confirmation = element('section', null, 'character-confirm'); confirmation.setAttribute('aria-label', 'Confirm removal');
            confirmation.append(element('p', '“' + record.name + '” — ' + CHARACTER_COPY.remove));
            const confirm = panel('Remove from this browser', 'door', () => {
              try { store.remove(record.id); refresh(); } catch (error) { report(error); }
            });
            const cancel = panel('Cancel', 'back', () => refresh());
            confirmation.append(confirm, cancel); row.replaceChildren(confirmation); confirm.focus();
          });
          row.append(choose, time, remove); area.append(row);
        }
      }
    } catch (error) { report(error); }
    function refresh() { area.remove(); render(key); title.focus(); }
  }
  return Object.freeze({ render });
}
