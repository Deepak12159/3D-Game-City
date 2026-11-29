import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { COLLISION_GROUPS, CITY_CONFIG } from './World.js';

const SHIRT_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#06b6d4'];
const PANTS_COLORS = ['#1e293b', '#334155', '#475569', '#1d4ed8', '#78350f'];
const SKIN_COLORS = ['#fbd3b6', '#f3c19d', '#d99b6c', '#9c6644'];
const HAIR_COLORS = ['#1f2937', '#78350f', '#d97706', '#9ca3af'];

// Shared geometries across all pedestrians for 60 FPS performance
const GEO = {
  torso: new THREE.BoxGeometry(0.46, 0.62, 0.26),
  head: new THREE.BoxGeometry(0.32, 0.32, 0.32),
  hair: new THREE.BoxGeometry(0.34, 0.12, 0.34),
  arm: new THREE.BoxGeometry(0.15, 0.54, 0.15),
  leg: new THREE.BoxGeometry(0.18, 0.62, 0.18),
};

// Local offsets when attached to animated rig
const LIMB_LOCAL_POS = {
  torso: new THREE.Vector3(0, 1.02, 0),
  head: new THREE.Vector3(0, 1.54, 0),
  leftArm: new THREE.Vector3(-0.33, 1.02, 0),
  rightArm: new THREE.Vector3(0.33, 1.02, 0),
  leftLeg: new THREE.Vector3(-0.13, 0.36, 0),
  rightLeg: new THREE.Vector3(0.13, 0.36, 0),
};

let sharedDeepakLabelMat = null;
function getDeepakLabelMaterial() {
  if (sharedDeepakLabelMat) return sharedDeepakLabelMat;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.beginPath();
    ctx.roundRect(14, 12, 228, 56, 28);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#facc15';
    ctx.stroke();

    ctx.font = '900 34px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.fillText('Deepak', 128, 41);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  sharedDeepakLabelMat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  return sharedDeepakLabelMat;
}

class Pedestrian {
  constructor(scene, physicsWorld, worldMaterial, sidewalkNodes, buildingBoxes) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.worldMaterial = worldMaterial;
    this.sidewalkNodes = sidewalkNodes;
    this.buildingBoxes = buildingBoxes || [];

    this.state = 'walk'; // 'walk' | 'flee' | 'ragdoll'
    this.walkSpeed = 2.1 + Math.random() * 1.1;
    this.fleeSpeed = 5.4 + Math.random() * 1.1;
    this.animTime = Math.random() * 10;

    this.currentNode = null;
    this.prevNodeId = -1;
    this.targetPos = new THREE.Vector3();
    this.laneOffset = new THREE.Vector3((Math.random() - 0.5) * 1.5, 0, (Math.random() - 0.5) * 1.5);

    this.ragdollTimer = 0;
    this.ragdollDuration = 5.0;
    this.ragdollBodies = [];
    this.ragdollConstraints = [];

