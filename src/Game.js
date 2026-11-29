import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { World } from './World.js';
import { Car } from './Car.js';
import { PedestrianManager } from './Pedestrian.js';
import { UI } from './UI.js';

const ROUND_DURATION = 120; // 2 minutes
const COMBO_WINDOW = 5.0; // 5 seconds between hits to keep combo alive

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.initialized = false;
    this.engineOsc = null;
    this.engineSub = null;
    this.engineGain = null;
    this.screechGain = null;
  }

  init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.45;
    this.masterGain.connect(this.ctx.destination);

    // Engine synthesizer (sawtooth + sub triangle through lowpass)
    const engineFilter = this.ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 320;
    this.engineFilter = engineFilter;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;

    this.engineSub = this.ctx.createOscillator();
    this.engineSub.type = 'triangle';
    this.engineSub.frequency.value = 27.5;

    this.engineOsc.connect(engineFilter);
    this.engineSub.connect(engineFilter);
    engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.engineOsc.start();
    this.engineSub.start();

    // Tire screech noise generator
    const bufferSize = this.ctx.sampleRate * 1.5;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    const screechFilter = this.ctx.createBiquadFilter();
    screechFilter.type = 'bandpass';
    screechFilter.frequency.value = 1450;
    screechFilter.Q.value = 4.5;

    this.screechGain = this.ctx.createGain();
    this.screechGain.gain.value = 0;

    noiseSrc.connect(screechFilter);
    screechFilter.connect(this.screechGain);
    this.screechGain.connect(this.masterGain);
    noiseSrc.start();

    this.noiseBuffer = noiseBuffer;
    this.initialized = true;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.45, this.ctx.currentTime, 0.04);
    }
  }

  updateContinuous(active, speedKmh, boosting, driftIntensity) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.screechGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const speedFactor = Math.min(1, speedKmh / 160);
    const baseFreq = 48 + speedFactor * 145 + (boosting ? 35 : 0);
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.05);
    this.engineSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(240 + speedFactor * 850 + (boosting ? 300 : 0), now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.08 + speedFactor * 0.11, now, 0.06);

    const screechVol = driftIntensity > 0 ? Math.min(0.24, driftIntensity * 0.22) : 0;
    this.screechGain.gain.setTargetAtTime(screechVol, now, 0.04);
  }

  playImpact(speedMs, combo) {
    if (!this.initialized || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    // Punchy cartoon thwack / boing
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const startFreq = 210 + Math.min(260, speedMs * 8) + Math.min(180, combo * 25);
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.19);

    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.23);

    // Pop noise burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.26, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.11);

    // Combo chime on streak >= 2
    if (combo >= 2) {
      const chime = this.ctx.createOscillator();
      const cGain = this.ctx.createGain();
      chime.type = 'sine';
      const noteFreq = 520 * Math.pow(1.08, Math.min(10, combo - 2));
      chime.frequency.setValueAtTime(noteFreq, now + 0.03);
      chime.frequency.exponentialRampToValueAtTime(noteFreq * 1.25, now + 0.18);
      cGain.gain.setValueAtTime(0.18, now + 0.03);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      chime.connect(cGain);
      cGain.connect(this.masterGain);
      chime.start(now + 0.03);
      chime.stop(now + 0.25);
    }
  }
}

class ParticleSystem {
  constructor(scene, maxCount = 220) {
    this.maxCount = maxCount;
    this.particles = [];
    for (let i = 0; i < maxCount; i++) {
      this.particles.push({
        active: false,
        life: 0,
        maxLife: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 1,
        grow: 1,
        color: new THREE.Color('#ffffff'),
      });
    }

    const geo = new THREE.DodecahedronGeometry(0.35, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
    });
    this.instanced = new THREE.InstancedMesh(geo, mat, maxCount);
    this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instanced.frustumCulled = false;

