/* ============================================
   TERMIZ STATION SCADA SYSTEM — MAIN LOGIC
   Interactive SCADA/HMI Control System
   ============================================ */

'use strict';

// ============ DATA MODELS ============

/**
 * Track segment states: 'free', 'occupied', 'route', 'selected'
 * Each track has: id, state, connectedSignals, connectedSwitches
 */
const TrackState = {
  FREE: 'free',
  OCCUPIED: 'occupied',
  ROUTE: 'route',
  SELECTED: 'selected'
};

// All track segment IDs and their initial state
const tracks = {};
const switches = {};
const signals = {};

// System state
const systemState = {
  mode: 'manual',       // 'manual' or 'auto'
  running: false,       // sim running?
  simInterval: null,    // setInterval ref
  autoInterval: null,   // auto-mode interval
  currentRoute: [],     // array of track IDs in current route
  trainPosition: -1,    // index in currentRoute
  trainMoving: false,
  alarmActive: false,
};

// ============ TOPOLOGY GRAPH ============
// Adjacency list for route finding
// Each node = a track section, edges = connections via switches

const topology = {
  // Main through tracks
  'I_L':   { neighbors: ['I_C'], y: 140 },
  'I_C':   { neighbors: ['I_L', 'I_R'], y: 140 },
  'I_R':   { neighbors: ['I_C'], y: 140 },
  'II_L':  { neighbors: ['II_C', '3_LS', '4_LS', '5_LS', '6_LS', '7_LS', '8_LS'], y: 180 },
  'II_C':  { neighbors: ['II_L', 'II_R', '3_LS', '4_LS', '5_LS', '6_LS', '7_LS', '8_LS'], y: 180 },
  'II_R':  { neighbors: ['II_C', '3_RS', '4_RS', '5_RS', '6_RS', '7_RS', '8_RS'], y: 180 },
  // Side tracks — left switches
  '3_LS':  { neighbors: ['II_L', 'II_C', '3'], y: 195 },
  '4_LS':  { neighbors: ['II_L', 'II_C', '4'], y: 212 },
  '5_LS':  { neighbors: ['II_L', 'II_C', '5'], y: 230 },
  '6_LS':  { neighbors: ['II_L', 'II_C', '6'], y: 247 },
  '7_LS':  { neighbors: ['II_L', 'II_C', '7'], y: 265 },
  '8_LS':  { neighbors: ['II_L', 'II_C', '8'], y: 282 },
  // Side tracks — center
  '3':     { neighbors: ['3_LS', '3_RS'], y: 210 },
  '4':     { neighbors: ['4_LS', '4_RS'], y: 245 },
  '5':     { neighbors: ['5_LS', '5_RS'], y: 280 },
  '6':     { neighbors: ['6_LS', '6_RS'], y: 315 },
  '7':     { neighbors: ['7_LS', '7_RS'], y: 350 },
  '8':     { neighbors: ['8_LS', '8_RS'], y: 385 },
  // Side tracks — right switches
  '3_RS':  { neighbors: ['3', 'II_R', '9_S'], y: 195 },
  '4_RS':  { neighbors: ['4', 'II_R'], y: 212 },
  '5_RS':  { neighbors: ['5', 'II_R'], y: 230 },
  '6_RS':  { neighbors: ['6', 'II_R'], y: 247 },
  '7_RS':  { neighbors: ['7', 'II_R'], y: 265 },
  '8_RS':  { neighbors: ['8', 'II_R'], y: 282 },
  // Cargo tracks
  '9_S':   { neighbors: ['3_RS', '9', '10_S'], y: 227 },
  '9':     { neighbors: ['9_S'], y: 245 },
  '10_S':  { neighbors: ['9_S', '10', '11_S'], y: 262 },
  '10':    { neighbors: ['10_S'], y: 280 },
  '11_S':  { neighbors: ['10_S', '11', '12_S'], y: 297 },
  '11':    { neighbors: ['11_S'], y: 315 },
  '12_S':  { neighbors: ['11_S', '12'], y: 332 },
  '12':    { neighbors: ['12_S'], y: 350 },
};

