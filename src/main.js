import { Game } from './Game.js';

const canvas = document.getElementById('game-canvas');
const game = new Game(canvas);

// Expose for debugging/inspection during development
window.__TURBO_WHACK_GAME__ = game;
