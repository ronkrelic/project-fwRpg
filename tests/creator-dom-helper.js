/**
 * Headless lesson-layer regression coverage. Native-control seams model events
 * and focus, not browser layout or GPU pixels; live browser checks cover those.
 * @module tests/creator-dom-helper
 */
// Keep canon, compatibility and authority assertions independent of presentation.
/** Dependency-free native-control seam. It models focus/events, not WebGL or browser layout. */
export function nativeDocument(){
 const doc={activeElement:null};
 doc.createElement=tag=>({tag,children:[],listeners:{},attributes:{},dataset:{},style:{setProperty(){}},classList:{add(){},remove(){}},textContent:'',value:'',
 append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}if(this.tag==='select'&&this.children.length)this.value=this.children[0].value;},
 prepend(n){n.parent=this;this.children.unshift(n);},replaceChildren(...nodes){this.children=[];this.append(...nodes);},
 setAttribute(k,v){this.attributes[k]=v;},removeAttribute(k){delete this.attributes[k];},
 addEventListener(k,f){this.listeners[k]=f;},removeEventListener(k){delete this.listeners[k];},
 focus(){doc.activeElement=this;},contains(n){return this===n||this.children.some(c=>c.contains(n));},
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);},click(){this.clicked=true;if(!this.disabled)this.listeners.click?.({});},
 setCustomValidity(s){this.validationMessage=s;},reportValidity(){return !this.validationMessage;},showModal(){this.open=true;},close(){this.open=false;}});
 doc.body=doc.createElement('body');return doc;
}
export const descendants=n=>[n,...n.children.flatMap(descendants)];
export function figureStub(){return {updates:[],fronts:[],unlocks:0,disposed:false,update(d){this.updates.push(d);},front(lock){this.fronts.push(lock);},unlock(){this.unlocks++;},dispose(){this.disposed=true;}};}