// Signal → Track mapping (which tracks a signal guards)
const signalTrackMap = {
  'CH1': ['I_L', 'I_C'],      // Entry signal left, track I
  'CH2': ['II_L', 'II_C'],    // Entry signal left, track II
  'N1':  ['I_R', 'I_C'],      // Entry signal right, track I
  'N2':  ['II_R', 'II_C'],    // Entry signal right, track II
  'NP1': ['I_C', 'I_L'],      // Exit signal left, track I
  'NP2': ['II_C', 'II_L'],    // Exit signal left, track II
  'NP3': ['I_C', 'I_R'],      // Exit signal right, track I
  'NP4': ['II_C', 'II_R'],    // Exit signal right, track II
  'M3':  ['3'],
  'M4':  ['4'],
  'M5':  ['5'],
  'M6':  ['6'],
  'M7':  ['7'],
  'M8':  ['8'],
};

// Route definitions: signal → track mappings for route building
const routeDefinitions = {
  // From left entry to station tracks
  'CH1_I':  ['I_L', 'I_C'],
  'CH1_II': ['I_L', 'I_C'], // Can't go to II from CH1 directly (main I)
  'CH2_I':  ['II_L', 'II_C'], // wrong mapping, CH2 is track II
  'CH2_II': ['II_L', 'II_C'],
  'CH2_3':  ['II_L', '3_LS', '3'],
  'CH2_4':  ['II_L', '4_LS', '4'],
  'CH2_5':  ['II_L', '5_LS', '5'],
  'CH2_6':  ['II_L', '6_LS', '6'],
  'CH2_7':  ['II_L', '7_LS', '7'],
  'CH2_8':  ['II_L', '8_LS', '8'],
  // From right entry to station tracks
  'N1_I':   ['I_R', 'I_C'],
  'N2_II':  ['II_R', 'II_C'],
  'N2_3':   ['II_R', '3_RS', '3'],
  'N2_4':   ['II_R', '4_RS', '4'],
  'N2_5':   ['II_R', '5_RS', '5'],
  'N2_6':   ['II_R', '6_RS', '6'],
  'N2_7':   ['II_R', '7_RS', '7'],
  'N2_8':   ['II_R', '8_RS', '8'],
};

// ============ INITIALIZATION ============

document.addEventListener('DOMContentLoaded', () => {
  initTracks();
  initSwitches();
  initSignals();
  initControlPanel();
  initClock();
  addLog('Тизим ишга тушди', 'info');
  addLog('Қўллама режим фаоллаштирилди', 'info');
});

/**
 * Initialize all track segments from SVG
 */
function initTracks() {
  const trackElements = document.querySelectorAll('.track-segment');
  trackElements.forEach(el => {
    const id = el.dataset.track;
    tracks[id] = {
      id,
      state: TrackState.FREE,
      element: el
    };

    // Click handler — toggle state in manual mode
    el.addEventListener('click', () => {
      if (systemState.mode === 'manual') {
        toggleTrackState(id);
      }
    });

    // Hover tooltip
    el.addEventListener('mouseenter', (e) => showTooltip(e, `Йўл: ${formatTrackName(id)} | Ҳолат: ${getStateLabel(tracks[id].state)}`));
    el.addEventListener('mousemove', moveTooltip);
    el.addEventListener('mouseleave', hideTooltip);
  });
}

/**
 * Initialize switch elements
 */
function initSwitches() {
  const switchElements = document.querySelectorAll('.switch-element');
  switchElements.forEach(el => {
    const id = el.dataset.switch;
    switches[id] = {
      id,
      state: 'normal', // 'normal' or 'reverse'
      element: el
    };

    el.addEventListener('click', () => {
      toggleSwitch(id);
    });

    el.addEventListener('mouseenter', (e) => showTooltip(e, `Стрелка С${id} | Ҳолат: ${switches[id].state === 'normal' ? 'ТЎҒРИ' : 'ТЕСКАРИ'}`));
    el.addEventListener('mousemove', moveTooltip);
    el.addEventListener('mouseleave', hideTooltip);
  });
}

