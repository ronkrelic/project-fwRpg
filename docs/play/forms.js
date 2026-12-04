/** Creator-only identity data. Canon birth tables remain approval-gated SQL.
 * Each base owns its offerings; no form affects stats or dressing choices.
 */
export const BASE_FORMS = {
  human: {forms:[{id:'male',label:'Male',shoulders:1.04,hips:1,height:1.005},{id:'female',label:'Female',shoulders:0.97,hips:1.04,height:0.995}]},
  orc: {forms:[{id:'male',label:'Male',shoulders:1.04,hips:1,height:1.005},{id:'female',label:'Female',shoulders:0.97,hips:1.04,height:0.995}]},
  elf: {forms:[{id:'male',label:'Male',shoulders:1.04,hips:1,height:1.005},{id:'female',label:'Female',shoulders:0.97,hips:1.04,height:0.995}]},
  dwarf: {forms:[{id:'male',label:'Male',shoulders:1.04,hips:1,height:1.005},{id:'female',label:'Female',shoulders:0.97,hips:1.04,height:0.995}]}
};
/** A maker may instead put forms directly on a base; absent data offers none. */
export function formsFor(canon,race,bases=BASE_FORMS) {
  const base=canon.get('birth-race',race), rows=base.forms ?? bases[race]?.forms ?? [];
  if(!Array.isArray(rows)||rows.some(r=>!r||typeof r.id!=='string'||!r.id||typeof r.label!=='string'||!r.label.trim()||['shoulders','hips','height'].some(k=>r[k]!==undefined&&(!Number.isFinite(r[k])||r[k]<=0)))||new Set(rows.map(r=>r.id)).size!==rows.length)throw new Error('Invalid creator forms data.');
  return rows.map(r=>({...r}));
}
/** First authored entry is the default; empty lists use an empty identity string. */
export function defaultForm(rows,current) {return rows.some(r=>r.id===current)?current:rows[0]?.id??'';}
export function offeredForm(rows,value) {
  const form=value===undefined?defaultForm(rows):value;
  if(typeof form!=='string'||(rows.length?!rows.some(r=>r.id===form):form!==''))throw new Error('Choose a sex from this base’s forms.');
  return form;
}