    const dummy = new THREE.Object3D();
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < maxCount; i++) {
      this.instanced.setMatrixAt(i, dummy.matrix);
      this.instanced.setColorAt(i, white);
    }
    scene.add(this.instanced);
    this.cursor = 0;
    this.dummy = dummy;
  }

  emit(pos, vel, colorHex, scale = 0.6, maxLife = 0.65, grow = 2.2) {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.maxCount;

    p.active = true;
    p.life = 0;
    p.maxLife = maxLife;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.scale = scale;
    p.grow = grow;
    p.color.set(colorHex);
  }

  emitTireSmoke(pos, intensity = 1) {
    const vel = new THREE.Vector3(
      (Math.random() - 0.5) * 1.8,
      0.8 + Math.random() * 1.2,
      (Math.random() - 0.5) * 1.8
    );
    this.emit(pos, vel, '#e2e8f0', 0.45 + intensity * 0.35, 0.55, 2.4);
  }

  emitImpactBurst(pos) {
    for (let i = 0; i < 16; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 7.5;
      const vel = new THREE.Vector3(
        Math.cos(angle) * spd,
        2.5 + Math.random() * 6.5,
        Math.sin(angle) * spd
      );
      const isSpark = i % 3 === 0;
      this.emit(
        pos,
        vel,
        isSpark ? '#fde047' : '#d6d3d1',
        isSpark ? 0.45 : 0.75,
        isSpark ? 0.42 : 0.65,
        isSpark ? 0.2 : 1.8
      );
    }
  }

  update(dt) {
    let anyChanged = false;
    for (let i = 0; i < this.maxCount; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.instanced.setMatrixAt(i, this.dummy.matrix);
        anyChanged = true;
        continue;
      }

      const t = p.life / p.maxLife;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(1 - dt * 2.2);

      const s = p.scale * (1 + t * p.grow) * (1 - t * 0.85);
      this.dummy.position.copy(p.pos);
      this.dummy.scale.set(s, s, s);
      this.dummy.rotation.set(p.life * 2, p.life * 1.5, 0);
      this.dummy.updateMatrix();

      this.instanced.setMatrixAt(i, this.dummy.matrix);
      this.instanced.setColorAt(i, p.color);
      anyChanged = true;
    }

    if (anyChanged) {
      this.instanced.instanceMatrix.needsUpdate = true;
      if (this.instanced.instanceColor) this.instanced.instanceColor.needsUpdate = true;
    }
  }
}