/**
 * Initialize signal lights
 */
function initSignals() {
  const signalElements = document.querySelectorAll('.signal-light');
  signalElements.forEach(el => {
    const id = el.dataset.signal;
    signals[id] = {
      id,
      state: 'green', // 'green', 'red', 'yellow'
      element: el
    };

    el.addEventListener('click', () => {
      toggleSignal(id);
    });

    el.addEventListener('mouseenter', (e) => showTooltip(e, `Сигнал ${id} | Ҳолат: ${signals[id].state.toUpperCase()}`));
    el.addEventListener('mousemove', moveTooltip);
    el.addEventListener('mouseleave', hideTooltip);
  });
}

// ============ TRACK MANAGEMENT ============

/**
 * Cycle track state: free → occupied → free
 */
function toggleTrackState(trackId) {
  const track = tracks[trackId];
  if (!track) return;

  if (track.state === TrackState.FREE) {
    setTrackState(trackId, TrackState.OCCUPIED);
  } else if (track.state === TrackState.OCCUPIED) {
    setTrackState(trackId, TrackState.FREE);
  } else if (track.state === TrackState.ROUTE) {
    setTrackState(trackId, TrackState.OCCUPIED);
  } else {
    setTrackState(trackId, TrackState.FREE);
  }
}

/**
 * Set track to a specific state and update visual
 */
function setTrackState(trackId, state) {
  const track = tracks[trackId];
  if (!track) return;

  const prevState = track.state;
  track.state = state;
  const el = track.element;

  // Remove all state classes
  el.classList.remove('free', 'occupied', 'route', 'selected');
  el.classList.add(state);

  // Update connected signals
  updateSignalsForTrack(trackId);

  // Log state change
  if (prevState !== state) {
    const type = state === TrackState.OCCUPIED ? 'warning' : 'info';
    addLog(`${formatTrackName(trackId)}: ${getStateLabel(prevState)} → ${getStateLabel(state)}`, type);
  }

  // Check for alarm conditions
  checkAlarms();
}

/**
 * Update signals based on track states
 */
function updateSignalsForTrack(trackId) {
  for (const [sigId, guardedTracks] of Object.entries(signalTrackMap)) {
    if (guardedTracks.includes(trackId)) {
      updateSignalState(sigId);
    }
  }
}

/**
 * Auto-compute signal state based on guarded tracks
 */
function updateSignalState(signalId) {
  const guardedTracks = signalTrackMap[signalId];
  if (!guardedTracks) return;

  let anyOccupied = false;
  let anyRoute = false;

  for (const tId of guardedTracks) {
    if (tracks[tId]) {
      if (tracks[tId].state === TrackState.OCCUPIED) anyOccupied = true;
      if (tracks[tId].state === TrackState.ROUTE) anyRoute = true;
    }
  }

  if (anyOccupied) {
    setSignalState(signalId, 'red');
  } else if (anyRoute) {
    setSignalState(signalId, 'yellow');
  } else {
    setSignalState(signalId, 'green');
  }
}

// ============ SWITCH MANAGEMENT ============

/**
 * Toggle switch between normal and reverse
 */
function toggleSwitch(switchId) {
  const sw = switches[switchId];
  if (!sw) return;

  sw.state = sw.state === 'normal' ? 'reverse' : 'normal';

  // Visual: rotate the switch handle
  const handle = sw.element.querySelector('.switch-handle');
  if (sw.state === 'reverse') {
    handle.setAttribute('transform', `rotate(45, ${handle.getAttribute('x1') ? ((parseFloat(handle.getAttribute('x1')) + parseFloat(handle.getAttribute('x2'))) / 2) : 0}, ${handle.getAttribute('y1') || 0})`);
    handle.style.stroke = '#ff9100';
  } else {
    handle.setAttribute('transform', '');
    handle.style.stroke = '';
  }

  addLog(`Стрелка С${switchId}: ${sw.state === 'normal' ? 'ТЎҒРИ' : 'ТЕСКАРИ'}`, 'info');
}

