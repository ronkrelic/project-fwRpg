/**
 * Admin-only Three adapter: camera, orbit, zoom, ray picking and GPU lifecycle.
 * Ray/drag input emits authored transforms; playtest snapshots are read-only.
 * The headless framework never imports this module. No new vendor dependency.
 * @module admin/scene-view
 */
import * as THREE from '../vendor/three/build/three.module.js';
const constructors={box:THREE.BoxGeometry,sphere:THREE.SphereGeometry,cylinder:THREE.CylinderGeometry,cone:THREE.ConeGeometry,torus:THREE.TorusGeometry};
/** Canvas belongs to one mounted view; dispose on exit. Capture is opt-in,
 * so existing editor callers keep their renderer defaults and GPU lifecycle. */
export function createEditorView(canvas,hooks,{preserveDrawingBuffer=false}={}){
 const renderer=new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer});renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio||1,2));
 const scene=new THREE.Scene();scene.background=new THREE.Color('#111820');
 const camera=new THREE.PerspectiveCamera(45,1,.1,500),target=new THREE.Vector3(0,0,0),ray=new THREE.Raycaster(),plane=new THREE.Plane(new THREE.Vector3(0,1,0),0);
 let yaw=.4,pitch=.65,radius=18,drag=null,last={entities:[]},player=null,selection=null,disposed=false;
 scene.add(new THREE.HemisphereLight('#dbeaff','#444444',2));const sun=new THREE.DirectionalLight('#ffffff',2);sun.position.set(5,10,7);scene.add(sun);
 const grid=new THREE.GridHelper(80,160,'#bd9451','#303a44');scene.add(grid);
 const marker=new THREE.Mesh(new THREE.RingGeometry(.35,.45,24),new THREE.MeshBasicMaterial({color:'#e5b766',side:THREE.DoubleSide}));marker.rotation.x=-Math.PI/2;marker.position.y=.015;scene.add(marker);
 const meshes=new Map();
 const destroy=g=>g.traverse(o=>{o.geometry?.dispose();if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material?.dispose();});
 function group(recipe){const g=new THREE.Group();for(const p of recipe.pieces){const C=constructors[p.geometry];if(!C)throw Error('Unsupported primitive');const m=new THREE.Mesh(new C(...p.args),new THREE.MeshStandardMaterial({color:p.color,roughness:1,flatShading:true}));m.position.set(...p.position);m.rotation.set(...p.rotation);m.scale.set(...p.scale);g.add(m);}return g;}
 function draw(){if(disposed)return;camera.position.set(target.x+Math.sin(yaw)*Math.cos(pitch)*radius,target.y+Math.sin(pitch)*radius,target.z+Math.cos(yaw)*Math.cos(pitch)*radius);camera.lookAt(target);renderer.render(scene,camera);}
 function render(snapshot,follow=null,selected=null,spawn=null){last=snapshot;player=follow;selection=selected;const ids=new Set(snapshot.entities.map(e=>e.identity));
  for(const [id,g] of meshes)if(!ids.has(id)){scene.remove(g);destroy(g);meshes.delete(id);}
  for(const e of snapshot.entities){let g=meshes.get(e.identity);const signature=JSON.stringify(e.appearance);if(g&&g.userData.recipe!==signature){scene.remove(g);destroy(g);meshes.delete(e.identity);g=null;}if(!g){g=group(e.appearance);g.userData.recipe=signature;g.userData.identity=e.identity;meshes.set(e.identity,g);scene.add(g);}g.position.set(e.position.x,e.position.y,e.position.z);const r=e.rotation??{x:0,y:0,z:0};g.rotation.set(r.x,r.y,r.z);g.traverse(o=>{if(o.material?.emissive)o.material.emissive.set(e.identity===selection?'#3b2811':'#000000');});if(e.identity===player)target.set(e.position.x,e.position.y+1,e.position.z);}
  marker.visible=!follow&&!!spawn;if(spawn)marker.position.set(spawn.x,spawn.y+.015,spawn.z);draw();
 }
 function hit(e){const r=canvas.getBoundingClientRect();ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1),camera);const p=new THREE.Vector3();return ray.ray.intersectPlane(plane,p)?{x:p.x,y:0,z:p.z}:null;}
 const down=e=>{e.preventDefault();const p=hit(e),state=hooks.state();drag={x:e.clientX,y:e.clientY,yaw,pitch,p,mode:state.play?'orbit':state.mode,id:state.selected,rotation:state.rotation};
  if(drag.mode==='place'&&p){hooks.place(p);drag=null;return;}
  if(!state.play&&drag.mode!=='orbit'){
   const hits=ray.intersectObjects([...meshes.values()],true);let obj=hits[0]?.object;while(obj&&!obj.userData.identity)obj=obj.parent;
   if(obj){drag.id=obj.userData.identity;hooks.select(drag.id);drag.rotation=hooks.state().rotation;}else if(drag.mode==='select'){hooks.select(null);drag=null;}
  }
  if(drag)canvas.setPointerCapture(e.pointerId);
 };
 const move=e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(drag.mode==='orbit'){yaw=drag.yaw-dx*.008;pitch=Math.max(.15,Math.min(1.4,drag.pitch+dy*.006));draw();}
  else if(drag.mode==='move'&&drag.id){const p=hit(e);if(p)hooks.move(drag.id,p);}
  else if(drag.mode==='rotate'&&drag.id)hooks.rotate(drag.id,(drag.rotation??0)+dx*.01);
 };
 const up=()=>{drag=null;};const wheel=e=>{e.preventDefault();radius=Math.max(3,Math.min(120,radius*Math.exp(e.deltaY*.001)));draw();};
 canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',up);canvas.addEventListener('lostpointercapture',up);canvas.addEventListener('wheel',wheel,{passive:false});
 const observer=new ResizeObserver(()=>{const r=canvas.getBoundingClientRect();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);camera.aspect=Math.max(1,r.width)/Math.max(1,r.height);camera.updateProjectionMatrix();draw();});observer.observe(canvas);
 return {render,orbit(delta){yaw+=delta;draw();},zoom(f){radius=Math.max(3,Math.min(120,radius*f));draw();},reset(){target.set(0,0,0);render(last,null,selection);},dispose(){disposed=true;observer.disconnect();for(const [type,handler] of [['pointerdown',down],['pointermove',move],['pointerup',up],['pointercancel',up],['lostpointercapture',up],['wheel',wheel]])canvas.removeEventListener(type,handler);destroy(scene);renderer.dispose();}};
}