    this._buildVisuals();
    this.respawn(null);
  }

  _buildVisuals() {
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    this.materials = {
      shirt: new THREE.MeshLambertMaterial({ color: pick(SHIRT_COLORS) }),
      pants: new THREE.MeshLambertMaterial({ color: pick(PANTS_COLORS) }),
      skin: new THREE.MeshLambertMaterial({ color: pick(SKIN_COLORS) }),
      hair: new THREE.MeshLambertMaterial({ color: pick(HAIR_COLORS) }),
    };

    this.rig = new THREE.Group();

    this.parts = {
      torso: new THREE.Mesh(GEO.torso, this.materials.shirt),
      head: new THREE.Mesh(GEO.head, this.materials.skin),
      leftArm: new THREE.Mesh(GEO.arm, this.materials.shirt),
      rightArm: new THREE.Mesh(GEO.arm, this.materials.shirt),
      leftLeg: new THREE.Mesh(GEO.leg, this.materials.pants),
      rightLeg: new THREE.Mesh(GEO.leg, this.materials.pants),
    };

    // Hair cap on head
    const hair = new THREE.Mesh(GEO.hair, this.materials.hair);
    hair.position.set(0, 0.14, 0);
    this.parts.head.add(hair);

    Object.values(this.parts).forEach((mesh) => {
      mesh.castShadow = true;
      this.rig.add(mesh);
    });

    // Overhead "Deepak" nametag
    this.nameSprite = new THREE.Sprite(getDeepakLabelMaterial());
    this.nameSprite.position.set(0, 2.15, 0);
    this.nameSprite.scale.set(1.45, 0.45, 1);
    this.rig.add(this.nameSprite);

    this._resetRigLocalTransforms();
    this.scene.add(this.rig);

    // Separate world-space group used during ragdoll mode
    this.ragdollGroup = new THREE.Group();
    this.ragdollGroup.visible = false;
    this.scene.add(this.ragdollGroup);
  }

  _resetRigLocalTransforms() {
    for (const [name, mesh] of Object.entries(this.parts)) {
      if (mesh.parent !== this.rig) {
        this.rig.add(mesh);
      }
      mesh.position.copy(LIMB_LOCAL_POS[name]);
      mesh.rotation.set(0, 0, 0);
      mesh.quaternion.identity();
    }
  }

  _setOpacity(alpha) {
    const isTransparent = alpha < 0.999;
    for (const mat of Object.values(this.materials)) {
      mat.transparent = isTransparent;
      mat.opacity = alpha;
    }
  }

  respawn(carPos) {
    this._cleanupRagdollPhysics();
    this._resetRigLocalTransforms();
    this._setOpacity(1);

    this.ragdollGroup.visible = false;
    this.rig.visible = true;
    this.state = 'walk';
    this.ragdollTimer = 0;

    // Pick a sidewalk node at least 35m away from the car if possible
    let chosen = this.sidewalkNodes[Math.floor(Math.random() * this.sidewalkNodes.length)];
    if (carPos) {
      for (let tries = 0; tries < 15; tries++) {
        const cand = this.sidewalkNodes[Math.floor(Math.random() * this.sidewalkNodes.length)];
        const dx = cand.x - carPos.x;
        const dz = cand.z - carPos.z;
        if (dx * dx + dz * dz > 35 * 35) {
          chosen = cand;
          break;
        }
      }
    }

    this.currentNode = chosen;
    this.prevNodeId = -1;
    this.rig.position.set(
      chosen.x + this.laneOffset.x,
      0.14,
      chosen.z + this.laneOffset.z
    );
    this._pickNextTarget();
  }

  _pickNextTarget() {
    if (!this.currentNode || this.currentNode.neighbors.length === 0) return;
    const neighbors = this.currentNode.neighbors;
    const candidates =
      neighbors.length > 1 ? neighbors.filter((id) => id !== this.prevNodeId) : neighbors;
    const nextId = candidates[Math.floor(Math.random() * candidates.length)];
    this.prevNodeId = this.currentNode.id;
    this.currentNode = this.sidewalkNodes[nextId];
    this.targetPos.set(
      this.currentNode.x + this.laneOffset.x,
      0.14,
      this.currentNode.z + this.laneOffset.z
    );
  }

  getWorldPosition(out = new THREE.Vector3()) {
    if (this.state === 'ragdoll' && this.ragdollBodies.length > 0) {
      const p = this.ragdollBodies[0].position;
      return out.set(p.x, p.y, p.z);
    }
    return out.copy(this.rig.position).add(new THREE.Vector3(0, 1.0, 0));
  }

  triggerHit(carPos, carVelocity) {
    if (this.state === 'ragdoll') return false;

    this.state = 'ragdoll';
    this.ragdollTimer = 0;

    // Capture world transforms of each limb before switching parent
    this.rig.updateMatrixWorld(true);
    const limbTransforms = {};
    for (const [name, mesh] of Object.entries(this.parts)) {
      const wp = new THREE.Vector3();
      const wq = new THREE.Quaternion();
      mesh.getWorldPosition(wp);
      mesh.getWorldQuaternion(wq);
      limbTransforms[name] = { pos: wp, quat: wq };
    }

    this.rig.visible = false;
    this.ragdollGroup.visible = true;
    for (const mesh of Object.values(this.parts)) {
      this.ragdollGroup.add(mesh);
    }

    const ragdollMat = this.worldMaterial;
    const makeBody = (name, shape, mass) => {
      const { pos, quat } = limbTransforms[name];
      const body = new CANNON.Body({
        mass,
        material: ragdollMat,
        linearDamping: 0.08,
        angularDamping: 0.15,
        collisionFilterGroup: COLLISION_GROUPS.RAGDOLL,
        collisionFilterMask:
          COLLISION_GROUPS.WORLD | COLLISION_GROUPS.CAR | COLLISION_GROUPS.RAGDOLL,
      });
      body.addShape(shape);
      body.position.set(pos.x, pos.y, pos.z);
      body.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      this.physicsWorld.addBody(body);
      this.ragdollBodies.push(body);
      return { body, mesh: this.parts[name] };
    };

    const torso = makeBody('torso', new CANNON.Box(new CANNON.Vec3(0.22, 0.3, 0.13)), 32);
    const head = makeBody('head', new CANNON.Sphere(0.17), 7);
    const leftArm = makeBody('leftArm', new CANNON.Box(new CANNON.Vec3(0.075, 0.26, 0.075)), 5);
    const rightArm = makeBody('rightArm', new CANNON.Box(new CANNON.Vec3(0.075, 0.26, 0.075)), 5);
    const leftLeg = makeBody('leftLeg', new CANNON.Box(new CANNON.Vec3(0.09, 0.3, 0.09)), 9);
    const rightLeg = makeBody('rightLeg', new CANNON.Box(new CANNON.Vec3(0.09, 0.3, 0.09)), 9);

    this.ragdollPartMap = [torso, head, leftArm, rightArm, leftLeg, rightLeg];

    const link = (bodyA, pivotA, bodyB, pivotB) => {
      const c = new CANNON.PointToPointConstraint(bodyA, pivotA, bodyB, pivotB, 1e6);
      this.physicsWorld.addConstraint(c);
      this.ragdollConstraints.push(c);
    };

    // Connect head, arms, and legs to torso
    link(torso.body, new CANNON.Vec3(0, 0.34, 0), head.body, new CANNON.Vec3(0, -0.18, 0));
    link(torso.body, new CANNON.Vec3(-0.31, 0.24, 0), leftArm.body, new CANNON.Vec3(0, 0.24, 0));
    link(torso.body, new CANNON.Vec3(0.31, 0.24, 0), rightArm.body, new CANNON.Vec3(0, 0.24, 0));
    link(torso.body, new CANNON.Vec3(-0.13, -0.32, 0), leftLeg.body, new CANNON.Vec3(0, 0.28, 0));
    link(torso.body, new CANNON.Vec3(0.13, -0.32, 0), rightLeg.body, new CANNON.Vec3(0, 0.28, 0));

    // Compute arcade launch velocity based on car speed and impact angle
    const carVel = new THREE.Vector3(carVelocity.x, 0, carVelocity.z);
    const carSpeed = carVel.length();
    const pedPos = limbTransforms.torso.pos;
    const deflect = new THREE.Vector3(pedPos.x - carPos.x, 0, pedPos.z - carPos.z);
    if (deflect.lengthSq() > 0.001) deflect.normalize();

    const dir = carSpeed > 0.5 ? carVel.clone().normalize().lerp(deflect, 0.35).normalize() : deflect;
    const launchHorizontal = carSpeed * 1.2 + 5.0;
    const launchUp = Math.min(18, 4.2 + carSpeed * 0.42);

    for (const { body } of this.ragdollPartMap) {
      const jitter = 0.85 + Math.random() * 0.35;
      body.velocity.set(
        dir.x * launchHorizontal * jitter,
        launchUp * (0.9 + Math.random() * 0.25),
        dir.z * launchHorizontal * jitter
      );
      body.angularVelocity.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
    }

    return true;
  }

  _cleanupRagdollPhysics() {
    for (const c of this.ragdollConstraints) {
      this.physicsWorld.removeConstraint(c);
    }
    this.ragdollConstraints = [];
    for (const b of this.ragdollBodies) {
      this.physicsWorld.removeBody(b);
    }
    this.ragdollBodies = [];
    this.ragdollPartMap = null;
  }

  update(dt, carPos, carSpeed) {
    if (this.state === 'ragdoll') {
      this.ragdollTimer += dt;

      if (this.ragdollPartMap) {
        for (const { body, mesh } of this.ragdollPartMap) {
          mesh.position.set(body.position.x, body.position.y, body.position.z);
          mesh.quaternion.set(
            body.quaternion.x,
            body.quaternion.y,
            body.quaternion.z,
            body.quaternion.w
          );
        }
      }

      if (this.ragdollTimer >= this.ragdollDuration - 0.85) {
        const fadeProgress = Math.max(0, (this.ragdollDuration - this.ragdollTimer) / 0.85);
        this._setOpacity(fadeProgress);
      }

      if (this.ragdollTimer >= this.ragdollDuration) {
        this.respawn(carPos);
      }
      return;
    }

    // AI Walk / Flee update
    const pos = this.rig.position;
    const dxCar = pos.x - carPos.x;
    const dzCar = pos.z - carPos.z;
    const distSq = dxCar * dxCar + dzCar * dzCar;

    const fleeRadius = carSpeed > 4 ? 17 : 9;
    if (distSq < fleeRadius * fleeRadius) {
      this.state = 'flee';
    } else if (this.state === 'flee' && distSq > 23 * 23) {
      this.state = 'walk';
      // Snap target to nearest sidewalk node
      let best = this.sidewalkNodes[0];
      let bestDist = Infinity;
      for (const n of this.sidewalkNodes) {
        const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = n;
        }
      }
      this.currentNode = best;
      this.targetPos.set(best.x + this.laneOffset.x, 0.14, best.z + this.laneOffset.z);
    }

    let moveX = 0;
    let moveZ = 0;
    let speed = this.walkSpeed;

    if (this.state === 'flee') {
      const dist = Math.max(0.01, Math.sqrt(distSq));
      moveX = dxCar / dist;
      moveZ = dzCar / dist;
      speed = this.fleeSpeed;
    } else {
      const tx = this.targetPos.x - pos.x;
      const tz = this.targetPos.z - pos.z;
      const tDist = Math.hypot(tx, tz);
      if (tDist < 0.65) {
        this._pickNextTarget();
      } else {
        moveX = tx / tDist;
        moveZ = tz / tDist;
      }
    }

    const bound = CITY_CONFIG.boundaryHalfSize - 4;
    pos.x = THREE.MathUtils.clamp(pos.x + moveX * speed * dt, -bound, bound);
    pos.z = THREE.MathUtils.clamp(pos.z + moveZ * speed * dt, -bound, bound);

    // Keep walking/fleeing pedestrians outside building footprints
    for (const box of this.buildingBoxes) {
      if (pos.x > box.minX && pos.x < box.maxX && pos.z > box.minZ && pos.z < box.maxZ) {
        const dLeft = pos.x - box.minX;
        const dRight = box.maxX - pos.x;
        const dTop = pos.z - box.minZ;
        const dBottom = box.maxZ - pos.z;
        const m = Math.min(dLeft, dRight, dTop, dBottom);
        if (m === dLeft) pos.x = box.minX;
        else if (m === dRight) pos.x = box.maxX;
        else if (m === dTop) pos.z = box.minZ;
        else pos.z = box.maxZ;
      }
    }

    if (moveX !== 0 || moveZ !== 0) {
      const targetYaw = Math.atan2(moveX, moveZ);
      this.rig.rotation.y = targetYaw;
    }

    // Limb animation
    this.animTime += dt * (this.state === 'flee' ? 14 : 6.5);
    const swing = Math.sin(this.animTime);

    if (this.state === 'flee') {
      // Arms raised in panic!
      this.parts.leftArm.rotation.x = -2.45 + swing * 0.45;
      this.parts.rightArm.rotation.x = -2.45 - swing * 0.45;
      this.parts.leftLeg.rotation.x = swing * 0.85;
      this.parts.rightLeg.rotation.x = -swing * 0.85;
    } else {
      this.parts.leftArm.rotation.x = -swing * 0.48;
      this.parts.rightArm.rotation.x = swing * 0.48;
      this.parts.leftLeg.rotation.x = swing * 0.55;
      this.parts.rightLeg.rotation.x = -swing * 0.55;
    }
  }

  dispose() {
    this._cleanupRagdollPhysics();
    this.scene.remove(this.rig);
    this.scene.remove(this.ragdollGroup);
    Object.values(this.materials).forEach((m) => m.dispose());
  }
}