// ============ SIGNAL MANAGEMENT ============

/**
 * Toggle signal manually
 */
function toggleSignal(signalId) {
  const sig = signals[signalId];
  if (!sig) return;

  const states = ['green', 'red', 'yellow'];
  const idx = states.indexOf(sig.state);
  const newState = states[(idx + 1) % states.length];

  setSignalState(signalId, newState);
  addLog(`Сигнал ${signalId}: ${newState.toUpperCase()}`, newState === 'red' ? 'error' : 'info');
}

/**
 * Set signal to a specific state
 */
function setSignalState(signalId, state) {
  const sig = signals[signalId];
  if (!sig) return;

  sig.state = state;
  const lamps = sig.element.querySelectorAll('.signal-lamp');

  // Top lamp and bottom lamp
  if (lamps.length >= 2) {
    lamps[0].classList.remove('green', 'red', 'yellow', 'off');
    lamps[1].classList.remove('green', 'red', 'yellow', 'off');

    if (state === 'green') {
      lamps[0].classList.add('green');
      lamps[1].classList.add('off');
    } else if (state === 'red') {
      lamps[0].classList.add('off');
      lamps[1].classList.add('red');
    } else if (state === 'yellow') {
      lamps[0].classList.add('yellow');
      lamps[1].classList.add('off');
    }
  }
}

// ============ ROUTE BUILDING ============

/**
 * Build route from selected start signal to destination track
 */
function buildRoute() {
  const startSig = document.getElementById('route-start').value;
  const endTrack = document.getElementById('route-end').value;

  if (!startSig || !endTrack) {
    addLog('Маршрут: бошланиш ва тугаш танланг', 'warning');
    triggerAlarm('Маршрут танланмади');
    return;
  }

  // Clear previous route
  clearRoute();

  // Find route
  const routeKey = `${startSig}_${endTrack}`;
  let routeTracks = routeDefinitions[routeKey];

  // If no predefined route, try to build one
  if (!routeTracks) {
    routeTracks = findRoute(startSig, endTrack);
  }

  if (!routeTracks || routeTracks.length === 0) {
    addLog(`Маршрут ${startSig} → ${endTrack} топилмади`, 'error');
    triggerAlarm('Маршрут топилмади');
    return;
  }

  // Check if any track in route is occupied
  for (const tId of routeTracks) {
    if (tracks[tId] && tracks[tId].state === TrackState.OCCUPIED) {
      addLog(`Маршрут банд: ${formatTrackName(tId)} банд`, 'error');
      triggerAlarm(`${formatTrackName(tId)} банд!`);
      return;
    }
  }

  // Set route
  systemState.currentRoute = routeTracks;
  for (const tId of routeTracks) {
    setTrackState(tId, TrackState.ROUTE);
  }

  addLog(`Маршрут қурилди: ${startSig} → ${endTrack} йўл (${routeTracks.length} бўлим)`, 'info');
}

/**
 * Simple route finder for unmapped routes
 */
function findRoute(startSignal, endTrack) {
  // Map entry signals to starting track segments
  const signalStartMap = {
    'CH1': 'I_L',
    'CH2': 'II_L',
    'N1':  'I_R',
    'N2':  'II_R'
  };

  // Map destination track names to track center segments
  const destMap = {
    'I': 'I_C',
    'II': 'II_C',
    '3': '3',
    '4': '4',
    '5': '5',
    '6': '6',
    '7': '7',
    '8': '8'
  };

  const startNode = signalStartMap[startSignal];
  const endNode = destMap[endTrack];

  if (!startNode || !endNode) return null;

  // BFS through topology
  const visited = new Set();
  const queue = [[startNode, [startNode]]];
  visited.add(startNode);

  while (queue.length > 0) {
    const [current, path] = queue.shift();
    if (current === endNode) return path;

    const neighbors = topology[current]?.neighbors || [];
    for (const next of neighbors) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([next, [...path, next]]);
      }
    }
  }

  return null;
}

