/**
 * Thin Three.js adapter for the pure figure description. No assets, authority,
 * environment, idle loop or automatic motion. Render only on input or resize.
 * Pointer capture supports mouse/touch drag; arrows/Home offer keyboard parity.
 * @module play/figure-view
 */
import * as THREE from 'three';
import { figureYaw } from './figure.js';
/** Own GPU resources/listeners explicitly; callers must dispose when leaving. */
export function createFigure(canvas) {
  // A still, render-on-demand stage keeps its last frame across compositing/capture.
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio||1,2));
  const scene=new THREE.Scene();scene.background=new THREE.Color('#090d14');
  const camera=new THREE.PerspectiveCamera(34,1,.1,30);camera.position.set(0,1.15,5.1);camera.lookAt(0,1.1,0);
  scene.add(new THREE.HemisphereLight('#fff0da','#343743',2.4));
  const key=new THREE.DirectionalLight('#ffd7a0',3);key.position.set(3,4,5);scene.add(key);
  const fill=new THREE.DirectionalLight('#abb8cf',1.4);fill.position.set(-4,2,1);scene.add(fill);
  let group=new THREE.Group(),yaw=0,drag=null,locked=false;scene.add(group);
  const constructors={box:THREE.BoxGeometry,sphere:THREE.SphereGeometry,cylinder:THREE.CylinderGeometry,cone:THREE.ConeGeometry,torus:THREE.TorusGeometry};
  function clear(){group.traverse(node=>{node.geometry?.dispose();node.material?.dispose();});scene.remove(group);group=new THREE.Group();scene.add(group);}
  function draw(){group.rotation.y=yaw;canvas.dataset.yaw=String(yaw);renderer.render(scene,camera);}
  function resize(){const r=canvas.getBoundingClientRect();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);camera.aspect=Math.max(1,r.width)/Math.max(1,r.height);camera.updateProjectionMatrix();draw();}
  const down=event=>{canvas.focus();if(locked)return;drag={x:event.clientX,yaw};canvas.setPointerCapture(event.pointerId);canvas.focus();};
  const move=event=>{if(!drag||locked)return;yaw=figureYaw(drag.yaw,(event.clientX-drag.x)*.012);draw();};
  const up=()=>{drag=null;};
  const keydown=event=>{if(!['ArrowLeft','ArrowRight','Home'].includes(event.key))return;event.preventDefault();if(locked)return;yaw=figureYaw(yaw,event.key==='ArrowLeft'?-.15:.15,event.key==='Home');draw();};
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',up);canvas.addEventListener('keydown',keydown);
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  resize();
  return Object.freeze({
    update(description){clear();for(const p of description.pieces){const mesh=new THREE.Mesh(new constructors[p.geometry](...p.args),new THREE.MeshStandardMaterial({color:p.color,flatShading:true,roughness:.9}));mesh.position.set(...p.position);mesh.scale.set(...p.scale);mesh.rotation.set(...p.rotation);mesh.name=p.id;group.add(mesh);}canvas.dataset.form=description.form;canvas.dataset.proportions=JSON.stringify(description.proportions);canvas.dataset.race=description.race;canvas.dataset.class=description.class??'';draw();},
    front(lock=false){yaw=figureYaw(yaw,0,true);drag=null;locked=lock;draw();},
    unlock(){locked=false;},
    dispose(){observer.disconnect();canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move);canvas.removeEventListener('pointerup',up);canvas.removeEventListener('pointercancel',up);canvas.removeEventListener('keydown',keydown);clear();renderer.dispose();}
  });
}
