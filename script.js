/* ============================================================================
   CUSTOMIZE HER GARDEN & MESSAGE HERE
   You can also pass ?name=HerName&since=YYYY-MM-DD in the URL!
   ============================================================================ */
const GARDEN_CONFIG = {
  herName: "", // e.g. "Aanya"
  togetherSince: "", // e.g. "2024-02-14" — leave empty to show timeless message
  eyebrow: "A LITTLE NIGHT GARDEN FOR YOU",
  title: "Every Flower Blooms For You",
  message:
    "Just like this garden comes alive in the dark, you bring warmth, color, and quiet magic into every part of my life. Even on the longest days, my heart still reaches for you — glowing, growing, and endlessly yours.",
  signature: "— Forever Yours ♥",
  noteRevealDelayMs: 2500,
  secretNotes: [
    "Your smile fixes even my worst days ✨",
    "You are my favorite notification ♥",
    "With you, everything feels lighter 🌸",
    "My heart still skips a beat for you",
    "You're the prettiest part of my world",
    "Always proud of you, always yours",
    "Thank you for being my safe place 💫",
    "Even the stars get jealous of your glow",
    "Every little moment with you is magic",
    "You make ordinary days feel special ♥",
    "Still falling for you a little more daily",
    "Forever my favorite person to come home to",
  ],
  moonWishes: [
    "Made a wish for us tonight ✨",
    "May all your dreams bloom bright 🌙",
    "Wishing you endless smiles ♥",
    "Look up — a star just fell for you 💫",
  ],
};

