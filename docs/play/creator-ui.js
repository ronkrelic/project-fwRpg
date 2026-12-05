/**
 * Two-screen native-DOM lesson. Choices and dressing share one disposable preview. The store owns canon/records, pure modules own
 * composition, and injected createFigure owns GPU resources. No scene authority
 * or storage access hides in the form. Native controls keep keyboard semantics.
 * @module play/creator-ui
 */
import { firstStepsURL } from '../admin/first-level-client.js';
import { defaultForm } from './creator-flow.js';
import { COLOR_PARTS, hexColor, appearanceRecord } from './appearance.js';
import { CREATOR_STEPS, CREATOR_SUCCESS, creatorStep, adjustmentWords } from './creator-flow.js';
/** Compose one disposable creator; leaving its menu releases the figure context. */
export function createCreator({store,area,title,copy,decoratePanel,onBirth,ready,createFigure,onBack}) {
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const panel=(label,action,icon='back')=>{const b=el('button');b.type='button';decoratePanel(b,icon,label);b.addEventListener('click',action);return b;};
  let step=0,view=null,draft,chosenRace=false,chosenClass=false;
  const layout=el('div',null,'creator-layout'),figure=el('section',null,'creator-stage'),controls=el('section',null,'creator-controls');
  const canvas=el('canvas',null,'creator-figure');canvas.tabIndex=0;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Character preview. Drag to rotate; Left and Right arrows rotate; Home faces front.');
  const hint=el('p','Drag to rotate. Arrow keys rotate; Home faces front. No idle motion.','character-hint');
  const ledger=el('div',null,'creator-ledger'),left=el('div',null,'creator-left'),arrows=el('nav',null,'creator-arrows');arrows.setAttribute('aria-label','Creator navigation');figure.append(canvas,hint,panel('Face front',()=>view?.front()));left.append(figure,ledger);layout.append(left,controls);area.append(layout,arrows);
  const feedback=el('p',null,'character-feedback');feedback.setAttribute('role','alert');area.append(feedback);
  const report=error=>{feedback.textContent=error.message;};
  function update(){try{view.update(store.figure({...draft,class:draft.class}));feedback.textContent='';return true;}catch(error){report(error);return false;}}
  function selector(label,rows,value,change){const wrap=el('div'),lab=el('label',label),select=el('select');select.id='character-'+label.toLowerCase();select.name=label.toLowerCase();select.required=true;lab.htmlFor=select.id;
    for(const row of rows){const option=el('option',row.label);option.value=row.id;select.append(option);}select.value=value;select.addEventListener('change',()=>change(select.value));wrap.append(lab,select);return {wrap,select};}
  function back(){const next=creatorStep(step,-1);if(next<0){onBack();return;}step=next;render();}
  function benefits(kind){const model=store.options(),row=model[kind==='race'?'races':'classes'].find(r=>r.id===draft[kind]);const list=el('ul',null,'creator-benefits');for(const line of adjustmentWords(model.stats,row.adjustments))list.append(el('li',line));return list;}
  function table(){const t=el('table',null,'birth-stats');t.setAttribute('aria-label','Birth stats');t.append(el('caption','Birth stats = base + race + class. Canon defaults; no rolls or points. Nothing in the demo consumes these stats yet.'));
    const head=el('tr');for(const label of ['Stat','Base','Race','Class','Birth']){const th=el('th',label);th.scope='col';head.append(th);}const thead=el('thead');thead.append(head);t.append(thead);const body=el('tbody');
    for(const row of store.birth(draft.race,draft.class)){const tr=el('tr'),th=el('th',row.label);th.scope='row';tr.append(th);for(const n of [row.base,row.raceAdjustment,row.classAdjustment,row.total])tr.append(el('td',String(n)));body.append(tr);}t.append(body);return t;}
  function colorControl(part,look){const field=el('fieldset',null,'creator-colors');field.append(el('legend',part[0].toUpperCase()+part.slice(1)+' color'));const swatches=el('div',null,'swatches');
    // Color focus/input snaps the visual to front. Leaving this group frees drag.
    field.addEventListener('focusin',()=>view.front(true));field.addEventListener('pointerdown',()=>view.front(true));
    field.addEventListener('focusout',event=>{if(!field.contains(event.relatedTarget))view.unlock();});
    function set(value){try{const colors={...draft.appearance.colors,[part]:hexColor(value)};draft={...draft,appearance:appearanceRecord({...draft.appearance,colors})};picker.value=colors[part];update();for(const b of swatches.children)b.setAttribute('aria-pressed',String(b.dataset.color===colors[part]));}catch(error){report(error);}}
    for(const value of (part==='skin'?look.skinSwatches:look.swatches)){const b=el('button');b.type='button';b.className='swatch';b.dataset.color=value;b.style.setProperty('--swatch',value);b.setAttribute('aria-label',part+' '+value);b.setAttribute('aria-pressed',String(draft.appearance.colors[part]===value));b.addEventListener('click',()=>set(value));swatches.append(b);}
    const picker=el('input');picker.type='color';picker.id='color-'+part;picker.value=draft.appearance.colors[part];picker.setAttribute('aria-label','Custom '+part+' color picker');picker.addEventListener('input',()=>set(picker.value));
    // The native chooser is opened synchronously by a keyboard/pointer gear chip.
    picker.hidden=true;
    const custom=el('button','⚙','custom-swatch');custom.type='button';custom.setAttribute('aria-label','Custom '+part+' color');custom.addEventListener('click',()=>{view.front(true);picker.click();});swatches.append(custom);
    field.append(swatches,picker);return field;}
  /** Circular native buttons retain Enter/Space semantics; disabled is truly inert. */
  function arrow(label,glyph,action,disabled=false){const b=el('button',glyph,'creator-arrow');b.type='button';b.setAttribute('aria-label',label);b.disabled=disabled;b.addEventListener('click',()=>{if(!b.disabled)action();});return b;}
  function complete(){try{
    if(!ready())throw new Error('The live demo world is unavailable. No character was created.');
    if(!update())return;
    const record=store.create(draft.name,draft.race,draft.class,draft.appearance,draft.form);
    // Only a successful birth opens the game; all creation and save rules stay here.
    if(record?.id && globalThis.location?.href){globalThis.location.assign(firstStepsURL(record,globalThis.location.href));return;}
    const dialog=el('dialog',null,'creator-success'),done=panel('Return to Solo',()=>{dialog.close();onBirth(record);});
    dialog.addEventListener('cancel',event=>{event.preventDefault();dialog.close();onBirth(record);});dialog.append(el('h3','A new beginning'),el('p',CREATOR_SUCCESS),done);area.append(dialog);dialog.showModal();done.focus();
  }catch(error){report(error);}}
  /** Rebuild controls on screen changes only; input edits refresh the ledger in place. */
  function render(){controls.replaceChildren();ledger.replaceChildren();arrows.replaceChildren();feedback.textContent='';const model=store.options(),look=store.looks(draft.race),state=CREATOR_STEPS[step];title.textContent=state.title;copy.textContent=state.copy;document.body.dataset.creatorStep=String(step+1);
    const previous=arrow(step===0?'Back to Solo':'Back to choices','←',back);
    if(step===0){
      // A suggested silhouette is present immediately, but choices remain explicit.
      const form=el('form');form.noValidate=true;const label=el('label','Character name');label.htmlFor='character-name';const input=el('input');input.id='character-name';input.name='character-name';input.type='text';input.required=true;input.autocomplete='off';input.value=draft.name;input.setAttribute('aria-describedby','character-name-help');
      const help=el('p','Use 2–32 letters, with internal spaces, apostrophes or hyphens; no digits.','character-hint');help.id='character-name-help';
      const classWords=el('div',null,'class-benefits');
      const refresh=()=>{ledger.replaceChildren(el('p',chosenRace?'Race adjustments':'Preview suggestion: '+draft.race+'. Choose a race to use it.','character-hint'),benefits('race'),table());classWords.replaceChildren(el('p','Class adjustments: plain clothes for every class; no equipment or gameplay effects are granted.','character-hint'),benefits('class'));update();};
      const enabled=()=>{next.disabled=!(draft.name.trim()&&chosenRace&&chosenClass);};
      function choose(kind,value){if(!value)return;draft={...draft,[kind]:value};if(kind==='race'){chosenRace=true;draft={...draft,form:defaultForm(store.forms(value),draft.form),appearance:appearanceRecord({...draft.appearance,colors:{...draft.appearance.colors,skin:store.looks(value).initial.colors.skin}})};}else chosenClass=true;refresh();refreshSex();enabled();}
      const race=selector('Race',model.races,draft.race,value=>choose('race',value)),job=selector('Class',model.classes,draft.class,value=>choose('class',value));
      const sex=el('div');
      function refreshSex(){sex.replaceChildren();const forms=store.forms(draft.race);if(forms.length>1){const pick=selector('Sex',forms,draft.form,value=>{draft={...draft,form:value};update();});sex.append(pick.wrap);}}
      refreshSex();
      for(const [pick,chosen]of [[race,chosenRace],[job,chosenClass]]){const placeholder=el('option','Choose…');placeholder.value='';placeholder.disabled=true;pick.select.prepend(placeholder);if(!chosen)pick.select.value='';}
      const advance=()=>{if(next.disabled)return;try{store.checkName(input.value);if(!ready())throw new Error('The live demo world is unavailable. No character was created.');if(update()){step=creatorStep(step,1);render();}}catch(error){input.setAttribute('aria-invalid','true');report(error);input.focus();}};
      const next=arrow('Next: Dressing room','→',advance,true);input.addEventListener('input',()=>{draft={...draft,name:input.value};input.removeAttribute('aria-invalid');enabled();});
      form.addEventListener('submit',event=>{event.preventDefault();advance();});form.append(label,input,help,race.wrap,job.wrap,sex,classWords,el('p','Canon limit: '+store.limit()+' characters in this browser.','character-hint'));controls.append(form);arrows.append(previous,next);refresh();enabled();input.focus();
    }else{
      const form=el('form');form.noValidate=true;
      const top=el('div',null,'dressing-tools'),hair=selector('Hair',look.hair,draft.appearance.hair,value=>{draft={...draft,appearance:appearanceRecord({...draft.appearance,hair:value})};update();});
      top.append(hair.wrap,panel('Randomize look',()=>{draft=store.randomize(draft);render();},'gear'));form.append(top,el('p',draft.name+' · '+draft.race+' · '+draft.class,'character-hint'));
      for(const part of COLOR_PARTS)form.append(colorControl(part,look));
      form.addEventListener('submit',event=>{event.preventDefault();complete();});controls.append(form);arrows.append(previous,arrow('Create Character','→',complete));update();hair.select.focus();
    }
  }
  try{const model=store.options(),look=store.looks(model.races[0].id);draft={name:'',race:model.races[0].id,class:model.classes[0].id,form:defaultForm(store.forms(model.races[0].id)),appearance:look.initial};if(typeof createFigure!=='function')throw new Error('The procedural preview is unavailable. Creation is unavailable.');view=createFigure(canvas);document.body.classList.add('creator-open');render();}
  catch(error){report(error);controls.append(panel('Back',onBack));}
  // Escape stays within native picker/dialog semantics, not the background menu.
  const escape=event=>{if(event.key==='Escape')event.stopPropagation();};area.addEventListener('keydown',escape);
  return Object.freeze({dispose(){view?.dispose();document.body.classList.remove('creator-open');delete document.body.dataset.creatorStep;area.removeEventListener('keydown',escape);},back});
}
