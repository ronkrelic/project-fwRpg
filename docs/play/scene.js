/** First Light: procedural geometry and light, never a second population. */
import * as THREE from 'three';
import { travelerPose } from './world.js';

export function createScene(canvas, reducedMotion) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const night = new THREE.Color('#080d18'), dawn = new THREE.Color('#352624');
  scene.background = night.clone();
  scene.fog = new THREE.FogExp2(night, 0.023);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 160);
  camera.position.set(0, 5.2, 19); camera.lookAt(0, 2.1, -5);
  const ambient = new THREE.HemisphereLight('#9ba4c8', '#151412', 1.2); scene.add(ambient);
  const sun = new THREE.DirectionalLight('#ffc17b', 1.1); sun.position.set(4, 4, -20); scene.add(sun);
  function mesh(geometry, color, x, y, z) {
    const object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }));
    object.position.set(x, y, z); scene.add(object); return object;
  }
  mesh(new THREE.BoxGeometry(180, 0.5, 180), '#141b20', 0, -0.25, -30);
  for (let i = 0; i < 11; i++) {
    const hill = mesh(new THREE.SphereGeometry(1, 9, 5), i % 2 ? '#192329' : '#1c282b', (i - 5) * 9, -1.3, -20 - (i % 3) * 6);
    hill.scale.set(12, 4 + (i % 3), 8);
  }
  for (let i = 0; i < 18; i++) {
    const x = Math.sin(i * 4.7) * 19, z = -3 - (i * 3.7) % 24;
    const rock = mesh(new THREE.DodecahedronGeometry(0.3 + (i % 3) * 0.15, 0), '#343937', x, 0.04, z);
    rock.scale.y = 0.6; rock.rotation.y = i;
  }
  for (const [x, z, h] of [[-11,-5,4],[-7,-13,5],[9,-6,4.5],[13,-15,6],[17,-24,5],[-19,-21,5.5]]) {
    mesh(new THREE.CylinderGeometry(0.07, 0.16, h, 5), '#38332e', x, h / 2, z);
    mesh(new THREE.ConeGeometry(h * 0.22, h * 0.7, 5), '#1a2b2a', x, h * 0.83, z);
  }
  const stars = new THREE.BufferGeometry(), positions = [];
  for (let i = 1; i < 260; i++) positions.push(Math.sin(i * 12.9898) * 65, 13 + (Math.sin(i * 78.233) + 1) * 25, -30 - (i % 30));
  stars.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const starlight = new THREE.PointsMaterial({ color: '#d0d5df', size: 0.095, transparent: true, opacity: 0.8 });
  scene.add(new THREE.Points(stars, starlight));
  const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(2.4, 20, 12), new THREE.MeshBasicMaterial({ color: '#dba66b' }));
  sunDisc.position.set(6, -1.6, -47); scene.add(sunDisc);
  const ember = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1), new THREE.MeshBasicMaterial({ color: '#ffc17b' }));
  ember.position.set(1.7, 0.25, 3.2); scene.add(ember);
  const fire = new THREE.PointLight('#ffb263', 7, 9, 2); fire.position.copy(ember.position); scene.add(fire);
  for (let i = 0; i < 7; i++) mesh(new THREE.DodecahedronGeometry(0.11, 0), '#4b4841', 1.7 + Math.cos(i) * 0.3, 0, 3.2 + Math.sin(i) * 0.3);
  let world = null, unsubscribe = [], travelers = new Map();
  function remove(identity) { const view = travelers.get(identity); if (view) { scene.remove(view); travelers.delete(identity); view.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); } }
  function clear() { for (const off of unsubscribe) off(); unsubscribe = []; for (const identity of [...travelers.keys()]) remove(identity); }
  function bind(next) {
    clear(); world = next;
    unsubscribe.push(world.host.subscribe('entity.spawned', record => {
      const actual = world.entities.lookup(record.identity);
      if (!actual || actual.kind !== 'traveler' || travelers.has(record.identity)) return;
      const figure = new THREE.Group();
      const material = new THREE.MeshStandardMaterial({ color: '#b09069', flatShading: true });
      const coat = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.55, 5), material); coat.position.y = 0.49; figure.add(coat);
      const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.115, 0), new THREE.MeshStandardMaterial({ color: '#c6ad86' })); head.position.y = 0.87; figure.add(head);
      for (const side of [-1, 1]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.29, 0.08), new THREE.MeshStandardMaterial({ color: '#282a2b' })); leg.position.set(side * 0.075, 0.15, 0); figure.add(leg); }
      travelers.set(actual.identity, figure); figure.userData.identity = actual.identity; scene.add(figure);
    }));
    unsubscribe.push(world.host.subscribe('entity.retired', record => remove(record.identity)));
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function render() {
    if (!world) return;
    const t = reducedMotion() ? 0 : world.clock.now() / 1000;
    const light = (1 - Math.cos(t * Math.PI * 2 / 300)) / 2;
    scene.background.copy(night).lerp(dawn, light); scene.fog.color.copy(scene.background);
    sunDisc.position.y = -1.6 + light * 5; sun.intensity = 0.7 + light * 1.4;
    starlight.opacity = 0.85 - light * 0.6;
    fire.intensity = 7 + Math.sin(t * 1.8) * 0.3;
    for (const [identity, figure] of travelers) {
      const pose = travelerPose(world, identity, reducedMotion());
      if (!pose) { remove(identity); continue; }
      figure.position.set(pose.x, 0, pose.z); figure.rotation.y = pose.yaw;
      figure.children[2].rotation.x = pose.stride; figure.children[3].rotation.x = -pose.stride;
    }
    renderer.render(scene, camera);
  }
  resize();
  return { bind, render, resize, get count() { return travelers.size; },
    dispose() { clear(); scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); renderer.dispose(); }
  };
}
