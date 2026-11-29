import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { COLLISION_GROUPS } from './World.js';

export class Car {
  constructor(scene, physicsWorld, carMaterial, worldMaterial) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;

    // Contact material between chassis and world (low friction so wall scrapes slide smoothly)
    const carWorldContact = new CANNON.ContactMaterial(carMaterial, worldMaterial, {
      friction: 0.08,
      restitution: 0.15,
    });
    this.physicsWorld.addContactMaterial(carWorldContact);

    this.chassisBody = new CANNON.Body({
      mass: 460,
      material: carMaterial,
      angularDamping: 0.35,
      linearDamping: 0.04,
      collisionFilterGroup: COLLISION_GROUPS.CAR,
      collisionFilterMask: COLLISION_GROUPS.WORLD | COLLISION_GROUPS.RAGDOLL,
    });

    // Low center of mass box keeps arcade handling planted
    this.chassisBody.addShape(
      new CANNON.Box(new CANNON.Vec3(1.02, 0.36, 2.2)),
      new CANNON.Vec3(0, 0.28, 0)
    );
    this.chassisBody.position.set(0, 1.1, 8);

    this.vehicle = new CANNON.RaycastVehicle({
      chassisBody: this.chassisBody,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });

    const wheelOptions = {
      radius: 0.4,
      directionLocal: new CANNON.Vec3(0, -1, 0),
      suspensionStiffness: 42,
      suspensionRestLength: 0.38,
      frictionSlip: 3.8,
      dampingRelaxation: 3.6,
      dampingCompression: 4.8,
      maxSuspensionForce: 100000,
      rollInfluence: 0.04,
      axleLocal: new CANNON.Vec3(-1, 0, 0),
      chassisConnectionPointLocal: new CANNON.Vec3(),
      maxSuspensionTravel: 0.28,
      customSlidingRotationalSpeed: -30,
      useCustomSlidingRotationalSpeed: true,
    };

    // Wheel order: 0=FL, 1=FR, 2=RL, 3=RR (Car faces -Z)
    const wheelPositions = [
      new CANNON.Vec3(-0.96, 0.14, -1.38),
      new CANNON.Vec3(0.96, 0.14, -1.38),
      new CANNON.Vec3(-0.96, 0.14, 1.38),
      new CANNON.Vec3(0.96, 0.14, 1.38),
    ];

    for (const pos of wheelPositions) {
      wheelOptions.chassisConnectionPointLocal.copy(pos);
      this.vehicle.addWheel({ ...wheelOptions });
    }

    this.vehicle.addToWorld(this.physicsWorld);

    this.steering = 0;
    this.speedMs = 0;
    this.speedKmh = 0;
    this.forwardSpeedMs = 0;
    this.lateralSpeedMs = 0;
    this.isDrifting = false;
    this.isBoosting = false;
    this.driftIntensity = 0;