(() => {
  const canvas = document.getElementById("gardenCanvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  const introOverlay = document.getElementById("introOverlay");
  const topBar = document.getElementById("topBar");
  const flowerCountEl = document.getElementById("flowerCount");
  const messageCard = document.getElementById("messageCard");
  const toggleNoteBtn = document.getElementById("toggleNoteBtn");
  const closeCardBtn = document.getElementById("closeCardBtn");
  const themeBtn = document.getElementById("themeBtn");
  const saveBtn = document.getElementById("saveBtn");
  const soundBtn = document.getElementById("soundBtn");
  const rebloomBtn = document.getElementById("rebloomBtn");
  const bottomHint = document.getElementById("bottomHint");
  const whisperBubble = document.getElementById("whisperBubble");
  const whisperText = document.getElementById("whisperText");
  const wishToast = document.getElementById("wishToast");
  const togetherText = document.getElementById("togetherText");

  // URL params support (?name=HerName&since=YYYY-MM-DD)
  const params = new URLSearchParams(window.location.search);
  const urlName = params.get("name")?.trim();
  const urlSince = params.get("since")?.trim();
  const displayName = urlName || GARDEN_CONFIG.herName.trim();
  const sinceDateStr = urlSince || GARDEN_CONFIG.togetherSince.trim();

  document.getElementById("introEyebrow").textContent = displayName
    ? `FOR ${displayName.toUpperCase()}`
    : "FOR SOMEONE SPECIAL";
  document.getElementById("introTitle").textContent = displayName
    ? `${displayName}'s Night Garden`
    : "Your Night Garden Awaits";
  document.getElementById("cardEyebrow").textContent = displayName
    ? `A LITTLE NIGHT GARDEN FOR ${displayName.toUpperCase()}`
    : GARDEN_CONFIG.eyebrow;
  document.getElementById("cardTitle").textContent = displayName
    ? `For You, ${displayName}`
    : GARDEN_CONFIG.title;
  document.getElementById("cardMessage").textContent = GARDEN_CONFIG.message;
  document.getElementById("cardSignature").textContent = GARDEN_CONFIG.signature;

  // Together Since badge
  if (sinceDateStr) {
    const startMs = Date.parse(sinceDateStr);
    if (!Number.isNaN(startMs)) {
      const days = Math.max(1, Math.floor((Date.now() - startMs) / 86400000));
      togetherText.textContent = `Blooming together for ${days} day${days === 1 ? "" : "s"}`;
    }
  }

  // Curated Neon Moods
  const THEMES = [
    {
      id: "cyber",
      label: "Cyber Romance",
      skyTop: "#03020a",
      skyMid: "#09061c",
      skyBot: "#13092e",
      auroraA: "rgba(168, 85, 247, 0.15)",
      auroraB: "rgba(56, 246, 255, 0.06)",
      mistA: "rgba(20, 184, 166, 0.14)",
      mistB: "rgba(255, 79, 216, 0.18)",
      palettes: [
        { outer: "#ff2a9d", inner: "#ff7ce0", tip: "#ffd6f6", core: "#fff099", glow: "#ff4fd8", stem: "#0fa882", stemTip: "#46ffda" },
        { outer: "#009dff", inner: "#4ef7ff", tip: "#d1feff", core: "#ffe985", glow: "#38f6ff", stem: "#0e9f94", stemTip: "#62ffe8" },
        { outer: "#7c3aed", inner: "#c084fc", tip: "#f3e8ff", core: "#ffd166", glow: "#a855f7", stem: "#11a37f", stemTip: "#55ffd2" },
        { outer: "#ff3b6b", inner: "#ff8fa3", tip: "#ffe5ec", core: "#fff3b0", glow: "#ff5c8a", stem: "#10a87b", stemTip: "#66ffd9" },
        { outer: "#f59e0b", inner: "#fde047", tip: "#fef9c3", core: "#ffffff", glow: "#fbbf24", stem: "#10a384", stemTip: "#5efce8" },
      ],
    },
    {
      id: "lavender",
      label: "Midnight Lavender",
      skyTop: "#04020e",
      skyMid: "#0e0829",
      skyBot: "#1b1042",
      auroraA: "rgba(139, 92, 246, 0.2)",
      auroraB: "rgba(232, 121, 249, 0.08)",
      mistA: "rgba(139, 92, 246, 0.15)",
      mistB: "rgba(232, 121, 249, 0.16)",
      palettes: [
        { outer: "#9333ea", inner: "#d8b4fe", tip: "#faf5ff", core: "#fef08a", glow: "#c084fc", stem: "#149c96", stemTip: "#6fffe9" },
        { outer: "#c026d3", inner: "#f0abfc", tip: "#fdf4ff", core: "#fde047", glow: "#e879f9", stem: "#129e8d", stemTip: "#72efdd" },
        { outer: "#6366f1", inner: "#a5b4fc", tip: "#eef2ff", core: "#fff3b0", glow: "#818cf8", stem: "#10a39c", stemTip: "#64dfdf" },
        { outer: "#db2777", inner: "#f9a8d4", tip: "#fdf2f8", core: "#fef9c3", glow: "#f472b6", stem: "#139c88", stemTip: "#5eead4" },
      ],
    },
    {
      id: "rosegold",
      label: "Rose Gold Night",
      skyTop: "#08020b",
      skyMid: "#17071e",
      skyBot: "#290c2b",
      auroraA: "rgba(251, 113, 133, 0.16)",
      auroraB: "rgba(251, 191, 36, 0.08)",
      mistA: "rgba(244, 114, 182, 0.14)",
      mistB: "rgba(251, 191, 36, 0.16)",
      palettes: [
        { outer: "#e11d48", inner: "#fda4af", tip: "#fff1f2", core: "#fef08a", glow: "#fb7185", stem: "#159f7e", stemTip: "#6ee7b7" },
        { outer: "#f59e0b", inner: "#fcd34d", tip: "#fffbeb", core: "#ffffff", glow: "#fbbf24", stem: "#129c82", stemTip: "#5eead4" },
        { outer: "#ec4899", inner: "#f9a8d4", tip: "#fdf2f8", core: "#fde68a", glow: "#f472b6", stem: "#14a383", stemTip: "#6fffe9" },
        { outer: "#fb7185", inner: "#fecdd3", tip: "#fff5f5", core: "#fef9c3", glow: "#fda4af", stem: "#119e7a", stemTip: "#5efce8" },
      ],
    },
  ];

  let currentThemeIndex = 0;
  const MAX_FLOWERS = 42;
  const MAX_PARTICLES = 150;

  // Viewport state
  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  let moonPos = { x: width * 0.84, y: height * 0.17 };

  // Cached offscreen background & pre-rendered glow sprites
  let bgCanvas = null;
  const glowSpriteCache = new Map();

  // Scene entities
  let stars = [];
  let heartConstellation = [];
  let grassBlades = [];
  let flowers = [];
  let fireflies = [];
  let particles = [];
  let ripples = [];
  let shootingStars = [];
  let windRibbons = [];

  // Timing & interaction state
  let gardenStarted = false;
  let gardenStartTime = performance.now();
  let noteTimeoutId = null;
  let whisperTimeoutId = null;
  let toastTimeoutId = null;
  let noteManuallyToggled = false;
  let soundEnabled = false;
  let audioCtx = null;
  let nextAmbientNoteTime = 0;
  let globalWind = 0;
  let constellationHighlight = 0;
  let wishIndex = 0;

  // Pointer & gesture state (tap vs swipe vs long-press)
  const pointer = {
    x: -9999,
    y: -9999,
    lastX: -9999,
    lastY: -9999,
    active: false,
    isDown: false,
    downX: 0,
    downY: 0,
    downTime: 0,
    movedDist: 0,
    lastSparkTime: 0,
    lastWindTime: 0,
  };

  // Utilities
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => Math.random() * (max - min) + min;
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeOutBack = (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  function currentTheme() {
    return THEMES[currentThemeIndex];
  }

  function quadPoint(p0x, p0y, cpx, cpy, p1x, p1y, t) {
    const u = 1 - t;
    return {
      x: u * u * p0x + 2 * u * t * cpx + t * t * p1x,
      y: u * u * p0y + 2 * u * t * cpy + t * t * p1y,
    };
  }

  function quadTangent(p0x, p0y, cpx, cpy, p1x, p1y, t) {
    return {
      x: 2 * (1 - t) * (cpx - p0x) + 2 * t * (p1x - cpx),
      y: 2 * (1 - t) * (cpy - p0y) + 2 * t * (p1y - cpy),
    };
  }

  // Pre-rendered radial glow sprite (fast GPU blit, zero shadowBlur lag)
  function getGlowSprite(color, soft = false) {
    const key = `${color}_${soft ? "s" : "c"}`;
    let sprite = glowSpriteCache.get(key);
    if (sprite) return sprite;

    const size = 96;
    const half = size / 2;
    sprite = document.createElement("canvas");
    sprite.width = size;
    sprite.height = size;
    const sCtx = sprite.getContext("2d");

    const grad = sCtx.createRadialGradient(half, half, 0, half, half, half);
    if (soft) {
      grad.addColorStop(0, `${color}88`);
      grad.addColorStop(0.35, `${color}38`);
      grad.addColorStop(0.7, `${color}10`);
      grad.addColorStop(1, "rgba(0,0,0,0)");
    } else {
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.18, color);
      grad.addColorStop(0.48, `${color}55`);
      grad.addColorStop(1, "rgba(0,0,0,0)");
    }

    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, size, size);
    glowSpriteCache.set(key, sprite);
    return sprite;
  }

  // Gentle synthesized kalimba/music-box audio (Web Audio API)
  const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
  function ensureAudio() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume();
    }
    return audioCtx;
  }

  function playChime(noteIndex = null, volume = 0.06, duration = 1.45) {
    if (!soundEnabled) return;
    try {
      const ctxAudio = ensureAudio();
      if (!ctxAudio) return;
      const now = ctxAudio.currentTime;
      const freq =
        noteIndex !== null
          ? PENTATONIC_HZ[noteIndex % PENTATONIC_HZ.length]
          : PENTATONIC_HZ[Math.floor(Math.random() * PENTATONIC_HZ.length)];

      const osc = ctxAudio.createOscillator();
      const sub = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      const subGain = ctxAudio.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);

      sub.type = "triangle";
      sub.frequency.setValueAtTime(freq * 2, now);

      subGain.gain.setValueAtTime(0.14, now);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      sub.connect(subGain);
      subGain.connect(gain);
      gain.connect(ctxAudio.destination);

      osc.start(now);
      sub.start(now);
      osc.stop(now + duration + 0.05);
      sub.stop(now + duration + 0.05);
    } catch {
      // Ignore audio failures gracefully
    }
  }

  function playChord(indices, volume = 0.05) {
    if (!soundEnabled) return;
    indices.forEach((idx, i) => {
      setTimeout(() => playChime(idx, volume, 1.8), i * 85);
    });
  }

  function showToast(text, duration = 2600) {
    wishToast.textContent = text;
    wishToast.classList.add("show");
    if (toastTimeoutId) clearTimeout(toastTimeoutId);
    toastTimeoutId = setTimeout(() => {
      wishToast.classList.remove("show");
    }, duration);
  }

  function showWhisper(text, x, y) {
    whisperText.textContent = text;
    const clampedX = clamp(x, 120, width - 120);
    const clampedY = clamp(y - 26, 90, height - 90);
    whisperBubble.style.left = `${clampedX}px`;
    whisperBubble.style.top = `${clampedY}px`;
    whisperBubble.classList.add("show");

    if (whisperTimeoutId) clearTimeout(whisperTimeoutId);
    whisperTimeoutId = setTimeout(() => {
      whisperBubble.classList.remove("show");
    }, 3600);
  }

  function buildStaticBackground() {
    const theme = currentTheme();
    bgCanvas = document.createElement("canvas");
    bgCanvas.width = Math.max(1, Math.floor(width * dpr));
    bgCanvas.height = Math.max(1, Math.floor(height * dpr));
    const bCtx = bgCanvas.getContext("2d");
    bCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const sky = bCtx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, theme.skyTop);
    sky.addColorStop(0.55, theme.skyMid);
    sky.addColorStop(1, theme.skyBot);
    bCtx.fillStyle = sky;
    bCtx.fillRect(0, 0, width, height);

    // Soft aurora arc
    const aurora = bCtx.createRadialGradient(
      width * 0.5,
      height * 0.86,
      20,
      width * 0.5,
      height * 0.86,
      Math.max(width, height) * 0.65
    );
    aurora.addColorStop(0, theme.auroraA);
    aurora.addColorStop(0.5, theme.auroraB);
    aurora.addColorStop(1, "rgba(0, 0, 0, 0)");
    bCtx.fillStyle = aurora;
    bCtx.fillRect(0, 0, width, height);

    // Moon position (responsive for iPhone portrait & desktop)
    const isPortrait = height > width;
    moonPos = {
      x: width * 0.85,
      y: isPortrait ? height * 0.135 : height * 0.17,
    };

    const moonHalo = bCtx.createRadialGradient(moonPos.x, moonPos.y, 6, moonPos.x, moonPos.y, 125);
    moonHalo.addColorStop(0, "rgba(215, 248, 255, 0.25)");
    moonHalo.addColorStop(0.38, "rgba(168, 85, 247, 0.08)");
    moonHalo.addColorStop(1, "rgba(0, 0, 0, 0)");
    bCtx.fillStyle = moonHalo;
    bCtx.beginPath();
    bCtx.arc(moonPos.x, moonPos.y, 125, 0, Math.PI * 2);
    bCtx.fill();

    const mCanvas = document.createElement("canvas");
    mCanvas.width = 64;
    mCanvas.height = 64;
    const mCtx = mCanvas.getContext("2d");
    mCtx.fillStyle = "rgba(235, 249, 255, 0.94)";
    mCtx.beginPath();
    mCtx.arc(32, 32, 17, 0, Math.PI * 2);
    mCtx.fill();
    mCtx.globalCompositeOperation = "destination-out";
    mCtx.beginPath();
    mCtx.arc(25, 27, 15, 0, Math.PI * 2);
    mCtx.fill();
    bCtx.drawImage(mCanvas, moonPos.x - 32, moonPos.y - 32);

    // Bioluminescent ground mist
    const mist = bCtx.createLinearGradient(0, height - 110, 0, height);
    mist.addColorStop(0, "rgba(16, 185, 129, 0)");
    mist.addColorStop(0.7, theme.mistA);
    mist.addColorStop(1, theme.mistB);
    bCtx.fillStyle = mist;
    bCtx.fillRect(0, height - 110, width, 110);
  }

  function createHeartConstellation() {
    const isPortrait = height > width;
    const cx = isPortrait ? width * 0.2 : width * 0.15;
    const cy = isPortrait ? height * 0.15 : height * 0.22;
    const s = isPortrait ? 2.1 : 2.9;

    const points = [];
    const steps = 12;
    for (let i = 0; i < steps; i++) {
      const t = (i / steps) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(t), 3);
      const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
      points.push({
        x: cx + hx * s,
        y: cy + hy * s,
        phase: rand(0, Math.PI * 2),
      });
    }
    heartConstellation = points;
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildStaticBackground();
    createHeartConstellation();
  }

  function createStars() {
    const count = clamp(Math.floor((width * height) / 11000), 45, 130);
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * (height * 0.78),
      r: rand(0.7, 1.9),
      phase: rand(0, Math.PI * 2),
      speed: rand(0.6, 2.0),
      hue: Math.random() > 0.7 ? "#9bf6ff" : "#f5efff",
    }));
  }

  function createGrass() {
    const count = clamp(Math.floor(width / 14), 38, 115);
    grassBlades = Array.from({ length: count }, (_, i) => {
      const x = (i / Math.max(1, count - 1)) * width + rand(-8, 8);
      return {
        x,
        height: rand(26, 80),
        curve: rand(-24, 24),
        width: rand(1.2, 2.2),
        phase: rand(0, Math.PI * 2),
        delay: rand(0.05, 0.65),
        hue: Math.random() > 0.4 ? "#16e0a8" : "#22d3ee",
      };
    });
  }

  function createFireflies() {
    const count = clamp(Math.floor(width / 40), 14, 34);
    fireflies = Array.from({ length: count }, () => ({
      x: rand(0, width),
      y: rand(height * 0.15, height * 0.96),
      vx: rand(-12, 12),
      vy: rand(-22, -7),
      r: rand(1.5, 3.0),
      phase: rand(0, Math.PI * 2),
      color: ["#5efce8", "#ff77e9", "#fde047", "#a855f7"][Math.floor(Math.random() * 4)],
    }));
  }

  function spawnShootingStar(startX = null, startY = null) {
    const fromLeft = startX === null && Math.random() > 0.72;
    const sx =
      startX !== null
        ? startX
        : fromLeft
          ? rand(width * 0.08, width * 0.35)
          : rand(width * 0.35, width * 0.94);
    const sy = startY !== null ? startY : rand(height * 0.05, height * 0.28);
    const angle = fromLeft
      ? rand(Math.PI * 0.14, Math.PI * 0.32) // diagonal down-right
      : rand(Math.PI * 0.68, Math.PI * 0.86); // diagonal down-left
    const speed = rand(520, 760);
    shootingStars.push({
      x: sx,
      y: sy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      length: rand(120, 185),
      color: ["#9cf9ff", "#ffc4f3", "#fde68a"][Math.floor(Math.random() * 3)],
      sparkTimer: 0,
    });
  }

  function spawnPollenBurst(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      if (particles.length >= MAX_PARTICLES) particles.shift();
      const angle = rand(0, Math.PI * 2);
      const speed = rand(18, 68);
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - rand(10, 26),
        life: 1,
        decay: rand(0.6, 1.15),
        size: rand(1.6, 3.2),
        color,
      });
    }
  }

  function buildFlower({
    x,
    targetY,
    delay,
    scale = 1,
    species = null,
    palette = null,
    stemGrowDuration = null,
    bloomDuration = null,
    isQueen = false,
    noteIndex = null,
  }) {
    const palettes = currentTheme().palettes;
    const chosenPalette = palette || palettes[Math.floor(Math.random() * palettes.length)];
    const chosenSpecies =
      species || ["lotus", "cosmos", "rose", "bell"][Math.floor(Math.random() * 4)];
    const baseY = height + 8;
    const clampedTargetY = clamp(targetY, height * 0.22, height * 0.85);
    const stemLength = baseY - clampedTargetY;
    const lean = rand(-52, 52) * scale;

    const leafCount = stemLength > 210 ? 3 : 2;
    const leaves = Array.from({ length: leafCount }, (_, idx) => ({
      t: lerp(0.28, 0.72, idx / Math.max(1, leafCount - 1)) + rand(-0.04, 0.04),
      side: idx % 2 === 0 ? -1 : 1,
      length: rand(26, 42) * scale,
      width: rand(10, 15) * scale,
      angleOffset: rand(0.38, 0.68),
    }));

    const notes = GARDEN_CONFIG.secretNotes;
    const pickedNote =
      noteIndex !== null
        ? notes[noteIndex % notes.length]
        : notes[Math.floor(Math.random() * notes.length)];

    return {
      x0: x,
      y0: baseY,
      targetX: x + lean * 0.45,
      targetY: clampedTargetY,
      headX: x,
      headY: clampedTargetY,
      bend: lean,
      scale,
      species: chosenSpecies,
      palette: chosenPalette,
      delay,
      stemDuration: stemGrowDuration || rand(1.3, 1.95),
      bloomDuration: bloomDuration || rand(1.05, 1.45),
      swayPhase: rand(0, Math.PI * 2),
      swaySpeed: rand(0.9, 1.4),
      swayAmp: rand(7, 14),
      leaves,
      bloomBurstDone: false,
      counted: false,
      bloomed: false,
      pointerPush: 0,
      isUserPlanted: false,
      isQueen,
      secretNote: pickedNote,
    };
  }

  function populateInitialGarden() {
    flowers = [];
    particles = [];
    ripples = [];
    flowerCountEl.textContent = "0";

    const isMobile = width < 640;
    const isPortrait = height > width;
    const total = isMobile ? 10 : clamp(Math.floor(width / 78), 13, 21);
    const margin = isMobile ? 22 : 54;
    const usableW = Math.max(120, width - margin * 2);
    const palettes = currentTheme().palettes;

    for (let i = 0; i < total; i++) {
      const ratio = i / Math.max(1, total - 1);
      const x = margin + ratio * usableW + rand(-14, 14);
      const isBackRow = i % 2 === 0;
      const distFromCenter = Math.abs(ratio - 0.5) * 2;

      const heightRatio = isPortrait
        ? isBackRow
          ? lerp(0.57, 0.45, distFromCenter) + rand(-0.03, 0.04)
          : lerp(0.75, 0.63, distFromCenter) + rand(-0.03, 0.04)
        : isBackRow
          ? lerp(0.46, 0.32, distFromCenter) + rand(-0.04, 0.05)
          : lerp(0.66, 0.54, distFromCenter) + rand(-0.04, 0.05);

      const sizeMult = isMobile ? 0.82 : 1;
      const scale = (isBackRow ? rand(0.92, 1.15) : rand(0.76, 0.96)) * sizeMult;
      const delay = 0.12 + distFromCenter * 0.8 + (isBackRow ? 0 : 0.32) + rand(0, 0.22);

      const speciesCycle = ["lotus", "rose", "cosmos", "bell"];
      const species = speciesCycle[(i + (isBackRow ? 0 : 2)) % speciesCycle.length];

      flowers.push(
        buildFlower({
          x,
          targetY: height * heightRatio,
          delay,
          scale,
          species,
          palette: palettes[i % palettes.length],
          noteIndex: i,
        })
      );
    }

    flowers.sort((a, b) => a.targetY - b.targetY);
  }

  function scheduleMessageReveal() {
    if (noteTimeoutId) clearTimeout(noteTimeoutId);
    noteManuallyToggled = false;
    messageCard.classList.remove("visible", "hidden");

    noteTimeoutId = setTimeout(() => {
      if (!noteManuallyToggled) {
        messageCard.classList.add("visible");
      }
      bottomHint.classList.add("visible");
    }, GARDEN_CONFIG.noteRevealDelayMs);
  }

  function resetGarden() {
    gardenStartTime = performance.now();
    createGrass();
    populateInitialGarden();
    scheduleMessageReveal();
  }

  function drawLeaf(x, y, angle, length, leafWidth, growth, palette) {
    if (growth <= 0.02) return;
    const s = easeOutBack(clamp(growth, 0, 1));
    const L = length * s;
    const W = leafWidth * s;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    ctx.fillStyle = palette.stem;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(L * 0.48, -W * 1.15, L * 1.04, 0);
    ctx.quadraticCurveTo(L * 0.48, W * 1.15, 0, 0);
    ctx.fill();

    ctx.fillStyle = palette.stemTip;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(L * 0.48, -W * 0.72, L * 0.96, 0);
    ctx.quadraticCurveTo(L * 0.48, W * 0.72, 0, 0);
    ctx.fill();

    ctx.strokeStyle = "rgba(220, 255, 248, 0.75)";
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    ctx.moveTo(2, 0);
    ctx.lineTo(L * 0.85, 0);
    ctx.stroke();

    ctx.restore();
  }

  function drawFlowerHead(x, y, bloom, scale, species, palette, time, tiltAngle, isQueen) {
    if (bloom <= 0.01) return;
    const open = easeOutBack(clamp(bloom, 0, 1));
    const pulse = 1 + Math.sin(time * 2.1 + x * 0.01) * 0.03;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tiltAngle * 0.55);
    ctx.scale(scale * pulse, scale * pulse);
    ctx.globalCompositeOperation = "lighter";

    const haloSize = (isQueen ? 148 : 112) * clamp(open, 0.25, 1.15);
    const haloSprite = getGlowSprite(palette.glow, true);
    ctx.globalAlpha = isQueen ? 1 : 0.9;
    ctx.drawImage(haloSprite, -haloSize * 0.5, -haloSize * 0.5, haloSize, haloSize);

    if (species === "lotus" || isQueen) {
      const petalCount = isQueen ? 10 : 8;
      const spread = lerp(0.15, 1, open);
      const pLen = (isQueen ? 46 : 40) * open;
      const pWid = (isQueen ? 16 : 14) * open;

      for (let i = 0; i < petalCount; i++) {
        const baseAng = (i / petalCount) * Math.PI * 2 - Math.PI / 2;
        const angle = lerp(-Math.PI / 2, baseAng, spread);

        ctx.save();
        ctx.rotate(angle);

        ctx.fillStyle = palette.outer;
        ctx.globalAlpha = 0.44;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(pLen * 0.5, -pWid * 1.18, pLen * 1.04, 0);
        ctx.quadraticCurveTo(pLen * 0.5, pWid * 1.18, 0, 0);
        ctx.fill();

        ctx.fillStyle = palette.inner;
        ctx.globalAlpha = 0.66;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(pLen * 0.52, -pWid * 0.72, pLen * 0.96, 0);
        ctx.quadraticCurveTo(pLen * 0.52, pWid * 0.72, 0, 0);
        ctx.fill();

        ctx.restore();
      }

      const cLen = (isQueen ? 29 : 24) * open;
      const cWid = (isQueen ? 10 : 8.5) * open;
      ctx.fillStyle = palette.tip;
      ctx.globalAlpha = 0.52;
      const innerCount = isQueen ? 8 : 6;
      for (let i = 0; i < innerCount; i++) {
        ctx.save();
        ctx.rotate((i / innerCount) * Math.PI * 2 + 0.25);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(cLen * 0.55, -cWid, cLen, 0);
        ctx.quadraticCurveTo(cLen * 0.55, cWid, 0, 0);
        ctx.fill();
        ctx.restore();
      }
    } else if (species === "cosmos") {
      const petalCount = 12;
      const pLen = 42 * open;
      const pWid = 8.5 * open;
      for (let i = 0; i < petalCount; i++) {
        const angle = (i / petalCount) * Math.PI * 2 + time * 0.05;
        ctx.save();
        ctx.rotate(angle);

        ctx.fillStyle = palette.outer;
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(pLen * 0.35, -pWid * 1.2, pLen * 0.85, -pWid, pLen * 1.03, 0);
        ctx.bezierCurveTo(pLen * 0.85, pWid, pLen * 0.35, pWid * 1.2, 0, 0);
        ctx.fill();

        ctx.fillStyle = palette.tip;
        ctx.globalAlpha = 0.52;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(pLen * 0.35, -pWid * 0.6, pLen * 0.82, -pWid * 0.5, pLen * 0.96, 0);
        ctx.bezierCurveTo(pLen * 0.82, pWid * 0.5, pLen * 0.35, pWid * 0.6, 0, 0);
        ctx.fill();

        ctx.restore();
      }
    } else if (species === "rose") {
      const layers = [
        { count: 7, radius: 34, width: 22, alpha: 0.36, color: palette.outer },
        { count: 5, radius: 24, width: 17, alpha: 0.48, color: palette.inner },
        { count: 4, radius: 14, width: 11, alpha: 0.62, color: palette.tip },
      ];
      for (let lIdx = 0; lIdx < layers.length; lIdx++) {
        const layer = layers[lIdx];
        const layerScale = clamp((open - lIdx * 0.08) / (1 - lIdx * 0.08), 0, 1.1);
        if (layerScale <= 0) continue;
        const r = layer.radius * layerScale;
        const w = layer.width * layerScale;
        ctx.fillStyle = layer.color;
        ctx.globalAlpha = layer.alpha;
        for (let i = 0; i < layer.count; i++) {
          ctx.save();
          ctx.rotate((i / layer.count) * Math.PI * 2 + lIdx * 0.45);
          ctx.beginPath();
          ctx.ellipse(r * 0.52, 0, r * 0.54, w * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    } else {
      const count = 5;
      const pLen = 38 * open;
      const pWid = 12 * open;
      for (let i = 0; i < count; i++) {
        const spread = (i / (count - 1) - 0.5) * 1.35 * open;
        ctx.save();
        ctx.rotate(spread - Math.PI * 0.5);

        ctx.fillStyle = palette.outer;
        ctx.globalAlpha = 0.44;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(pLen * 0.48, -pWid * 1.15, pLen * 1.03, -pWid * 0.22);
        ctx.quadraticCurveTo(pLen * 0.55, pWid * 0.8, 0, 0);
        ctx.fill();

        ctx.fillStyle = palette.tip;
        ctx.globalAlpha = 0.54;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(pLen * 0.48, -pWid * 0.65, pLen * 0.96, -pWid * 0.16);
        ctx.quadraticCurveTo(pLen * 0.55, pWid * 0.45, 0, 0);
        ctx.fill();

        ctx.restore();
      }
    }

    const coreSize = (isQueen ? 36 : 28) * clamp(open, 0.25, 1);
    const coreSprite = getGlowSprite(palette.core, false);
    ctx.globalAlpha = 0.95;
    ctx.drawImage(coreSprite, -coreSize * 0.5, -coreSize * 0.5, coreSize, coreSize);

    if (open > 0.48) {
      const filAlpha = clamp((open - 0.48) / 0.52, 0, 1);
      ctx.strokeStyle = palette.core;
      ctx.fillStyle = "#ffffff";
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.78 * filAlpha;
      const len = (isQueen ? 14 : 11) * filAlpha;
      const filCount = isQueen ? 8 : 6;
      for (let s = 0; s < filCount; s++) {
        const a = (s / filCount) * Math.PI * 2 + 0.3;
        const fx = Math.cos(a) * len;
        const fy = Math.sin(a) * len;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(fx, fy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(fx, fy, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  function drawBackground(time, dt) {
    if (bgCanvas) {
      ctx.drawImage(bgCanvas, 0, 0, width, height);
    }

    // Twinkling stars
    for (let i = 0; i < stars.length; i++) {
      const st = stars[i];
      const alpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(time * st.speed + st.phase));
      ctx.fillStyle = st.hue;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Heart Constellation in the sky
    if (heartConstellation.length > 2) {
      constellationHighlight = Math.max(0, constellationHighlight - dt * 0.9);
      const lineAlpha = 0.12 + constellationHighlight * 0.45 + Math.sin(time * 1.1) * 0.04;
      ctx.save();
      ctx.strokeStyle = "#d8b4fe";
      ctx.lineWidth = 1;
      ctx.globalAlpha = lineAlpha;
      ctx.beginPath();
      ctx.moveTo(heartConstellation[0].x, heartConstellation[0].y);
      for (let i = 1; i < heartConstellation.length; i++) {
        ctx.lineTo(heartConstellation[i].x, heartConstellation[i].y);
      }
      ctx.closePath();
      ctx.stroke();

      for (let i = 0; i < heartConstellation.length; i++) {
        const pt = heartConstellation[i];
        const tw = 0.5 + 0.5 * Math.sin(time * 2 + pt.phase);
        ctx.fillStyle = "#ffe4fa";
        ctx.globalAlpha = 0.45 + tw * 0.45 + constellationHighlight * 0.25;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 1.6 + constellationHighlight * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.globalAlpha = 1;
  }

  function drawGrass(elapsed, time) {
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 0; i < grassBlades.length; i++) {
      const blade = grassBlades[i];
      const grow = easeOutCubic(clamp((elapsed - blade.delay) / 1.05, 0, 1));
      if (grow <= 0.01) continue;
      const sway = Math.sin(time * 1.4 + blade.phase) * 7 + globalWind * 0.55;
      const tipX = blade.x + (blade.curve + sway) * grow;
      const tipY = height - blade.height * grow;

      ctx.strokeStyle = blade.hue;
      ctx.lineWidth = blade.width;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(blade.x, height + 2);
      ctx.quadraticCurveTo(
        blade.x + blade.curve * 0.35 + globalWind * 0.2,
        height - blade.height * 0.55 * grow,
        tipX,
        tipY
      );
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawFlowers(elapsed, time, dt) {
    let bloomedCount = 0;
    const segments = 12;

    for (let i = 0; i < flowers.length; i++) {
      const f = flowers[i];
      const localTime = elapsed - f.delay;
      if (localTime <= 0) continue;

      const rawStemT = clamp(localTime / f.stemDuration, 0, 1);
      const stemT = easeOutCubic(rawStemT);

      const breeze =
        (Math.sin(time * f.swaySpeed + f.swayPhase) * f.swayAmp + globalWind) * stemT;
      let targetPush = 0;
      if (pointer.active) {
        const dxPointer = f.targetX + breeze - pointer.x;
        const dyPointer = f.targetY - pointer.y;
        const distSq = dxPointer * dxPointer + dyPointer * dyPointer;
        if (distSq < 22000) {
          const dist = Math.sqrt(distSq);
          targetPush =
            ((22000 - distSq) / 22000) * (dxPointer >= 0 ? 1 : -1) * 26 * (1 - dist / 160);
        }
      }
      f.pointerPush = lerp(f.pointerPush, targetPush, clamp(dt * 6, 0, 1));

      const topX = f.targetX + breeze + f.pointerPush;
      const topY = f.targetY;
      const cpX = f.x0 + f.bend + (breeze + f.pointerPush) * 0.45;
      const cpY = lerp(f.y0, topY, 0.52);

      const maxSeg = Math.max(1, Math.floor(segments * stemT));

      ctx.save();
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(f.x0, f.y0);
      let tipPt = { x: f.x0, y: f.y0 };
      for (let s = 1; s <= maxSeg; s++) {
        const t = (s / maxSeg) * stemT;
        tipPt = quadPoint(f.x0, f.y0, cpX, cpY, topX, topY, t);
        ctx.lineTo(tipPt.x, tipPt.y);
      }

      f.headX = tipPt.x;
      f.headY = tipPt.y;

      const baseWidth = Math.max(1.8, 3.0 * f.scale);
      ctx.strokeStyle = f.palette.stem;
      ctx.lineWidth = baseWidth * 2.4;
      ctx.globalAlpha = 0.25;
      ctx.stroke();

      ctx.strokeStyle = f.palette.stemTip;
      ctx.lineWidth = baseWidth;
      ctx.globalAlpha = 0.85;
      ctx.stroke();
      ctx.restore();

      for (let l = 0; l < f.leaves.length; l++) {
        const leaf = f.leaves[l];
        if (stemT > leaf.t) {
          const leafGrow = clamp((stemT - leaf.t) / 0.24, 0, 1);
          const pt = quadPoint(f.x0, f.y0, cpX, cpY, topX, topY, leaf.t);
          const tan = quadTangent(f.x0, f.y0, cpX, cpY, topX, topY, leaf.t);
          const stemAngle = Math.atan2(tan.y, tan.x);
          drawLeaf(
            pt.x,
            pt.y,
            stemAngle + leaf.side * leaf.angleOffset,
            leaf.length,
            leaf.width,
            leafGrow,
            f.palette
          );
        }
      }

      const bloomStart = f.stemDuration * 0.76;
      const bloomT = clamp((localTime - bloomStart) / f.bloomDuration, 0, 1);

      if (bloomT > 0.01) {
        const tanTop = quadTangent(f.x0, f.y0, cpX, cpY, topX, topY, stemT);
        const tilt = Math.atan2(tanTop.y, tanTop.x) + Math.PI / 2;

        drawFlowerHead(
          tipPt.x,
          tipPt.y,
          bloomT,
          f.scale,
          f.species,
          f.palette,
          time,
          tilt,
          f.isQueen
        );

        if (!f.bloomBurstDone && bloomT >= 0.68) {
          f.bloomBurstDone = true;
          f.bloomed = true;
          spawnPollenBurst(tipPt.x, tipPt.y, f.palette.tip, f.isQueen ? 20 : 10);
          if (f.isUserPlanted) playChime(null, f.isQueen ? 0.09 : 0.07);
        }

        if (!f.counted && bloomT >= 0.35) {
          f.counted = true;
          f.bloomed = true;
          bloomedCount++;
        } else if (f.counted) {
          bloomedCount++;
        }
      } else if (stemT > 0.05) {
        const budSprite = getGlowSprite(f.palette.glow, false);
        const budSize = 18 * f.scale;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.drawImage(budSprite, tipPt.x - budSize * 0.5, tipPt.y - budSize * 0.5, budSize, budSize);
        ctx.restore();
      }
    }

    if (flowerCountEl.textContent !== String(bloomedCount)) {
      flowerCountEl.textContent = String(bloomedCount);
    }
  }

  function updateAndDrawFireflies(dt, time) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < fireflies.length; i++) {
      const fly = fireflies[i];
      fly.x += (fly.vx + Math.sin(time * 0.8 + fly.phase) * 14 + globalWind * 0.4) * dt;
      fly.y += fly.vy * dt;

      if (fly.y < -20) {
        fly.y = height + 10;
        fly.x = rand(0, width);
      }
      if (fly.x < -20) fly.x = width + 20;
      if (fly.x > width + 20) fly.x = -20;

      const glowAlpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(time * 2.5 + fly.phase));
      const size = fly.r * 10;
      const sprite = getGlowSprite(fly.color, false);
      ctx.globalAlpha = glowAlpha;
      ctx.drawImage(sprite, fly.x - size * 0.5, fly.y - size * 0.5, size, size);
    }
    ctx.restore();
  }

  function updateAndDrawShootingStars(dt) {
    if (shootingStars.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = shootingStars.length - 1; i >= 0; i--) {
      const st = shootingStars[i];
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      st.life -= dt * 0.68;
      st.sparkTimer += dt;

      if (st.life <= 0 || st.x < -120 || st.x > width + 120 || st.y > height + 120) {
        shootingStars.splice(i, 1);
        continue;
      }

      // Subtle trailing stardust sparks
      if (st.sparkTimer > 0.045 && particles.length < MAX_PARTICLES) {
        st.sparkTimer = 0;
        particles.push({
          x: st.x + rand(-2, 2),
          y: st.y + rand(-2, 2),
          vx: -st.vx * 0.06 + rand(-12, 12),
          vy: -st.vy * 0.06 + rand(-8, 8),
          life: 0.55,
          decay: 1.5,
          size: rand(1.1, 2.0),
          color: st.color,
        });
      }

      const speed = Math.hypot(st.vx, st.vy);
      const tailLen = st.length * Math.min(1, st.life * 1.25);
      const tailX = st.x - (st.vx / speed) * tailLen;
      const tailY = st.y - (st.vy / speed) * tailLen;

      const grad = ctx.createLinearGradient(tailX, tailY, st.x, st.y);
      grad.addColorStop(0, "rgba(0, 0, 0, 0)");
      grad.addColorStop(0.55, st.color);
      grad.addColorStop(1, "#ffffff");

      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.8 * clamp(st.life, 0.25, 1);
      ctx.lineCap = "round";
      ctx.globalAlpha = clamp(st.life * 1.1, 0, 1);
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(st.x, st.y);
      ctx.stroke();

      const headGlow = getGlowSprite(st.color, false);
      const gs = 26 * clamp(st.life, 0.2, 1);
      ctx.drawImage(headGlow, st.x - gs * 0.5, st.y - gs * 0.5, gs, gs);
    }
    ctx.restore();
  }

  function updateAndDrawWindRibbons(dt) {
    if (windRibbons.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = windRibbons.length - 1; i >= 0; i--) {
      const seg = windRibbons[i];
      seg.life -= dt * 2.1;
      if (seg.life <= 0) {
        windRibbons.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = "#7cf6ff";
      ctx.globalAlpha = seg.life * 0.45;
      ctx.lineWidth = 3 * seg.life;
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLongPressCharge(now) {
    if (!pointer.isDown || pointer.movedDist > 18) return;
    const heldMs = now - pointer.downTime;
    if (heldMs < 140) return;

    const progress = clamp((heldMs - 140) / 360, 0, 1);
    const radius = lerp(12, 34, progress);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = progress >= 1 ? "#ffd166" : "#ff77e9";
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.45 + progress * 0.5;
    ctx.beginPath();
    ctx.arc(pointer.downX, pointer.downY, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    ctx.stroke();

    const orb = getGlowSprite(progress >= 1 ? "#ffd166" : "#ff4fd8", false);
    const orbSize = lerp(20, 44, progress);
    ctx.drawImage(orb, pointer.downX - orbSize * 0.5, pointer.downY - orbSize * 0.5, orbSize, orbSize);
    ctx.restore();
  }

  function updateAndDrawParticles(dt) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += (p.vx + globalWind * 0.35) * dt;
      p.y += p.vy * dt;
      p.vy += 12 * dt;
      p.vx *= 0.985;
      p.life -= p.decay * dt;

      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }

      const size = p.size * 5 * p.life;
      const sprite = getGlowSprite(p.color, false);
      ctx.globalAlpha = clamp(p.life, 0, 1);
      ctx.drawImage(sprite, p.x - size * 0.5, p.y - size * 0.5, size, size);
    }
    ctx.restore();
  }

  function updateAndDrawRipples(dt) {
    ctx.save();
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.radius += 78 * dt;
      r.alpha -= 1.25 * dt;
      if (r.alpha <= 0) {
        ripples.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = clamp(r.alpha, 0, 1);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function findTappedFlower(x, y) {
    let best = null;
    let bestDist = 38;
    for (let i = flowers.length - 1; i >= 0; i--) {
      const f = flowers[i];
      if (!f.bloomed) continue;
      const d = Math.hypot(x - f.headX, y - f.headY);
      if (d < bestDist) {
        bestDist = d;
        best = f;
      }
    }
    return best;
  }

  function plantFlowerAt(x, y, isQueen = false) {
    if (flowers.length >= MAX_FLOWERS) {
      const idx = flowers.findIndex((f) => f.isUserPlanted);
      if (idx !== -1) flowers.splice(idx, 1);
    }

    const nowElapsed = (performance.now() - gardenStartTime) / 1000;
    const palettes = currentTheme().palettes;
    const palette = palettes[Math.floor(Math.random() * palettes.length)];
    const sizeMult = width < 640 ? 0.85 : 1;

    const newFlower = buildFlower({
      x,
      targetY: clamp(y, height * 0.18, height * 0.86),
      delay: nowElapsed,
      scale: (isQueen ? 1.38 : rand(0.84, 1.12)) * sizeMult,
      species: isQueen ? "lotus" : null,
      palette,
      stemGrowDuration: isQueen ? 1.15 : rand(0.9, 1.3),
      bloomDuration: isQueen ? 1.1 : rand(0.8, 1.15),
      isQueen,
    });
    newFlower.isUserPlanted = true;
    flowers.push(newFlower);
    flowers.sort((a, b) => a.targetY - b.targetY);

    ripples.push({ x, y, radius: 4, alpha: 0.95, color: palette.glow });
    spawnPollenBurst(x, y, palette.tip, isQueen ? 18 : 9);

    if (isQueen) {
      playChord([0, 2, 4], 0.06);
      showToast("Queen Lotus bloomed ✨", 2000);
    } else {
      playChime(null, 0.05);
    }
  }

  function switchTheme() {
    currentThemeIndex = (currentThemeIndex + 1) % THEMES.length;
    const theme = currentTheme();
    document.body.dataset.theme = theme.id;
    buildStaticBackground();

    // Update existing flowers smoothly to match the new mood
    for (let i = 0; i < flowers.length; i++) {
      flowers[i].palette = theme.palettes[i % theme.palettes.length];
    }
    showToast(`Mood: ${theme.label} 🎨`, 2200);
  }

  async function saveSnapshot() {
    const snap = document.createElement("canvas");
    snap.width = canvas.width;
    snap.height = canvas.height;
    const sCtx = snap.getContext("2d");
    sCtx.drawImage(canvas, 0, 0);

    // Subtle signature watermark on saved wallpaper
    sCtx.save();
    sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sCtx.font = "italic 500 16px 'Cormorant Garamond', Georgia, serif";
    sCtx.fillStyle = "rgba(255, 224, 248, 0.72)";
    sCtx.textAlign = "center";
    const label = displayName ? `For ${displayName} ♥` : "A Little Night Garden ♥";
    sCtx.fillText(label, width * 0.5, height - 22);
    sCtx.restore();

    snap.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], "neon-flower-garden.png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: "Neon Flower Garden",
          });
          showToast("Garden shared/saved 📸", 2200);
          return;
        } catch {
          // User cancelled or share unsupported -> fallback to download
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "neon-flower-garden.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast("Saved garden snapshot 📸", 2200);
    }, "image/png");
  }

  function updateSoundLabel() {
    const compact = width < 640;
    soundBtn.querySelector(".btn-label").textContent = compact
      ? soundEnabled
        ? "On"
        : "Off"
      : soundEnabled
        ? "Sound: On"
        : "Sound: Off";
  }

  function startGardenFromIntro() {
    if (gardenStarted) return;
    gardenStarted = true;
    introOverlay.classList.add("dismissed");
    topBar.classList.add("ready");

    // Unlock audio on user tap
    soundEnabled = true;
    soundBtn.classList.add("active");
    updateSoundLabel();
    ensureAudio();
    playChord([0, 2, 4, 5], 0.055);
    nextAmbientNoteTime = performance.now() + 2600;

    ripples.push({ x: width * 0.5, y: height * 0.52, radius: 10, alpha: 0.95, color: "#ff4fd8" });
    spawnPollenBurst(width * 0.5, height * 0.52, "#9cf9ff", 18);

    resetGarden();
  }

  // Intro triggers
  introOverlay.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startGardenFromIntro();
  });
  introOverlay.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      startGardenFromIntro();
    }
  });

  // Resize listener
  window.addEventListener("resize", () => {
    const prevW = width || 1;
    const prevH = height || 1;
    resize();
    const scaleX = width / prevW;
    const scaleY = height / prevH;

    for (let i = 0; i < flowers.length; i++) {
      const f = flowers[i];
      f.x0 *= scaleX;
      f.y0 = height + 8;
      f.targetX *= scaleX;
      f.targetY = clamp(f.targetY * scaleY, height * 0.18, height * 0.86);
    }

    createStars();
    createGrass();
    createFireflies();
    updateSoundLabel();
  });

  // Canvas interactions (tap flower -> whisper, tap moon -> shooting star, swipe -> wind, hold -> Queen bloom)
  canvas.addEventListener("pointerdown", (e) => {
    if (!gardenStarted) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.lastX = e.clientX;
    pointer.lastY = e.clientY;
    pointer.downX = e.clientX;
    pointer.downY = e.clientY;
    pointer.downTime = performance.now();
    pointer.movedDist = 0;
    pointer.isDown = true;
    pointer.active = true;
  });

  canvas.addEventListener("pointermove", (e) => {
    const dx = e.clientX - pointer.lastX;
    const dy = e.clientY - pointer.lastY;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;

    if (pointer.isDown) {
      pointer.movedDist += Math.hypot(dx, dy);
    }

    // Highlight heart constellation when near it
    if (heartConstellation.length > 0) {
      const hc = heartConstellation[0];
      if (Math.hypot(e.clientX - hc.x, e.clientY - (hc.y + 20)) < 110) {
        constellationHighlight = Math.min(1, constellationHighlight + 0.18);
      }
    }

    // Swipe / fast drag creates neon wind gust
    const speed = Math.hypot(dx, dy);
    const now = performance.now();
    if ((pointer.isDown || speed > 22) && speed > 7 && now - pointer.lastWindTime > 24) {
      pointer.lastWindTime = now;
      globalWind = clamp(globalWind + dx * 0.48, -42, 42);
      if (pointer.lastX > -900) {
        windRibbons.push({
          x1: pointer.lastX,
          y1: pointer.lastY,
          x2: e.clientX,
          y2: e.clientY,
          life: 1,
        });
      }
    }

    if (now - pointer.lastSparkTime > 55) {
      pointer.lastSparkTime = now;
      if (particles.length >= MAX_PARTICLES) particles.shift();
      particles.push({
        x: e.clientX + rand(-4, 4),
        y: e.clientY + rand(-4, 4),
        vx: rand(-14, 14),
        vy: rand(-22, -4),
        life: 0.72,
        decay: 1.5,
        size: rand(1.4, 2.4),
        color: Math.random() > 0.5 ? "#5efce8" : "#ff85e1",
      });
    }

    pointer.lastX = e.clientX;
    pointer.lastY = e.clientY;
  });

  canvas.addEventListener("pointerup", (e) => {
    if (!gardenStarted || !pointer.isDown) return;
    pointer.isDown = false;

    const heldMs = performance.now() - pointer.downTime;
    if (pointer.movedDist > 22) return; // was a wind swipe

    // 1. Check Moon tap -> shooting star & wish!
    if (Math.hypot(e.clientX - moonPos.x, e.clientY - moonPos.y) < 42) {
      spawnShootingStar(moonPos.x - 16, moonPos.y + 8);
      playChord([4, 5, 6], 0.05);
      const wish = GARDEN_CONFIG.moonWishes[wishIndex % GARDEN_CONFIG.moonWishes.length];
      wishIndex++;
      showToast(wish, 2800);
      return;
    }

    // 2. Check Heart Constellation tap
    if (heartConstellation.length > 0) {
      const hc = heartConstellation[0];
      if (Math.hypot(e.clientX - hc.x, e.clientY - (hc.y + 20)) < 75) {
        constellationHighlight = 1;
        spawnPollenBurst(hc.x, hc.y + 18, "#ffe4fa", 14);
        playChord([2, 4, 6], 0.05);
        showToast("A heart written in the stars ♥", 2400);
        return;
      }
    }

    // 3. Long press -> Queen Lotus!
    if (heldMs >= 450) {
      plantFlowerAt(e.clientX, e.clientY, true);
      return;
    }

    // 4. Tap existing bloomed flower -> reveal secret love note!
    const hitFlower = findTappedFlower(e.clientX, e.clientY);
    if (hitFlower) {
      showWhisper(hitFlower.secretNote, hitFlower.headX, hitFlower.headY);
      spawnPollenBurst(hitFlower.headX, hitFlower.headY, hitFlower.palette.tip, 10);
      ripples.push({
        x: hitFlower.headX,
        y: hitFlower.headY,
        radius: 6,
        alpha: 0.85,
        color: hitFlower.palette.glow,
      });
      playChime(null, 0.06);
      return;
    }

    // 5. Otherwise plant a new flower
    plantFlowerAt(e.clientX, e.clientY, false);
  });

  canvas.addEventListener("pointercancel", () => {
    pointer.isDown = false;
    pointer.active = false;
  });

  canvas.addEventListener("pointerleave", () => {
    pointer.active = false;
    pointer.isDown = false;
  });

  // Top bar button listeners
  toggleNoteBtn.addEventListener("click", () => {
    noteManuallyToggled = true;
    if (messageCard.classList.contains("visible") && !messageCard.classList.contains("hidden")) {
      messageCard.classList.remove("visible");
      messageCard.classList.add("hidden");
    } else {
      messageCard.classList.remove("hidden");
      messageCard.classList.add("visible");
    }
  });

  closeCardBtn.addEventListener("click", () => {
    noteManuallyToggled = true;
    messageCard.classList.remove("visible");
    messageCard.classList.add("hidden");
  });

  themeBtn.addEventListener("click", switchTheme);
  saveBtn.addEventListener("click", saveSnapshot);

  soundBtn.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    soundBtn.classList.toggle("active", soundEnabled);
    updateSoundLabel();
    if (soundEnabled) {
      ensureAudio();
      playChime(2, 0.07);
      nextAmbientNoteTime = performance.now() + 1800;
    }
  });

  rebloomBtn.addEventListener("click", () => {
    resetGarden();
    if (soundEnabled) playChord([1, 3, 5], 0.055);
  });

  // Periodic ambient shooting stars
  let nextAmbientStarTime = performance.now() + 1400;

  // Main animation loop
  let lastFrame = performance.now();
  function animate(now) {
    const dt = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;
    const time = now / 1000;
    const elapsed = (now - gardenStartTime) / 1000;

    // Gentle decay on swipe wind
    globalWind *= Math.pow(0.08, dt);

    // Frequent dreamy shooting stars (including occasional twin stars)
    if (now > nextAmbientStarTime) {
      nextAmbientStarTime = now + rand(4200, 7800);
      spawnShootingStar();
      if (Math.random() > 0.65) {
        setTimeout(() => spawnShootingStar(), 280);
      }
    }

    // Soft ambient music-box melody loop when sound is enabled
    if (gardenStarted && soundEnabled && now > nextAmbientNoteTime) {
      nextAmbientNoteTime = now + rand(1700, 2600);
      playChime(null, 0.024, 2.1);
    }

    drawBackground(time, dt);
    updateAndDrawShootingStars(dt);

    if (gardenStarted) {
      drawGrass(elapsed, time);
      drawFlowers(elapsed, time, dt);
      drawLongPressCharge(now);
    }

    updateAndDrawFireflies(dt, time);
    updateAndDrawWindRibbons(dt);
    updateAndDrawParticles(dt);
    updateAndDrawRipples(dt);

    requestAnimationFrame(animate);
  }

  // Initialize sky & ambient backdrop while intro seed waits
  resize();
  updateSoundLabel();
  createStars();
  createGrass();
  createFireflies();
  requestAnimationFrame(animate);
})();