/**
 * Clear current route
 */
function clearRoute() {
  for (const tId of systemState.currentRoute) {
    if (tracks[tId] && tracks[tId].state === TrackState.ROUTE) {
      setTrackState(tId, TrackState.FREE);
    }
  }
  systemState.currentRoute = [];
  systemState.trainPosition = -1;
  hideTrain();
  addLog('Маршрут тозаланди', 'info');
}

// ============ TRAIN SIMULATION ============

/**
 * Start train movement on current route
 */
function startSimulation() {
  if (systemState.currentRoute.length === 0) {
    addLog('Симуляция: аввал маршрут қуринг', 'warning');
    triggerAlarm('Маршрут йўқ');
    return;
  }

  if (systemState.trainMoving) {
    addLog('Симуляция: поезд аллақачон ҳаракатда', 'warning');
    return;
  }

  systemState.running = true;
  systemState.trainMoving = true;
  systemState.trainPosition = 0;

  updateStatusIndicator('status-sim', 'on', 'ФАОЛ');

  addLog('Поезд ҳаракатга тушди', 'info');

  // Move train block by block
  systemState.simInterval = setInterval(() => {
    moveTrain();
  }, 1500);
}

/**
 * Move train one step along the route
 */
function moveTrain() {
  const route = systemState.currentRoute;
  const pos = systemState.trainPosition;

  if (pos >= route.length) {
    // Train reached end
    stopSimulation();
    addLog('Поезд мақсадга етди', 'info');
    return;
  }

  // Previous block returns to route state (yellow) then free after delay
  if (pos > 0) {
    const prevId = route[pos - 1];
    setTrackState(prevId, TrackState.ROUTE);
    setTimeout(() => {
      if (tracks[prevId] && tracks[prevId].state === TrackState.ROUTE) {
        setTrackState(prevId, TrackState.FREE);
      }
    }, 2000);
  }

  // Current block turns red (occupied)
  const currentId = route[pos];
  setTrackState(currentId, TrackState.OCCUPIED);

  // Show train indicator on SVG
  showTrain(currentId);

  systemState.trainPosition++;
}

/**
 * Show train rectangle on the specified track
 */
function showTrain(trackId) {
  const train = document.getElementById('train-block');
  const trackEl = tracks[trackId]?.element;
  if (!train || !trackEl) return;

  // Get track midpoint
  const x1 = parseFloat(trackEl.getAttribute('x1'));
  const y1 = parseFloat(trackEl.getAttribute('y1'));
  const x2 = parseFloat(trackEl.getAttribute('x2'));
  const y2 = parseFloat(trackEl.getAttribute('y2'));

  const mx = (x1 + x2) / 2 - 15;
  const my = (y1 + y2) / 2 - 4;

  train.setAttribute('x', mx);
  train.setAttribute('y', my);
  train.style.display = 'block';
}

function hideTrain() {
  const train = document.getElementById('train-block');
  if (train) {
    train.style.display = 'none';
    train.setAttribute('x', -100);
    train.setAttribute('y', -100);
  }
}

/**
 * Stop train simulation
 */
function stopSimulation() {
  systemState.trainMoving = false;
  systemState.running = false;
  if (systemState.simInterval) {
    clearInterval(systemState.simInterval);
    systemState.simInterval = null;
  }
  hideTrain();
  updateStatusIndicator('status-sim', 'on', 'ТАЙЁР');
  addLog('Симуляция тўхтатилди', 'info');
}

/**
 * Reset entire system to initial state
 */