class SkidMarkSystem {
  constructor(scene, maxMarks = 180) {
    this.maxMarks = maxMarks;
    this.cursor = 0;
    const geo = new THREE.PlaneGeometry(0.36, 0.9);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#0b0f17',
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.instanced = new THREE.InstancedMesh(geo, mat, maxMarks);
    this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instanced.frustumCulled = false;

    this.dummy = new THREE.Object3D();
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < maxMarks; i++) {
      this.instanced.setMatrixAt(i, this.dummy.matrix);
    }
    scene.add(this.instanced);
  }

  stamp(pos, yaw) {
    this.dummy.position.set(pos.x, 0.035, pos.z);
    this.dummy.rotation.set(0, yaw, 0);
    this.dummy.scale.set(1, 1, 1);
    this.dummy.updateMatrix();
    this.instanced.setMatrixAt(this.cursor, this.dummy.matrix);
    this.cursor = (this.cursor + 1) % this.maxMarks;
    this.instanced.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxMarks; i++) {
      this.instanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    this.cursor = 0;
  }
}

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'menu'; // 'menu' | 'playing' | 'gameover'

    this.score = 0;
    this.hits = 0;
    this.combo = 0;
    this.bestCombo = 1;
    this.comboTimer = 0;
    this.timeLeft = ROUND_DURATION;
    this.topSpeedKmh = 0;
    this.cameraMode = 'chase'; // 'chase' | 'hood'

    this.slowMoTimer = 0;
    this.shakeIntensity = 0;
    this.menuOrbitAngle = 0;
    this.smokeCooldown = 0;

    this.input = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      handbrake: false,
      boost: false,
    };

    this._initRendererAndScene();
    this._initPhysics();

    this.world = new World(this.scene, this.physicsWorld, this.worldMaterial);
    this.car = new Car(this.scene, this.physicsWorld, this.carMaterial, this.worldMaterial);
    this.pedestrians = new PedestrianManager(
      this.scene,
      this.physicsWorld,
      this.worldMaterial,
      this.world.sidewalkNodes,
      this.world.buildingBoxes,
      42
    );
    this.particles = new ParticleSystem(this.scene);
    this.skidMarks = new SkidMarkSystem(this.scene);
    this.sound = new SoundEngine();

    this.ui = new UI({
      onStart: () => this.startRound(),
      onRestart: () => this.startRound(),
      onToggleMute: () => this.toggleMute(),
    });

    // Mobile performance: reduce particle count and pedestrians on small/low-dpi screens
    this._isMobile = navigator.maxTouchPoints > 0;

    this.camPos = new THREE.Vector3(0, 6, 18);
    this.camLook = new THREE.Vector3(0, 1, 0);
    this.prevCarPos = new THREE.Vector3(0, 1.1, 8);

    this._bindEvents();
    this.ui.showMainMenu();
    this.world.updateDayNight(0.08);

    this.lastTime = performance.now();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _initRendererAndScene() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      64,
      window.innerWidth / window.innerHeight,
      0.15,
      450
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    const isMobile = navigator.maxTouchPoints > 0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
  }

  _initPhysics() {
    this.physicsWorld = new CANNON.World();
    this.physicsWorld.gravity.set(0, -22, 0); // Snappy arcade gravity
    this.physicsWorld.broadphase = new CANNON.SAPBroadphase(this.physicsWorld);
    this.physicsWorld.defaultContactMaterial.friction = 0.25;
    this.physicsWorld.defaultContactMaterial.restitution = 0.2;

    this.worldMaterial = new CANNON.Material('world');
    this.carMaterial = new CANNON.Material('car');
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    const setKey = (code, pressed) => {
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          this.input.forward = pressed;
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.input.backward = pressed;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.input.left = pressed;
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.input.right = pressed;
          break;
        case 'Space':
          this.input.handbrake = pressed;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.input.boost = pressed;
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      setKey(e.code, true);

      if (!e.repeat && this.state === 'playing') {
        if (e.code === 'KeyC') {
          this.cameraMode = this.cameraMode === 'chase' ? 'hood' : 'chase';
        } else if (e.code === 'KeyR') {
          this.car.resetUpright();
        } else if (e.code === 'KeyM') {
          this.toggleMute();
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      setKey(e.code, false);
    });

    window.addEventListener('blur', () => {
      Object.keys(this.input).forEach((k) => {
        this.input[k] = false;
      });
    });

    this._bindTouchControls();
  }

  _bindTouchControls() {
    // Detect touch device
    const isTouchDevice = () =>
      navigator.maxTouchPoints > 0 || window.matchMedia('(hover: none) and (pointer: coarse)').matches;

    const touchControlsEl = document.getElementById('touch-controls');
    const joystickBase = document.getElementById('joystick-base');
    const joystickKnob = document.getElementById('joystick-knob');
    const btnBoost = document.getElementById('btn-boost-touch');
    const btnBrake = document.getElementById('btn-brake-touch');
    const btnCam = document.getElementById('btn-cam-touch');
    const btnReset = document.getElementById('btn-reset-touch');

    const showTouchControls = () => {
      touchControlsEl.classList.remove('hidden');
    };
    const hideTouchControls = () => {
      touchControlsEl.classList.add('hidden');
    };

    if (isTouchDevice()) showTouchControls();

    // Also show touch controls if first touch happens
    window.addEventListener('touchstart', () => {
      showTouchControls();
    }, { once: true, passive: true });

    // Show/hide on game state changes (hide on menu, show in-game)
    this._onGameStateChange = (state) => {
      if (state === 'playing' && isTouchDevice()) {
        showTouchControls();
      } else if (state !== 'playing') {
        hideTouchControls();
      }
    };

    // ---- Joystick ----
    const DEAD_ZONE = 8;
    const MAX_RADIUS = 52;
    let joystickTouchId = null;
    let joystickOriginX = 0;
    let joystickOriginY = 0;

    const updateJoystick = (dx, dy) => {
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, MAX_RADIUS);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clamped;
      const ky = Math.sin(angle) * clamped;

      // Update knob visual
      joystickKnob.style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;

      // Map to input: Y axis → forward/backward, X axis → left/right
      const nx = dist > DEAD_ZONE ? Math.cos(angle) : 0; // -1..1
      const ny = dist > DEAD_ZONE ? Math.sin(angle) : 0; // -1..1

      // ny < -0.25 → forward, ny > 0.25 → backward
      this.input.forward = ny < -0.25;
      this.input.backward = ny > 0.25;

      // nx < -0.25 → left, nx > 0.25 → right
      this.input.left = nx < -0.25;
      this.input.right = nx > 0.25;
    };

    const resetJoystick = () => {
      joystickKnob.style.transform = 'translate(-50%, -50%)';
      this.input.forward = false;
      this.input.backward = false;
      this.input.left = false;
      this.input.right = false;
      joystickTouchId = null;
    };

    joystickBase.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (joystickTouchId !== null) return;
      const t = e.changedTouches[0];
      joystickTouchId = t.identifier;
      const rect = joystickBase.getBoundingClientRect();
      joystickOriginX = rect.left + rect.width / 2;
      joystickOriginY = rect.top + rect.height / 2;
      updateJoystick(t.clientX - joystickOriginX, t.clientY - joystickOriginY);
    }, { passive: false });

    joystickBase.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === joystickTouchId) {
          updateJoystick(t.clientX - joystickOriginX, t.clientY - joystickOriginY);
        }
      }
    }, { passive: false });

    joystickBase.addEventListener('touchend', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === joystickTouchId) {
          resetJoystick();
        }
      }
    });

    joystickBase.addEventListener('touchcancel', resetJoystick);

    // ---- Action Buttons ----
    const holdBtn = (el, inputKey) => {
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.input[inputKey] = true;
        el.classList.add('pressed');
        this.sound.init(); // unlock AudioContext on first touch
      }, { passive: false });
      el.addEventListener('touchend', (e) => {
        e.preventDefault();
        this.input[inputKey] = false;
        el.classList.remove('pressed');
      }, { passive: false });
      el.addEventListener('touchcancel', () => {
        this.input[inputKey] = false;
        el.classList.remove('pressed');
      });
    };

    holdBtn(btnBoost, 'boost');
    holdBtn(btnBrake, 'handbrake');

    // Tap-only buttons
    btnCam.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.state === 'playing') {
        this.cameraMode = this.cameraMode === 'chase' ? 'hood' : 'chase';
      }
      btnCam.classList.add('pressed');
    }, { passive: false });
    btnCam.addEventListener('touchend', () => btnCam.classList.remove('pressed'));

    btnReset.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.state === 'playing') this.car.resetUpright();
      btnReset.classList.add('pressed');
    }, { passive: false });
    btnReset.addEventListener('touchend', () => btnReset.classList.remove('pressed'));

    // Also unlock AudioContext on first touch anywhere
    document.addEventListener('touchstart', () => {
      this.sound.init();
    }, { once: true, passive: true });

    // Prevent default scroll/zoom on the canvas
    this.canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    this.canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  }

  toggleMute() {
    this.sound.setMuted(!this.sound.muted);
    this.ui.setMuted(this.sound.muted);
  }

  startRound() {
    this.sound.init();
    this.score = 0;
    this.hits = 0;
    this.combo = 0;
    this.bestCombo = 1;
    this.comboTimer = 0;
    this.timeLeft = ROUND_DURATION;
    this.topSpeedKmh = 0;
    this.slowMoTimer = 0;
    this.shakeIntensity = 0;
    this.cameraMode = 'chase';

    this.car.reset(0, 1.1, 8);
    this.car.syncVisuals();
    this.prevCarPos.copy(this.car.mesh.position);
    this.pedestrians.resetAll(this.car.mesh.position);

    this.camPos.set(0, 5.2, 17);
    this.camLook.copy(this.car.mesh.position);

    this.ui.clearPopups();
    this.skidMarks.clear();
    this.ui.showHUD();
    this.state = 'playing';
    this._onGameStateChange?.('playing');
  }

  _endRound() {
    this.state = 'gameover';
    document.body.classList.remove('is-boosting');
    this._onGameStateChange?.('gameover');
    this.sound.updateContinuous(false, 0, false, 0);
    this.ui.showGameOver({
      score: this.score,
      hits: this.hits,
      bestCombo: this.bestCombo,
      topSpeedKmh: this.topSpeedKmh,
    });
  }

  _handlePedestrianHit(hitWorldPos, carSpeedMs) {
    this.hits += 1;

    if (this.comboTimer > 0) {
      this.combo += 1;
    } else {
      this.combo = 1;
    }
    this.comboTimer = COMBO_WINDOW;
    if (this.combo > this.bestCombo) {
      this.bestCombo = this.combo;
    }

    const speedKmh = carSpeedMs * 3.6;
    const basePoints = Math.max(50, Math.round(speedKmh * 6));
    const points = basePoints * this.combo;
    this.score += points;

    const highSpeed = speedKmh >= 62;

    // Camera shake
    this.shakeIntensity = Math.min(1.4, 0.35 + speedKmh / 110);

    // Slow-motion for 0.5s on high-speed hits
    if (highSpeed) {
      this.slowMoTimer = 0.5;
    }

    // Audio & Particles
    this.sound.playImpact(carSpeedMs, this.combo);
    this.particles.emitImpactBurst(hitWorldPos);
    this.ui.showStreakBanner(this.combo);

    // Project 3D hit point to screen coordinates for WHACK! popup
    const projected = hitWorldPos.clone().add(new THREE.Vector3(0, 1.5, 0)).project(this.camera);
    if (projected.z < 1) {
      const sx = (projected.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-projected.y * 0.5 + 0.5) * window.innerHeight;
      this.ui.spawnWhackPopup(sx, sy, points, this.combo, highSpeed);
    }
  }

  _updateCamera(realDt) {
    if (this.state === 'menu') {
      this.menuOrbitAngle += realDt * 0.22;
      const radius = 15;
      const target = this.car.mesh.position;
      this.camera.position.set(
        target.x + Math.sin(this.menuOrbitAngle) * radius,
        6.5,
        target.z + Math.cos(this.menuOrbitAngle) * radius
      );
      this.camera.lookAt(target.x, target.y + 1.2, target.z);
      return;
    }

    const carPos = this.car.mesh.position;
    const carQuat = this.car.mesh.quaternion;

    if (this.cameraMode === 'hood') {
      const hoodOffset = new THREE.Vector3(0, 1.04, -0.95).applyQuaternion(carQuat);
      const lookTargetOffset = new THREE.Vector3(0, 0.9, -24).applyQuaternion(carQuat);
      this.camera.position.copy(carPos).add(hoodOffset);
      this.camLook.copy(carPos).add(lookTargetOffset);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.car.isBoosting ? 80 : 72, realDt * 8);
    } else {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(carQuat);
      forward.y = 0;
      if (forward.lengthSq() > 0.001) forward.normalize();

      const desiredPos = carPos
        .clone()
        .addScaledVector(forward, -8.5)
        .add(new THREE.Vector3(0, 4.1, 0));

      const desiredLook = carPos
        .clone()
        .addScaledVector(forward, 6.5)
        .add(new THREE.Vector3(0, 1.1, 0));

      const posLerp = 1 - Math.exp(-8.5 * realDt);
      const lookLerp = 1 - Math.exp(-12 * realDt);
      this.camPos.lerp(desiredPos, posLerp);
      this.camLook.lerp(desiredLook, lookLerp);

      this.camera.position.copy(this.camPos);

      const speedFov = 62 + Math.min(18, (this.car.speedKmh / 160) * 14) + (this.car.isBoosting ? 7 : 0);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, speedFov, realDt * 6);
    }

    // Apply camera shake
    if (this.shakeIntensity > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity * 0.7;
      this.camera.position.z += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - realDt * 2.6);
    }

    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.camLook);
  }

  _loop(now) {
    requestAnimationFrame(this._loop);

    const realDt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // Slow-motion timing
    let timeScale = 1.0;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - realDt);
      timeScale = 0.28;
    }
    const simDt = realDt * timeScale;

    if (this.state === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - realDt);
      if (this.timeLeft <= 0) {
        this._endRound();
      }

      if (this.comboTimer > 0) {
        this.comboTimer = Math.max(0, this.comboTimer - realDt);
        if (this.comboTimer === 0) {
          this.combo = 0;
        }
      }

      this.car.updateControls(this.input, simDt);
    } else {
      // Idle coasting when in menu or game over
      this.car.updateControls(
        {
          forward: false,
          backward: false,
          left: false,
          right: false,
          handbrake: true,
          boost: false,
        },
        simDt
      );
    }

    this.physicsWorld.step(1 / 60, simDt, 4);
    this.car.syncVisuals();

    const carPos = this.car.mesh.position;
    const carVel = this.car.chassisBody.velocity;
    const carQuat = this.car.mesh.quaternion;

    this.pedestrians.update(
      simDt,
      carPos,
      carVel,
      carQuat,
      this.prevCarPos,
      (hitPos, speedMs) => {
        if (this.state === 'playing') {
          this._handlePedestrianHit(hitPos, speedMs);
        }
      }
    );
    this.prevCarPos.copy(carPos);

    // Tire smoke & skid marks on drift or boost launch
    this.smokeCooldown -= realDt;
    if (
      this.state === 'playing' &&
      this.smokeCooldown <= 0 &&
      (this.car.isDrifting || (this.car.isBoosting && this.car.speedKmh < 75))
    ) {
      this.smokeCooldown = 0.04;
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(carQuat);
      const carYaw = Math.atan2(-fwd.x, -fwd.z);
      for (const wp of this.car.getRearWheelWorldPositions()) {
        this.particles.emitTireSmoke(wp, this.car.driftIntensity || 0.6);
        if (this.car.isDrifting && wp.y < 0.6) {
          this.skidMarks.stamp(wp, carYaw);
        }
      }
    }
    this.particles.update(simDt);

    // Day/Night cycle progresses across the 2-minute round (Day -> Sunset -> Night -> Dawn)
    const elapsedRatio = (ROUND_DURATION - this.timeLeft) / ROUND_DURATION;
    const cycleProgress = this.state === 'playing' ? 0.08 + elapsedRatio * 0.58 : 0.08;
    const tod = this.world.updateDayNight(cycleProgress);
    this.car.setNightIntensity(tod.nightFactor);

    if (this.state === 'playing') {
      if (this.car.speedKmh > this.topSpeedKmh) {
        this.topSpeedKmh = this.car.speedKmh;
      }

      this.sound.updateContinuous(
        true,
        this.car.speedKmh,
        this.car.isBoosting,
        this.car.driftIntensity
      );

      this.ui.updateHUD({
        score: this.score,
        hits: this.hits,
        combo: this.combo,
        comboRatio: this.comboTimer / COMBO_WINDOW,
        timeLeft: this.timeLeft,
        speedKmh: this.car.speedKmh,
        boosting: this.car.isBoosting,
        cameraMode: this.cameraMode,
        timeOfDayLabel: tod.label,
      });

      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(carQuat);
      const carYaw = Math.atan2(-fwd.x, -fwd.z);
      this.ui.updateMinimap(carPos, carYaw, this.pedestrians.pedestrians);
    }

    this._updateCamera(realDt);
    this.renderer.render(this.scene, this.camera);
  }
}
