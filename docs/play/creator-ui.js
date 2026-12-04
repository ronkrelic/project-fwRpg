/**
 * Stepped native-DOM lesson. The store owns canon/records, pure modules own
 * composition, and injected createFigure owns GPU resources. No scene authority
 * or storage access hides in the form. Native controls keep keyboard semantics.
 * @module play/creator-ui
 */
import { COLOR_PARTS, hexColor, appearanceRecord } from './appearance.js';
import { CREATOR_STEPS, CREATOR_SUCCESS, creatorStep, adjustmentWords } from './creator-flow.js';
/** Compose one disposable creator; leaving its menu releases the figure context. */
export function createCreator({store,area,title,copy,decoratePanel,onBirth,ready,createFigure,onBack}) {
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const panel=(label,action,icon='back')=>{const b=el('button');b.type='button';decoratePanel(b,icon,label);b.addEventListener('click',action);return b;};
  let step=0,view=null,draft;
  const layout=el('div',null,'creator-layout'),figure=el('section',null,'creator-stage'),controls=el('section',null,'creator-controls');
  const canvas=el('canvas',null,'creator-figure');canvas.tabIndex=0;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Character preview. Drag to rotate; Left and Right arrows rotate; Home faces front.');
  const hint=el('p','Drag to rotate. Arrow keys rotate; Home faces front. No idle motion.','character-hint');
  figure.append(canvas,hint,panel('Face front',()=>view?.front()));layout.append(figure,controls);area.append(layout);
  const feedback=el('p',null,'character-feedback');feedback.setAttribute('role','alert');area.append(feedback);
  const report=error=>{feedback.textContent=error.message;};
  function update(){try{view.update(store.figure({...draft,class:step===0?null:draft.class}));feedback.textContent='';return true;}catch(error){report(error);return false;}}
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
    function set(value){try{const colors={...draft.appearance.colors,[part]:hexColor(value)};draft={...draft,appearance:appearanceRecord({...draft.appearance,colors})};picker.value=colors[part];hex.value=colors[part];hex.setCustomValidity('');update();for(const b of swatches.children)b.setAttribute('aria-pressed',String(b.dataset.color===colors[part]));}catch(error){hex.setCustomValidity(error.message);report(error);}}
    for(const value of (part==='skin'?look.skinSwatches:look.swatches)){const b=el('button');b.type='button';b.className='swatch';b.dataset.color=value;b.style.setProperty('--swatch',value);b.setAttribute('aria-label',part+' '+value);b.setAttribute('aria-pressed',String(draft.appearance.colors[part]===value));b.addEventListener('click',()=>set(value));swatches.append(b);}
    const picker=el('input');picker.type='color';picker.id='color-'+part;picker.value=draft.appearance.colors[part];picker.setAttribute('aria-label','Custom '+part+' color picker');picker.addEventListener('input',()=>set(picker.value));
    const hex=el('input');hex.type='text';hex.value=draft.appearance.colors[part];hex.id='hex-'+part;hex.setAttribute('aria-label','Custom '+part+' hex');hex.maxLength=7;hex.addEventListener('input',()=>set(hex.value));
    const custom=panel('Custom '+part,()=>{view.front(true);picker.click();},'gear');
    field.append(swatches,custom,picker,hex);return field;}
  function render(){controls.replaceChildren();feedback.textContent='';const model=store.options(),look=store.looks(draft.race),state=CREATOR_STEPS[step];title.textContent=state.title;copy.textContent=state.copy;document.body.dataset.creatorStep=String(step+1);
    const heading=el('h3',state.title);heading.tabIndex=-1;controls.append(heading);
    if(step<2){const kind=step===0?'race':'class';const pick=selector(step===0?'Race':'Class',step===0?model.races:model.classes,draft[kind],value=>{draft={...draft,[kind]:value};if(kind==='race'){const skin=store.looks(value).initial.colors.skin;draft={...draft,appearance:appearanceRecord({...draft.appearance,colors:{...draft.appearance.colors,skin}})};}render();});controls.append(pick.wrap,benefits(kind));
      if(step===1)controls.append(el('p','Plain shirt, pants and shoes for every class. Class changes only the birth-stat ledger; no equipment is granted.','character-hint'));
      const next=panel(step===0?'Next: Class':'Next: Name and dress',()=>{if(update()){step=creatorStep(step,1);render();}},'horizon');controls.append(next,panel('Back',back));update();pick.select.focus();
    }else{
      const form=el('form');form.noValidate=true;const label=el('label','Character name');label.htmlFor='character-name';const input=el('input');input.id='character-name';input.name='character-name';input.type='text';input.required=true;input.autocomplete='off';input.value=draft.name;input.setAttribute('aria-describedby','character-name-help');input.addEventListener('input',()=>{draft={...draft,name:input.value};});
      const help=el('p','Use 2–32 letters, with internal spaces, apostrophes or hyphens; no digits.','character-hint');help.id='character-name-help';
      form.append(el('p','Canon limit: '+store.limit()+' characters in this browser.','character-hint'),label,input,help,el('p','Race: '+draft.race+' · Class: '+draft.class,'character-hint'),table());
      const hair=selector('Hair',look.hair,draft.appearance.hair,value=>{draft={...draft,appearance:appearanceRecord({...draft.appearance,hair:value})};update();});form.append(hair.wrap);
      form.append(panel('Randomize look',()=>{draft=store.randomize({...draft,name:input.value});render();},'gear'));
      for(const part of COLOR_PARTS)form.append(colorControl(part,look));
      const submit=panel('Create Character',()=>{},'quill');submit.type='submit';form.append(submit,panel('Back',back));controls.append(form);
      form.addEventListener('submit',event=>{event.preventDefault();input.removeAttribute('aria-invalid');try{
        if(!ready())throw new Error('The live demo world is unavailable. No character was created.');
        if(!update())return;
        const record=store.create(input.value,draft.race,draft.class,draft.appearance);
        const dialog=el('dialog',null,'creator-success');const message=el('p',CREATOR_SUCCESS);const done=panel('Return to Solo',()=>{dialog.close();onBirth(record);},'back');dialog.addEventListener('cancel',event=>{event.preventDefault();dialog.close();onBirth(record);});dialog.append(el('h3','A new beginning'),message,done);area.append(dialog);dialog.showModal();done.focus();
      }catch(error){input.setAttribute('aria-invalid','true');report(error);input.focus();}});
      update();input.focus();
    }
  }
  try{const model=store.options(),look=store.looks(model.races[0].id);draft={name:'',race:model.races[0].id,class:model.classes[0].id,appearance:look.initial};if(typeof createFigure!=='function')throw new Error('The procedural preview is unavailable. Creation is unavailable.');view=createFigure(canvas);document.body.classList.add('creator-open');render();}
  catch(error){report(error);controls.append(panel('Back',onBack));}
  // Escape stays within native picker/dialog semantics, not the background menu.
  const escape=event=>{if(event.key==='Escape')event.stopPropagation();};area.addEventListener('keydown',escape);
  return Object.freeze({dispose(){view?.dispose();document.body.classList.remove('creator-open');delete document.body.dataset.creatorStep;area.removeEventListener('keydown',escape);},back});
}