function resetSystem() {
  // Stop everything
  stopSimulation();
  stopAutoMode();

  // Reset all tracks
  for (const id in tracks) {
    setTrackState(id, TrackState.FREE);
  }

  // Reset all switches
  for (const id in switches) {
    switches[id].state = 'normal';
    const handle = switches[id].element.querySelector('.switch-handle');
    if (handle) {
      handle.setAttribute('transform', '');
      handle.style.stroke = '';
    }
  }

  // Reset all signals to green
  for (const id in signals) {
    setSignalState(id, 'green');
  }

  // Reset route
  systemState.currentRoute = [];
  systemState.trainPosition = -1;
  systemState.alarmActive = false;

  // Reset status indicators
  updateStatusIndicator('status-system', 'on', 'ON');
  updateStatusIndicator('status-conn', 'on', 'АКТИВ');
  updateStatusIndicator('status-alarm', 'off', 'ЙЎҚ');
  updateStatusIndicator('status-sim', 'on', 'ТАЙЁР');

  // Reset route selectors
  document.getElementById('route-start').value = '';
  document.getElementById('route-end').value = '';

  // Clear log
  document.getElementById('event-log').innerHTML = '';

  addLog('Тизим сброс қилинди', 'info');
}

// ============ AUTO MODE ============

/**
 * Start auto mode — randomly activate tracks and simulate trains
 */
function startAutoMode() {
  if (systemState.autoInterval) return;

  systemState.mode = 'auto';
  document.getElementById('btn-auto').classList.add('active');
  document.getElementById('btn-manual').classList.remove('active');

  addLog('Автомат режим фаоллаштирилди', 'info');

  // Auto mode: periodically pick a random route and simulate
  systemState.autoInterval = setInterval(() => {
    autoPickRouteAndRun();
  }, 8000);

  // Immediately start one
  autoPickRouteAndRun();
}

function autoPickRouteAndRun() {
  if (systemState.trainMoving) return;

  // Pick random start
  const starts = ['CH1', 'CH2', 'N1', 'N2'];
  const ends = ['I', 'II', '3', '4', '5', '6', '7', '8'];

  const startSig = starts[Math.floor(Math.random() * starts.length)];
  const endTrack = ends[Math.floor(Math.random() * ends.length)];

  document.getElementById('route-start').value = startSig;
  document.getElementById('route-end').value = endTrack;

  buildRoute();

  if (systemState.currentRoute.length > 0) {
    setTimeout(() => startSimulation(), 500);
  }
}

function stopAutoMode() {
  if (systemState.autoInterval) {
    clearInterval(systemState.autoInterval);
    systemState.autoInterval = null;
  }
  systemState.mode = 'manual';
  document.getElementById('btn-manual').classList.add('active');
  document.getElementById('btn-auto').classList.remove('active');
  addLog('Қўллама режим фаоллаштирилди', 'info');
}

// ============ CONTROL PANEL ============

function initControlPanel() {
  // Start button
  document.getElementById('btn-start').addEventListener('click', () => {
    startSimulation();
  });

  // Stop button
  document.getElementById('btn-stop').addEventListener('click', () => {
    stopSimulation();
  });

  // Reset button
  document.getElementById('btn-reset').addEventListener('click', () => {
    resetSystem();
  });

  // Manual mode button
  document.getElementById('btn-manual').addEventListener('click', () => {
    stopAutoMode();
  });

  // Auto mode button
  document.getElementById('btn-auto').addEventListener('click', () => {
    startAutoMode();
  });

  // Route build
  document.getElementById('btn-route').addEventListener('click', () => {
    buildRoute();
  });

  // Clear route
  document.getElementById('btn-clear-route').addEventListener('click', () => {
    clearRoute();
  });
}

// ============ STATUS & ALARMS ============

function updateStatusIndicator(dotId, dotClass, value) {
  const dot = document.getElementById(dotId);
  const val = document.getElementById(dotId + '-val');
  if (dot) {
    dot.className = 'status-dot ' + dotClass;
  }
  if (val) {
    val.textContent = value;
  }
}