export class PedestrianManager {
  constructor(scene, physicsWorld, worldMaterial, sidewalkNodes, buildingBoxes, count = 42) {
    this.pedestrians = [];
    for (let i = 0; i < count; i++) {
      this.pedestrians.push(
        new Pedestrian(scene, physicsWorld, worldMaterial, sidewalkNodes, buildingBoxes)
      );
    }
  }

  update(dt, carPos, carVel, carQuat, prevCarPos, onHit) {
    const carSpeed = Math.hypot(carVel.x, carVel.z);

    // Build car inverse transform to test tight OBB around car chassis
    const invQuat = carQuat.clone().invert();
    const localPt = new THREE.Vector3();
    const pedPos = new THREE.Vector3();
    const midCarPos = new THREE.Vector3().lerpVectors(prevCarPos, carPos, 0.5);

    for (const ped of this.pedestrians) {
      ped.update(dt, carPos, carSpeed);

      if (ped.state !== 'ragdoll' && carSpeed >= 2.2) {
        ped.getWorldPosition(pedPos);

        // Check both current car position and swept midpoint to prevent high-speed tunneling
        const hitCurrent = this._isInsideCarBox(pedPos, carPos, invQuat, localPt);
        const hitMid = !hitCurrent && this._isInsideCarBox(pedPos, midCarPos, invQuat, localPt);

        if (hitCurrent || hitMid) {
          if (ped.triggerHit(carPos, carVel)) {
            onHit(pedPos.clone(), carSpeed);
          }
        }
      }
    }
  }

  _isInsideCarBox(pedPos, carCenter, invCarQuat, scratch) {
    scratch.copy(pedPos).sub(carCenter).applyQuaternion(invCarQuat);
    return Math.abs(scratch.x) < 1.3 && Math.abs(scratch.y) < 1.5 && Math.abs(scratch.z) < 2.45;
  }

  resetAll(carPos) {
    for (const ped of this.pedestrians) {
      ped.respawn(carPos);
    }
  }
}
