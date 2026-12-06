import * as THREE from 'three';

export interface CarVisual {
  root: THREE.Group;
  wheels: THREE.Object3D[];
  brakeLights: THREE.MeshStandardMaterial;
  headLights: THREE.MeshStandardMaterial;
  bodyMat: THREE.MeshStandardMaterial;
  sirens?: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial];
}

export interface CarShape {
  halfWidth: number;
  halfHeight: number;
  halfLength: number;
  wheelRadius: number;
  wheelWidth: number;
  cabin: 'hatch' | 'sedan' | 'van' | 'coupe';
}

const glassMat = new THREE.MeshStandardMaterial({ color: 0x1b2732, roughness: 0.08, metalness: 0.6 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.7 });
const tyreMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.95 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.3, metalness: 0.9 });

function rounded(w: number, h: number, d: number) {
  // Bevelled box via a slightly scaled extruded rounded rect would be heavier; a box with
  // chamfered top edges reads well enough at gameplay distance.
  const g = new THREE.BoxGeometry(w, h, d, 1, 1, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setX(i, p.getX(i) * 0.94);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Low-poly procedural car. Origin is the physics body centre; +Z is forward.
 */
export function buildCarModel(shape: CarShape, color: number, police = false, livery?: string): CarVisual {
  const root = new THREE.Group();
  const { halfWidth: hw, halfHeight: hh, halfLength: hl } = shape;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.45 });

  const lowerH = hh * 1.1;
  const lower = new THREE.Mesh(rounded(hw * 2, lowerH, hl * 2), bodyMat);
  lower.position.y = -hh + lowerH / 2 + 0.05;
  root.add(lower);

  // Cabin.
  let cabLen = hl * 1.05, cabZ = -hl * 0.12, cabH = hh * 0.95;
  if (shape.cabin === 'van') { cabLen = hl * 1.7; cabZ = -hl * 0.2; cabH = hh * 1.4; }
  if (shape.cabin === 'coupe') { cabLen = hl * 0.85; cabZ = -hl * 0.1; cabH = hh * 0.75; }
  if (shape.cabin === 'hatch') { cabLen = hl * 1.15; cabZ = -hl * 0.25; }
  const cabin = new THREE.Mesh(rounded(hw * 1.8, cabH, cabLen), bodyMat);
  cabin.position.set(0, lower.position.y + lowerH / 2 + cabH / 2 - 0.02, cabZ);
  root.add(cabin);
  // Windows: slightly inset dark band around the cabin.
  const glass = new THREE.Mesh(new THREE.BoxGeometry(hw * 1.83, cabH * 0.58, cabLen * 0.92), glassMat);
  glass.position.copy(cabin.position).add(new THREE.Vector3(0, cabH * 0.08, 0));
  root.add(glass);

  // Bumpers.
  for (const z of [hl, -hl]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(hw * 2.02, 0.18, 0.16), trimMat);
    b.position.set(0, -hh + 0.25, z);
    root.add(b);
  }

  // Lights.
  const headLights = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff1c8, emissiveIntensity: 0.2 });
  const brakeLights = new THREE.MeshStandardMaterial({ color: 0x5a0a0a, emissive: 0xff2a1a, emissiveIntensity: 0.3 });
  for (const sx of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.06), headLights);
    h.position.set(sx * (hw - 0.28), lower.position.y + lowerH * 0.2, hl + 0.01);
    root.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.06), brakeLights);
    t.position.set(sx * (hw - 0.26), lower.position.y + lowerH * 0.25, -hl - 0.01);
    root.add(t);
  }

  let sirens: CarVisual['sirens'];
  if (police) {
    const red = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x000a55, emissive: 0x1a4dff, emissiveIntensity: 0 });
    const barY = cabin.position.y + cabH / 2 + 0.07;
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.13, 0.22), red);
    r.position.set(0.3, barY, cabZ);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.13, 0.22), blue);
    b.position.set(-0.3, barY, cabZ);
    root.add(r, b);
    sirens = [red, blue];
    // White doors stripe.
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(hw * 2.03, lowerH * 0.45, hl * 1.1), new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.4 }));
    stripe.position.set(0, lower.position.y + 0.02, -0.05);
    root.add(stripe);
  }

  if (livery) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(0,0,0,0)';
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#f2b544';
    g.font = 'bold 34px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(livery, 128, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.4 });
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(hl * 1.2, hl * 0.3), m);
      p.position.set(sx * (hw + 0.012), lower.position.y + 0.04, 0);
      p.rotation.y = sx * Math.PI / 2;
      root.add(p);
    }
  }

  // Wheels: cylinder axis along local Y; physics gives us a transform for that orientation.
  const wheels: THREE.Object3D[] = [];
  const tyreGeo = new THREE.CylinderGeometry(shape.wheelRadius, shape.wheelRadius, shape.wheelWidth, 18);
  const rimGeo = new THREE.CylinderGeometry(shape.wheelRadius * 0.62, shape.wheelRadius * 0.62, shape.wheelWidth + 0.02, 8);
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Group();
    w.add(new THREE.Mesh(tyreGeo, tyreMat));
    w.add(new THREE.Mesh(rimGeo, rimMat));
    root.add(w);
    wheels.push(w);
  }

  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
    }
  });
  return { root, wheels, brakeLights, headLights, bodyMat, sirens };
}
