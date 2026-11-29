import { CITY_CONFIG } from './World.js';

const BEST_SCORE_KEY = 'turbo_whack_city_best_score';

export class UI {
  constructor({ onStart, onRestart, onToggleMute }) {
    this.mainMenuEl = document.getElementById('main-menu');
    this.gameOverEl = document.getElementById('game-over');
    this.hudEl = document.getElementById('hud');
    this.popupLayerEl = document.getElementById('popup-layer');
    this.streakBannerEl = document.getElementById('streak-banner');

    this.scoreEl = document.getElementById('hud-score');
    this.hitsEl = document.getElementById('hud-hits');
    this.comboWrapEl = document.getElementById('hud-combo-wrap');
    this.comboEl = document.getElementById('hud-combo');
    this.comboBarEl = document.getElementById('hud-combo-bar');

    this.timerCardEl = document.getElementById('timer-card');
    this.timerEl = document.getElementById('hud-timer');
    this.todEl = document.getElementById('hud-tod');

    this.speedEl = document.getElementById('hud-speed');
    this.speedBarEl = document.getElementById('hud-speed-bar');
    this.boostBadgeEl = document.getElementById('hud-boost-badge');
    this.camBadgeEl = document.getElementById('hud-cam-badge');

    this.menuBestWrapEl = document.getElementById('menu-best-wrap');
    this.menuBestScoreEl = document.getElementById('menu-best-score');
    this.goRecordBadgeEl = document.getElementById('go-record-badge');

    this.goScoreEl = document.getElementById('go-score');
    this.goHitsEl = document.getElementById('go-hits');
    this.goComboEl = document.getElementById('go-combo');
    this.goTopSpeedEl = document.getElementById('go-top-speed');

    this.minimapCanvas = document.getElementById('minimap');
    this.minimapCtx = this.minimapCanvas ? this.minimapCanvas.getContext('2d') : null;
    this.streakTimerId = null;

    this.muteBtn = document.getElementById('btn-mute');
    document.getElementById('btn-start').addEventListener('click', onStart);
    document.getElementById('btn-restart').addEventListener('click', onRestart);
    this.muteBtn.addEventListener('click', onToggleMute);

    this.bestScore = this._loadBestScore();
    this._refreshMenuBest();
  }