    this._buildVisuals();
  }

  _buildVisuals() {
    this.mesh = new THREE.Group();

    const bodyMat = new THREE.MeshLambertMaterial({ color: '#ff3b30' }); // vivid arcade red
    const trimMat = new THREE.MeshLambertMaterial({ color: '#1e293b' });
    const glassMat = new THREE.MeshLambertMaterial({ color: '#38bdf8' });
    const stripeMat = new THREE.MeshLambertMaterial({ color: '#facc15' });

    // Lower chassis
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.56, 4.35), bodyMat);
    lowerBody.position.set(0, 0.32, 0);
    lowerBody.castShadow = true;
    lowerBody.receiveShadow = true;
    this.mesh.add(lowerBody);

    // Racing stripe along hood & roof
    const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.03, 4.36), stripeMat);
    hoodStripe.position.set(0, 0.61, 0);
    this.mesh.add(hoodStripe);

    // Cabin
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.48, 2.05), bodyMat);
    cabin.position.set(0, 0.82, 0.15);
    cabin.castShadow = true;
    this.mesh.add(cabin);

    const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.03, 2.06), stripeMat);
    roofStripe.position.set(0, 1.07, 0.15);
    this.mesh.add(roofStripe);

    // Windshield & side/rear glass
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.38, 2.1), glassMat);
    windshield.position.set(0, 0.8, 0.15);
    this.mesh.add(windshield);

    // Front bumper / grille
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.24, 0.22), trimMat);
    frontBumper.position.set(0, 0.18, -2.14);
    this.mesh.add(frontBumper);

    // Rear spoiler
    const spoilerWing = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.08, 0.38), trimMat);
    spoilerWing.position.set(0, 0.86, 1.98);
    spoilerWing.castShadow = true;
    this.mesh.add(spoilerWing);

    for (const sx of [-0.68, 0.68]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.16), trimMat);
      strut.position.set(sx, 0.72, 1.98);
      this.mesh.add(strut);
    }

    // Headlights + night beam cones
    this.headlightMat = new THREE.MeshStandardMaterial({
      color: '#fef9c3',
      emissive: '#fef08a',
      emissiveIntensity: 1.0,
    });
    const beamGeo = new THREE.ConeGeometry(1.25, 8.0, 10, 1, true);
    beamGeo.translate(0, -4.0, 0);
    beamGeo.rotateX(Math.PI / 2);
    this.headlightBeamMat = new THREE.MeshBasicMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    for (const hx of [-0.68, 0.68]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.18, 0.1), this.headlightMat);
      hl.position.set(hx, 0.38, -2.16);
      this.mesh.add(hl);

      const beam = new THREE.Mesh(beamGeo, this.headlightBeamMat);
      beam.position.set(hx, 0.38, -2.2);
      this.mesh.add(beam);
    }

    // Taillights
    this.taillightMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#dc2626',
      emissiveIntensity: 0.6,
    });
    for (const tx of [-0.68, 0.68]) {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.1), this.taillightMat);
      tl.position.set(tx, 0.4, 2.16);
      this.mesh.add(tl);
    }

    // Twin boost exhaust flames
    const flameGeo = new THREE.ConeGeometry(0.16, 0.85, 6);
    flameGeo.rotateX(Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({ color: '#ff9f1c' });
    this.boostFlames = [];
    for (const fx of [-0.45, 0.45]) {
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.set(fx, 0.22, 2.55);
      flame.visible = false;
      this.mesh.add(flame);
      this.boostFlames.push(flame);
    }

    this.scene.add(this.mesh);

    // 4 wheel meshes
    const tireGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.32, 12);
    tireGeo.rotateZ(Math.PI / 2);
    const tireMat = new THREE.MeshLambertMaterial({ color: '#111827' });

    const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.34, 8);
    rimGeo.rotateZ(Math.PI / 2);
    const rimMat = new THREE.MeshLambertMaterial({ color: '#cbd5e1' });

    this.wheelMeshes = [];
    for (let i = 0; i < 4; i++) {
      const wg = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, rimMat);
      wg.add(tire);
      wg.add(rim);
      this.scene.add(wg);
      this.wheelMeshes.push(wg);
    }
  }

  reset(x = 0, y = 1.1, z = 8) {
    this.chassisBody.position.set(x, y, z);
    this.chassisBody.quaternion.set(0, 0, 0, 1);
    this.chassisBody.velocity.set(0, 0, 0);
    this.chassisBody.angularVelocity.set(0, 0, 0);
    this.steering = 0;
    for (let i = 0; i < 4; i++) {
      this.vehicle.applyEngineForce(0, i);
      this.vehicle.setBrake(0, i);
      this.vehicle.setSteeringValue(0, i);
    }
  }

  resetUpright() {
    const pos = this.chassisBody.position;
    // Extract current yaw from forward vector
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.mesh.quaternion);
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    this.chassisBody.position.set(pos.x, Math.max(1.2, pos.y + 0.5), pos.z);
    this.chassisBody.quaternion.setFromEuler(0, yaw, 0);
    this.chassisBody.angularVelocity.set(0, 0, 0);
  }

  updateControls(input, dt) {
    const accelInput = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
    const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const handbrake = input.handbrake;
    const boost = input.boost;

    // Speed calculations in car frame
    const quat = new THREE.Quaternion(
      this.chassisBody.quaternion.x,
      this.chassisBody.quaternion.y,
      this.chassisBody.quaternion.z,
      this.chassisBody.quaternion.w
    );
    const forwardVec = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
    const vel = new THREE.Vector3(
      this.chassisBody.velocity.x,
      this.chassisBody.velocity.y,
      this.chassisBody.velocity.z
    );

    this.forwardSpeedMs = vel.dot(forwardVec);
    this.lateralSpeedMs = vel.dot(rightVec);
    this.speedMs = Math.hypot(vel.x, vel.z);
    this.speedKmh = this.speedMs * 3.6;

    // Speed-sensitive steering for smooth arcade control
    const maxSteer = THREE.MathUtils.lerp(0.56, 0.3, Math.min(1, this.speedMs / 38));
    const targetSteer = steerInput * maxSteer;
    this.steering = THREE.MathUtils.lerp(this.steering, targetSteer, Math.min(1, dt * 11));

    this.vehicle.setSteeringValue(this.steering, 0);
    this.vehicle.setSteeringValue(this.steering, 1);

    // Top speed limiting
    this.isBoosting = boost && (input.forward || this.forwardSpeedMs > 3);
    const topSpeedMs = this.isBoosting ? 54 : 38; // ~194 km/h boost, ~136 km/h normal
    const enginePower = this.isBoosting ? 3600 : 2450;
    const reversePower = 1500;

    let force = 0;
    let frontBrake = 0;
    let rearBrake = 0;

    if (input.forward) {
      if (this.forwardSpeedMs < -2) {
        frontBrake = 48;
        rearBrake = 48;
      } else if (this.forwardSpeedMs < topSpeedMs) {
        force = enginePower;
      }
    } else if (input.backward) {
      if (this.forwardSpeedMs > 2) {
        frontBrake = 54;
        rearBrake = 54;
      } else if (this.forwardSpeedMs > -18) {
        force = -reversePower;
      }
    } else {
      // Gentle rolling drag when coasting
      frontBrake = 1.6;
      rearBrake = 1.6;
    }

    if (this.isBoosting && this.forwardSpeedMs < topSpeedMs && !input.backward) {
      force = Math.max(force, 3600);
      // Extra arcade thrust along forward vector for punchy boost feel
      const thrust = 24 * this.chassisBody.mass;
      this.chassisBody.applyForce(
        new CANNON.Vec3(forwardVec.x * thrust, 0, forwardVec.z * thrust),
        this.chassisBody.position
      );
    }

    // Handbrake / Drift tuning
    if (handbrake) {
      rearBrake = 32;
      this.vehicle.wheelInfos[2].frictionSlip = 1.05;
      this.vehicle.wheelInfos[3].frictionSlip = 1.05;
      this.vehicle.wheelInfos[0].frictionSlip = 4.6;
      this.vehicle.wheelInfos[1].frictionSlip = 4.6;
      // Add subtle yaw assist when drifting + steering
      if (Math.abs(steerInput) > 0 && this.speedMs > 6) {
        this.chassisBody.angularVelocity.y += steerInput * 2.1 * dt;
      }
    } else {
      this.vehicle.wheelInfos[0].frictionSlip = 4.6;
      this.vehicle.wheelInfos[1].frictionSlip = 4.6;
      this.vehicle.wheelInfos[2].frictionSlip = 4.4;
      this.vehicle.wheelInfos[3].frictionSlip = 4.4;
    }

    // All-wheel drive feel for crisp arcade acceleration
    this.vehicle.applyEngineForce(force * 0.45, 0);
    this.vehicle.applyEngineForce(force * 0.45, 1);
    this.vehicle.applyEngineForce(force * 0.85, 2);
    this.vehicle.applyEngineForce(force * 0.85, 3);

    this.vehicle.setBrake(frontBrake, 0);
    this.vehicle.setBrake(frontBrake, 1);
    this.vehicle.setBrake(rearBrake, 2);
    this.vehicle.setBrake(rearBrake, 3);

    // Keep car stable and prevent upside-down flips
    const upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    if (upVec.y < 0.35) {
      this.resetUpright();
    } else {
      // Subtle anti-roll damping on pitch & roll
      this.chassisBody.angularVelocity.x *= 0.94;
      this.chassisBody.angularVelocity.z *= 0.94;
    }

    // Drift detection for tire smoke & screech sound
    const lateralRatio = Math.abs(this.lateralSpeedMs);
    this.isDrifting =
      this.vehicle.numWheelsOnGround >= 2 &&
      this.speedMs > 7 &&
      (lateralRatio > 3.6 || (handbrake && this.speedMs > 9));
    this.driftIntensity = this.isDrifting
      ? THREE.MathUtils.clamp((lateralRatio - 2.5) / 10 + (handbrake ? 0.35 : 0), 0.15, 1)
      : 0;

    // Taillight brightness on brake/handbrake
    const braking = (input.backward && this.forwardSpeedMs > 1) || handbrake;
    this.taillightMat.emissiveIntensity = braking ? 2.4 : 0.6;

    // Boost flame visual
    for (const flame of this.boostFlames) {
      flame.visible = this.isBoosting;
      if (this.isBoosting) {
        const s = 0.8 + Math.random() * 0.55;
        flame.scale.set(1, 1, s);
      }
    }

    void accelInput;
  }

  syncVisuals() {
    this.mesh.position.set(
      this.chassisBody.position.x,
      this.chassisBody.position.y,
      this.chassisBody.position.z
    );
    this.mesh.quaternion.set(
      this.chassisBody.quaternion.x,
      this.chassisBody.quaternion.y,
      this.chassisBody.quaternion.z,
      this.chassisBody.quaternion.w
    );

    for (let i = 0; i < this.vehicle.wheelInfos.length; i++) {
      this.vehicle.updateWheelTransform(i);
      const t = this.vehicle.wheelInfos[i].worldTransform;
      const wm = this.wheelMeshes[i];
      wm.position.set(t.position.x, t.position.y, t.position.z);
      wm.quaternion.set(t.quaternion.x, t.quaternion.y, t.quaternion.z, t.quaternion.w);
    }
  }

  setNightIntensity(nightFactor) {
    if (this.headlightBeamMat) {
      this.headlightBeamMat.opacity = nightFactor * 0.16;
    }
    if (this.headlightMat) {
      this.headlightMat.emissiveIntensity = 0.8 + nightFactor * 1.9;
    }
  }

  getRearWheelWorldPositions() {
    const out = [];
    for (const idx of [2, 3]) {
      const wm = this.wheelMeshes[idx];
      out.push(new THREE.Vector3(wm.position.x, Math.max(0.15, wm.position.y - 0.28), wm.position.z));
    }
    return out;
  }
}
