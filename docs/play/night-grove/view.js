/**
 * Three.js adapter for SceneSystem pictures. GPU objects are disposable views,
 * never simulation. ALL camera state, orbit input and follow framing live here.
 * The primitive vocabulary matches the creator's figure-view without editing it.
 */
import * as THREE from 'three';
const constructors={box:THREE.BoxGeometry,sphere:THREE.SphereGeometry,cylinder:THREE.CylinderGeometry,cone:THREE.ConeGeometry,torus:THREE.TorusGeometry};
/** @param {HTMLCanvasElement} canvas Presentation only. @param {object} environment Authored scenery. */
export function createGroveView(canvas,environment) {
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));renderer.outputColorSpace=THREE.SRGBColorSpace;
  const scene=new THREE.Scene();scene.background=new THREE.Color(environment.background);
  scene.fog=new THREE.FogExp2(environment.background,environment.fog);
  const camera=new THREE.PerspectiveCamera(45,1,.1,120),target=new THREE.Vector3(0,1,0);
  let yaw=.35,pitch=.5,radius=13,drag=null,last=null;
  scene.add(new THREE.HemisphereLight('#b7c9f0','#17202b',2));
  const moon=new THREE.DirectionalLight('#b7cfff',1.8);moon.position.set(-4,9,3);scene.add(moon);
  const meshes=new Map();
  function group(recipe) {
    const g=new THREE.Group();
    for(const p of recipe.pieces){
      const Constructor=constructors[p.geometry];if(!Constructor)throw new Error('Unsupported primitive: '+p.geometry);
      const mesh=new THREE.Mesh(new Constructor(...p.args),new THREE.MeshStandardMaterial({color:p.color,roughness:1,flatShading:true}));
      mesh.position.set(...p.position);mesh.rotation.set(...p.rotation);mesh.scale.set(...p.scale);mesh.name=p.id;g.add(mesh);
    }
    return g;
  }
  scene.add(group(environment));
  for(const light of environment.lights){const lamp=new THREE.PointLight(light.color,light.intensity,light.distance,2);lamp.position.set(...light.position);scene.add(lamp);}
  const dispose=g=>g.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
  function draw(){
    camera.position.set(target.x+Math.sin(yaw)*Math.cos(pitch)*radius,target.y+Math.sin(pitch)*radius,target.z+Math.cos(yaw)*Math.cos(pitch)*radius);
    camera.lookAt(target);renderer.render(scene,camera);
    canvas.dataset.yaw=String(yaw);canvas.dataset.radius=String(radius);canvas.dataset.frames=String(Number(canvas.dataset.frames||0)+1);
  }
  function resize(){const r=canvas.getBoundingClientRect();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);camera.aspect=Math.max(1,r.width)/Math.max(1,r.height);camera.updateProjectionMatrix();draw();}
  const down=e=>{drag={x:e.clientX,y:e.clientY,yaw,pitch};canvas.setPointerCapture(e.pointerId);};
  const move=e=>{if(!drag)return;yaw=drag.yaw-(e.clientX-drag.x)*.008;pitch=Math.max(.15,Math.min(1.3,drag.pitch+(e.clientY-drag.y)*.006));draw();};
  const up=()=>{drag=null;};
  const wheel=e=>{e.preventDefault();radius=Math.max(4,Math.min(30,radius*Math.exp(e.deltaY*.001)));draw();};
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',up);canvas.addEventListener('wheel',wheel,{passive:false});
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  return {
    render(snapshot,player){
      last=snapshot;
      const present=new Set(snapshot.entities.map(e=>e.identity));
      for(const [id,g] of meshes)if(!present.has(id)){scene.remove(g);dispose(g);meshes.delete(id);}
      for(const e of snapshot.entities){
        let g=meshes.get(e.identity);const signature=JSON.stringify(e.appearance);
        if(g && g.userData.recipe!==signature){scene.remove(g);dispose(g);meshes.delete(e.identity);g=null;}
        if(!g){g=group(e.appearance);g.userData.recipe=signature;meshes.set(e.identity,g);scene.add(g);}
        g.renderOrder=e.drawOrder;g.traverse(o=>{o.renderOrder=e.drawOrder;});
        if(e.position)g.position.set(e.position.x,e.position.y,e.position.z);
        if(e.transit){const goal=e.transit.waypoints?.[0];if(goal)g.rotation.y=Math.atan2(goal.x-g.position.x,goal.z-g.position.z);}
        if(e.identity===player && e.position)target.set(e.position.x,e.position.y+1,e.position.z);
      }
      canvas.dataset.entities=String(meshes.size);draw();
    },
    orbit(delta){yaw+=delta;draw();},zoom(factor){radius=Math.max(4,Math.min(30,radius*factor));draw();},
    get metadata(){return {entities:meshes.size,primitives:renderer.info.render.triangles,width:canvas.width,height:canvas.height,hasSnapshot:last!==null};},
    dispose(){observer.disconnect();canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move);canvas.removeEventListener('pointerup',up);canvas.removeEventListener('pointercancel',up);canvas.removeEventListener('wheel',wheel);dispose(scene);renderer.dispose();}
  };
}