  _loadBestScore() {
    try {
      const v = Number(window.localStorage.getItem(BEST_SCORE_KEY) || 0);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch {
      return 0;
    }
  }

  _saveBestScore(score) {
    try {
      window.localStorage.setItem(BEST_SCORE_KEY, String(score));
    } catch {
      // ignore storage errors in restricted contexts
    }
  }

  _refreshMenuBest() {
    if (!this.menuBestWrapEl || !this.menuBestScoreEl) return;
    if (this.bestScore > 0) {
      this.menuBestWrapEl.classList.remove('hidden');
      this.menuBestScoreEl.textContent = this.bestScore.toLocaleString();
    } else {
      this.menuBestWrapEl.classList.add('hidden');
    }
  }

  showMainMenu() {
    this._refreshMenuBest();
    this.mainMenuEl.classList.remove('hidden');
    this.gameOverEl.classList.add('hidden');
    this.hudEl.classList.add('hidden');
    this.clearPopups();
  }

  showHUD() {
    this.mainMenuEl.classList.add('hidden');
    this.gameOverEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
  }

  showGameOver({ score, hits, bestCombo, topSpeedKmh }) {
    this.hudEl.classList.add('hidden');
    this.gameOverEl.classList.remove('hidden');
    this.goScoreEl.textContent = score.toLocaleString();
    this.goHitsEl.textContent = String(hits);
    this.goComboEl.textContent = `x${bestCombo}`;
    this.goTopSpeedEl.textContent = `${Math.round(topSpeedKmh)} km/h`;

    const isNewRecord = score > 0 && score > this.bestScore;
    if (isNewRecord) {
      this.bestScore = score;
      this._saveBestScore(score);
    }
    if (this.goRecordBadgeEl) {
      this.goRecordBadgeEl.classList.toggle('hidden', !isNewRecord);
    }
  }

  setMuted(muted) {
    this.muteBtn.textContent = muted ? '🔇' : '🔊';
  }

  updateHUD({
    score,
    hits,
    combo,
    comboRatio,
    timeLeft,
    speedKmh,
    boosting,
    cameraMode,
    timeOfDayLabel,
  }) {
    this.scoreEl.textContent = score.toLocaleString();
    this.hitsEl.textContent = String(hits);

    if (combo > 1 && comboRatio > 0) {
      this.comboWrapEl.classList.remove('hidden');
      this.comboEl.textContent = `x${combo}`;
      this.comboBarEl.style.width = `${Math.max(0, Math.min(100, comboRatio * 100))}%`;
    } else {
      this.comboWrapEl.classList.add('hidden');
    }

    const totalSec = Math.max(0, Math.ceil(timeLeft));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    this.timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    if (totalSec <= 10 && totalSec > 0) {
      this.timerCardEl.classList.add('urgent');
    } else {
      this.timerCardEl.classList.remove('urgent');
    }

    if (timeOfDayLabel) {
      this.todEl.textContent = timeOfDayLabel;
    }

    const roundedSpeed = Math.round(speedKmh);
    this.speedEl.textContent = String(roundedSpeed);
    const speedPct = Math.min(100, (roundedSpeed / 190) * 100);
    this.speedBarEl.style.width = `${speedPct}%`;

    this.boostBadgeEl.classList.toggle('active', Boolean(boosting));
    this.camBadgeEl.textContent = cameraMode === 'hood' ? 'C: HOOD VIEW' : 'C: CHASE CAM';
    document.body.classList.toggle('is-boosting', Boolean(boosting));
  }

  updateMinimap(carPos, carYaw, pedestrians) {
    const ctx = this.minimapCtx;
    if (!ctx) return;

    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    const halfCity = CITY_CONFIG.boundaryHalfSize;
    const scale = w / (halfCity * 2);
    const toMapX = (wx) => w / 2 + wx * scale;
    const toMapY = (wz) => h / 2 + wz * scale;

    ctx.clearRect(0, 0, w, h);

    // City background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    // City blocks
    ctx.fillStyle = '#334155';
    const bSize = CITY_CONFIG.blockSize * scale;
    for (const bx of CITY_CONFIG.blockCenters) {
      for (const bz of CITY_CONFIG.blockCenters) {
        ctx.fillRect(toMapX(bx) - bSize / 2, toMapY(bz) - bSize / 2, bSize, bSize);
      }
    }

    // Active Deepaks
    for (const p of pedestrians) {
      if (p.state === 'ragdoll') continue;
      ctx.fillStyle = p.state === 'flee' ? '#ff4d4f' : '#facc15';
      ctx.beginPath();
      ctx.arc(toMapX(p.rig.position.x), toMapY(p.rig.position.z), 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player car directional arrow
    const px = toMapX(carPos.x);
    const py = toMapY(carPos.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-carYaw);
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.8, 5.2);
    ctx.lineTo(0, 2.8);
    ctx.lineTo(-4.8, 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  showStreakBanner(combo) {
    if (!this.streakBannerEl) return;
    let text = '';
    if (combo === 3) text = '🔥 TRIPLE APOLOGY! x3';
    else if (combo === 5) text = '⚡ UNSTOPPABLE! x5';
    else if (combo === 8) text = '💥 DEEPAK CHAOS! x8';
    else if (combo >= 10 && combo % 5 === 0) text = `👑 GODLIKE!! x${combo}`;
    else return;

    this.streakBannerEl.textContent = text;
    this.streakBannerEl.classList.remove('hidden');
    // Restart animation cleanly
    this.streakBannerEl.style.animation = 'none';
    void this.streakBannerEl.offsetWidth;
    this.streakBannerEl.style.animation = '';

    if (this.streakTimerId) window.clearTimeout(this.streakTimerId);
    this.streakTimerId = window.setTimeout(() => {
      this.streakBannerEl.classList.add('hidden');
    }, 1500);
  }

  spawnWhackPopup(screenX, screenY, points, combo, highSpeed) {
    if (
      screenX < -60 ||
      screenX > window.innerWidth + 60 ||
      screenY < -60 ||
      screenY > window.innerHeight + 60
    ) {
      return;
    }

    const el = document.createElement('div');
    el.className = highSpeed ? 'whack-popup high-speed' : 'whack-popup';
    el.style.left = `${screenX}px`;
    el.style.top = `${screenY}px`;

    const phrases = [
      'SORRY! FORGIVE ME!',
      "I'M SORRY! FORGIVE ME!",
      'SORRY!! FORGIVE ME!!',
    ];
    const word = highSpeed
      ? 'MEGA SORRY! FORGIVE ME!'
      : phrases[Math.floor(Math.random() * phrases.length)];
    const comboStr = combo > 1 ? ` (x${combo})` : '';
    el.innerHTML = `${word}<span class="whack-points">+${points}${comboStr}</span>`;

    this.popupLayerEl.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 950);
  }

  clearPopups() {
    this.popupLayerEl.innerHTML = '';
    if (this.streakBannerEl) this.streakBannerEl.classList.add('hidden');
  }
}