function checkAlarms() {
  // Check for any occupied tracks
  let occupiedCount = 0;
  for (const id in tracks) {
    if (tracks[id].state === TrackState.OCCUPIED) occupiedCount++;
  }

  // Trigger alarm if multiple tracks occupied
  if (occupiedCount > 3) {
    triggerAlarm('Кўп йўллар банд: ' + occupiedCount);
  } else if (occupiedCount === 0 && systemState.alarmActive) {
    clearAlarm();
  }
}

function triggerAlarm(message) {
  systemState.alarmActive = true;
  updateStatusIndicator('status-alarm', 'alarm', 'ФАОЛ');
  addLog(`⚠ ОГОҲЛАНТИРИШ: ${message}`, 'error');
}

function clearAlarm() {
  systemState.alarmActive = false;
  updateStatusIndicator('status-alarm', 'off', 'ЙЎҚ');
}

// ============ CLOCK ============

function initClock() {
  updateClock();
  setInterval(updateClock, 1000);
}

function updateClock() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('ru-RU', { hour12: false });
  const dateStr = now.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });

  const clockEl = document.getElementById('clock');
  const dateEl = document.getElementById('date-display');
  if (clockEl) clockEl.textContent = timeStr;
  if (dateEl) dateEl.textContent = dateStr;
}

// ============ EVENT LOG ============

function addLog(message, type = 'info') {
  const log = document.getElementById('event-log');
  if (!log) return;

  const now = new Date();
  const time = now.toLocaleTimeString('ru-RU', { hour12: false });

  const entry = document.createElement('div');
  entry.className = `log-entry log-${type}`;
  entry.innerHTML = `<span class="log-time">[${time}]</span> ${message}`;

  log.insertBefore(entry, log.firstChild);

  // Keep log limited to 50 entries
  while (log.children.length > 50) {
    log.removeChild(log.lastChild);
  }
}

// ============ TOOLTIP ============

function showTooltip(e, text) {
  const tooltip = document.getElementById('tooltip');
  if (!tooltip) return;
  tooltip.textContent = text;
  tooltip.classList.add('visible');
  moveTooltip(e);
}

function moveTooltip(e) {
  const tooltip = document.getElementById('tooltip');
  if (!tooltip) return;
  tooltip.style.left = (e.pageX + 12) + 'px';
  tooltip.style.top = (e.pageY - 10) + 'px';
}

function hideTooltip() {
  const tooltip = document.getElementById('tooltip');
  if (tooltip) tooltip.classList.remove('visible');
}

// ============ HELPERS ============

function formatTrackName(id) {
  const names = {
    'I_L': 'I йўл (чап)',
    'I_C': 'I йўл (марказ)',
    'I_R': 'I йўл (ўнг)',
    'II_L': 'II йўл (чап)',
    'II_C': 'II йўл (марказ)',
    'II_R': 'II йўл (ўнг)',
    '3': '3 йўл', '4': '4 йўл', '5': '5 йўл',
    '6': '6 йўл', '7': '7 йўл', '8': '8 йўл',
    '9': '9 йўл', '10': '10 йўл', '11': '11 йўл', '12': '12 йўл',
    '3_LS': '3 стрелка (чап)', '4_LS': '4 стрелка (чап)',
    '5_LS': '5 стрелка (чап)', '6_LS': '6 стрелка (чап)',
    '7_LS': '7 стрелка (чап)', '8_LS': '8 стрелка (чап)',
    '3_RS': '3 стрелка (ўнг)', '4_RS': '4 стрелка (ўнг)',
    '5_RS': '5 стрелка (ўнг)', '6_RS': '6 стрелка (ўнг)',
    '7_RS': '7 стрелка (ўнг)', '8_RS': '8 стрелка (ўнг)',
    '9_S': '9 стрелка', '10_S': '10 стрелка',
    '11_S': '11 стрелка', '12_S': '12 стрелка',
  };
  return names[id] || id;
}

function getStateLabel(state) {
  const labels = {
    'free': 'БЎSH',
    'occupied': 'БАНД',
    'route': 'МАРШРУТ',
    'selected': 'ТАНЛАНГАН'
  };
  return labels[state] || state;
}
