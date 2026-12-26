/**
 * interactive.js — Geometry Whiteboard Interactive Engine
 * Supports:
 * 1. Infinite-feeling canvas board with per-device zoom (wheel to cursor, 2-finger pinch) & pan
 * 2. Selection tool (move, resize handles, rotate handle, Delete key/button)
 * 3. Pen tab (Pen, Highlighter, Eraser, Rubber, Lasso, Measure Line, 5 colours + custom, 3+ widths)
 * 4. Shapes tab (Rectangle, Ellipse/Circle, Triangle, Diamond with fill, border, width)
 * 5. Lines tab (Straight Line, Arrow with arrowhead, colour & thickness)
 * 6. Geometry Instruments (Protractor with 0-180 & 180-0 + live ray angle, 0-30cm Ruler with mm ticks,
 *    Compass with Needle/Hinge/Pencil + live cm radius (v4.26: hinge ball rotates it with the size
 *    locked, pencil tip resizes it only, legs move it; a full circle comes from swinging it 360°)
 * 7. Frames (Mobile 9:16, Desktop 16:9, Custom size, background colour picker, editable title)
 * 8. Top bar live readouts (Protractor angle, Compass radius, Line length) & Clear Drawings
 * 9. v3: Images (+ picker, drag-drop, paste; compressed before sync; move/resize/rotate/crop),
 *    frames-only PDF export (self-contained PDF writer, no CDN library), and small-group
 *    WebRTC voice call (2-3 peers, signalling over the existing Supabase Broadcast channel)
 * 10. v4: left icon-only toolbar + text box + undo/redo (20), class tabs, cloud save per
 *    room+tab, dark-first theme, input remap (trackpad pan / pinch zoom / right-drag pan),
 *    blank start (no default instruments), trapezium shape, no frame titles, no zoom UI.
 * 11. v4.3: magnetic frame snapping (frames only, Alt disables) + frame lock/colour
 *    via right-click (1-second right-hold to unlock, progress bar, locked flag synced).
 * v4.4: unlock hold 1 s (was 3 s); Select-tool marquee multi-selection; left-drag = marquee,
 *    right-drag = pan; right-click on a multi-selection locks/unlocks/colours all its frames.
 * v4.12: DPR + cached rect smoothness, paced chunked image transfer, protractor/ruler offscreen
 *    caching, 3D shape PDF export, and 6 modular live-teaching additions.
 * v4.27: class-tab switch after a reload loads the tab's own saved
 *    board — a blank board is applied first, then the cloud row for
 *    that room+tab (device backup as fallback); switching never again
 *    copies the current tab's board into the new tab, and a pending
 *    save from the old tab is voided on switch.
 */
(function () {
  'use strict';

  // Scale constant: 30 board pixels = 1.0 cm (3 board pixels = 1 mm)
  const PX_PER_CM = 30;
  const DEG_TO_RAD = Math.PI / 180;
  const RAD_TO_DEG = 180 / Math.PI;

  const canvas = document.getElementById('boardCanvas');
  const ctx = canvas.getContext('2d');

  // Per-device viewport state (NEVER synced so each device controls its own view)
  const viewport = {
    panX: 120,
    panY: 90,
    zoom: 1.0,
    minZoom: 0.1, // v4.29: zoom out to 10% (wishlist item 17)
    maxZoom: 4.0
  };

  // Active tool & sub-options state
  const uiState = {
    activeTab: 'select', // 'select' | 'pen' | 'shapes' | 'lines' | 'frames' | 'instruments' | 'textbox'
    textColor: '#0f172a',
    textSize: 22,
    textFont: 'Inter', // v4.22: default font for new/pasted text boxes
    textBold: false, textItalic: false, textUnderline: false, // v4.22
    penSubTool: 'pen',   // 'pen' | 'highlighter' | 'eraser' | 'rubber' | 'lasso' | 'measure'
    penColor: '#0f172a',
    penWidth: 2,
    eraserSize: 4, // v4.24: whole-stroke eraser size — cursor dot is size x 2 px (4 = today's 8 px dot); hit radius = size x 2.5 px
    rubberSize: 12, // v4.24: partial (rubber) eraser radius in px — the dot shows its footprint (diameter = size x 2)
    lastEraserTool: 'eraser', // v4.25: which eraser the ONE shared size slider edits when a non-eraser tool is active
    shapeType: 'rect',   // legacy stamp type (old saved shapes)
    shapesMode: '2d',    // v6.0: Shapes panel shows '2d' or '3d' options
    geo2dKind: 'rectangle', // v6.0: selected 2D geometry shape
    shapeFill: '#dbeafe',
    shapeNoFill: false,
    shapeStroke: '#1d4ed8',
    shapeStrokeWidth: 3,
    lineType: 'line',    // 'line' | 'arrow' | 'measure'
    drawLineMode: false, // v4: true when a line type was last picked under Shapes, so board drag draws a line
    lineColor: '#0f172a',
    lineWidth: 3,
    lineDashed: false,
    framePreset: '16:9', // '9:16' | '16:9' | 'custom'
    frameBg: '#ffffff',
    framePattern: 'dots', // v5.0: dotted surface is the default ('grid' | 'dots' | 'lined' | 'blank')
    frameTitle: 'Lesson Frame 1',
    frameCustomW: 600,
    frameCustomH: 450,
    snapToRuler: true,
    spacePanning: false,
    panModeToggle: false,
    liveLineLengthCm: 0
  };

  // Shared Board State (Synced across all room peers)
  const board = {
    frames: [
      {
        id: 'frame_default_1',
        type: 'frame',
        x: 60,
        y: 40,
        w: 960,
        h: 540,
        bg: '#ffffff',
        title: 'Desktop Board (16:9) — Triangle & Circle Constructions',
        preset: '16:9',
        locked: false
      }
    ],
    shapes: [],
    shapes3d: [], // v4.10: {id, kind, x, y (centre, world px), size, azimuth, openT, netIndex, faceColors, rotation:0}
    texts: [], // v4: {id, type:'text', x, y, w, h, rotation, text, color, fontSize}
    lines: [],
    images: [], // v3: {id, type:'image', x, y, w, h, rotation, src (compressed data URL)}
    strokes: [], // includes freehand pen/highlighter strokes, drawn compass circles, and measure lines
    instruments: {
      protractor: {
        id: 'inst_protractor',
        visible: false,
        x: 340,
        y: 340,
        rotation: 0,      // baseline angle in degrees
        rayAngle: 55,     // angle in degrees relative to baseline (0..180)
        radius: 210       // 7 cm radius
      },
      ruler: {
        id: 'inst_ruler',
        visible: false,
        x: 130,
        y: 450,
        rotation: 0,      // angle in degrees
        lengthCm: 30,     // 0-30 cm
        heightPx: 54
      },
      compass: {
        id: 'inst_compass',
        visible: false,
        nx: 720,          // needle X
        ny: 280,          // needle Y
        px: 870,          // pencil X (default 150px = 5.0 cm)
        py: 280,          // pencil Y
        color: '#0f172a' // v5.5: default = default pen colour (pencil follows pen colour)
      }
    },
    // v4.12: Spotlight / Reveal Curtain state (synced across peers)
    spotlight: {
      enabled: false,
      frameId: null,
      revealRatio: 0.35 // 0.0 (all covered) .. 1.0 (fully revealed)
    }
  };

  // v4.12: Cached canvas bounding rect so mousemove/wheel never trigger synchronous layout reflow
  let cachedCanvasRect = null;
  function getFastCanvasRect() {
    if (!cachedCanvasRect || cachedCanvasRect.width === 0) {
      cachedCanvasRect = canvas.getBoundingClientRect();
    }
    return cachedCanvasRect;
  }

  // v4.12: Live Laser Pointer trails (ephemeral, never saved to undo/cloud)
  // v4.20: trails last ~2 s (LASER_TRAIL_MS) — was 1.1 s, too short to read while pointing.
  const LASER_TRAIL_MS = 2000;
  const laserTrails = []; // [{ points: [{x, y, ts}], color }]
  let activeLaserTrail = null;
  let laserCleanupRaf = null;
  function scheduleLaserDecay() {
    if (laserCleanupRaf) return;
    const tick = () => {
      const now = performance.now();
      let anyLeft = false;
      for (let i = laserTrails.length - 1; i >= 0; i--) {
        const tr = laserTrails[i];
        tr.points = tr.points.filter((p) => now - p.ts < LASER_TRAIL_MS);
        if (tr.points.length === 0 && tr !== activeLaserTrail) {
          laserTrails.splice(i, 1);
        } else if (tr.points.length > 0) {
          anyLeft = true;
        }
      }
      requestRender();
      if (anyLeft || activeLaserTrail) {
        laserCleanupRaf = requestAnimationFrame(tick);
      } else {
        laserCleanupRaf = null;
      }
    };
    laserCleanupRaf = requestAnimationFrame(tick);
  }

  // Selection & Active Pointer Interaction State
  let selectedObject = null; // { category: 'frame'|'shape'|'line'|'stroke'|'image'|'instrument', id: string }
  // v4.4: marquee multi-selection (per-device; the objects themselves still sync individually)
  let multiSelection = []; // [{category, id}] in marquee order
  let multiActive = false; // true only after a marquee completes; single clicks clear it
  let marquee = null; // {x1,y1,x2,y2} world coords while a marquee drag is in progress
  let lasso = null; // v4.25: [{x,y}] world coords while a lasso drag is in progress
  const UNLOCK_HOLD_MS = 1000; // v4.4: was 3000
  let frameMenuTargets = null; // v4.4: frames the frame menu applies to (single frame or whole selection)
  let interaction = null;    // current pointer/touch action
  let lastPointerSx = null; // v4.29: last pointer screen position (any
  let lastPointerSy = null; // mousemove) — the wheel handler re-runs the
  // drag at this position after panning mid-drag (item 18)
  const activeTouches = new Map();
  let pinchState = null;

  // v3 state: image element cache, crop mode, voice call
  const imageElementCache = new Map(); // id -> { src, el }
  let cropMode = null; // { imageId, startWx, startWy, curWx, curWy } or null
  // v4.3: magnetic frame snapping + frame lock/colour menu state
  let frameSnapGuide = []; // [{x1,y1,x2,y2}] in world coords, drawn while a snap is active
  let altHeld = false; // Alt disables frame snapping for that drag
  let shiftHeld = false; // v5.8: Shift-drag on a 3D shape spins it (plain drag moves)
  let s3dLastClick = null; // v5.8: repeated-click cycling through stacked 3D shapes
  let frameMenuFrameId = null;
  let unlockHold = null; // {frameId, timeout, raf}
  const voiceState = {
    inCall: false,
    micOn: true,
    speakerOn: true,
    localStream: null,
    peers: new Map(), // peerId -> { pc, audioEl }
    joinRetryTimers: [], // v4.19: re-announce timers for voice_join retries
    lastVoiceReannounce: 0 // v4.19: throttle for the unexpected-failure re-announce
  };

  // ---- v4 state: theme, class tabs, undo/redo, cloud save, text editing ----
  function storedTheme() {
    try { return window.localStorage.getItem('geo_wb_theme') || ''; } catch (e) { return ''; }
  }
  let currentTheme = storedTheme() === 'light' ? 'light' : 'dark'; // v4: first open is ALWAYS dark
  function displayColor(c) {
    // Rendering-only readability fix in dark mode: near-black ink becomes near-white.
    if (currentTheme === 'dark' && (c === '#0f172a' || c === '#000000' || c === '#111827')) return '#f1f5f9';
    return c;
  }
  let undoStack = []; // JSON strings of board state, capped at 20
  let redoStack = [];
  let suppressHistory = false;
  let cloudSaveTimer = null;
  let cloudSaveInFlight = false;
  let textEditor = null; // { textarea, obj, isNew }
  // Class tabs: each tab owns a complete board state. Tab switching is PER-DEVICE in v4:
  // students do NOT auto-follow the teacher's tab switch (decision left open for later).
  // v4.1 FIX (cloud save lost on refresh): tab ids must be STABLE across reloads.
  // v4 gave the first tab a fresh 'tab_' + Date.now() id on every page load, so the
  // cloud row key (room, tab) never matched the previous save and load found nothing.
  // The first tab is now always 'tab_class1'; the tab list (id + name) and the active
  // tab are persisted per room in localStorage and restored on room join, BEFORE
  // loadCloudBoard runs. New tabs keep their id on rename (only the name changes).
  function tabsStorageKey(room) { return 'geo_wb_tabs_' + (room || 'noroom'); }
  function defaultClassTabs() { return [{ id: 'tab_class1', name: 'Class 1', state: null }]; }
  let classTabs = defaultClassTabs();
  let activeClassTabId = classTabs[0].id;
  function persistClassTabs() {
    try {
      const r = (window.BoardSync && window.BoardSync.roomCode) ? window.BoardSync.roomCode : '';
      if (!r) return;
      window.localStorage.setItem(tabsStorageKey(r), JSON.stringify({
        tabs: classTabs.map((t) => ({ id: t.id, name: t.name })), active: activeClassTabId
      }));
    } catch (e) {}
    // v4.23: keep the sync layer's tab current — it tags outgoing board
    // content with this tab and drops incoming content for other tabs.
    if (window.BoardSync) window.BoardSync.activeTab = activeClassTabId;
  }
  function restoreClassTabs(room) {
    try {
      if (!room) return;
      const raw = window.localStorage.getItem(tabsStorageKey(room));
      if (!raw) { classTabs = defaultClassTabs(); activeClassTabId = classTabs[0].id; return; }
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.tabs) || !data.tabs.length) return;
      const tabs = data.tabs.filter((t) => t && typeof t.id === 'string' && t.id && typeof t.name === 'string' && t.name.trim())
        .map((t) => ({ id: t.id, name: t.name.trim(), state: null }));
      if (!tabs.length) return;
      classTabs = tabs;
      activeClassTabId = (data.active && tabs.some((t) => t.id === data.active)) ? data.active : tabs[0].id;
    } catch (e) { classTabs = defaultClassTabs(); activeClassTabId = classTabs[0].id; }
    if (window.BoardSync) window.BoardSync.activeTab = activeClassTabId; // v4.23
  }
  function serializeBoard() {
    return JSON.parse(JSON.stringify({
      frames: board.frames, shapes: board.shapes, shapes3d: board.shapes3d || [],
      texts: board.texts || [],
      lines: board.lines, images: board.images, strokes: board.strokes,
      instruments: board.instruments,
      spotlight: board.spotlight || { enabled: false, frameId: null, revealRatio: 0.35 }
    }));
  }
  // @tabs-blank-start
  // v4.27: build the blank board a tab starts from — v4.29: NO frames at
  // all (Rahul adds them himself, wishlist item 15), nothing drawn,
  // instruments hidden. Same shape as the "+ New tab" fresh board below.
  // Pure: takes a serialized board, returns a NEW object; the input is
  // never mutated.
  function blankBoardFrom(serialized, tabId) {
    const fresh = JSON.parse(JSON.stringify(serialized || {}));
    fresh.frames = []; // v4.29: a new tab starts with NO frame (item 15) — the teacher adds frames himself
    fresh.shapes = []; fresh.shapes3d = []; fresh.texts = []; fresh.lines = []; fresh.images = []; fresh.strokes = [];
    fresh.instruments = fresh.instruments || {};
    fresh.instruments.protractor = Object.assign({}, fresh.instruments.protractor, { visible: false });
    fresh.instruments.ruler = Object.assign({}, fresh.instruments.ruler, { visible: false });
    fresh.instruments.compass = Object.assign({}, fresh.instruments.compass, { visible: false });
    return fresh;
  }
  // @tabs-blank-end
  // @tabs-v428-start
  // v4.28: two pure helpers for the two-window fix (wishlist item 12).
  // snapshotHasContent: does a received snapshot carry anything? Same
  // test as boardHasContent(), but over a snapshot object — which may
  // come from an older version and lack instruments, so every access is
  // guarded. Frames alone do not count (a new tab starts with none since v4.29).
  // mergeTabLists: union-merge an incoming tab list into the local one.
  // Local tabs are NEVER dropped through adoption: a fresh window starts
  // with only [Class 1], and its list must never shrink another
  // window's list. Incoming tabs not present are appended (state null);
  // a rename coming in is applied to the matching local tab. Neither
  // input array nor its entries are mutated — renamed entries are
  // shallow-copied with the cached board state carried over.
  function snapshotHasContent(snap) {
    if (!snap) return false;
    const vis = (k) => !!(snap.instruments && snap.instruments[k] && snap.instruments[k].visible);
    return !!((snap.strokes && snap.strokes.length) || (snap.shapes && snap.shapes.length)
      || (snap.shapes3d && snap.shapes3d.length)
      || (snap.lines && snap.lines.length) || (snap.images && snap.images.length)
      || (snap.texts && snap.texts.length)
      || vis('protractor') || vis('ruler') || vis('compass'));
  }
  function mergeTabLists(localTabs, incomingTabs) {
    const local = Array.isArray(localTabs) ? localTabs : [];
    const incoming = Array.isArray(incomingTabs) ? incomingTabs : [];
    const byId = new Map(local.map((t) => [t.id, t]));
    const out = local.map((t) => {
      const inc = incoming.find((x) => x.id === t.id);
      return (inc && inc.name !== t.name) ? Object.assign({}, t, { name: inc.name }) : t;
    });
    for (const t of incoming) {
      if (!byId.has(t.id)) out.push({ id: t.id, name: t.name, state: null });
    }
    return out;
  }
  // @tabs-v428-end
  // @compass-color-v429-start
  // v4.29: the compass colour is LOCAL to each device (wishlist item 14).
  // The pencil point follows this device's own pen colour; a peer's
  // compass moves must never flip it. So the colour is stripped from
  // outgoing compass sync (compassStateForSync) and, wherever an
  // incoming compass state is applied (instrument_update receive,
  // applyBoardState for snapshots / cloud / undo), the local colour is
  // kept (assignCompassKeepingColor). Both helpers are pure, so
  // compass-color-v429-test.js can extract this block verbatim and
  // run it in Node.
  function compassStateForSync(comp) {
    if (!comp) return comp;
    const out = Object.assign({}, comp);
    delete out.color;
    return out;
  }
  function assignCompassKeepingColor(localComp, incoming) {
    if (!localComp || !incoming) return;
    const keep = localComp.color;
    Object.assign(localComp, incoming);
    localComp.color = keep;
  }
  // @compass-color-v429-end
  function applyBoardState(st) {
    if (!st) return;
    suppressHistory = true;
    if (Array.isArray(st.frames)) board.frames = st.frames;
    ensureFrameSeqs(); // v4.8: frames from cloud / snapshot / an old version may lack a number
    if (Array.isArray(st.shapes)) board.shapes = st.shapes;
    if (Array.isArray(st.shapes3d)) board.shapes3d = st.shapes3d; // v4.10
    if (Array.isArray(st.texts)) board.texts = st.texts;
    if (Array.isArray(st.lines)) board.lines = st.lines;
    if (Array.isArray(st.images)) board.images = st.images;
    if (Array.isArray(st.strokes)) board.strokes = st.strokes;
    if (st.instruments) {
      if (st.instruments.protractor) Object.assign(board.instruments.protractor, st.instruments.protractor);
      if (st.instruments.ruler) Object.assign(board.instruments.ruler, st.instruments.ruler);
      if (st.instruments.compass) assignCompassKeepingColor(board.instruments.compass, st.instruments.compass); // v4.29: a snapshot / cloud load / undo must never flip this device's pencil colour (item 14)
    }
    if (st.spotlight) {
      board.spotlight = Object.assign({ enabled: false, frameId: null, revealRatio: 0.35 }, st.spotlight);
    }
    selectedObject = null; multiActive = false; multiSelection = [];
    suppressHistory = false;
    updateReadouts();
    requestRender();
  }
  function pushHistory() {
    if (suppressHistory) return;
    try { undoStack.push(JSON.stringify(serializeBoard())); } catch (e) { return; }
    while (undoStack.length > 20) undoStack.shift();
    redoStack = [];
    updateUndoButtons();
  }
  function updateUndoButtons() {
    const u = document.getElementById('btnUndo');
    const r = document.getElementById('btnRedo');
    if (u) u.classList.toggle('icon-disabled', undoStack.length === 0);
    if (r) r.classList.toggle('icon-disabled', redoStack.length === 0);
  }
  function doUndo() {
    if (!isTeacher()) return; // v4.8: students are view-only
    if (!undoStack.length) { showToast('Nothing to undo'); return; }
    redoStack.push(JSON.stringify(serializeBoard()));
    const prev = JSON.parse(undoStack.pop());
    applyBoardState(prev);
    sendBoardSnapshot(); // v4.7: photos travel chunked, not inside the snapshot
    scheduleCloudSave();
    updateUndoButtons();
    showToast('Undone');
  }
  function doRedo() {
    if (!isTeacher()) return; // v4.8: students are view-only
    if (!redoStack.length) { showToast('Nothing to redo'); return; }
    undoStack.push(JSON.stringify(serializeBoard()));
    const next = JSON.parse(redoStack.pop());
    applyBoardState(next);
    sendBoardSnapshot(); // v4.7: photos travel chunked, not inside the snapshot
    scheduleCloudSave();
    updateUndoButtons();
    showToast('Redone');
  }
  function saveCurrentTabState() {
    const tab = classTabs.find((t) => t.id === activeClassTabId);
    if (tab) tab.state = serializeBoard();
  }
  function renderClassTabs() {
    const bar = document.getElementById('classTabBarInner');
    if (!bar) return;
    // v5.9: the dock Classes icon shows the current class name, so the
    // top-middle tray is gone but the active class is still visible.
    const dockLabel = document.getElementById('classDockLabel');
    const dockBtn = document.getElementById('btnClassTabs');
    const activeTab = classTabs.find((t) => t.id === activeClassTabId);
    if (dockLabel && activeTab) dockLabel.textContent = activeTab.name;
    if (dockBtn && activeTab) dockBtn.title = 'Classes — now: ' + activeTab.name + ' (tap to switch)';

    persistClassTabs(); // v4.1: every tab change (add/rename/close/switch) is persisted per room
    bar.innerHTML = '';
    classTabs.forEach((tab) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'class-tab-btn' + (tab.id === activeClassTabId ? ' active' : '');
      btn.title = 'Switch to ' + tab.name;
      const label = document.createElement('span');
      label.textContent = tab.name;
      btn.appendChild(label);
      btn.addEventListener('click', () => switchClassTab(tab.id));
      // v4.23: students cannot rename or close tabs either (like the
      // + New tab button, v4.8) — their list is adopted from the teacher.
      if (isTeacher()) {
        const ren = document.createElement('span');
        ren.textContent = ' ✎';
        ren.title = 'Rename tab';
        ren.style.cursor = 'pointer';
        ren.addEventListener('click', (e) => {
          e.stopPropagation();
          const nv = window.prompt('Rename class tab:', tab.name);
          if (nv && nv.trim()) { tab.name = nv.trim(); renderClassTabs(); broadcastTabs(); }
        });
        btn.appendChild(ren);
      }
      if (classTabs.length > 1 && isTeacher()) {
        const cl = document.createElement('span');
        cl.textContent = ' ×';
        cl.title = 'Close tab';
        cl.style.cursor = 'pointer';
        cl.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.confirm('Close tab "' + tab.name + '"? Its saved board is kept in cloud save until New board clears it.')) {
            const closedId = tab.id;
            classTabs = classTabs.filter((t) => t.id !== closedId);
            if (activeClassTabId === closedId) switchClassTab(classTabs[0].id);
            else { renderClassTabs(); broadcastTabs(); }
            // v4.28: a deliberate close is the ONLY way a tab leaves the
            // list now — tell the room explicitly. adoptTabList merges and
            // never drops tabs, so without this message other windows
            // would keep the closed tab forever. Older peers (replace
            // adoption) drop it on the tabs_update sent above; new peers
            // drop it on tab_closed (see bindSyncEvents).
            if (window.BoardSync) window.BoardSync.send('tab_closed', { id: closedId });
          }
        });
        btn.appendChild(cl);
      }
      bar.appendChild(btn);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'class-tab-btn class-tab-add' + (isTeacher() ? '' : ' hidden'); // v4.8: students cannot create tabs
    add.title = 'Add a new class tab';
    add.textContent = '+ New tab';
    add.addEventListener('click', () => {
      const name = window.prompt('Name for the new class tab:', 'Class ' + (classTabs.length + 1));
      if (!name || !name.trim()) return;
      saveCurrentTabState();
      const tab = { id: 'tab_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 5), name: name.trim(), state: null };
      classTabs.push(tab);
      activeClassTabId = tab.id;
      // New tab starts from a fresh blank board (no instruments, no frame — v4.29 item 15: the teacher adds frames himself).
      const fresh = JSON.parse(JSON.stringify(serializeBoard()));
      fresh.frames = [];
      fresh.shapes = []; fresh.shapes3d = []; fresh.texts = []; fresh.lines = []; fresh.images = []; fresh.strokes = [];
      fresh.instruments.protractor.visible = false; fresh.instruments.ruler.visible = false; fresh.instruments.compass.visible = false;
      applyBoardState(fresh);
      tab.state = serializeBoard();
      renderClassTabs();
      broadcastTabs(); // v4.23: the new tab exists on every device at once
      scheduleCloudSave();
      showToast('New tab: ' + tab.name);
    });
    bar.appendChild(add);
  }
  // v4.23: switch tabs. opts.follow = this switch adopts the TEACHER's
  // active tab (a tabs_update / cloud_updated / snapshot said so): no
  // broadcast back, and a snapshot is requested so strokes drawn between
  // the teacher's switch and this follow still arrive.
  function switchClassTab(tabId, opts) {
    if (tabId === activeClassTabId) return;
    saveCurrentTabState();
    const tab = classTabs.find((t) => t.id === tabId);
    if (!tab) return;
    // v4.27: void any save pending from the OLD tab before the switch
    // lands. The 1200 ms cloud timer, the queued flag and the device
    // backup timer all belong to the old tab: if any of them fired
    // after the switch it would write the OLD tab's board under the
    // NEW tab's id (cloud row + device backup) and make a one-off
    // mix-up permanent. The void must come BEFORE activeClassTabId
    // changes, because the save callbacks read that id when they fire.
    // An already in-flight save is safe — saveCloudBoard captured the
    // old tab id in its payload when it started.
    clearTimeout(cloudSaveTimer); cloudSavePending = false;
    clearTimeout(localBackupTimer);
    activeClassTabId = tabId;
    multiActive = false; multiSelection = []; selectedObject = null; // v4.4: a tab switch clears any multi-selection
    cloudLoadDone = false; cloudLoadResolvedFor = ''; // v4.1: re-guard saves until this tab's load resolves
    if (tab.state) applyBoardState(tab.state);
    else {
      // v4.27: after a reload every tab's cached state is null (only
      // id+name are persisted). NEVER snapshot the current board here:
      // the old code did `tab.state = serializeBoard()`, which copied
      // the OLD tab's content into the new tab, and the boardHasContent()
      // guard in loadCloudBoard() then refused to load the new tab's own
      // saved board — both tabs showed the old tab forever. Apply a
      // blank board first so the load below can fetch this tab's own
      // cloud row (room+tab), falling back to the device backup when
      // the cloud has nothing. Leave tab.state null: the load sets it
      // when the real board arrives, so a cached state is only ever a
      // real board, never a synthetic blank.
      applyBoardState(blankBoardFrom(serializeBoard(), tabId));
    }
    renderClassTabs();
    closeClassPopover(); // v5.9: free the screen after switching
    loadCloudBoard();
    if (opts && opts.follow) {
      if (window.BoardSync) window.BoardSync.send('request_snapshot', { requesterId: window.BoardSync.clientId });
      showToast('Following teacher: ' + tab.name);
    } else if (isTeacher()) {
      showToast('Tab: ' + tab.name + ' — students follow to this tab');
      broadcastTabs(); // v4.23: teacher-initiated switch (students never broadcast)
    } else {
      showToast('Tab: ' + tab.name);
    }
  }

  // v4.23: adopt a tab list received from the room (tabs_update or a
  // snapshot). v4.28: UNION merge — keep every local tab (with its
  // cached board state), add incoming tabs not present, apply incoming
  // renames. NEVER drop a local tab through adoption: the old code
  // replaced the whole list, so a fresh window that still only knew
  // [Class 1] shrank every other window's list to one tab and the
  // dropped tab's board became unreachable (its cloud row survived,
  // orphaned). A deliberate close is the ONLY way a tab leaves the
  // list now, and it travels as its own `tab_closed` message. The
  // active tab is left alone here; the caller decides whether to
  // follow it.
  function adoptTabList(tabs) {
    if (!Array.isArray(tabs) || !tabs.length) return false;
    const clean = tabs.filter((t) => t && typeof t.id === 'string' && t.id && typeof t.name === 'string' && t.name.trim())
      .map((t) => ({ id: t.id, name: t.name.trim() }));
    if (!clean.length) return false;
    classTabs = mergeTabLists(classTabs, clean);
    if (!classTabs.some((t) => t.id === activeClassTabId)) activeClassTabId = classTabs[0].id;
    renderClassTabs();
    return true;
  }

  // v4.23: tell the room the tab list + which tab is active. Teacher
  // only — a student device never sends this (its list is adopted).
  function broadcastTabs() {
    if (!isTeacher() || !window.BoardSync) return;
    window.BoardSync.send('tabs_update', {
      tabs: classTabs.map((t) => ({ id: t.id, name: t.name })),
      active: activeClassTabId
    });
  }

  // v4.23: follow the teacher to a tab (tabs_update / cloud_updated).
  // If the tab is unknown here it is first added to the list.
  function followTeacherTab(tabId) {
    if (!tabId) return;
    if (!classTabs.some((t) => t.id === tabId)) {
      classTabs.push({ id: tabId, name: 'Class', state: null });
      renderClassTabs();
    }
    switchClassTab(tabId, { follow: true });
  }
  // v5.5: honest pen swatches — the first swatch stores ink (#0f172a),
  // which displayColor renders near-white on the dark board. Its face
  // and name now show the TRUE writing colour: white in dark theme,
  // black in light theme. Stored stroke colour is unchanged, so saved
  // boards and sync are untouched.
  function updateInkSwatch() {
    const btn = document.querySelector('[data-pen-color="#0f172a"]');
    if (!btn) return;
    btn.style.background = displayColor('#0f172a');
    btn.title = currentTheme === 'dark' ? 'White' : 'Ink Black';
    btn.setAttribute('aria-label', btn.title);
  }
  function applyTheme(theme) {
    currentTheme = theme === 'light' ? 'light' : 'dark';
    try { window.localStorage.setItem('geo_wb_theme', currentTheme); } catch (e) {}
    document.body.setAttribute('data-theme', currentTheme);
    const btn = document.getElementById('btnThemeToggle');
    if (btn) {
      // v6.2: moon in dark mode, sun in light mode; keep icon+label
      // spans (textContent used to wipe them, leaving a tiny glyph).
      btn.innerHTML = '<span class="act-ico">' +
        (currentTheme === 'dark' ? '🌙' : '☀️') +
        '</span><span class="act-label">Theme</span>';
      btn.title = currentTheme === 'dark' ? 'Dark theme — tap for light' : 'Light theme — tap for dark';
    }
    updateCursorStyle(); // v4.8: the pen dot colour follows the theme
    updateInkSwatch(); // v5.5: first swatch shows its true writing colour
    requestRender();
  }
  // ---- v4 cloud save (REST, anon key the user already pasted; never hardcoded) ----
  function cloudCreds() {
    const uEl = document.getElementById('supabaseUrlInput');
    const kEl = document.getElementById('supabaseKeyInput');
    const url = uEl ? uEl.value.trim().replace(/\/$/, '') : '';
    const key = kEl ? kEl.value.trim() : '';
    const room = (window.BoardSync && window.BoardSync.roomCode) ? window.BoardSync.roomCode : '';
    return { url, key, room };
  }
  // ---------------------------------------------------------
  // v4.17: TEACHER / STUDENT ROLES. Default is student (view-only).
  // The teacher unlocks with ONE password per ROOM (not per device):
  // the password is set once, stored in the cloud for the room as a
  // salted PBKDF2 hash (table room_pins, written only through the
  // set_teacher_pin RPC — see supabase-room-pins.sql), and every device
  // must match it. v4.8's per-device PIN was the hole: on a phone with
  // no PIN stored, whatever a student typed twice BECAME the teacher
  // PIN. That "set" branch no longer exists on a device — a room with
  // a password can only be unlocked with it.
  // Honest limit: this is still a browser-side lock, not accounts —
  // it stops the real exploit (typing a random password), not a
  // student who opens DevTools and flips a flag by hand.
  // ---------------------------------------------------------
  let myRole = 'student';
  const TEACHER_FLAG_KEY = 'geo_wb_teacher';
  const TEACHER_PIN_KEY = 'geo_wb_teacher_pin'; // v4.8 legacy — deleted on first v4.17 run (migration below)
  const TEACHER_PIN_MIGRATED_KEY = 'geo_wb_pin_migrated_v417';
  const ROOM_PIN_CACHE_PREFIX = 'geo_wb_room_pin_';
  const ROOM_PIN_LOCK_PREFIX = 'geo_wb_pin_lock_';
  const PIN_ITERATIONS = 100000;
  const PIN_MIN_LEN = 6;
  const PIN_MAX_LEN = 20;
  // Wrong-password lockout, persisted per room so a reload cannot reset
  // it: 5 wrong tries locks for 1 min, then 5 min, then 15 min.
  const PIN_LOCK_STEPS = [60000, 300000, 900000];
  let teacherPinMode = 'unlock'; // 'unlock' | 'set' | 'change'
  let teacherPinRoom = '';
  let teacherPinRecord = null; // { hash, salt, iterations } for the room

  function pinCryptoAvailable() {
    try {
      return !!(window.crypto && window.crypto.subtle &&
        typeof window.crypto.subtle.importKey === 'function' &&
        typeof window.crypto.getRandomValues === 'function');
    } catch (e) { return false; }
  }
  function hexFromBytes(buf) {
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  function bytesFromHex(hex) {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }
  // PBKDF2-SHA256, 100k iterations — slow on purpose, so the stored hash
  // is useless for guessing even though anyone with the anon key can read it.
  async function deriveTeacherPinHash(password, saltHex, iterations) {
    const enc = new TextEncoder();
    const key = await window.crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await window.crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: bytesFromHex(saltHex), iterations: iterations, hash: 'SHA-256' }, key, 256);
    return hexFromBytes(bits);
  }
  function newPinSalt() {
    const salt = new Uint8Array(16);
    window.crypto.getRandomValues(salt);
    return hexFromBytes(salt);
  }
  function roomPinCacheKey(room) { return ROOM_PIN_CACHE_PREFIX + room; }
  function readRoomPinCache(room) {
    try {
      const raw = window.localStorage.getItem(roomPinCacheKey(room));
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeRoomPinCache(room, rec) {
    try { window.localStorage.setItem(roomPinCacheKey(room), JSON.stringify(rec)); } catch (e) {}
  }
  // Fetch the room's password record from the cloud (falls back to the
  // cached copy when offline). Returns the record, null (no password set
  // for this room yet), or 'unavailable' (no connection and no cache).
  async function fetchRoomPin(room) {
    const cached = readRoomPinCache(room);
    const sb = window.BoardSync && window.BoardSync.supabase;
    if (!sb) return cached || 'unavailable';
    try {
      const res = await sb.from('room_pins').select('pin_hash, salt, iterations').eq('room', room).maybeSingle();
      if (res.error || !res.data) return res.error ? (cached || 'unavailable') : null;
      const rec = { hash: res.data.pin_hash, salt: res.data.salt, iterations: res.data.iterations || PIN_ITERATIONS };
      writeRoomPinCache(room, rec);
      return rec;
    } catch (e) { return cached || 'unavailable'; }
  }
  // Save a password record through the RPC (the only writer). Returns
  // {ok:true} or {ok:false, reason:'denied'|'setup'|'offline'|'error'}.
  // 'denied' = the room already has a password and the current one did
  // not match; 'setup' = the SQL (supabase-room-pins.sql) has not been
  // run yet, so the function does not exist.
  async function saveRoomPin(room, rec, currentHash) {
    const sb = window.BoardSync && window.BoardSync.supabase;
    if (!sb) return { ok: false, reason: 'offline' };
    try {
      const res = await sb.rpc('set_teacher_pin', {
        p_room: room, p_hash: rec.hash, p_salt: rec.salt,
        p_iterations: rec.iterations, p_current_hash: currentHash || ''
      });
      if (res.error) {
        if (res.error.code === 'PGRST202') return { ok: false, reason: 'setup' };
        return { ok: false, reason: 'error' };
      }
      if (res.data && res.data.ok === false) return { ok: false, reason: 'denied' };
      writeRoomPinCache(room, rec);
      return { ok: true };
    } catch (e) { return { ok: false, reason: 'error' }; }
  }
  function readPinLock(room) {
    try {
      const raw = window.localStorage.getItem(ROOM_PIN_LOCK_PREFIX + room);
      if (!raw) return { attempts: 0, lockedUntil: 0, lockLevel: 0 };
      const o = JSON.parse(raw);
      return { attempts: o.attempts || 0, lockedUntil: o.lockedUntil || 0, lockLevel: o.lockLevel || 0 };
    } catch (e) { return { attempts: 0, lockedUntil: 0, lockLevel: 0 }; }
  }
  function writePinLock(room, lock) {
    try { window.localStorage.setItem(ROOM_PIN_LOCK_PREFIX + room, JSON.stringify(lock)); } catch (e) {}
  }
  function clearPinLock(room) {
    try { window.localStorage.removeItem(ROOM_PIN_LOCK_PREFIX + room); } catch (e) {}
  }
  // Returns { locked: true, waitMs } when the 5th wrong try locks the
  // room, otherwise { locked: false, remaining }.
  function recordWrongPin(room) {
    const lock = readPinLock(room);
    lock.attempts++;
    if (lock.attempts >= 5) {
      const step = PIN_LOCK_STEPS[Math.min(lock.lockLevel, PIN_LOCK_STEPS.length - 1)];
      lock.lockedUntil = Date.now() + step;
      lock.attempts = 0;
      lock.lockLevel++;
      writePinLock(room, lock);
      return { locked: true, waitMs: step };
    }
    writePinLock(room, lock);
    return { locked: false, remaining: 5 - lock.attempts };
  }
  // One-time migration: retire the v4.8 per-device PIN. Any unlock
  // granted under it — including on student phones that set their own
  // PIN — stops working; the teacher sets ONE room password instead.
  function migrateTeacherPinOnce() {
    try {
      if (window.localStorage.getItem(TEACHER_PIN_MIGRATED_KEY)) return;
      window.localStorage.setItem(TEACHER_PIN_MIGRATED_KEY, '1');
      window.localStorage.removeItem(TEACHER_PIN_KEY);
      window.localStorage.removeItem(TEACHER_FLAG_KEY);
    } catch (e) {}
  }
  function isTeacher() { return myRole === 'teacher'; }
  function setRole(role) {
    myRole = role;
    if (window.BoardSync) window.BoardSync.myRole = role;
    try {
      if (role === 'teacher') window.localStorage.setItem(TEACHER_FLAG_KEY, '1');
      else window.localStorage.removeItem(TEACHER_FLAG_KEY);
    } catch (e) {}
    applyRoleUI();
    updateCursorStyle();
  }
  function applyRoleUI() {
    const teacher = isTeacher();
    document.body.classList.toggle('student-mode', !teacher);
    document.querySelectorAll('.teacher-only').forEach((el) => el.classList.toggle('hidden', !teacher));
    const badge = document.getElementById('teacherBadge');
    if (badge) badge.classList.toggle('hidden', !teacher);
    const btn = document.getElementById('btnTeacherMode');
    if (btn) btn.title = teacher ? 'Teacher mode on — tap to lock' : 'Teacher mode — enter password';
    // renderClassTabs rebuilds the + New tab button, so re-apply its state here too.
    const addTab = document.querySelector('.class-tab-add');
    if (addTab) addTab.classList.toggle('hidden', !teacher);
  }
  function restoreRole() {
    try {
      if (window.localStorage.getItem(TEACHER_FLAG_KEY) === '1') {
        myRole = 'teacher';
        if (window.BoardSync) window.BoardSync.myRole = 'teacher';
      }
    } catch (e) {}
    applyRoleUI();
  }
  // v4.17: the modal has three modes. 'unlock' = the room already has a
  // password and the device must match it. 'set' = the room has none yet
  // (first use — the teacher sets it). 'change' = the teacher, knowing
  // the current password, replaces it. A student phone can only ever see
  // 'unlock' once the teacher has set the room password.
  function renderTeacherPinModal() {
    const title = document.getElementById('teacherPinTitle');
    const text = document.getElementById('teacherPinText');
    const input = document.getElementById('teacherPinInput');
    const confirm = document.getElementById('teacherPinConfirm');
    const input2 = document.getElementById('teacherPinInput2');
    const changeBtn = document.getElementById('btnTeacherPinChange');
    const submit = document.getElementById('btnTeacherPinSubmit');
    if (teacherPinMode === 'set') {
      if (title) title.textContent = 'Set a teacher password';
      if (text) text.textContent = 'Choose a password (at least 6 characters — letters and numbers). It protects this room on EVERY device; only you should know it.';
      if (input) input.placeholder = 'New password (at least 6 characters)';
      if (confirm) { confirm.placeholder = 'Repeat the password'; confirm.classList.remove('hidden'); }
      if (input2) input2.classList.add('hidden');
      if (changeBtn) changeBtn.classList.add('hidden');
      if (submit) submit.textContent = 'Set password';
    } else if (teacherPinMode === 'change') {
      if (title) title.textContent = 'Change teacher password';
      if (text) text.textContent = 'Enter the current password, then a new one. Students who knew the old password will be locked out.';
      if (input) input.placeholder = 'Current password';
      if (confirm) { confirm.placeholder = 'New password (at least 6 characters)'; confirm.classList.remove('hidden'); }
      if (input2) { input2.placeholder = 'Repeat the new password'; input2.classList.remove('hidden'); }
      if (changeBtn) changeBtn.classList.add('hidden');
      if (submit) submit.textContent = 'Change password';
    } else {
      if (title) title.textContent = 'Teacher mode';
      if (text) text.textContent = 'Enter the teacher password for this room to control the board.';
      if (input) input.placeholder = 'Teacher password';
      if (confirm) confirm.classList.add('hidden');
      if (input2) input2.classList.add('hidden');
      if (changeBtn) changeBtn.classList.remove('hidden');
      if (submit) submit.textContent = 'Unlock';
    }
    if (input) input.value = '';
    if (confirm) confirm.value = '';
    if (input2) input2.value = '';
    showTeacherPinError('');
  }
  async function openTeacherPinModal() {
    if (isTeacher()) {
      setRole('student');
      showToast('Teacher mode locked — view only');
      return;
    }
    const room = (window.BoardSync && window.BoardSync.roomCode) || '';
    if (!room) {
      showToast('Join a room first — the teacher password belongs to a room');
      return;
    }
    if (!pinCryptoAvailable()) {
      showToast('Teacher password needs a secure (https) connection — this page is not one');
      return;
    }
    // Check the room's password record before showing the modal, so a
    // student phone never gets the "set" form once the room has one.
    const rec = await fetchRoomPin(room);
    if (rec === 'unavailable') {
      showToast('Could not check the room password — check the connection and try again');
      return;
    }
    teacherPinRoom = room;
    teacherPinRecord = rec;
    teacherPinMode = rec ? 'unlock' : 'set';
    renderTeacherPinModal();
    const modal = document.getElementById('teacherPinModal');
    if (modal) modal.classList.add('open');
    const input = document.getElementById('teacherPinInput');
    if (input) input.focus();
  }
  function showTeacherPinError(msg) {
    const el = document.getElementById('teacherPinError');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
  }
  function validTeacherPassword(pw) {
    return typeof pw === 'string' && pw.length >= PIN_MIN_LEN && pw.length <= PIN_MAX_LEN;
  }
  function pinSetupErrorText() {
    return 'One-time setup needed: run supabase-room-pins.sql in Supabase (see the update notes), then try again';
  }
  async function submitTeacherPin() {
    const input = document.getElementById('teacherPinInput');
    const confirm = document.getElementById('teacherPinConfirm');
    const input2 = document.getElementById('teacherPinInput2');
    const submit = document.getElementById('btnTeacherPinSubmit');
    const room = teacherPinRoom;
    if (!room) { showTeacherPinError('No room — join a room first'); return; }
    const lock = readPinLock(room);
    if (Date.now() < lock.lockedUntil) {
      showTeacherPinError('Too many wrong tries — wait ' + Math.ceil((lock.lockedUntil - Date.now()) / 1000) + 's');
      return;
    }
    const pw = input ? input.value.trim() : '';
    if (!validTeacherPassword(pw)) {
      showTeacherPinError('Password needs ' + PIN_MIN_LEN + '–' + PIN_MAX_LEN + ' characters');
      return;
    }
    if (submit) { submit.disabled = true; submit.textContent = 'Please wait…'; }
    try {
      if (teacherPinMode === 'set') {
        const pw2 = confirm ? confirm.value.trim() : '';
        if (pw !== pw2) { showTeacherPinError('The two passwords do not match'); return; }
        const salt = newPinSalt();
        const hash = await deriveTeacherPinHash(pw, salt, PIN_ITERATIONS);
        const res = await saveRoomPin(room, { hash: hash, salt: salt, iterations: PIN_ITERATIONS }, '');
        if (res.ok) {
          clearPinLock(room);
          setRole('teacher');
          closeTeacherPinModal();
          showToast('Teacher password set for this room — every device now needs it');
        } else if (res.reason === 'setup') {
          showTeacherPinError(pinSetupErrorText());
        } else if (res.reason === 'denied') {
          // Someone set the room password between our check and our save.
          teacherPinRecord = await fetchRoomPin(room);
          teacherPinMode = 'unlock';
          renderTeacherPinModal();
          showTeacherPinError('This room already has a teacher password — enter it instead');
        } else {
          showTeacherPinError('Could not save the password — check the connection and try again');
        }
        return;
      }
      if (teacherPinMode === 'change') {
        const rec = teacherPinRecord;
        if (!rec) { showTeacherPinError('Could not check the room password — try again'); return; }
        const newPw = confirm ? confirm.value.trim() : '';
        const newPw2 = input2 ? input2.value.trim() : '';
        if (!validTeacherPassword(newPw)) {
          showTeacherPinError('New password needs ' + PIN_MIN_LEN + '–' + PIN_MAX_LEN + ' characters');
          return;
        }
        if (newPw !== newPw2) { showTeacherPinError('The two new passwords do not match'); return; }
        if (newPw === pw) { showTeacherPinError('The new password is the same as the current one'); return; }
        const curHash = await deriveTeacherPinHash(pw, rec.salt, rec.iterations);
        if (curHash !== rec.hash) {
          const r = recordWrongPin(room);
          showTeacherPinError(r.locked ? 'Too many wrong tries — wait ' + Math.ceil(r.waitMs / 1000) + 's' : 'Wrong current password');
          return;
        }
        const salt = newPinSalt();
        const hash = await deriveTeacherPinHash(newPw, salt, PIN_ITERATIONS);
        const res = await saveRoomPin(room, { hash: hash, salt: salt, iterations: PIN_ITERATIONS }, rec.hash);
        if (res.ok) {
          clearPinLock(room);
          teacherPinRecord = { hash: hash, salt: salt, iterations: PIN_ITERATIONS };
          closeTeacherPinModal();
          showToast('Teacher password changed — students who knew the old one are locked out');
        } else if (res.reason === 'setup') {
          showTeacherPinError(pinSetupErrorText());
        } else if (res.reason === 'denied') {
          teacherPinRecord = await fetchRoomPin(room);
          teacherPinMode = 'unlock';
          renderTeacherPinModal();
          showTeacherPinError('The password was changed elsewhere — enter the current one');
        } else {
          showTeacherPinError('Could not save the password — check the connection and try again');
        }
        return;
      }
      // unlock mode
      const rec = teacherPinRecord;
      if (!rec) { showTeacherPinError('Could not check the room password — try again'); return; }
      const hash = await deriveTeacherPinHash(pw, rec.salt, rec.iterations);
      if (hash === rec.hash) {
        clearPinLock(room);
        setRole('teacher');
        closeTeacherPinModal();
        showToast('Teacher mode on');
      } else {
        const r = recordWrongPin(room);
        if (r.locked) {
          showTeacherPinError('Too many wrong tries — wait ' + Math.ceil(r.waitMs / 1000) + 's');
        } else {
          showTeacherPinError('Wrong password (' + r.remaining + ' tries left)');
        }
      }
    } finally {
      if (submit) { submit.disabled = false; renderTeacherPinModalSubmitLabel(); }
    }
  }
  function renderTeacherPinModalSubmitLabel() {
    const submit = document.getElementById('btnTeacherPinSubmit');
    if (!submit) return;
    submit.textContent = teacherPinMode === 'set' ? 'Set password' : (teacherPinMode === 'change' ? 'Change password' : 'Unlock');
  }
  function closeTeacherPinModal() {
    const modal = document.getElementById('teacherPinModal');
    if (modal) modal.classList.remove('open');
  }
  function bindTeacherUI() {
    const btn = document.getElementById('btnTeacherMode');
    if (btn) btn.addEventListener('click', openTeacherPinModal);
    const submit = document.getElementById('btnTeacherPinSubmit');
    if (submit) submit.addEventListener('click', submitTeacherPin);
    const cancel = document.getElementById('btnTeacherPinCancel');
    if (cancel) cancel.addEventListener('click', closeTeacherPinModal);
    const changeBtn = document.getElementById('btnTeacherPinChange');
    if (changeBtn) changeBtn.addEventListener('click', () => {
      // Only reachable from unlock mode, and only useful with the current
      // password — a student who taps it still has to know it.
      teacherPinMode = 'change';
      renderTeacherPinModal();
      const input = document.getElementById('teacherPinInput');
      if (input) input.focus();
    });
    const input = document.getElementById('teacherPinInput');
    if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitTeacherPin(); } });
    const confirm = document.getElementById('teacherPinConfirm');
    if (confirm) confirm.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitTeacherPin(); } });
    const input2 = document.getElementById('teacherPinInput2');
    if (input2) input2.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitTeacherPin(); } });
    const modal = document.getElementById('teacherPinModal');
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) closeTeacherPinModal(); });
  }

  // v4.1: block scheduled saves until the first loadCloudBoard for this room+tab has
  // resolved, so a fresh empty default board can never overwrite a saved board on
  // first load. The flag is also set when load early-returns (live content present),
  // since in that case saving the live board is correct, not destructive.
  let cloudLoadDone = false;
  let cloudLoadResolvedFor = '';
  let cloudLoadInFlight = false;
  // v4.2: a save requested while the first load is still pending must NOT be dropped
  // (v4.1 dropped it: scheduleCloudSave called loadCloudBoard and returned, so a
  // single drawing followed by a refresh could vanish even though the user waited).
  let cloudSavePending = false;
  let cloudMissingKeysToastShown = false;
  function cloudTimeNow() {
    try {
      const d = new Date();
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (e) { return ''; }
  }
  function setCloudStatus(text) {
    try {
      const el = document.getElementById('cloudStatusLine');
      if (el) el.textContent = text;
    } catch (e) {}
  }
  function cloudMissingKeys() {
    setCloudStatus('Cloud: no keys entered');
    if (!cloudMissingKeysToastShown) {
      cloudMissingKeysToastShown = true;
      showToast('Cloud save needs the Supabase URL + anon key in the Room Sync bar');
    }
  }
  function flushCloudSavePending() {
    if (!cloudSavePending) return;
    cloudSavePending = false;
    scheduleCloudSave();
  }
  function scheduleCloudSave() {
    // v4.8: the on-device backup saves on the same schedule, even when the
    // cloud cannot (no keys / not joined / offline).
    scheduleLocalBackup();
    // v4.2: queue the save instead of dropping it, and run it once the load resolves.
    if (!cloudLoadDone) {
      cloudSavePending = true;
      if (!cloudLoadInFlight) loadCloudBoard();
      return;
    }
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = setTimeout(saveCloudBoard, 1200);
  }
  // bypassGuard=true is only for the manual 'Save to cloud now' button: it skips the
  // load guard (the user explicitly asked for a save) but still requires url/key/room.
  function saveCloudBoard(bypassGuard) {
    const { url, key, room } = cloudCreds();
    if (!url || !key || !room) { cloudMissingKeys(); return; }
    if (cloudSaveInFlight) return; // v4.19: no 'save in progress' toast — silent skip, next change re-schedules.
    saveCurrentTabState();
    const payload = { room: room, tab: activeClassTabId, state: serializeBoard(), updated_at: new Date().toISOString() };
    cloudSaveInFlight = true;
    // v4.1 FIX: ?on_conflict=room,tab is required for merge-duplicates to UPDATE the
    // existing row; without it the second save for the same room+tab conflicts.
    fetch(url + '/rest/v1/board_saves?on_conflict=room,tab', {
      method: 'POST',
      headers: {
        'apikey': key, 'Authorization': 'Bearer ' + key,
        'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates'
      },
      body: JSON.stringify(payload)
    }).then(async (r) => {
      if (!r.ok) {
        let detail = '';
        try { detail = (await r.text() || '').slice(0, 120); } catch (e) {}
        throw new Error('HTTP ' + r.status + (detail ? ' — ' + detail : ''));
      }
      return r;
    }).then(() => {
      setCloudStatus('Cloud: saved ' + cloudTimeNow());
      // v4.19: no 'Cloud saved' toast — the status line above already says
      // it, and the toast fired on every autosave while writing.
      // v4.16: tell the room a fresh cloud copy exists — students pull it
      // (a live phone never reads the cloud on its own, so "Save now"
      // used to change nothing on their screens).
      window.BoardSync.send('cloud_updated', { tab: activeClassTabId, at: Date.now() });
    }).catch((err) => {
      const msg = (err && err.message) ? String(err.message) : '';
      if (msg.indexOf('HTTP ') === 0) {
        setCloudStatus('Cloud: failed ' + msg.slice(0, 120));
        showToast(('Cloud save failed: ' + msg).slice(0, 180));
      } else {
        setCloudStatus('Cloud: failed network error');
        showToast('Cloud save failed: network error');
      }
    }).finally(() => { cloudSaveInFlight = false; });
  }
  // v4.23: does the current board hold anything? Same test loadCloudBoard
  // uses — frames alone do not count (a new tab starts with none since v4.29).
  function boardHasContent() {
    return !!((board.strokes && board.strokes.length) || (board.shapes && board.shapes.length)
      || (board.shapes3d && board.shapes3d.length)
      || (board.lines && board.lines.length) || (board.images && board.images.length)
      || (board.texts && board.texts.length)
      || board.instruments.protractor.visible || board.instruments.ruler.visible || board.instruments.compass.visible);
  }
  function loadCloudBoard() {
    const { url, key, room } = cloudCreds();
    // v4.2: missing credentials must NOT leave saves blocked forever. Mark the load
    // resolved, surface the state, and flush any queued save (which will show the
    // once-per-session missing-keys toast) instead of silently dropping it.
    if (!url || !key || !room) {
      cloudLoadDone = true; cloudLoadResolvedFor = (room || '') + '|' + activeClassTabId;
      cloudMissingKeys();
      flushCloudSavePending();
      restoreFromLocalBackup(); // v4.8: no keys — the device backup still remembers
      return;
    }
    // Never overwrite a board that already has content (e.g. a live host snapshot just
    // arrived): cloud restore is for an empty tab / a fresh reload, not a live room takeover.
    const tab = activeClassTabId;
    if (boardHasContent()) { cloudLoadDone = true; cloudLoadResolvedFor = room + '|' + tab; flushCloudSavePending(); return; }
    cloudLoadInFlight = true;
    setCloudStatus('Cloud: loading saved board…');
    fetch(url + '/rest/v1/board_saves?room=eq.' + encodeURIComponent(room) + '&tab=eq.' + encodeURIComponent(tab) + '&select=state&limit=1', {
      headers: { 'apikey': key, 'Authorization': 'Bearer ' + key }
    }).then(async (r) => {
      if (!r.ok) {
        let detail = '';
        try { detail = (await r.text() || '').slice(0, 120); } catch (e) {}
        throw new Error('HTTP ' + r.status + (detail ? ' — ' + detail : ''));
      }
      return r.json();
    }).then((rows) => {
      // v4.23: re-check at resolve time, not just at call time. A live
      // snapshot may have arrived while this fetch was in flight (e.g. a
      // student following the teacher to a new tab) — a stale cloud copy
      // must never clobber it. Same if the user switched tabs meanwhile.
      if (activeClassTabId !== tab) return;
      if (boardHasContent()) return;
      if (rows && rows.length && rows[0].state) {
        // Only adopt a cloud board when the current tab is still empty-ish, or it was
        // explicitly requested by a tab switch: a fresh page with a saved board restores it.
        applyBoardState(rows[0].state);
        const t = classTabs.find((x) => x.id === tab);
        if (t) t.state = serializeBoard();
        setCloudStatus('Cloud: restored saved board ' + cloudTimeNow());
        // v4.19: no restore toast — status line only.
      } else {
        setCloudStatus('Cloud: no saved board for this tab yet');
        restoreFromLocalBackup(); // v4.8: cloud has nothing — the device backup may
      }
    }).catch((err) => {
      // v4.2: load failures are now visible in the status line (not silent), but the
      // board keeps working live via Broadcast sync.
      const msg = (err && err.message) ? String(err.message) : 'network error';
      setCloudStatus('Cloud: load failed ' + msg.slice(0, 120));
      restoreFromLocalBackup(); // v4.8: cloud unreachable — fall back to the device backup
    })
    .finally(() => { cloudLoadInFlight = false; cloudLoadDone = true; cloudLoadResolvedFor = room + '|' + tab; flushCloudSavePending(); });
  }
  // v4.16: pull the teacher's saved board from the cloud on demand.
  // Unlike loadCloudBoard (fresh load only, never overwrites content),
  // this is for a student mid-class: the teacher's cloud copy is the
  // authority and the student has no local edits to lose (view-only).
  // Narrow race: a stroke sent in the ~1 s before the teacher's save
  // lands may be clobbered by the pull — it returns with the next
  // stroke or snapshot.
  function pullCloudBoard() {
    const { url, key, room } = cloudCreds();
    if (!url || !key || !room) return;
    const tab = activeClassTabId;
    fetch(url + '/rest/v1/board_saves?room=eq.' + encodeURIComponent(room) + '&tab=eq.' + encodeURIComponent(tab) + '&select=state&limit=1', {
      headers: { 'apikey': key, 'Authorization': 'Bearer ' + key }
    }).then((r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then((rows) => {
      if (rows && rows.length && rows[0].state) {
        applyBoardState(rows[0].state);
        const t = classTabs.find((x) => x.id === tab);
        if (t) t.state = serializeBoard();
        setCloudStatus('Cloud: synced from teacher ' + cloudTimeNow());
        // v4.19: no sync toast — status line only.
      }
    }).catch(() => {
      showToast('Cloud sync failed — try reloading the page');
    });
  }
  // ---------------------------------------------------------
  // v4.8: ON-DEVICE BACKUP (IndexedDB) — the board remembers even
  // with no keys, no room joined, or no internet. Cloud save stays
  // the shared source of truth; this is the per-device safety net.
  // Keyed by room+tab, like the cloud row. Photos included (data URLs).
  // ---------------------------------------------------------
  let localBackupDb = null;
  let localBackupReady = false;
  let localBackupTimer = null;
  function openLocalBackup() {
    return new Promise((resolve) => {
      try {
        if (!window.indexedDB) return resolve(false);
        const req = window.indexedDB.open('geo_wb_backup', 1);
        req.onupgradeneeded = () => { try { req.result.createObjectStore('boards'); } catch (e) {} };
        req.onsuccess = () => { localBackupDb = req.result; localBackupReady = true; resolve(true); };
        req.onerror = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }
  function backupRoom() {
    if (window.BoardSync && window.BoardSync.roomCode) return window.BoardSync.roomCode;
    const input = document.getElementById('roomCodeInput');
    return input ? input.value.trim().toUpperCase() : '';
  }
  function localBackupKey(room, tab) { return (room || '') + '|' + (tab || ''); }
  function saveLocalBackup() {
    if (!localBackupReady || !localBackupDb) return;
    try {
      const tx = localBackupDb.transaction('boards', 'readwrite');
      tx.objectStore('boards').put(serializeBoard(), localBackupKey(backupRoom(), activeClassTabId));
    } catch (e) {}
  }
  function scheduleLocalBackup() {
    clearTimeout(localBackupTimer);
    localBackupTimer = setTimeout(saveLocalBackup, 1200);
  }
  function loadLocalBackup() {
    return new Promise((resolve) => {
      if (!localBackupReady || !localBackupDb) return resolve(null);
      try {
        const req = localBackupDb.transaction('boards', 'readonly').objectStore('boards').get(localBackupKey(backupRoom(), activeClassTabId));
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  function deleteLocalBackup() {
    if (!localBackupReady || !localBackupDb) return;
    try {
      localBackupDb.transaction('boards', 'readwrite').objectStore('boards').delete(localBackupKey(backupRoom(), activeClassTabId));
    } catch (e) {}
  }
  function restoreFromLocalBackup() {
    // Restores this device's backup for the current room+tab, but only
    // when the tab is still empty — never overwrites live content.
    loadLocalBackup().then((st) => {
      if (!st) return;
      const hasContent = (board.strokes && board.strokes.length) || (board.shapes && board.shapes.length)
        || (board.shapes3d && board.shapes3d.length)
        || (board.lines && board.lines.length) || (board.images && board.images.length)
        || (board.texts && board.texts.length)
        || board.instruments.protractor.visible || board.instruments.ruler.visible || board.instruments.compass.visible;
      if (hasContent) return;
      applyBoardState(st);
      const t = classTabs.find((x) => x.id === activeClassTabId);
      if (t) t.state = serializeBoard();
      setCloudStatus('Cloud: restored from this device');
      // v4.19: no restore toast — status line only.
    });
  }

  function newBoardCloud() {
    const { url, key, room } = cloudCreds();
    saveCurrentTabState();
    const fresh = serializeBoard();
    fresh.frames = []; fresh.shapes = []; fresh.shapes3d = []; fresh.texts = []; fresh.lines = []; fresh.images = []; fresh.strokes = [];
    fresh.instruments.protractor.visible = false; fresh.instruments.ruler.visible = false; fresh.instruments.compass.visible = false;
    pushHistory();
    applyBoardState(fresh);
    sendBoardSnapshot({ cleared: true }); // v4.28: flag the deliberate clear so peers let this empty snapshot through their guard
    if (url && key && room) {
      fetch(url + '/rest/v1/board_saves?room=eq.' + encodeURIComponent(room) + '&tab=eq.' + encodeURIComponent(activeClassTabId), {
        method: 'DELETE', headers: { 'apikey': key, 'Authorization': 'Bearer ' + key }
      }).catch(() => {});
    }
    deleteLocalBackup(); // v4.8: "until I delete" — clear the device backup too
    clearTimeout(cloudSaveTimer); cloudSavePending = false; // do not immediately re-save the empty board over the delete
    cloudLoadDone = true; // v4.1: the delete IS the resolved state for this tab; later saves must work
    setCloudStatus('Cloud: board cleared for this tab');
    showToast('New board started (cloud copy cleared for this tab)');
  }

  // ---------------------------------------------------------
  // UTILITY FUNCTIONS
  // ---------------------------------------------------------
  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - viewport.panX) / viewport.zoom,
      y: (sy - viewport.panY) / viewport.zoom
    };
  }

  function worldToScreen(wx, wy) {
    return {
      x: wx * viewport.zoom + viewport.panX,
      y: wy * viewport.zoom + viewport.panY
    };
  }

  function dist(x1, y1, x2, y2) {
    return Math.hypot(x2 - x1, y2 - y1);
  }

  function rotatePoint(px, py, cx, cy, angleDeg) {
    const rad = angleDeg * DEG_TO_RAD;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = px - cx;
    const dy = py - cy;
    return {
      x: cx + dx * cos - dy * sin,
      y: cy + dx * sin + dy * cos
    };
  }

  // v4.11: wrap an angle difference to [-PI, PI] so a continuous drag can
  // spin past 180°. The old rotate code measured from the drag start, so one
  // drag could only turn a shape 180° before atan2 wrapped and snapped it back.
  function angleDelta(prev, cur) {
    let d = cur - prev;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function unrotatePoint(px, py, cx, cy, angleDeg) {
    return rotatePoint(px, py, cx, cy, -angleDeg);
  }

  function normalizeAngle180(deg) {
    let a = ((deg % 360) + 360) % 360;
    if (a > 180) a = 360 - a;
    return a;
  }

  function showToast(msg) {
    const toast = document.getElementById('toastBanner');
    const toastText = document.getElementById('toastText');
    if (!toast || !toastText) return;
    toastText.textContent = msg;
    toast.classList.remove('hidden', 'opacity-0');
    toast.classList.add('opacity-100');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      toast.classList.add('opacity-0');
      setTimeout(() => toast.classList.add('hidden'), 200);
    }, 2800);
  }

  // ---------------------------------------------------------
  // READOUTS & UI UPDATES
  // ---------------------------------------------------------
  function getCompassRadiusCm() {
    const c = board.instruments.compass;
    return dist(c.nx, c.ny, c.px, c.py) / PX_PER_CM;
  }

  function updateReadouts() {
    const protEl = document.getElementById('readoutProtractor');
    const compEl = document.getElementById('readoutCompass');
    const lineEl = document.getElementById('readoutLine');
    const zoomEl = document.getElementById('zoomPercentDisplay');
    const delBtn = document.getElementById('btnDeleteSelected');

    const p = board.instruments.protractor;
    const angleVal = Math.round(p.rayAngle * 10) / 10;
    if (protEl) protEl.textContent = '∠ ' + angleVal.toFixed(1) + '°';

    const rCm = getCompassRadiusCm();
    if (compEl) {
      if (interaction && interaction.type === 'compass_draw') {
        compEl.textContent = 'r = ' + rCm.toFixed(2) + ' cm · swept ' + Math.round((interaction.sweep || 0) * RAD_TO_DEG) + '°';
      } else {
        compEl.textContent = 'r = ' + rCm.toFixed(2) + ' cm';
      }
    }

    let lineLen = uiState.liveLineLengthCm;
    if (selectedObject) {
      const obj = findObject(selectedObject.category, selectedObject.id);
      if (obj && selectedObject.category === 'line') {
        lineLen = dist(obj.x1, obj.y1, obj.x2, obj.y2) / PX_PER_CM;
      } else if (obj && selectedObject.category === 'stroke' && obj.kind === 'measure') {
        lineLen = dist(obj.x1, obj.y1, obj.x2, obj.y2) / PX_PER_CM;
      } else if (obj && selectedObject.category === 'stroke' && obj.kind === 'circle') {
        lineLen = (obj.r || 0) / PX_PER_CM;
      }
    }
    if (lineEl) lineEl.textContent = 'L = ' + lineLen.toFixed(2) + ' cm';

    if (zoomEl) {
      zoomEl.textContent = Math.round(viewport.zoom * 100) + '%';
    }

    // v4.7/v4.12: the toolbar Delete button and header Delete button enable when
    // either selectedObject OR multiActive selection is active.
    const hasSelection = Boolean(selectedObject || (multiActive && multiSelection.length));
    const delBtnToolbar = document.getElementById('btnDeleteToolbar');
    for (const b of [delBtn, delBtnToolbar]) {
      if (!b) continue;
      if (hasSelection) {
        b.classList.remove('opacity-40', 'pointer-events-none');
      } else {
        b.classList.add('opacity-40', 'pointer-events-none');
      }
    }

    // v4.12: Clone/Duplicate button in Select bar shows whenever an object (not an instrument) is selected
    const btnDup = document.getElementById('btnDuplicateSelected');
    if (btnDup) {
      const canDup = isTeacher() && (
        (multiActive && multiSelection.length > 0) ||
        (selectedObject && selectedObject.category !== 'instrument')
      );
      btnDup.classList.toggle('hidden', !canDup);
    }

    // v3: Crop button only makes sense for a selected image
    const btnCrop = document.getElementById('btnCropImage');
    if (btnCrop) {
      const show = Boolean(selectedObject && selectedObject.category === 'image');
      btnCrop.classList.toggle('hidden', !show);
      btnCrop.textContent = cropMode ? '✂ Cropping… (Esc to cancel)' : '✂ Crop image';
    }

    // v4.12: Update Spotlight button active state & Frame HUD indicator
    const btnSpot = document.getElementById('btnToggleSpotlight');
    if (btnSpot) {
      btnSpot.classList.toggle('active', Boolean(board.spotlight && board.spotlight.enabled));
    }
    updateFrameHudIndicator();

    // Update instrument toggle pill active states
    const btnToggleProt = document.getElementById('btnToggleProtractor');
    const btnToggleRuler = document.getElementById('btnToggleRuler');
    const btnToggleComp = document.getElementById('btnToggleCompass');
    if (btnToggleProt) btnToggleProt.classList.toggle('active', board.instruments.protractor.visible);
    if (btnToggleRuler) btnToggleRuler.classList.toggle('active', board.instruments.ruler.visible);
    if (btnToggleComp) btnToggleComp.classList.toggle('active', board.instruments.compass.visible);
  }

  function findObject(category, id) {
    if (category === 'frame') return board.frames.find((f) => f.id === id) || null;
    if (category === 'shape') return board.shapes.find((s) => s.id === id) || null;
    if (category === 'shape3d') return (board.shapes3d || []).find((s) => s.id === id) || null; // v4.10
    if (category === 'image') return board.images.find((im) => im.id === id) || null;
    if (category === 'line') return board.lines.find((l) => l.id === id) || null;
    if (category === 'stroke') return board.strokes.find((st) => st.id === id) || null;
    if (category === 'text') return (board.texts || []).find((t) => t.id === id) || null;
    if (category === 'instrument') {
      if (id === 'inst_protractor') return board.instruments.protractor;
      if (id === 'inst_ruler') return board.instruments.ruler;
      if (id === 'inst_compass') return board.instruments.compass;
    }
    return null;
  }

  // ---------------------------------------------------------
  // BOUNDING BOXES & HIT TESTING
  // ---------------------------------------------------------
  function getStrokeBounds(st) {
    if (st.kind === 'circle') {
      // v4.30: a rubbed circle is an arc — its box hugs the arc, not
      // the whole circle it came from. A full circle (no angles) keeps
      // the old whole-circle box.
      const b = circleArcBounds(st.cx, st.cy, st.r, circleStartAngle(st), circleEndAngle(st));
      return { x: b.x, y: b.y, w: b.w, h: b.h, rotation: 0 };
    }
    if (st.kind === 'measure') {
      const minX = Math.min(st.x1, st.x2);
      const minY = Math.min(st.y1, st.y2);
      const maxX = Math.max(st.x1, st.x2);
      const maxY = Math.max(st.y1, st.y2);
      return {
        x: minX - 10,
        y: minY - 10,
        w: Math.max(20, maxX - minX + 20),
        h: Math.max(20, maxY - minY + 20),
        rotation: 0
      };
    }
    // Freehand stroke
    if (!st.points || !st.points.length) {
      return { x: 0, y: 0, w: 10, h: 10, rotation: 0 };
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < st.points.length; i++) {
      const pt = st.points[i];
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    const pad = Math.max(8, (st.width || 4));
    return {
      x: minX - pad,
      y: minY - pad,
      w: Math.max(16, maxX - minX + pad * 2),
      h: Math.max(16, maxY - minY + pad * 2),
      rotation: st.rotation || 0
    };
  }

  function getObjectBounds(category, obj) {
    if (!obj) return null;
    if (category === 'shape3d') return shape3dBounds(obj); // v4.10
    if (category === 'frame' || category === 'shape' || category === 'image' || category === 'text') {
      return {
        x: obj.x,
        y: obj.y,
        w: obj.w,
        h: obj.h,
        rotation: obj.rotation || 0
      };
    }
    if (category === 'line') {
      const minX = Math.min(obj.x1, obj.x2);
      const minY = Math.min(obj.y1, obj.y2);
      const maxX = Math.max(obj.x1, obj.x2);
      const maxY = Math.max(obj.y1, obj.y2);
      return {
        x: minX - 8,
        y: minY - 8,
        w: Math.max(16, maxX - minX + 16),
        h: Math.max(16, maxY - minY + 16),
        rotation: 0
      };
    }
    if (category === 'stroke') {
      return getStrokeBounds(obj);
    }
    if (category === 'instrument') {
      if (obj.id === 'inst_protractor') {
        return {
          x: obj.x - obj.radius,
          y: obj.y - obj.radius,
          w: obj.radius * 2,
          h: obj.radius + 25,
          rotation: obj.rotation || 0
        };
      }
      if (obj.id === 'inst_ruler') {
        const w = obj.lengthCm * PX_PER_CM;
        return {
          x: obj.x,
          y: obj.y,
          w: w,
          h: obj.heightPx,
          rotation: obj.rotation || 0
        };
      }
      if (obj.id === 'inst_compass') {
        const minX = Math.min(obj.nx, obj.px) - 30;
        const maxX = Math.max(obj.nx, obj.px) + 30;
        const hinge = getCompassHinge(obj);
        const minY = Math.min(obj.ny, obj.py, hinge.y) - 30;
        const maxY = Math.max(obj.ny, obj.py, hinge.y) + 30;
        return {
          x: minX,
          y: minY,
          w: maxX - minX,
          h: maxY - minY,
          rotation: 0
        };
      }
    }
    return null;
  }

  function getCompassHinge(comp) {
    const mx = (comp.nx + comp.px) / 2;
    const my = (comp.ny + comp.py) / 2;
    const d = dist(comp.nx, comp.ny, comp.px, comp.py);
    const legLen = Math.max(135, d * 0.65);
    const h = Math.sqrt(Math.max(30 * 30, legLen * legLen - (d / 2) * (d / 2)));
    // Perpendicular upward-biased direction
    const angle = Math.atan2(comp.py - comp.ny, comp.px - comp.nx);
    let perpX = Math.sin(angle);
    let perpY = -Math.cos(angle);
    if (perpY > 0) {
      perpX = -perpX;
      perpY = -perpY;
    }
    return {
      x: mx + perpX * h,
      y: my + perpY * h
    };
  }

  // v5.6: swing knob sits a FIXED 30 board px beyond the pencil tip,
  // along the needle->pencil line. Before, it sat 56 px beyond the
  // pencil along the leg direction, so at classroom zooms it floated
  // far below the compass, disconnected (Rahul's photo). Radial
  // placement also means the pointer angle at grab equals the pencil
  // angle, so the arc starts with no jump. Draw + hit test both use
  // this one function, so they always agree.
  function getCompassDrawDot(comp) {
    const dx = comp.px - comp.nx;
    const dy = comp.py - comp.ny;
    const len = Math.hypot(dx, dy) || 1;
    return {
      x: comp.px + (dx / len) * 30,
      y: comp.py + (dy / len) * 30
    };
  }

  // ---------------------------------------------------------
  // v4.26 COMPASS GEOMETRY — pure functions, no DOM or board
  // references, so compass-v426-test.js can extract this block
  // verbatim between the markers and run it in Node.
  // @compass-arc-start
  // Step one arc sweep: given the needle (cx, cy), the radius, the
  // pencil's angle when the sweep started and the pointer's new angle,
  // return the stepped points along the arc plus the new angle and how
  // far was swept. The arc starts exactly at the pencil's angle and
  // stops where the teacher releases — a 70 deg sweep is a 70 deg arc.
  function arcSweepStep(cx, cy, r, lastAngle, ang) {
    let diff = ang - lastAngle;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    const pts = [];
    if (Math.abs(diff) > 0.001) {
      const steps = Math.max(1, Math.ceil(Math.abs(diff) / (Math.PI / 60)));
      for (let i = 1; i <= steps; i++) {
        const a = lastAngle + (diff * i) / steps;
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    }
    return { points: pts, lastAngle: ang, swept: Math.abs(diff) };
  }
  // v4.26: rotate the whole compass around the needle — the pencil
  // keeps its exact distance from the needle, so rotating can never
  // change the size. Given the needle (cx, cy), the radius, the
  // pencil's angle at drag start and the pointer's angle around the
  // needle at drag start vs now, return the pencil's new position
  // and angle. The pointer's angle is wrapped to (-PI, PI] so a
  // sweep across the -180/180 seam does not jump.
  function compassRotateStep(cx, cy, r, startPencilAngle, startPointerAngle, pointerAngle) {
    let dAng = pointerAngle - startPointerAngle;
    while (dAng > Math.PI) dAng -= 2 * Math.PI;
    while (dAng < -Math.PI) dAng += 2 * Math.PI;
    const a = startPencilAngle + dAng;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, angle: a };
  }
  // v4.26: resize the compass from the pencil tip — the angle stays
  // exactly at its drag-start angle; only the radius follows the
  // pointer's distance from the needle, clamped to [minR, maxR].
  function compassResizeStep(nx, ny, pencilAngle, d, minR, maxR) {
    const r = Math.max(minR, Math.min(maxR, d));
    return { x: nx + Math.cos(pencilAngle) * r, y: ny + Math.sin(pencilAngle) * r, radius: r };
  }
  // @compass-arc-end

  // Is the point on the ruler's top measuring edge? Returns the snapped edge point + axis.
  function rulerEdgeInfo(wx, wy) {
    const ruler = board.instruments.ruler;
    if (!ruler.visible || !uiState.snapToRuler) return { onEdge: false };
    const local = unrotatePoint(wx, wy, ruler.x, ruler.y, ruler.rotation);
    const lx = local.x - ruler.x;
    const ly = local.y - ruler.y;
    const w = ruler.lengthCm * PX_PER_CM;
    if (lx < -10 || lx > w + 10 || Math.abs(ly) > 18) return { onEdge: false };
    const rad = ruler.rotation * DEG_TO_RAD;
    const cx = Math.max(0, Math.min(w, lx));
    const snapped = rotatePoint(ruler.x + cx, ruler.y, ruler.x, ruler.y, ruler.rotation);
    return {
      onEdge: true,
      x: snapped.x,
      y: snapped.y,
      ox: ruler.x,
      oy: ruler.y,
      ux: Math.cos(rad),
      uy: Math.sin(rad)
    };
  }

  function pointToSegmentDist(px, py, x1, y1, x2, y2) {
    const l2 = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
    if (l2 === 0) return dist(px, py, x1, y1);
    let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
    t = Math.max(0, Math.min(1, t));
    return dist(px, py, x1 + t * (x2 - x1), y1 + t * (y2 - y1));
  }

  // Test interactive handles on geometry instruments first
  function hitTestInstruments(wx, wy) {
    const hitR = 18 / viewport.zoom;

    // 1. Compass handles (Hinge, Pencil, Needle)
    const comp = board.instruments.compass;
    if (comp.visible) {
      const hinge = getCompassHinge(comp);
      if (dist(wx, wy, comp.px, comp.py) <= hitR * 1.2) {
        return { type: 'compass_pencil', inst: comp };
      }
      // Swing-to-draw handle sits beyond the pencil along the leg
      // (v4.24: hit area enlarged to hitR x 2, so the sweep is easy to start)
      const drawDot = getCompassDrawDot(comp);
      if (dist(wx, wy, drawDot.x, drawDot.y) <= hitR * 2) {
        return { type: 'compass_draw', inst: comp };
      }
      if (dist(wx, wy, comp.nx, comp.ny) <= hitR * 1.2) {
        return { type: 'compass_needle', inst: comp };
      }
      // v4.26: the hinge ball ROTATES the compass around the needle
      // (size locked by construction); the legs still MOVE it.
      if (dist(wx, wy, hinge.x, hinge.y) <= hitR * 1.3) {
        return { type: 'compass_rotate', inst: comp };
      }
      // Check legs
      if (
        pointToSegmentDist(wx, wy, hinge.x, hinge.y, comp.nx, comp.ny) <= 10 / viewport.zoom ||
        pointToSegmentDist(wx, wy, hinge.x, hinge.y, comp.px, comp.py) <= 10 / viewport.zoom
      ) {
        return { type: 'compass_hinge', inst: comp };
      }
    }

    // 2. Protractor handles (Ray handle, Rotate handle, Body)
    const prot = board.instruments.protractor;
    if (prot.visible) {
      const local = unrotatePoint(wx, wy, prot.x, prot.y, prot.rotation);
      const lx = local.x - prot.x;
      const ly = local.y - prot.y;

      // Ray handle position in local protractor coordinates (0 deg = right, counter-clockwise up)
      const rayRad = -prot.rayAngle * DEG_TO_RAD;
      const rayHx = Math.cos(rayRad) * (prot.radius + 14);
      const rayHy = Math.sin(rayRad) * (prot.radius + 14);
      if (dist(lx, ly, rayHx, rayHy) <= hitR * 1.3) {
        return { type: 'protractor_ray', inst: prot };
      }

      // Rotate handle on right baseline end
      const rotHx = prot.radius - 16;
      const rotHy = 14;
      if (dist(lx, ly, rotHx, rotHy) <= hitR * 1.25) {
        return { type: 'protractor_rotate', inst: prot };
      }

      // Resize handle on left baseline end
      if (dist(lx, ly, -(prot.radius - 16), 14) <= hitR * 1.25) {
        return { type: 'protractor_resize', inst: prot };
      }

      // Semi-circle body hit test
      const d = Math.hypot(lx, ly);
      if (d <= prot.radius && ly <= 22 && ly >= -prot.radius) {
        return { type: 'protractor_body', inst: prot };
      }
    }

    // 3. Ruler handles (Rotate handle, Body)
    const ruler = board.instruments.ruler;
    if (ruler.visible) {
      const w = ruler.lengthCm * PX_PER_CM;
      const h = ruler.heightPx;
      const local = unrotatePoint(wx, wy, ruler.x, ruler.y, ruler.rotation);
      const lx = local.x - ruler.x;
      const ly = local.y - ruler.y;

      // Resize handle at the left end (drag to change length, right end stays fixed)
      if (dist(lx, ly, 24, h / 2 + 4) <= hitR * 1.2) {
        return { type: 'ruler_resize', inst: ruler };
      }
      // Rotate handle near right end
      if (dist(lx, ly, w - 24, h / 2) <= hitR * 1.2) {
        return { type: 'ruler_rotate', inst: ruler };
      }
      if (lx >= 0 && lx <= w && ly >= 0 && ly <= h) {
        return { type: 'ruler_body', inst: ruler };
      }
    }

    return null;
  }

  // Test selection handles on currently selected object
  function hitTestSelectionHandles(wx, wy) {
    if (!selectedObject) return null;
    const obj = findObject(selectedObject.category, selectedObject.id);
    if (!obj) return null;
    const handleR = 11 / viewport.zoom;

    if (selectedObject.category === 'line') {
      if (dist(wx, wy, obj.x1, obj.y1) <= handleR * 1.3) return { handle: 'p1', obj };
      if (dist(wx, wy, obj.x2, obj.y2) <= handleR * 1.3) return { handle: 'p2', obj };
      return null;
    }

    if (selectedObject.category === 'stroke' && obj.kind === 'measure') {
      if (dist(wx, wy, obj.x1, obj.y1) <= handleR * 1.3) return { handle: 'p1', obj };
      if (dist(wx, wy, obj.x2, obj.y2) <= handleR * 1.3) return { handle: 'p2', obj };
      return null;
    }

    const b = getObjectBounds(selectedObject.category, obj);
    if (!b) return null;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const local = b.rotation ? unrotatePoint(wx, wy, cx, cy, b.rotation) : { x: wx, y: wy };

    // Rotation handle (top center - 26px)
    if (selectedObject.category === 'shape' || selectedObject.category === 'shape3d' || selectedObject.category === 'image' || selectedObject.category === 'text' || selectedObject.category === 'instrument') {
      if (dist(local.x, local.y, cx, b.y - 26 / viewport.zoom) <= handleR * 1.3) {
        return { handle: 'rotate', obj, bounds: b };
      }
    }

    // 8 resize handles for frames, shapes, images, circles
    if (
      selectedObject.category === 'frame' ||
      selectedObject.category === 'shape' ||
      selectedObject.category === 'shape3d' ||
      selectedObject.category === 'image' ||
      selectedObject.category === 'text' ||
      (selectedObject.category === 'stroke' && obj.kind === 'circle')
    ) {
      const pts = [
        { name: 'nw', x: b.x, y: b.y },
        { name: 'n', x: cx, y: b.y },
        { name: 'ne', x: b.x + b.w, y: b.y },
        { name: 'e', x: b.x + b.w, y: cy },
        { name: 'se', x: b.x + b.w, y: b.y + b.h },
        { name: 's', x: cx, y: b.y + b.h },
        { name: 'sw', x: b.x, y: b.y + b.h },
        { name: 'w', x: b.x, y: cy }
      ];
      for (const pt of pts) {
        if (dist(local.x, local.y, pt.x, pt.y) <= handleR * 1.25) {
          return { handle: pt.name, obj, bounds: b };
        }
      }
    }
    return null;
  }

  function hitTestBoardObjects(wx, wy, tolOverride) {
    const tol = tolOverride !== undefined ? tolOverride : 10 / viewport.zoom;

    // v4.11: 3D shapes FIRST — a click on a 3D shape must select the shape,
    // even where pen strokes or text lie over it. Before, strokes/text/lines
    // were tested first, so writing over a cylinder stole the click and the
    // shape's toolbar + handles never appeared. Trade-off: a stroke lying
    // exactly on a shape is now reached by marquee-select or the eraser.
    // v6.2: volume demo box — clicking it selects its 3D shape, so
    // Delete / toolbar work (before, clicks on the box hit nothing).
    const volObj = volumeBoxHit(wx, wy);
    if (volObj) return { category: 'shape3d', id: volObj.id, obj: volObj };

    // 3D shapes — face-polygon hit test, top-most first
    for (let i = (board.shapes3d || []).length - 1; i >= 0; i--) {
      const s3 = board.shapes3d[i];
      if (hitShape3dFace(s3, wx - s3.x, wy - s3.y)) {
        return { category: 'shape3d', id: s3.id, obj: s3 };
      }
    }

    // 1. Strokes (top-most first)
    for (let i = board.strokes.length - 1; i >= 0; i--) {
      const st = board.strokes[i];
      if (st.kind === 'circle') {
        const d = dist(wx, wy, st.cx, st.cy);
        // v4.30: a rubbed circle is an arc — a tap only hits where the
        // arc still is (the centre dot still counts, as drawn).
        if ((Math.abs(d - st.r) <= tol && angleInArc(Math.atan2(wy - st.cy, wx - st.cx), circleStartAngle(st), circleEndAngle(st))) || d <= tol) {
          return { category: 'stroke', id: st.id, obj: st };
        }
      } else if (st.kind === 'measure') {
        if (pointToSegmentDist(wx, wy, st.x1, st.y1, st.x2, st.y2) <= tol) {
          return { category: 'stroke', id: st.id, obj: st };
        }
      } else if (st.points && st.points.length) {
        for (let j = 0; j < st.points.length - 1; j++) {
          const p1 = st.points[j];
          const p2 = st.points[j + 1];
          if (pointToSegmentDist(wx, wy, p1.x, p1.y, p2.x, p2.y) <= Math.max(tol, (st.width || 4) / 2)) {
            return { category: 'stroke', id: st.id, obj: st };
          }
        }
        if (st.points.length === 1 && dist(wx, wy, st.points[0].x, st.points[0].y) <= tol) {
          return { category: 'stroke', id: st.id, obj: st };
        }
      }
    }

    // 2. Lines & Arrows
    for (let i = board.lines.length - 1; i >= 0; i--) {
      const ln = board.lines[i];
      if (pointToSegmentDist(wx, wy, ln.x1, ln.y1, ln.x2, ln.y2) <= Math.max(tol, (ln.width || 3))) {
        return { category: 'line', id: ln.id, obj: ln };
      }
    }

    // 3. Shapes
    for (let i = board.shapes.length - 1; i >= 0; i--) {
      const sh = board.shapes[i];
      const cx = sh.x + sh.w / 2;
      const cy = sh.y + sh.h / 2;
      const local = sh.rotation ? unrotatePoint(wx, wy, cx, cy, sh.rotation) : { x: wx, y: wy };
      if (local.x >= sh.x - tol && local.x <= sh.x + sh.w + tol && local.y >= sh.y - tol && local.y <= sh.y + sh.h + tol) {
        return { category: 'shape', id: sh.id, obj: sh };
      }
    }

    // 3a. Text boxes (v4)
    for (let i = (board.texts || []).length - 1; i >= 0; i--) {
      const tx = board.texts[i];
      const cx = tx.x + tx.w / 2;
      const cy = tx.y + tx.h / 2;
      const local = tx.rotation ? unrotatePoint(wx, wy, cx, cy, tx.rotation) : { x: wx, y: wy };
      if (local.x >= tx.x - tol && local.x <= tx.x + tx.w + tol && local.y >= tx.y - tol && local.y <= tx.y + tx.h + tol) {
        return { category: 'text', id: tx.id, obj: tx };
      }
    }

    // 3b. Images (v3) — inside rotated bounds
    for (let i = board.images.length - 1; i >= 0; i--) {
      const im = board.images[i];
      const cx = im.x + im.w / 2;
      const cy = im.y + im.h / 2;
      const local = im.rotation ? unrotatePoint(wx, wy, cx, cy, im.rotation) : { x: wx, y: wy };
      if (local.x >= im.x - tol && local.x <= im.x + im.w + tol && local.y >= im.y - tol && local.y <= im.y + im.h + tol) {
        return { category: 'image', id: im.id, obj: im };
      }
    }

    // 4. Frames (prefer header bar or border, or body if clicked in Select mode)
    for (let i = board.frames.length - 1; i >= 0; i--) {
      const fr = board.frames[i];
      const inHeader = wx >= fr.x && wx <= fr.x + fr.w && wy >= fr.y - 32 && wy <= fr.y;
      const inBody = wx >= fr.x && wx <= fr.x + fr.w && wy >= fr.y && wy <= fr.y + fr.h;
      if (inHeader || inBody) {
        return { category: 'frame', id: fr.id, obj: fr };
      }
    }

    return null;
  }

  // Snap point to ruler's top measuring edge if close
  function maybeSnapToRulerEdge(wx, wy) {
    const ruler = board.instruments.ruler;
    if (!ruler.visible || !uiState.snapToRuler) return { x: wx, y: wy };
    const local = unrotatePoint(wx, wy, ruler.x, ruler.y, ruler.rotation);
    const lx = local.x - ruler.x;
    const ly = local.y - ruler.y;
    const w = ruler.lengthCm * PX_PER_CM;
    if (lx >= -10 && lx <= w + 10 && Math.abs(ly) <= 18) {
      const snappedWorld = rotatePoint(ruler.x + Math.max(0, Math.min(w, lx)), ruler.y - 2, ruler.x, ruler.y, ruler.rotation);
      return snappedWorld;
    }
    return { x: wx, y: wy };
  }

  // Stamp Protractor Ray Line Action
  function stampProtractorRayAction() {
    pushHistory(); // v4.12 FIX: make Stamp Protractor Ray undoable
    const prot = board.instruments.protractor;
    const totalDeg = prot.rotation - prot.rayAngle;
    const rad = totalDeg * DEG_TO_RAD;
    const x2 = prot.x + Math.cos(rad) * prot.radius;
    const y2 = prot.y + Math.sin(rad) * prot.radius;
    const lineObj = {
      id: uid('line'),
      type: 'arrow',
      x1: prot.x,
      y1: prot.y,
      x2: x2,
      y2: y2,
      color: '#2563eb',
      width: 2.5,
      dashed: false,
      angleLabel: prot.rayAngle.toFixed(1) + '°'
    };
    board.lines.push(lineObj);
    window.BoardSync.send('line_add', lineObj);
    scheduleCloudSave();
    requestRender();
    showToast('Stamped ' + prot.rayAngle.toFixed(1) + '° ray');
  }

  // ---------------------------------------------------------
  // CANVAS RENDERING
  // ---------------------------------------------------------
  let renderPending = false;
  function requestRender() {
    if (!renderPending) {
      renderPending = true;
      requestAnimationFrame(renderBoard);
    }
  }

  // v4.8: only reset the backing store when the size actually changed.
  // Resetting canvas.width clears the bitmap, so an unconditional reset on
  // every call would flash the board; and a cheap no-op lets resizeCanvas
  // be called safely at the start of every stroke.
  function resizeCanvas() {
    const container = canvas.parentElement;
    if (!container) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = container.getBoundingClientRect();
    cachedCanvasRect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      requestRender();
    }
  }

  function renderBoard() {
    renderPending = false;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Clear background
    ctx.fillStyle = currentTheme === 'dark' ? '#0f172a' : '#f1f5f9';
    ctx.fillRect(0, 0, width, height);

    // 2. Apply per-device viewport transform
    ctx.save();
    ctx.translate(viewport.panX, viewport.panY);
    ctx.scale(viewport.zoom, viewport.zoom);

    // 3. Draw infinite subtle grid (1 cm = 30px major grid, 5mm = 15px minor grid)
    drawInfiniteGrid(width, height);

    // 4. Draw Frames (bottom board layer)
    for (const fr of board.frames) {
      drawFrame(fr);
    }

    // v6.0: advance perimeter/area animations (teacher syncs progress)
    // v6.1: + volume animations on 3D solids (same sync approach)
    const geo2dPlaying = tickGeo2dAnimations() || tickVolumeAnimations();

    // 5. Draw Shapes
    for (const sh of board.shapes) {
      drawShape(sh);
    }

    // 5b. Draw Images (v3) — pen/shapes can annotate over them, strokes draw above
    for (const im of board.images) {
      drawImageObject(im, ctx);
    }

    // 5c. Draw Text boxes (v4)
    for (const tx of (board.texts || [])) {
      drawTextObject(tx);
    }

    // 5d. Draw 3D shapes (v4.10) — above 2D shapes/texts, below strokes
    for (const s3 of (board.shapes3d || [])) {
      drawShape3d(s3);
    }
    // Keep the floating 3D toolbar under the selected shape after each render.
    positionShape3dControls();
    positionGeo2dControls(); // v6.0
    // v4.13: keep the floating text-size bar under the selected text box.
    positionTextSizeControls();

    // 6. Draw Lines & Arrows
    for (const ln of board.lines) {
      drawLineObject(ln);
    }

    // 7. Draw Freehand Strokes, Measure Lines & Drawn Compass Circles
    for (const st of board.strokes) {
      drawStrokeObject(st);
    }

    // 8. Draw in-progress creation preview (stroke / shape / line)
    if (interaction && interaction.preview) {
      if (interaction.type === 'draw_stroke' || interaction.type === 'compass_draw') {
        drawStrokeObject(interaction.preview);
      } else if (interaction.type === 'draw_shape') {
        drawShape(interaction.preview);
      } else if (interaction.type === 'draw_line' || interaction.type === 'ruler_line') {
        drawLineObject(interaction.preview);
      }
    }

    // 8b. Draw Frame Spotlight / Reveal Curtain (v4.12) — above frame content, below instruments
    drawSpotlightCurtain();

    // 8c. Draw Live Laser Pointer Trails (v4.12)
    drawLaserTrails();

    // 9. Draw Geometry Instruments (Ruler, Protractor, Compass)
    if (board.instruments.ruler.visible) {
      drawRuler(board.instruments.ruler);
    }
    if (board.instruments.protractor.visible) {
      drawProtractor(board.instruments.protractor);
    }
    if (board.instruments.compass.visible) {
      drawCompass(board.instruments.compass);
    }

    // 10. Draw Selection Overlay & Handles (v4.4: every item in a multi-selection gets an overlay)
    if (multiActive && multiSelection.length > 1) {
      for (const s of multiSelection) drawSelectionOverlay(s);
    } else if (selectedObject) {
      drawSelectionOverlay(selectedObject);
    }

    // 10a0. v6.6 group box + ✕ deselect button around a lasso/marquee group
    drawGroupSelectionBox();

    // 10a. v4.3 magnetic snap guide lines (while a frame drag is snapped)
    drawSnapGuides();

    // 10a2. v4.4 marquee selection box while dragging
    drawMarquee();

    // 10a3. v4.25 lasso loop while dragging
    drawLasso();

    // 10b. Crop-mode rectangle (v3)
    if (cropMode) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2 / viewport.zoom;
      ctx.setLineDash([8 / viewport.zoom, 6 / viewport.zoom]);
      ctx.strokeRect(
        Math.min(cropMode.startWx, cropMode.curWx),
        Math.min(cropMode.startWy, cropMode.curWy),
        Math.abs(cropMode.curWx - cropMode.startWx),
        Math.abs(cropMode.curWy - cropMode.startWy)
      );
      ctx.setLineDash([]);
      ctx.restore();
    }

    ctx.restore();
    ctx.restore();
    if (geo2dPlaying) requestRender(); // v6.0: keep animation frames coming
  }

  function drawInfiniteGrid(screenW, screenH) {
    const startWorld = screenToWorld(0, 0);
    const endWorld = screenToWorld(screenW, screenH);

    const majorStep = PX_PER_CM * 2; // 60px (2 cm)
    const minorStep = PX_PER_CM / 2; // 15px (0.5 cm)

    // Minor grid (hide when zoomed far out)
    if (viewport.zoom >= 0.45) {
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.lineWidth = 1 / viewport.zoom;
      const firstMinorX = Math.floor(startWorld.x / minorStep) * minorStep;
      const firstMinorY = Math.floor(startWorld.y / minorStep) * minorStep;
      for (let x = firstMinorX; x <= endWorld.x; x += minorStep) {
        ctx.moveTo(x, startWorld.y);
        ctx.lineTo(x, endWorld.y);
      }
      for (let y = firstMinorY; y <= endWorld.y; y += minorStep) {
        ctx.moveTo(startWorld.x, y);
        ctx.lineTo(endWorld.x, y);
      }
      ctx.stroke();
    }

    // Major grid
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
    ctx.lineWidth = 1 / viewport.zoom;
    const firstMajorX = Math.floor(startWorld.x / majorStep) * majorStep;
    const firstMajorY = Math.floor(startWorld.y / majorStep) * majorStep;
    for (let x = firstMajorX; x <= endWorld.x; x += majorStep) {
      ctx.moveTo(x, startWorld.y);
      ctx.lineTo(x, endWorld.y);
    }
    for (let y = firstMajorY; y <= endWorld.y; y += majorStep) {
      ctx.moveTo(startWorld.x, y);
      ctx.lineTo(endWorld.x, y);
    }
    ctx.stroke();
  }

  function drawFrame(fr) {
    ctx.save();
    // Subtle drop shadow
    ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;

    ctx.fillStyle = (currentTheme === 'dark' && (!fr.bg || fr.bg === '#ffffff')) ? '#1e293b' : (fr.bg || '#ffffff');
    ctx.fillRect(fr.x, fr.y, fr.w, fr.h);

    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(fr.x, fr.y, fr.w, fr.h);

    // v4.12: Internal frame paper pattern ('grid' default, 'dots' isometric, 'lined', or 'blank')
    const pat = fr.pattern || 'dots'; // v5.0 default surface
    if (pat === 'grid') {
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      for (let x = fr.x + PX_PER_CM; x < fr.x + fr.w; x += PX_PER_CM) {
        ctx.moveTo(x, fr.y);
        ctx.lineTo(x, fr.y + fr.h);
      }
      for (let y = fr.y + PX_PER_CM; y < fr.y + fr.h; y += PX_PER_CM) {
        ctx.moveTo(fr.x, y);
        ctx.lineTo(fr.x + fr.w, y);
      }
      ctx.stroke();
    } else if (pat === 'lined') {
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
      ctx.lineWidth = 1;
      for (let y = fr.y + PX_PER_CM; y < fr.y + fr.h; y += PX_PER_CM) {
        ctx.moveTo(fr.x, y);
        ctx.lineTo(fr.x + fr.w, y);
      }
      ctx.stroke();
    } else if (pat === 'dots') {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
      const rowH = PX_PER_CM * 0.8660254; // isometric triangle height
      let rowIdx = 0;
      for (let y = fr.y + PX_PER_CM; y < fr.y + fr.h - 4; y += rowH, rowIdx++) {
        const offsetX = (rowIdx % 2 === 1) ? (PX_PER_CM / 2) : 0;
        for (let x = fr.x + PX_PER_CM + offsetX; x < fr.x + fr.w - 4; x += PX_PER_CM) {
          ctx.fillRect(x - 1, y - 1, 2.2, 2.2);
        }
      }
    }

    // v4: frame titles are NOT drawn (removed by request; title field kept in data only).
    // v4.3: locked frames show a small lock badge at the top-left corner.
    if (fr.locked) {
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(fr.x + 6, fr.y + 6, 26, 26);
      ctx.fillStyle = '#ffffff';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('🔒', fr.x + 19, fr.y + 20);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
    // v4.8: frame number (creation order) at the top-right corner.
    if (fr.seq && fr.w >= 70) {
      const label = String(fr.seq);
      ctx.font = 'bold 13px Inter, sans-serif';
      const bw = ctx.measureText(label).width + 12;
      const bh = 22;
      const bx = fr.x + fr.w - bw - 6;
      const by = fr.y + 6;
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
  }

  // v3: cached <img> element for a board image object (loads once, re-renders on load)
  function getImageElement(im) {
    if (!im || !im.src) return null;
    const cached = imageElementCache.get(im.id);
    if (cached && cached.src === im.src) return cached.el;
    const el = new Image();
    el.onload = () => requestRender();
    el.onerror = () => requestRender();
    el.src = im.src;
    imageElementCache.set(im.id, { src: im.src, el: el });
    return el;
  }

  // v3: draw one board image (targetCtx defaults to the main canvas ctx)
  function drawImageObject(im, targetCtx) {
    const c = targetCtx || ctx;
    const el = getImageElement(im);
    c.save();
    const cx = im.x + im.w / 2;
    const cy = im.y + im.h / 2;
    if (im.rotation) {
      c.translate(cx, cy);
      c.rotate(im.rotation * DEG_TO_RAD);
      c.translate(-cx, -cy);
    }
    if (el && el.complete && el.naturalWidth > 0) {
      c.drawImage(el, im.x, im.y, im.w, im.h);
    } else {
      c.fillStyle = '#e2e8f0';
      c.fillRect(im.x, im.y, im.w, im.h);
      c.fillStyle = '#475569';
      c.font = '600 13px Inter, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('Loading image…', cx, cy);
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
    }
    c.restore();
  }

  function drawShape(sh) {
    if (GEO2D.isGeo(sh)) { drawGeo2dShape(sh); return; } // v6.0
    ctx.save();
    const cx = sh.x + sh.w / 2;
    const cy = sh.y + sh.h / 2;
    if (sh.rotation) {
      ctx.translate(cx, cy);
      ctx.rotate(sh.rotation * DEG_TO_RAD);
      ctx.translate(-cx, -cy);
    }

    ctx.beginPath();
    if (sh.shapeType === 'rect') {
      ctx.roundRect(sh.x, sh.y, sh.w, sh.h, 4);
    } else if (sh.shapeType === 'ellipse') {
      ctx.ellipse(cx, cy, Math.abs(sh.w / 2), Math.abs(sh.h / 2), 0, 0, Math.PI * 2);
    } else if (sh.shapeType === 'triangle') {
      ctx.moveTo(cx, sh.y);
      ctx.lineTo(sh.x + sh.w, sh.y + sh.h);
      ctx.lineTo(sh.x, sh.y + sh.h);
      ctx.closePath();
    } else if (sh.shapeType === 'diamond') {
      ctx.moveTo(cx, sh.y);
      ctx.lineTo(sh.x + sh.w, cy);
      ctx.lineTo(cx, sh.y + sh.h);
      ctx.lineTo(sh.x, cy);
      ctx.closePath();
    } else if (sh.shapeType === 'trapezium') {
      ctx.moveTo(sh.x + sh.w * 0.2, sh.y);
      ctx.lineTo(sh.x + sh.w * 0.8, sh.y);
      ctx.lineTo(sh.x + sh.w, sh.y + sh.h);
      ctx.lineTo(sh.x, sh.y + sh.h);
      ctx.closePath();
    }

    if (sh.fill && sh.fill !== 'transparent') {
      ctx.fillStyle = sh.fill;
      ctx.fill();
    }
    ctx.strokeStyle = displayColor(sh.stroke || '#1d4ed8');
    ctx.lineWidth = sh.strokeWidth || 3;
    ctx.stroke();
    ctx.restore();
  }


  // ---------------------------------------------------------
  // v6.0 2D GEOMETRY SHAPES — rendering, perimeter/area
  // animations, floating toolbar, insertion.
  // Animation state rides on the shape object (sh.anim) and
  // syncs through the existing shape_update message: teacher
  // sends throttled progress while playing; students advance
  // locally from the last synced t so motion stays smooth.
  // ---------------------------------------------------------
  const GEO2D_SIDE_COLORS = ['#2563eb', '#059669', '#dc2626', '#d97706'];
  const geo2dAnimClock = new Map(); // id -> last tick timestamp (local only)
  const geo2dAnimSyncAt = new Map(); // id -> last teacher sync timestamp
  let geo2dControlsEl = null;
  let geo2dControlsKey = null;

  function geo2dAnimDuration(mode) { return mode === 'area' || mode === 'unroll' ? 7000 : 6000; }

  // Advance every playing animation; returns true while any is playing
  // so renderBoard keeps the frame loop alive.
  function tickGeo2dAnimations() {
    const now = performance.now();
    let anyPlaying = false;
    for (const sh of board.shapes) {
      if (!GEO2D.isGeo(sh) || !sh.anim || !sh.anim.playing) continue;
      anyPlaying = true;
      const last = geo2dAnimClock.get(sh.id) || now;
      geo2dAnimClock.set(sh.id, now);
      const dt = Math.min(100, now - last);
      const dir = sh.anim.dir === -1 ? -1 : 1; // v6.3 Reroll
      sh.anim.t = GEO2D.clamp01((sh.anim.t || 0) +
        dir * dt * (sh.anim.speed || 1) / geo2dAnimDuration(sh.anim.mode));
      if ((dir > 0 && sh.anim.t >= 1) || (dir < 0 && sh.anim.t <= 0)) {
        sh.anim.playing = false;
        anyPlaying = board.shapes.some((s) => GEO2D.isGeo(s) && s.anim && s.anim.playing);
        if (isTeacher()) {
          window.BoardSync.send('shape_update', sh);
          scheduleCloudSave();
        }
        refreshGeo2dControls();
      } else if (isTeacher() && now - (geo2dAnimSyncAt.get(sh.id) || 0) > 150) {
        geo2dAnimSyncAt.set(sh.id, now);
        window.BoardSync.send('shape_update', sh);
      }
    }
    return anyPlaying;
  }

  function geo2dPath(sh) {
    ctx.beginPath();
    if (sh.geo === 'circle') {
      ctx.ellipse(sh.x + sh.w / 2, sh.y + sh.h / 2, sh.w / 2, sh.h / 2, 0, 0, Math.PI * 2);
      return;
    }
    const v = GEO2D.vertices(sh);
    ctx.moveTo(v[0].x, v[0].y);
    for (let i = 1; i < v.length; i++) ctx.lineTo(v[i].x, v[i].y);
    ctx.closePath();
  }

  function geo2dPolyPath(pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
  }

  function geo2dLabel(text, x, y, size, color, align) {
    ctx.save();
    ctx.font = '700 ' + (size || 14) + 'px Inter, sans-serif';
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = currentTheme === 'dark' ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.9)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color || (currentTheme === 'dark' ? '#f1f5f9' : '#0f172a');
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  // Side-length + angle labels (circle: r and d). Drawn in the shape's
  // rotated frame so they track the geometry.
  function drawGeo2dLabels(sh) {
    const d = GEO2D.dimsCm(sh);
    if (sh.geo === 'circle') {
      const cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2, r = GEO2D.radiusPx(sh);
      ctx.save();
      ctx.strokeStyle = displayColor(sh.stroke || '#1d4ed8');
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + r * Math.cos(-0.7), cy + r * Math.sin(-0.7)); ctx.stroke();
      ctx.fillStyle = displayColor(sh.stroke || '#1d4ed8');
      ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      geo2dLabel('r = ' + GEO2D.fmt(d.r) + ' cm', cx + r * 0.42, cy - r * 0.42, 14);
      geo2dLabel('d = ' + GEO2D.fmt(d.d) + ' cm', cx, cy + 16, 14);
      return;
    }
    const v = GEO2D.vertices(sh);
    const sides = GEO2D.sideLengthsPx(sh);
    const cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2;
    for (let i = 0; i < v.length; i++) {
      const p = v[i], q = v[(i + 1) % v.length];
      const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
      let ox = mx - cx, oy = my - cy;
      const ol = Math.hypot(ox, oy) || 1;
      geo2dLabel(GEO2D.fmt(sides[i] / GEO2D.PX) + ' cm',
        mx + ox / ol * 18, my + oy / ol * 18, 14);
    }
    const angles = GEO2D.anglesDeg(sh);
    for (let i = 0; i < v.length; i++) {
      const p = v[i];
      let ix = cx - p.x, iy = cy - p.y;
      const il = Math.hypot(ix, iy) || 1;
      geo2dLabel(Math.round(angles[i]) + '°', p.x + ix / il * 24, p.y + iy / il * 24, 12,
        currentTheme === 'dark' ? '#cbd5e1' : '#475569');
    }
    if (sh.geo === 'parallelogram' || sh.geo === 'trapezium') {
      // dashed height line
      const hx = sh.geo === 'parallelogram' ? sh.x + sh.w - (sh.w - d.base * GEO2D.PX) : sh.x + sh.w / 3;
      ctx.save();
      ctx.strokeStyle = currentTheme === 'dark' ? '#e2e8f0' : '#334155';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(hx, sh.y); ctx.lineTo(hx, sh.y + sh.h); ctx.stroke();
      ctx.restore();
      geo2dLabel('h = ' + GEO2D.fmt(d.height) + ' cm', hx + 34, sh.y + sh.h / 2, 13);
    }
    if (sh.geo === 'rhombus') {
      ctx.save();
      ctx.strokeStyle = currentTheme === 'dark' ? '#e2e8f0' : '#334155';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(v[3].x, v[3].y); ctx.lineTo(v[1].x, v[1].y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(v[0].x, v[0].y); ctx.lineTo(v[2].x, v[2].y); ctx.stroke();
      ctx.restore();
      geo2dLabel('d₁ = ' + GEO2D.fmt(d.d1) + ' cm', cx, cy - 14, 13);
      geo2dLabel('d₂ = ' + GEO2D.fmt(d.d2) + ' cm', cx + 40, cy + 14, 13);
    }
  }

  // Perimeter animation graphics (rotated frame): coloured trail per
  // side, walking dot; circle also unrolls into a straight line below.
  function drawGeo2dPerimeter(sh, t) {
    const totalPx = GEO2D.perimeterCm(sh) * GEO2D.PX;
    const covered = totalPx * t;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (sh.geo === 'circle') {
      const cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2, r = GEO2D.radiusPx(sh);
      ctx.strokeStyle = GEO2D_SIDE_COLORS[0];
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + covered / r);
      ctx.stroke();
      // unrolled circumference line under the circle
      const ly = sh.y + sh.h + 34;
      const lx = cx - totalPx / 2;
      ctx.strokeStyle = currentTheme === 'dark' ? '#475569' : '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + totalPx, ly); ctx.stroke();
      ctx.strokeStyle = GEO2D_SIDE_COLORS[0];
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + covered, ly); ctx.stroke();
      geo2dLabel('circumference unrolls to 2πr', cx, ly + 20, 13);
    } else {
      const v = GEO2D.vertices(sh);
      const sides = GEO2D.sideLengthsPx(sh);
      let remaining = covered;
      for (let i = 0; i < v.length && remaining > 0; i++) {
        const p = v[i], q = v[(i + 1) % v.length];
        const f = Math.min(1, remaining / sides[i]);
        ctx.strokeStyle = GEO2D_SIDE_COLORS[i % GEO2D_SIDE_COLORS.length];
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f);
        ctx.stroke();
        remaining -= sides[i];
      }
    }
    const dot = GEO2D.pointAtPerimeter(sh, covered);
    ctx.fillStyle = '#f59e0b';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(dot.x, dot.y, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  // Area animation graphics (rotated frame).
  function drawGeo2dArea(sh, t) {
    const ease = t * t * (3 - 2 * t);
    ctx.save();
    if (sh.geo === 'rectangle' || sh.geo === 'square') {
      const g = GEO2D.unitGrid(sh);
      const shown = Math.floor(t * g.total + 1e-9);
      for (let i = 0; i < shown; i++) {
        const col = i % g.cols, row = Math.floor(i / g.cols);
        ctx.fillStyle = GEO2D_SIDE_COLORS[row % GEO2D_SIDE_COLORS.length] + '55';
        ctx.strokeStyle = GEO2D_SIDE_COLORS[row % GEO2D_SIDE_COLORS.length];
        ctx.lineWidth = 1.6;
        const ux = sh.x + col * g.cellW, uy = sh.y + row * g.cellH;
        ctx.fillRect(ux + 1, uy + 1, g.cellW - 2, g.cellH - 2);
        ctx.strokeRect(ux + 1, uy + 1, g.cellW - 2, g.cellH - 2);
      }
      geo2dLabel(shown + ' unit squares', sh.x + sh.w / 2, sh.y - 20, 15);
    } else if (sh.geo === 'parallelogram') {
      const cut = GEO2D.parallelogramCut(sh);
      const slide = ease * cut.slideDx;
      const tri = cut.triangle.map((p) => ({ x: p.x + slide, y: p.y }));
      // dashed height + cut line
      ctx.strokeStyle = currentTheme === 'dark' ? '#e2e8f0' : '#334155';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(cut.triangle[1].x, sh.y); ctx.lineTo(cut.triangle[2].x, sh.y + sh.h);
      ctx.stroke();
      ctx.setLineDash([]);
      geo2dPolyPath(tri);
      ctx.fillStyle = 'rgba(245,158,11,0.55)';
      ctx.fill();
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      if (t > 0.95) geo2dLabel('now a rectangle: base × height', sh.x + sh.w / 2, sh.y - 20, 15);
    } else if (sh.geo === 'trapezium') {
      const copy = GEO2D.trapeziumCopy(sh, ease * Math.PI);
      geo2dPolyPath(copy);
      ctx.fillStyle = 'rgba(5,150,105,0.40)';
      ctx.fill();
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      if (t > 0.95) {
        geo2dLabel('together: parallelogram (a + b) × h — one trapezium is half',
          sh.x + sh.w / 2, sh.y - 20, 15);
      }
    } else if (sh.geo === 'rhombus') {
      const src = GEO2D.rhombusTriangles(sh);
      const dst = GEO2D.rhombusRectTargets(sh);
      for (let i = 0; i < 4; i++) {
        const tri = src[i].map((p, k) => ({
          x: p.x + (dst[i][k].x - p.x) * ease,
          y: p.y + (dst[i][k].y - p.y) * ease
        }));
        geo2dPolyPath(tri);
        ctx.fillStyle = GEO2D_SIDE_COLORS[i] + '66';
        ctx.fill();
        ctx.strokeStyle = GEO2D_SIDE_COLORS[i];
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (t > 0.95) geo2dLabel('rectangle d₁ × d₂/2', sh.x + sh.w / 2, sh.y - 20, 15);
    } else if (sh.geo === 'circle') {
      const n = 16;
      const src = GEO2D.circleSectors(sh, n);
      const dst = GEO2D.sectorTargets(sh, n);
      for (let i = 0; i < n; i++) {
        const wedge = src[i].map((p, k) => ({
          x: p.x + (dst[i][k].x - p.x) * ease,
          y: p.y + (dst[i][k].y - p.y) * ease
        }));
        geo2dPolyPath(wedge);
        ctx.fillStyle = GEO2D_SIDE_COLORS[i % 2] + '66';
        ctx.fill();
        ctx.strokeStyle = GEO2D_SIDE_COLORS[i % 2];
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (t > 0.95) {
        const r = GEO2D.dimsCm(sh).r;
        geo2dLabel('≈ rectangle πr × r = ' + GEO2D.fmt(Math.PI * r) + ' × ' + GEO2D.fmt(r),
          sh.x + sh.w / 2, sh.y - 24, 15);
      }
    }
    ctx.restore();
  }

  // v6.2 perimeter unroll (rotated frame): the shape itself opens
  // step by step — each side hinges open one by one (wire-frame
  // unfolding) until all sides lie in one straight line. Colours,
  // length labels and total retained; circle arc straightens too.
  function drawGeo2dUnroll(sh, t) {
    const layout = GEO2D.unrollHingeLayout(sh, t);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (layout.circle && t < 1) {
      ctx.strokeStyle = GEO2D_SIDE_COLORS[0];
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(layout.arc.cx, layout.arc.cy, layout.arc.r,
        layout.arc.start, layout.arc.end);
      ctx.stroke();
    }
    layout.segments.forEach((seg) => {
      const color = GEO2D_SIDE_COLORS[seg.colorIndex % GEO2D_SIDE_COLORS.length];
      ctx.strokeStyle = color;
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(seg.x1, seg.y1); ctx.lineTo(seg.x2, seg.y2); ctx.stroke();
      // hinge dot at each joint
      ctx.fillStyle = currentTheme === 'dark' ? '#f1f5f9' : '#0f172a';
      ctx.beginPath(); ctx.arc(seg.x1, seg.y1, 4, 0, Math.PI * 2); ctx.fill();
      if (seg.opened >= 0.999 || t >= 1) {
        const mx = (seg.x1 + seg.x2) / 2, my = (seg.y1 + seg.y2) / 2;
        const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
        const dl = Math.hypot(dx, dy) || 1;
        geo2dLabel(seg.label + ' cm', mx - dy / dl * 20, my + dx / dl * 20, 13, color);
      }
    });
    const last = layout.segments[layout.segments.length - 1];
    if (last) {
      ctx.fillStyle = currentTheme === 'dark' ? '#f1f5f9' : '#0f172a';
      ctx.beginPath(); ctx.arc(last.x2, last.y2, 4, 0, Math.PI * 2); ctx.fill();
    }
    if (t >= 1) {
      const first = layout.segments[0];
      if (first && last) {
        geo2dLabel('straight line = ' + GEO2D.fmt(layout.totalCm) + ' cm',
          (first.x1 + last.x2) / 2, Math.max(first.y1, last.y2) + 30, 14);
      }
    }
    ctx.restore();
  }

  // Formula + counter line, drawn unrotated below the shape so it is
  // always readable whatever the rotation.
  function drawGeo2dFormula(sh) {
    if (!sh.anim || !sh.anim.mode) return;
    const t = GEO2D.clamp01(sh.anim.t);
    const cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2;
    const rad = Math.hypot(sh.w, sh.h) / 2;
    let text;
    if (sh.anim.mode === 'perimeter' || sh.anim.mode === 'unroll') {
      const f = GEO2D.perimeterFormula(sh);
      const coveredCm = GEO2D.perimeterCm(sh) * t;
      text = 'Perimeter = ' + f.symbolic + ' = ' + f.numeric + ' = ' +
        GEO2D.fmt(f.total) + ' cm   ·   covered ' + GEO2D.fmt(coveredCm) + ' cm';
    } else {
      const f = GEO2D.areaFormula(sh);
      text = 'Area = ' + f.symbolic + ' = ' + f.numeric + ' = ' +
        GEO2D.fmt(f.total) + ' cm²';
      if (sh.geo === 'rectangle' || sh.geo === 'square') {
        const g = GEO2D.unitGrid(sh);
        text += '   ·   ' + Math.floor(t * g.total + 1e-9) + ' / ' + g.total + ' squares';
      }
    }
    ctx.save();
    ctx.font = '700 17px Inter, sans-serif';
    const tw = ctx.measureText(text).width;
    const bx = cx - tw / 2 - 14, by = cy + rad + 18;
    ctx.fillStyle = currentTheme === 'dark' ? 'rgba(30,41,59,0.95)' : 'rgba(255,255,255,0.95)';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 28, 36, 10);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = currentTheme === 'dark' ? '#f1f5f9' : '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, by + 19);
    ctx.restore();
  }

  function drawGeo2dShape(sh) {
    const cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2;
    ctx.save();
    if (sh.rotation) {
      ctx.translate(cx, cy);
      ctx.rotate(sh.rotation * DEG_TO_RAD);
      ctx.translate(-cx, -cy);
    }
    geo2dPath(sh);
    if (sh.fill && sh.fill !== 'transparent') {
      ctx.fillStyle = sh.fill;
      ctx.fill();
    }
    ctx.strokeStyle = displayColor(sh.stroke || '#1d4ed8');
    ctx.lineWidth = sh.strokeWidth || 3;
    ctx.lineJoin = 'round';
    ctx.stroke();
    if (sh.anim && sh.anim.mode === 'perimeter') drawGeo2dPerimeter(sh, GEO2D.clamp01(sh.anim.t));
    if (sh.anim && sh.anim.mode === 'unroll') drawGeo2dUnroll(sh, GEO2D.clamp01(sh.anim.t));
    if (sh.anim && sh.anim.mode === 'area') drawGeo2dArea(sh, GEO2D.clamp01(sh.anim.t));
    drawGeo2dLabels(sh);
    ctx.restore();
    drawGeo2dFormula(sh);
  }

  function insertGeo2d(kind) {
    if (!isTeacher() || GEO2D.KINDS.indexOf(kind) < 0) return;
    pushHistory();
    const centre = workingFrameCentre();
    const def = GEO2D.DEFAULT_CM[kind];
    const w = def.w * GEO2D.PX, h = def.h * GEO2D.PX;
    // cascade so repeated deploys never stack exactly (v5.8 rule)
    let dx = 0, dy = 0;
    for (let step = 0; step < 12; step++) {
      const clash = board.shapes.some((o) => GEO2D.isGeo(o) &&
        Math.hypot(o.x + o.w / 2 - (centre.x + dx), o.y + o.h / 2 - (centre.y + dy)) < 56);
      if (!clash) break;
      dx += 56; dy += 40;
    }
    const obj = {
      id: uid('shape'), shapeType: GEO2D.FALLBACK_TYPE[kind], geo: kind,
      x: Math.round(centre.x + dx - w / 2), y: Math.round(centre.y + dy - h / 2),
      w: w, h: h, rotation: 0,
      fill: uiState.shapeNoFill ? 'transparent' : uiState.shapeFill,
      stroke: uiState.shapeStroke, strokeWidth: uiState.shapeStrokeWidth,
      anim: { mode: null, t: 0, playing: false, speed: 1 }
    };
    board.shapes.push(obj);
    selectedObject = { category: 'shape', id: obj.id };
    window.BoardSync.send('shape_add', obj);
    scheduleCloudSave();
    updateReadouts();
    requestRender();
    showToast(GEO2D.LABELS[kind] + ' added — drag to move, ⟳ handle rotates, Perimeter/Area below');
  }

  function geo2dSetAnim(sh, patch) {
    sh.anim = Object.assign({ mode: null, t: 0, playing: false, speed: 1 }, sh.anim || {}, patch);
    geo2dAnimClock.set(sh.id, performance.now());
    window.BoardSync.send('shape_update', sh);
    scheduleCloudSave();
    refreshGeo2dControls();
    requestRender();
  }

  function ensureGeo2dControls() {
    if (geo2dControlsEl) return geo2dControlsEl;
    const el = document.createElement('div');
    el.id = 'geo2dControls';
    el.style.position = 'fixed';
    el.style.zIndex = '9998';
    el.style.display = 'none';
    el.style.alignItems = 'center';
    el.style.gap = '8px';
    el.style.flexWrap = 'wrap';
    el.style.maxWidth = '94vw';
    el.style.background = currentTheme === 'dark' ? '#1e293b' : '#ffffff';
    el.style.color = currentTheme === 'dark' ? '#f1f5f9' : '#0f172a';
    el.style.border = '2px solid #059669';
    el.style.borderRadius = '10px';
    el.style.padding = '6px 10px';
    el.style.boxShadow = '0 4px 16px rgba(0,0,0,0.25)';
    el.style.fontFamily = 'Inter, sans-serif';
    el.style.fontSize = '12px';
    document.body.appendChild(el);
    geo2dControlsEl = el;
    return el;
  }

  function selectedGeo2d() {
    if (!selectedObject || selectedObject.category !== 'shape') return null;
    const sh = findObject('shape', selectedObject.id);
    return GEO2D.isGeo(sh) ? sh : null;
  }

  function refreshGeo2dControls() {
    const el = ensureGeo2dControls();
    const sel = selectedGeo2d();
    if (!sel || !isTeacher()) { el.style.display = 'none'; geo2dControlsKey = null; return; }
    const anim = sel.anim || { mode: null, t: 0, playing: false, speed: 1 };
    const btn = (id, label, title, active) =>
      '<button type="button" id="' + id + '" title="' + title + '" style="cursor:pointer;padding:3px 9px;border-radius:999px;font-weight:700;border:' +
      (active ? '2px solid #059669;background:#059669;color:#ffffff' : '2px solid #94a3b8;background:transparent;color:inherit') +
      ';">' + label + '</button>';
    let html = '<span style="font-weight:800;white-space:nowrap;">' + GEO2D.LABELS[sel.geo] + '</span>';
    html += btn('geo2dPerimeterBtn',
      anim.mode === 'perimeter' && anim.playing ? '⏸ Perimeter' : '▶ Perimeter',
      'Animate perimeter — dot walks the boundary', anim.mode === 'perimeter');
    html += btn('geo2dAreaBtn',
      anim.mode === 'area' && anim.playing ? '⏸ Area' : '▶ Area',
      'Animate area — squares / cut-and-rearrange', anim.mode === 'area');
    html += btn('geo2dUnrollBtn',
      anim.mode === 'unroll' && anim.playing ? '⏸ Unroll' : '▶ Unroll',
      'Perimeter unroll — boundary straightens into one line', anim.mode === 'unroll');
    html += btn('geo2dRerollBtn', '↩ Reroll',
      'Roll the straight line back into the shape', anim.dir === -1 && anim.playing);
    // v6.3 fill colours + no colour, right in the shape toolbar
    html += '<span style="display:flex;align-items:center;gap:4px;white-space:nowrap;">Fill ' +
      GEO2D.FILL_COLORS.map((c) => {
        const activeFill = GEO2D.normalizeFill(sel.fill) === c;
        const bg = c === 'transparent'
          ? 'repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 0 0/10px 10px' : c;
        return '<button type="button" data-geo2d-fill="' + c + '" title="' +
          (c === 'transparent' ? 'No colour' : 'Fill ' + c) +
          '" style="width:22px;height:22px;border-radius:50%;cursor:pointer;padding:0;background:' + bg +
          ';border:' + (activeFill ? '3px solid #059669' : '2px solid #94a3b8') + ';"></button>';
      }).join('') + '</span>';
    html += btn('geo2dSpeedBtn', 'Speed ×' + (anim.speed || 1), 'Animation speed', false);
    html += '<span id="geo2dProgress" style="white-space:nowrap;font-weight:700;">' +
      Math.round(GEO2D.clamp01(anim.t) * 100) + '%</span>';
    html += '<span style="display:flex;align-items:center;gap:4px;white-space:nowrap;">Size ' +
      '<button type="button" id="geo2dSizeMinus" title="Smaller" style="width:24px;height:24px;cursor:pointer;font-size:15px;line-height:1;">−</button>' +
      '<button type="button" id="geo2dSizePlus" title="Bigger" style="width:24px;height:24px;cursor:pointer;font-size:15px;line-height:1;">+</button></span>';
    // v6.1 manual dimensions (cm): type exact values; drag resize
    // still works too. Change applies on Enter / leaving the field.
    const dimVals = GEO2D.dimFieldValues(sel);
    html += '<span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
      (GEO2D.DIM_FIELDS[sel.geo] || []).map((f) =>
        '<label style="display:flex;align-items:center;gap:3px;white-space:nowrap;">' + f[1] +
        ' <input type="number" min="0.5" max="60" step="0.5" data-geo2d-dim="' + f[0] +
        '" value="' + GEO2D.fmt(dimVals[f[0]]) +
        '" style="width:56px;padding:2px 4px;border-radius:6px;border:1.5px solid #94a3b8;font-weight:700;">cm</label>'
      ).join('') + '</span>';
    html += '<button type="button" id="geo2dDeleteBtn" style="cursor:pointer;">Delete</button>';
    el.innerHTML = html;
    el.style.display = 'flex';
    geo2dControlsKey = sel.id + '|' + anim.mode + '|' + anim.playing + '|' + (anim.speed || 1) +
      '|' + sel.w + 'x' + sel.h + '|' + JSON.stringify(sel.geoParams || {}) +
      '|' + GEO2D.normalizeFill(sel.fill);
    const toggleMode = (mode) => {
      const a = sel.anim || {};
      if (a.mode === mode && a.playing && a.dir !== -1) {
        geo2dSetAnim(sel, { playing: false }); // pause mid-way
      } else if (a.mode === mode && a.t > 0 && a.t < 1) {
        geo2dSetAnim(sel, { playing: true, dir: 1 }); // resume forward
      } else {
        geo2dSetAnim(sel, { mode: mode, t: 0, playing: true, dir: 1 }); // restart
      }
    };
    el.querySelector('#geo2dPerimeterBtn').addEventListener('click', () => toggleMode('perimeter'));
    el.querySelector('#geo2dAreaBtn').addEventListener('click', () => toggleMode('area'));
    el.querySelector('#geo2dUnrollBtn').addEventListener('click', () => toggleMode('unroll'));
    el.querySelectorAll('[data-geo2d-dim]').forEach((input) => {
      input.addEventListener('change', () => {
        const field = input.getAttribute('data-geo2d-dim');
        const res = GEO2D.applyDimCm(sel, field, Number(input.value));
        if (!res) {
          showToast('That size is not possible for this shape — check the value');
          refreshGeo2dControls();
          return;
        }
        pushHistory();
        const cx = sel.x + sel.w / 2, cy = sel.y + sel.h / 2;
        sel.w = Math.round(res.w); sel.h = Math.round(res.h);
        sel.geoParams = res.geoParams;
        sel.x = Math.round(cx - sel.w / 2);
        sel.y = Math.round(cy - sel.h / 2);
        window.BoardSync.send('shape_update', sel);
        scheduleCloudSave();
        refreshGeo2dControls();
        requestRender();
      });
      input.addEventListener('keydown', (e) => { e.stopPropagation(); });
    });
    el.querySelector('#geo2dRerollBtn').addEventListener('click', () => {
      const a = sel.anim || {};
      // Roll back into the shape: from current unroll position, or
      // from the full straight line if it was not unrolled yet.
      const fromT = (a.mode === 'unroll' && a.t > 0) ? a.t : 1;
      geo2dSetAnim(sel, { mode: 'unroll', t: fromT, playing: true, dir: -1 });
    });
    el.querySelectorAll('[data-geo2d-fill]').forEach((btnEl) => {
      btnEl.addEventListener('click', () => {
        pushHistory();
        sel.fill = btnEl.getAttribute('data-geo2d-fill');
        uiState.shapeNoFill = sel.fill === 'transparent';
        if (!uiState.shapeNoFill) uiState.shapeFill = sel.fill;
        window.BoardSync.send('shape_update', sel);
        scheduleCloudSave();
        refreshGeo2dControls();
        requestRender();
      });
    });
    el.querySelector('#geo2dSpeedBtn').addEventListener('click', () => {
      const speeds = [0.5, 1, 2];
      const cur = (sel.anim && sel.anim.speed) || 1;
      geo2dSetAnim(sel, { speed: speeds[(speeds.indexOf(cur) + 1) % speeds.length] });
    });
    const sizeStep = (factor) => {
      pushHistory();
      const cx = sel.x + sel.w / 2, cy = sel.y + sel.h / 2;
      sel.w = Math.max(60, Math.min(900, Math.round(sel.w * factor)));
      sel.h = Math.max(60, Math.min(900, Math.round(sel.h * factor)));
      if (sel.geoParams) { // v6.1: keep exact skew/inset proportional
        if (isFinite(sel.geoParams.skewCm)) sel.geoParams.skewCm *= factor;
        if (isFinite(sel.geoParams.insetCm)) sel.geoParams.insetCm *= factor;
      }
      if (sel.geo === 'square' || sel.geo === 'circle') sel.h = sel.w;
      sel.x = Math.round(cx - sel.w / 2);
      sel.y = Math.round(cy - sel.h / 2);
      window.BoardSync.send('shape_update', sel);
      scheduleCloudSave();
      requestRender();
    };
    el.querySelector('#geo2dSizeMinus').addEventListener('click', () => sizeStep(0.85));
    el.querySelector('#geo2dSizePlus').addEventListener('click', () => sizeStep(1.18));
    el.querySelector('#geo2dDeleteBtn').addEventListener('click', () => deleteSelectedObject());
  }

  function positionGeo2dControls() {
    const sel = selectedGeo2d();
    if (!sel || !isTeacher()) {
      if (geo2dControlsEl) geo2dControlsEl.style.display = 'none';
      geo2dControlsKey = null;
      return;
    }
    const el = ensureGeo2dControls();
    const anim = sel.anim || {};
    const key = sel.id + '|' + anim.mode + '|' + anim.playing + '|' + (anim.speed || 1) +
      '|' + sel.w + 'x' + sel.h + '|' + JSON.stringify(sel.geoParams || {}) +
      '|' + GEO2D.normalizeFill(sel.fill) + '|' + (anim.dir || 1);
    const typing = el.contains(document.activeElement) &&
      document.activeElement.tagName === 'INPUT';
    if (geo2dControlsKey !== key && !typing) {
      refreshGeo2dControls();
      geo2dControlsKey = key;
    }
    const prog = el.querySelector('#geo2dProgress');
    if (prog) prog.textContent = Math.round(GEO2D.clamp01(anim.t) * 100) + '%';
    const rect = canvas.getBoundingClientRect();
    const cx = sel.x + sel.w / 2;
    const rad = Math.hypot(sel.w, sel.h) / 2;
    const sx = cx * viewport.zoom + viewport.panX;
    const sy = (sel.y + sel.h / 2 + rad) * viewport.zoom + viewport.panY + 64;
    el.style.left = Math.max(8, Math.min(window.innerWidth - 340, rect.left + sx - 170)) + 'px';
    el.style.top = Math.min(window.innerHeight - 60, rect.top + sy) + 'px';
    el.style.display = 'flex';
  }

  function drawTextObject(tx) {
    if (!tx || !tx.text) return;
    ctx.save();
    const cx = tx.x + tx.w / 2;
    const cy = tx.y + tx.h / 2;
    if (tx.rotation) {
      ctx.translate(cx, cy);
      ctx.rotate(tx.rotation * DEG_TO_RAD);
      ctx.translate(-cx, -cy);
    }
    ctx.fillStyle = displayColor(tx.color || '#0f172a');
    ctx.font = textFontString(tx); // v4.22: picked font + bold/italic
    ctx.textBaseline = 'top';
    const lines = String(tx.text).split('\n');
    const lh = (tx.fontSize || 22) * 1.35;
    lines.forEach((line, i) => {
      const y = tx.y + 6 + i * lh;
      ctx.fillText(line, tx.x + 6, y);
      if (tx.underline) { // v4.22: canvas has no underline — draw it by hand
        const wLine = ctx.measureText(line).width;
        ctx.beginPath();
        ctx.moveTo(tx.x + 6, y + (tx.fontSize || 22) + 2);
        ctx.lineTo(tx.x + 6 + wLine, y + (tx.fontSize || 22) + 2);
        ctx.strokeStyle = displayColor(tx.color || '#0f172a');
        ctx.lineWidth = Math.max(1, (tx.fontSize || 22) / 16);
        ctx.stroke();
      }
    });
    ctx.restore();
  }

  function drawLineObject(ln) {
    ctx.save();
    ctx.strokeStyle = displayColor(ln.color || '#0f172a');
    ctx.fillStyle = displayColor(ln.color || '#0f172a');
    ctx.lineWidth = ln.width || 3;
    ctx.lineCap = 'round';
    if (ln.dashed) {
      ctx.setLineDash([8, 6]);
    }

    ctx.beginPath();
    ctx.moveTo(ln.x1, ln.y1);
    ctx.lineTo(ln.x2, ln.y2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw arrowhead if type === 'arrow'
    if (ln.type === 'arrow') {
      const angle = Math.atan2(ln.y2 - ln.y1, ln.x2 - ln.x1);
      const headLen = Math.max(12, (ln.width || 3) * 3.8);
      ctx.beginPath();
      ctx.moveTo(ln.x2, ln.y2);
      ctx.lineTo(
        ln.x2 - headLen * Math.cos(angle - Math.PI / 6),
        ln.y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        ln.x2 - headLen * Math.cos(angle + Math.PI / 6),
        ln.y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    }

    if (ln.angleLabel) {
      const mx = (ln.x1 + ln.x2) / 2;
      const my = (ln.y1 + ln.y2) / 2;
      ctx.font = '600 12px Inter, sans-serif';
      ctx.fillStyle = ln.color || '#2563eb';
      ctx.fillText(ln.angleLabel, mx + 8, my - 8);
    }

    ctx.restore();
  }

  function drawStrokeObject(st) {
    ctx.save();

    if (st.kind === 'circle') {
      // Drawn Compass Circle with center dot, dashed radius line, and "r = x cm" label.
      // v4.30: a circle the rubber has cut survives as an arc (startAngle /
      // endAngle); a full circle has no angles and draws exactly as before.
      // The radius line points along the arc's start angle.
      const cCol = displayColor(st.color || '#dc2626');
      ctx.strokeStyle = cCol;
      ctx.lineWidth = st.width || 2.5;
      ctx.beginPath();
      ctx.arc(st.cx, st.cy, st.r, circleStartAngle(st), circleEndAngle(st));
      ctx.stroke();

      // Center vertex point
      ctx.fillStyle = cCol;
      ctx.beginPath();
      ctx.arc(st.cx, st.cy, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Dashed radius indicator line
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = cCol;
      ctx.beginPath();
      ctx.moveTo(st.cx, st.cy);
      ctx.lineTo(st.cx + st.r * Math.cos(circleStartAngle(st)), st.cy + st.r * Math.sin(circleStartAngle(st)));
      ctx.stroke();
      ctx.restore();

      // Radius badge ("r = x cm")
      const label = st.label || ('r = ' + (st.r / PX_PER_CM).toFixed(1) + ' cm');
      ctx.font = '600 12px Inter, sans-serif';
      const tw = ctx.measureText(label).width;
      const lx = st.cx + st.r / 2 - tw / 2 - 5;
      const ly = st.cy - 22;
      ctx.fillStyle = currentTheme === 'dark' ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw + 10, 18, 4);
      ctx.fill();
      ctx.fillStyle = cCol;
      ctx.fillText(label, lx + 5, ly + 13);

      ctx.restore();
      return;
    }

    if (st.kind === 'measure') {
      // Measured segment with ticks at ends and live cm label
      const mCol = displayColor(st.color || '#059669');
      ctx.strokeStyle = mCol;
      ctx.lineWidth = st.width || 2.5;
      ctx.beginPath();
      ctx.moveTo(st.x1, st.y1);
      ctx.lineTo(st.x2, st.y2);
      ctx.stroke();

      const angle = Math.atan2(st.y2 - st.y1, st.x2 - st.x1);
      const px = -Math.sin(angle) * 7;
      const py = Math.cos(angle) * 7;
      ctx.beginPath();
      ctx.moveTo(st.x1 - px, st.y1 - py);
      ctx.lineTo(st.x1 + px, st.y1 + py);
      ctx.moveTo(st.x2 - px, st.y2 - py);
      ctx.lineTo(st.x2 + px, st.y2 + py);
      ctx.stroke();

      const lenCm = dist(st.x1, st.y1, st.x2, st.y2) / PX_PER_CM;
      const text = lenCm.toFixed(2) + ' cm';
      const mx = (st.x1 + st.x2) / 2;
      const my = (st.y1 + st.y2) / 2;
      ctx.font = '600 12px Inter, sans-serif';
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.beginPath();
      ctx.roundRect(mx - tw / 2 - 6, my - 22, tw + 12, 20, 5);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = st.color === '#0f172a' ? '#0f172a' : (st.color || '#059669');
      ctx.fillText(text, mx - tw / 2, my - 8);
      ctx.restore();
      return;
    }

    // Freehand Pen / Highlighter stroke
    if (!st.points || st.points.length === 0) {
      ctx.restore();
      return;
    }

    ctx.globalAlpha = st.isHighlighter ? 0.36 : 1.0;
    ctx.strokeStyle = displayColor(st.color || '#0f172a');
    ctx.fillStyle = displayColor(st.color || '#0f172a');
    ctx.lineWidth = st.width || 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (st.points.length === 1) {
      ctx.beginPath();
      ctx.arc(st.points[0].x, st.points[0].y, (st.width || 4) / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(st.points[0].x, st.points[0].y);
      for (let i = 1; i < st.points.length - 1; i++) {
        const xc = (st.points[i].x + st.points[i + 1].x) / 2;
        const yc = (st.points[i].y + st.points[i + 1].y) / 2;
        ctx.quadraticCurveTo(st.points[i].x, st.points[i].y, xc, yc);
      }
      const last = st.points[st.points.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }

    ctx.restore();
  }

  // ---------------------------------------------------------
  // GEOMETRY INSTRUMENTS RENDERING
  // v5.4: realistic premium metal redesign (Rahul chose "Style 1:
  // Realistic" from the style pictures, 2026-12-20). Compass =
  // brushed silver + rose-gold drafting compass; ruler/protractor =
  // clear acrylic with brushed-metal band and rose-gold edge trim,
  // engraved dark markings. RENDERING ONLY: geometry, hit tests,
  // markings positions, sync payloads and student rendering are
  // unchanged. Static faces (ruler, protractor dial) are cached
  // offscreen; the compass draws ~30 cheap paths with offset
  // silhouettes instead of per-frame shadowBlur, so dragging stays
  // smooth.
  // ---------------------------------------------------------
  function gradOn(c, x1, y1, x2, y2, stops) {
    const g = c.createLinearGradient(x1, y1, x2, y2);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }
  function discGradOn(c, x, y, r0, r1, stops) {
    const g = c.createRadialGradient(x, y, r0, x, y, r1);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }
  // Brushed silver across a bar: dark edge, bright centre ridge, dark edge.
  const SILVER_STOPS = [[0, '#7d8590'], [0.22, '#c3c9d1'], [0.5, '#eef1f4'], [0.78, '#b7bec8'], [1, '#6e767f']];
  const ROSE_STOPS = [[0, '#8f4f3e'], [0.25, '#d99a86'], [0.5, '#f6cdbd'], [0.78, '#c97e66'], [1, '#7e4434']];
  const STEEL_STOPS = [[0, '#565d66'], [0.3, '#9aa2ac'], [0.52, '#dde2e8'], [0.8, '#8b939d'], [1, '#4b5158']];

  // Tapered metal bar from (x1,y1) to (x2,y2), widths w1 -> w2, with a
  // cross-width metallic gradient, dark outline and a centre ridge
  // highlight. Purely visual; callers keep their own geometry.
  function metalBar(x1, y1, x2, y2, w1, w2, stops) {
    const dx = x2 - x1, dy = y2 - y1;
    const d = Math.hypot(dx, dy) || 1;
    const px = -dy / d, py = dx / d;
    ctx.beginPath();
    ctx.moveTo(x1 + px * w1 / 2, y1 + py * w1 / 2);
    ctx.lineTo(x2 + px * w2 / 2, y2 + py * w2 / 2);
    ctx.lineTo(x2 - px * w2 / 2, y2 - py * w2 / 2);
    ctx.lineTo(x1 - px * w1 / 2, y1 - py * w1 / 2);
    ctx.closePath();
    ctx.fillStyle = gradOn(ctx, x1 - px * w1 / 2, y1 - py * w1 / 2, x1 + px * w1 / 2, y1 + py * w1 / 2, stops);
    ctx.fill();
    ctx.strokeStyle = 'rgba(43, 47, 54, 0.55)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    // Centre ridge highlight (brushed-metal sheen line)
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Round metal knob (rotate / resize / ray handles): disc-gradient
  // disc, knurled rim ticks, engraved glyph. Accent ring keeps the
  // old colour-coding so handles stay recognisable.
  function metalKnob(x, y, r, glyph, accent) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y + 1.5, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = discGradOn(ctx, x - r * 0.35, y - r * 0.35, r * 0.1, r * 1.25,
      [[0, '#f7e3d8'], [0.45, '#dfa58e'], [0.8, '#b96f57'], [1, '#8a4c3a']]);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
    // Knurl ticks around the rim
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ctx.moveTo(x + Math.cos(a) * (r - 2.4), y + Math.sin(a) * (r - 2.4));
      ctx.lineTo(x + Math.cos(a) * (r - 0.6), y + Math.sin(a) * (r - 0.6));
    }
    ctx.strokeStyle = 'rgba(90, 45, 32, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fff7f2';
    ctx.font = 'bold ' + Math.round(r * 1.05) + 'px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, x, y + 0.5);
    ctx.restore();
  }

  // v5.4: offscreen cache for the static ruler face (acrylic body,
  // metal band, 301 engraved ticks, numbers). Rebuilds only when the
  // length, height or render scale changes; the angle text and the
  // two handle knobs stay dynamic.
  let rulerFaceCache = { key: '', canvas: null, pad: 16 };
  function getRulerFaceCanvas(ruler) {
    const w = ruler.lengthCm * PX_PER_CM;
    const h = ruler.heightPx;
    const dpr = Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, viewport.zoom));
    const scale = Math.round(dpr * 2) / 2;
    const dark = currentTheme === 'dark'; // v5.5: transparent body, theme-aware engraving
    const key = ruler.lengthCm + '|' + h + '|' + scale + '|' + currentTheme;
    if (rulerFaceCache.canvas && rulerFaceCache.key === key) return rulerFaceCache;
    const pad = rulerFaceCache.pad;
    const off = document.createElement('canvas');
    off.width = Math.ceil((w + pad * 2) * scale);
    off.height = Math.ceil((h + pad * 2) * scale);
    const c = off.getContext('2d');
    c.scale(scale, scale);
    c.translate(pad, pad);

    // Soft shadow baked into the cached face (no per-frame shadowBlur)
    c.shadowColor = 'rgba(15, 23, 42, 0.28)';
    c.shadowBlur = 10;
    c.shadowOffsetY = 4;
    // v5.5: much more transparent acrylic body (Rahul: only the white
    // part see-through; digits/markings stay fully opaque below), so
    // the drawing underneath shows clearly in both themes.
    c.fillStyle = gradOn(c, 0, 0, 0, h, dark
      ? [[0, 'rgba(226, 232, 240, 0.30)'], [0.55, 'rgba(203, 213, 225, 0.24)'], [1, 'rgba(186, 199, 214, 0.28)']]
      : [[0, 'rgba(252, 250, 247, 0.34)'], [0.55, 'rgba(244, 241, 238, 0.28)'], [1, 'rgba(233, 228, 224, 0.32)']]);
    c.beginPath();
    c.roundRect(0, 0, w, h, [3, 3, 9, 9]);
    c.fill();
    c.shadowColor = 'transparent';
    c.strokeStyle = dark ? 'rgba(226, 232, 240, 0.60)' : 'rgba(120, 113, 108, 0.70)';
    c.lineWidth = 1.2;
    c.stroke();

    // Brushed-silver band along the bottom, rose-gold edge trim
    const bandH = 15;
    c.save();
    c.beginPath();
    c.roundRect(0, 0, w, h, [3, 3, 9, 9]);
    c.clip();
    c.fillStyle = gradOn(c, 0, h - bandH, 0, h, SILVER_STOPS);
    c.fillRect(0, h - bandH, w, bandH);
    c.fillStyle = gradOn(c, 0, h - 3.5, 0, h, ROSE_STOPS);
    c.fillRect(0, h - 3.5, w, 3.5);
    // Acrylic top bevel highlight + straightedge line
    c.fillStyle = 'rgba(255, 255, 255, 0.45)';
    c.fillRect(0, 0, w, 2);
    c.fillStyle = 'rgba(180, 120, 100, 0.35)';
    c.fillRect(0, 2, w, 1.4);
    // Diagonal glass sheen
    c.fillStyle = 'rgba(255, 255, 255, 0.08)';
    c.beginPath();
    c.moveTo(w * 0.08, h);
    c.lineTo(w * 0.30, 0);
    c.lineTo(w * 0.42, 0);
    c.lineTo(w * 0.20, h);
    c.closePath();
    c.fill();
    c.restore();

    // Engraved millimeter & centimeter ticks (0 to 30 cm) — geometry
    // identical to v5.3: 6/10/15px ticks, numbers at y=25.
    // v5.5: engraving stays fully opaque; light on the dark board so
    // digits stay sharp over the transparent body.
    c.strokeStyle = dark ? '#f1f5f9' : '#26292f';
    c.fillStyle = dark ? '#f1f5f9' : '#26292f';
    c.font = '600 10px Inter, sans-serif';
    c.textAlign = 'center';
    const totalMm = ruler.lengthCm * 10;
    const pxPerMm = PX_PER_CM / 10; // 3px per mm
    c.beginPath();
    for (let mm = 0; mm <= totalMm; mm++) {
      const x = mm * pxPerMm;
      let tickH = 6;
      if (mm % 10 === 0) {
        tickH = 15;
      } else if (mm % 5 === 0) {
        tickH = 10;
      }
      c.moveTo(x, 0);
      c.lineTo(x, tickH);
      if (mm % 10 === 0) {
        const cmVal = mm / 10;
        const labelX = cmVal === 0 ? x + 6 : (cmVal === ruler.lengthCm ? x - 8 : x);
        c.fillText(String(cmVal), labelX, 25);
      }
    }
    c.lineWidth = 1;
    c.stroke();
    // Engraved "cm" unit near the right end, as on a real ruler
    c.font = '600 9px Inter, sans-serif';
    c.fillStyle = dark ? 'rgba(241, 245, 249, 0.85)' : 'rgba(38, 41, 47, 0.75)';
    c.textAlign = 'right';
    c.fillText('cm', w - 6, 25);

    rulerFaceCache = { key: key, canvas: off, pad: pad, w: w, h: h };
    return rulerFaceCache;
  }

  function drawRuler(ruler) {
    const w = ruler.lengthCm * PX_PER_CM; // 900px for 30 cm
    const h = ruler.heightPx;

    ctx.save();
    ctx.translate(ruler.x, ruler.y);
    ctx.rotate(ruler.rotation * DEG_TO_RAD);

    const face = getRulerFaceCanvas(ruler);
    ctx.drawImage(face.canvas, -face.pad, -face.pad, w + face.pad * 2, h + face.pad * 2);

    // Ruler label & angle badge, engraved on the metal band
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '600 11px Inter, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    const label = ruler.lengthCm.toFixed(1) + ' cm Drafting Ruler  (' + (((ruler.rotation % 360) + 360) % 360).toFixed(1) + '°)';
    ctx.fillText(label, 44, h - 4.5);
    ctx.fillStyle = '#33373e';
    ctx.fillText(label, 44, h - 5.5);

    // Rotate handle on the right side (rose-gold knob, blue accent ring)
    metalKnob(w - 24, h / 2 + 4, 11, '⟳', '#0284c7');
    // Resize handle on the left end (drag to change length, amber ring)
    metalKnob(24, h / 2 + 4, 11, '↔', '#d97706');

    ctx.restore();
  }

  // v4.12: Offscreen bitmap cache for the static protractor dial (181 degree ticks + 38 labels).
  // Rebuilds only when radius or DPR changes, cutting protractor render cost by ~90%.
  // v5.4: dial restyled as clear acrylic with rose-gold rim and engraved
  // markings; tick/label geometry identical to v5.3.
  let protractorDialCache = { radius: 0, scale: 0, canvas: null, ox: 0, oy: 0 };
  function getProtractorDialCanvas(R) {
    const dpr = Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, viewport.zoom));
    const scale = Math.round(dpr * 2) / 2;
    const dark = currentTheme === 'dark'; // v5.5: transparent body, theme-aware engraving
    if (protractorDialCache.canvas && protractorDialCache.radius === R && protractorDialCache.scale === scale && protractorDialCache.theme === currentTheme) {
      return protractorDialCache;
    }
    const pad = 28;
    const w = (R + pad) * 2;
    const h = R + pad * 2 + 24;
    const ox = R + pad;
    const oy = R + pad;
    const off = document.createElement('canvas');
    off.width = Math.ceil(w * scale);
    off.height = Math.ceil(h * scale);
    const octx = off.getContext('2d');
    octx.scale(scale, scale);
    octx.translate(ox, oy);

    // Outer semi-circle + base strip: clear acrylic, warm tint
    octx.shadowColor = 'rgba(15, 23, 42, 0.28)';
    octx.shadowBlur = 12;
    octx.shadowOffsetY = 4;
    // v5.5: much more transparent acrylic (markings below stay opaque)
    octx.fillStyle = gradOn(octx, 0, -R, 0, 20, dark
      ? [[0, 'rgba(226, 232, 240, 0.30)'], [0.6, 'rgba(203, 213, 225, 0.24)'], [1, 'rgba(186, 199, 214, 0.28)']]
      : [[0, 'rgba(252, 250, 247, 0.34)'], [0.6, 'rgba(245, 242, 239, 0.28)'], [1, 'rgba(234, 229, 225, 0.32)']]);
    octx.beginPath();
    octx.arc(0, 0, R, Math.PI, 0, false);
    octx.lineTo(R, 20);
    octx.lineTo(-R, 20);
    octx.closePath();
    octx.fill();
    octx.shadowColor = 'transparent';

    // Rose-gold rim band + silver outer edge + base trim
    octx.beginPath();
    octx.arc(0, 0, R - 2.5, Math.PI, 0, false);
    octx.strokeStyle = gradOn(octx, -R, 0, R, 0, ROSE_STOPS);
    octx.lineWidth = 5;
    octx.stroke();
    octx.beginPath();
    octx.arc(0, 0, R, Math.PI, 0, false);
    octx.lineTo(R, 20);
    octx.lineTo(-R, 20);
    octx.closePath();
    octx.strokeStyle = dark ? 'rgba(226, 232, 240, 0.60)' : 'rgba(110, 118, 127, 0.8)';
    octx.lineWidth = 1.4;
    octx.stroke();
    octx.fillStyle = gradOn(octx, 0, 16.5, 0, 20, ROSE_STOPS);
    octx.fillRect(-R + 2, 16.5, R * 2 - 4, 3.5);
    // Acrylic sheen sweep
    octx.save();
    octx.beginPath();
    octx.arc(0, 0, R, Math.PI, 0, false);
    octx.lineTo(R, 20);
    octx.lineTo(-R, 20);
    octx.closePath();
    octx.clip();
    octx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    octx.beginPath();
    octx.moveTo(-R * 0.55, 20);
    octx.lineTo(-R * 0.05, -R);
    octx.lineTo(R * 0.22, -R);
    octx.lineTo(-R * 0.28, 20);
    octx.closePath();
    octx.fill();
    octx.restore();

    // Inner cutout window (clearer acrylic, silver ring)
    octx.beginPath();
    octx.arc(0, 0, R * 0.42, Math.PI, 0, false);
    octx.closePath();
    octx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    octx.fill();
    octx.strokeStyle = dark ? 'rgba(226, 232, 240, 0.55)' : 'rgba(125, 133, 144, 0.75)';
    octx.lineWidth = 1.2;
    octx.stroke();

    // Baseline and origin crosshairs (engraved)
    octx.beginPath();
    octx.strokeStyle = dark ? 'rgba(241, 245, 249, 0.85)' : 'rgba(38, 41, 47, 0.8)';
    octx.lineWidth = 1.4;
    octx.moveTo(-R + 8, 0);
    octx.lineTo(R - 8, 0);
    octx.moveTo(0, -R + 8);
    octx.lineTo(0, 14);
    octx.stroke();

    // Origin vertex: metal ring with dark centre pin
    octx.beginPath();
    octx.arc(0, 0, 7, 0, Math.PI * 2);
    octx.fillStyle = discGradOn(octx, -2, -2, 1, 8, [[0, '#f6cdbd'], [0.6, '#d99a86'], [1, '#8f4f3e']]);
    octx.fill();
    octx.strokeStyle = 'rgba(90, 45, 32, 0.7)';
    octx.lineWidth = 1;
    octx.stroke();
    octx.fillStyle = '#26292f';
    octx.beginPath();
    octx.arc(0, 0, 2.6, 0, Math.PI * 2);
    octx.fill();

    // Batch minor and major degree ticks into two paths instead of 181 stroke() calls.
    // Tick geometry identical to v5.3 (5/9px minor, 14px major from radius R).
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    octx.beginPath();
    for (let deg = 0; deg <= 180; deg++) {
      if (deg % 10 === 0) continue;
      const rad = -deg * DEG_TO_RAD;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const tickLen = deg % 5 === 0 ? 9 : 5;
      octx.moveTo(cos * (R - 5), sin * (R - 5));
      octx.lineTo(cos * (R - 5 - tickLen), sin * (R - 5 - tickLen));
    }
    octx.strokeStyle = dark ? 'rgba(241, 245, 249, 0.75)' : 'rgba(38, 41, 47, 0.72)';
    octx.lineWidth = 0.8;
    octx.stroke();

    octx.beginPath();
    for (let deg = 0; deg <= 180; deg += 10) {
      const rad = -deg * DEG_TO_RAD;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      octx.moveTo(cos * (R - 5), sin * (R - 5));
      octx.lineTo(cos * (R - 19), sin * (R - 19));
    }
    octx.strokeStyle = dark ? '#f8fafc' : '#1d2026';
    octx.lineWidth = 1.2;
    octx.stroke();

    for (let deg = 0; deg <= 180; deg += 10) {
      const rad = -deg * DEG_TO_RAD;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const rInner = R - 29;
      octx.font = '600 9px Inter, sans-serif';
      octx.fillStyle = dark ? '#f8fafc' : '#1d2026';
      octx.fillText(String(deg), cos * rInner, sin * rInner);
      const rOuter = R - 43;
      octx.font = '500 8.5px Inter, sans-serif';
      octx.fillStyle = dark ? '#f0b8a6' : '#9a4a3a';
      octx.fillText(String(180 - deg), cos * rOuter, sin * rOuter);
    }

    protractorDialCache = { radius: R, scale: scale, theme: currentTheme, canvas: off, ox: ox, oy: oy, w: w, h: h };
    return protractorDialCache;
  }

  function drawProtractor(prot) {
    const R = prot.radius; // 210px

    ctx.save();
    ctx.translate(prot.x, prot.y);
    ctx.rotate(prot.rotation * DEG_TO_RAD);

    const dial = getProtractorDialCanvas(R);
    ctx.drawImage(dial.canvas, -dial.ox, -dial.oy, dial.w, dial.h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Active Angle Ray & Shaded Angle Sector (rose tint, copper edge)
    const rayRad = -prot.rayAngle * DEG_TO_RAD;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 52, 0, rayRad, true);
    ctx.closePath();
    ctx.fillStyle = 'rgba(217, 154, 134, 0.28)';
    ctx.fill();
    ctx.strokeStyle = '#a85d4f';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Ray line from vertex to Ray Handle (copper, with pale core)
    const hx = Math.cos(rayRad) * (R + 14);
    const hy = Math.sin(rayRad) * (R + 14);
    ctx.beginPath();
    ctx.strokeStyle = '#9a4a3a';
    ctx.lineWidth = 2.5;
    ctx.moveTo(0, 0);
    ctx.lineTo(hx, hy);
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(246, 205, 189, 0.85)';
    ctx.lineWidth = 1;
    ctx.moveTo(0, 0);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    // Draggable Ray Handle (metal knob, orange accent ring)
    metalKnob(hx, hy, 11, '∠', '#ea580c');

    // Live Angle Readout Pill on Protractor
    const angleStr = prot.rayAngle.toFixed(1) + '°  (' + (180 - prot.rayAngle).toFixed(1) + '°)';
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.roundRect(-62, -36, 124, 22, 6);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.fillText('∠ ' + angleStr, 0, -25);

    // Rotate Handle at right baseline corner (indigo accent ring)
    metalKnob(R - 16, 10, 10, '⟳', '#4f46e5');
    // Resize Handle at left baseline corner (drag to change size, amber ring)
    metalKnob(-(R - 16), 10, 10, '↔', '#d97706');

    ctx.restore();
  }

  // v4.23: a sharp spike whose apex is exactly (tx, ty) — the point on
  // the board. (hx, hy) is the hinge end: the spike runs back along the
  // leg from the apex. Used for both compass legs, so the pivot and the
  // radius point read precisely instead of hiding inside a blob.
  function drawSpikeTip(tx, ty, hx, hy, len, halfW, fill, stroke) {
    const dx = tx - hx, dy = ty - hy;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d;
    const bx = tx - ux * len, by = ty - uy * len;
    const px = -uy, py = ux; // perpendicular
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(bx + px * halfW, by + py * halfW);
    ctx.lineTo(bx - px * halfW, by - py * halfW);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    return { x: bx, y: by };
  }

  function drawCompass(comp) {
    const hinge = getCompassHinge(comp);
    const rPx = dist(comp.nx, comp.ny, comp.px, comp.py);
    const rCm = rPx / PX_PER_CM;

    ctx.save();

    // v4.10: no locus circle — the compass used to draw a faint dashed circle
    // the moment it appeared, which Rahul did not want. A circle appears only
    // when he swings the compass a full 360°.
    // Radius line between needle and pencil
    ctx.save();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
    ctx.beginPath();
    ctx.moveTo(comp.nx, comp.ny);
    ctx.lineTo(comp.px, comp.py);
    ctx.stroke();
    ctx.restore();

    // v4.23: both legs taper to sharp needle points — the apex IS the
    // pivot / radius point, so placement reads precisely. The old 9–10 px
    // blobs hid the exact point inside a circle. Legs stop at the spike
    // base (a round cap at the tip would poke out past the spike). The
    // drag areas are unchanged (distance-based hit test), so grabbing the
    // tips works exactly as before.
    // v5.4: legs are tapered brushed-silver bars with rose-gold collars;
    // the spike calls and leg endpoints below are unchanged.
    const SPIKE_LEN = 20;
    const legBase = (tx, ty) => {
      const d = Math.hypot(tx - hinge.x, ty - hinge.y) || 1;
      return { x: tx - ((tx - hinge.x) / d) * SPIKE_LEN, y: ty - ((ty - hinge.y) / d) * SPIKE_LEN };
    };
    const nBase = legBase(comp.nx, comp.ny);
    const pBase = legBase(comp.px, comp.py);

    // Soft offset shadow silhouettes (cheap; no per-frame shadowBlur)
    ctx.save();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.20)';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hinge.x + 3, hinge.y + 5);
    ctx.lineTo(nBase.x + 3, nBase.y + 5);
    ctx.moveTo(hinge.x + 3, hinge.y + 5);
    ctx.lineTo(pBase.x + 3, pBase.y + 5);
    ctx.stroke();
    ctx.restore();

    // Left leg: Hinge to Needle — tapered brushed-silver bar. The
    // centreline stroke ends exactly at the spike base, as before.
    metalBar(hinge.x, hinge.y, nBase.x, nBase.y, 13, 7.5, SILVER_STOPS);
    ctx.strokeStyle = 'rgba(70, 77, 86, 0.65)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hinge.x, hinge.y);
    ctx.lineTo(nBase.x, nBase.y);
    ctx.stroke();

    // Right leg: Hinge to Pencil — same bar, slightly darker steel
    metalBar(hinge.x, hinge.y, pBase.x, pBase.y, 13, 7.5, STEEL_STOPS);
    ctx.strokeStyle = 'rgba(60, 66, 74, 0.65)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(hinge.x, hinge.y);
    ctx.lineTo(pBase.x, pBase.y);
    ctx.stroke();

    // Rose-gold collars where the legs meet the tips (needle chuck and
    // pencil holder), with a knurled band on the pencil holder.
    const collar = (base, tip) => {
      const d = Math.hypot(tip.x - hinge.x, tip.y - hinge.y) || 1;
      const ux = (tip.x - hinge.x) / d, uy = (tip.y - hinge.y) / d;
      const cx1 = base.x - ux * 13, cy1 = base.y - uy * 13;
      metalBar(cx1, cy1, base.x, base.y, 10.5, 9, ROSE_STOPS);
      return { ux: ux, uy: uy, cx1: cx1, cy1: cy1 };
    };
    collar(nBase, { x: comp.nx, y: comp.ny });
    const pCol = collar(pBase, { x: comp.px, y: comp.py });
    // v5.5: pencil colour follows the chosen pen colour (comp.color is
    // set from the Pen tab, local to this device since v4.29), shown in
    // its true writing colour — white pencil for ink on the dark board.
    const pencilColor = displayColor(comp.color || uiState.penColor || '#0f172a');
    // Pencil colour band on the holder — keeps the pen-colour cue
    metalBar(pCol.cx1 - pCol.ux * 5, pCol.cy1 - pCol.uy * 5, pCol.cx1, pCol.cy1, 10.5, 10.5,
      [[0, pencilColor], [0.5, pencilColor], [1, pencilColor]]);

    // Needle tip: steel spike, apex exactly on the pivot point.
    drawSpikeTip(comp.nx, comp.ny, hinge.x, hinge.y, SPIKE_LEN, 4.5, '#94a3b8', '#64748b');
    // Needle sheen: pale facet line down one side of the spike
    ctx.beginPath();
    ctx.moveTo(comp.nx, comp.ny);
    ctx.lineTo(nBase.x, nBase.y);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Pencil tip: sharpened pencil — coloured spike with a dark graphite
    // point, apex exactly on the radius point.
    drawSpikeTip(comp.px, comp.py, hinge.x, hinge.y, SPIKE_LEN, 5, pencilColor, null);
    drawSpikeTip(comp.px, comp.py, hinge.x, hinge.y, 6, 1.8, '#1e293b', null);

    // Knurled grip stem above the hinge, pointing away from the legs
    // (visual only — the hinge hit area is unchanged).
    const midX = (comp.nx + comp.px) / 2, midY = (comp.ny + comp.py) / 2;
    let gx = hinge.x - midX, gy = hinge.y - midY;
    const gd = Math.hypot(gx, gy) || 1;
    gx /= gd; gy /= gd;
    const stemX1 = hinge.x + gx * 9, stemY1 = hinge.y + gy * 9;
    const stemX2 = hinge.x + gx * 34, stemY2 = hinge.y + gy * 34;
    metalBar(stemX1, stemY1, stemX2, stemY2, 10, 8.5, ROSE_STOPS);
    ctx.beginPath();
    for (let i = 1; i <= 4; i++) {
      const t = i / 5;
      const cxp = stemX1 + (stemX2 - stemX1) * t;
      const cyp = stemY1 + (stemY2 - stemY1) * t;
      ctx.moveTo(cxp - (-gy) * 4.4, cyp - gx * 4.4);
      ctx.lineTo(cxp + (-gy) * 4.4, cyp + gx * 4.4);
    }
    ctx.strokeStyle = 'rgba(90, 45, 32, 0.6)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(stemX2, stemY2, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = discGradOn(ctx, stemX2 - 1.5, stemY2 - 1.5, 0.5, 5.5,
      [[0, '#f6cdbd'], [0.6, '#d99a86'], [1, '#8f4f3e']]);
    ctx.fill();

    // Hinge crown — v4.26: drag the ball to ROTATE the compass around
    // the needle (size locked); drag the legs to move it.
    // v5.4: rose-gold crown disc with knurled rim, silver centre and
    // screw slot; the ✥ rotate cue stays in the middle.
    ctx.textAlign = 'center'; // v4.23: the old needle-tip block set this;
    ctx.textBaseline = 'middle'; // the ✥ / ↻ / radius texts below rely on it.
    ctx.beginPath();
    ctx.arc(hinge.x + 2, hinge.y + 3, 14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(hinge.x, hinge.y, 14, 0, Math.PI * 2);
    ctx.fillStyle = discGradOn(ctx, hinge.x - 5, hinge.y - 5, 2, 19,
      [[0, '#f9e2d4'], [0.45, '#e0a68d'], [0.8, '#b96f57'], [1, '#7e4434']]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(90, 45, 32, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // Knurled rim ticks
    ctx.beginPath();
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      ctx.moveTo(hinge.x + Math.cos(a) * 11.6, hinge.y + Math.sin(a) * 11.6);
      ctx.lineTo(hinge.x + Math.cos(a) * 13.6, hinge.y + Math.sin(a) * 13.6);
    }
    ctx.strokeStyle = 'rgba(90, 45, 32, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // Silver centre boss + screw slot
    ctx.beginPath();
    ctx.arc(hinge.x, hinge.y, 8.6, 0, Math.PI * 2);
    ctx.fillStyle = discGradOn(ctx, hinge.x - 3, hinge.y - 3, 1, 11,
      [[0, '#f4f6f8'], [0.55, '#c9ced6'], [1, '#7d8590']]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70, 77, 86, 0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#2b2f36';
    ctx.font = 'bold 10px Inter, sans-serif';
    ctx.fillText('✥', hinge.x, hinge.y);

    // Swing-to-draw handle beyond the pencil: drag it around the needle to trace an arc (or a full circle)
    const drawDot = getCompassDrawDot(comp);
    metalKnob(drawDot.x, drawDot.y, 11, '↻', '#16a34a');

    // Live radius badge at midpoint between needle and pencil
    const mx = (comp.nx + comp.px) / 2;
    const my = (comp.ny + comp.py) / 2;
    const rText = 'r = ' + rCm.toFixed(2) + ' cm';
    ctx.font = '600 11px Inter, sans-serif';
    const tw = ctx.measureText(rText).width;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.beginPath();
    ctx.roundRect(mx - tw / 2 - 7, my + 8, tw + 14, 20, 5);
    ctx.fill();
    ctx.fillStyle = '#fca5a5';
    ctx.fillText(rText, mx, my + 18);

    ctx.restore();
  }

  // ---------------------------------------------------------
  // SELECTION OVERLAY RENDERING
  // ---------------------------------------------------------
  function drawSelectionOverlay(sel) {
    const obj = findObject(sel.category, sel.id);
    if (!obj) return;

    const handleR = 6 / viewport.zoom;
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 1.5 / viewport.zoom;

    if (sel.category === 'line' || (sel.category === 'stroke' && obj.kind === 'measure')) {
      ctx.setLineDash([5 / viewport.zoom, 4 / viewport.zoom]);
      ctx.beginPath();
      ctx.moveTo(obj.x1, obj.y1);
      ctx.lineTo(obj.x2, obj.y2);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const pt of [{ x: obj.x1, y: obj.y1 }, { x: obj.x2, y: obj.y2 }]) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, handleR * 1.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    const b = getObjectBounds(sel.category, obj);
    if (!b) {
      ctx.restore();
      return;
    }

    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // v4.10: rotate the overlay around the same pivot the object itself is
    // drawn with. The ruler is drawn around its top-left corner and the
    // protractor around its centre pin — rotating their overlay around the
    // bounds centre put the dashed box in the wrong place (the "shadow"
    // seen under the ruler). Shapes/frames/text keep the centre pivot.
    let px = cx, py = cy;
    if (sel.category === 'instrument' && obj.id === 'inst_ruler') { px = b.x; py = b.y; }
    if (sel.category === 'instrument' && obj.id === 'inst_protractor') { px = obj.x; py = obj.y; }
    if (b.rotation) {
      ctx.translate(px, py);
      ctx.rotate(b.rotation * DEG_TO_RAD);
      ctx.translate(-px, -py);
    }

    ctx.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.setLineDash([]);

    // Rotation handle for shapes, images, text & instruments
    if (sel.category === 'shape' || sel.category === 'shape3d' || sel.category === 'image' || sel.category === 'text' || sel.category === 'instrument') {
      const rotY = b.y - 26 / viewport.zoom;
      ctx.beginPath();
      ctx.moveTo(cx, b.y);
      ctx.lineTo(cx, rotY);
      ctx.stroke();

      ctx.fillStyle = '#eff6ff';
      ctx.beginPath();
      ctx.arc(cx, rotY, handleR * 1.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 8 Resize handles for frames, shapes, images, circles (v4.3: never for a locked frame)
    if (
      (sel.category === 'frame' && !(obj && obj.locked)) ||
      sel.category === 'shape' ||
      sel.category === 'shape3d' ||
      sel.category === 'image' ||
      sel.category === 'text' ||
      (sel.category === 'stroke' && obj.kind === 'circle')
    ) {
      const pts = [
        { x: b.x, y: b.y },
        { x: cx, y: b.y },
        { x: b.x + b.w, y: b.y },
        { x: b.x + b.w, y: cy },
        { x: b.x + b.w, y: b.y + b.h },
        { x: cx, y: b.y + b.h },
        { x: b.x, y: b.y + b.h },
        { x: b.x, y: cy }
      ];
      ctx.fillStyle = '#ffffff';
      for (const pt of pts) {
        ctx.fillRect(pt.x - handleR, pt.y - handleR, handleR * 2, handleR * 2);
        ctx.strokeRect(pt.x - handleR, pt.y - handleR, handleR * 2, handleR * 2);
      }
    }

    ctx.restore();
  }


  // ---------------------------------------------------------
  // v4.3: MAGNETIC FRAME SNAPPING + FRAME LOCK / COLOUR
  // ---------------------------------------------------------
  function frameHitTest(wx, wy) {
    // Topmost frame containing the point (body or the 32px header strip above it),
    // ignoring strokes/shapes/images/text that may sit inside the frame.
    for (let i = board.frames.length - 1; i >= 0; i--) {
      const fr = board.frames[i];
      if (wx >= fr.x && wx <= fr.x + fr.w && wy >= fr.y - 32 && wy <= fr.y + fr.h) return fr;
    }
    return null;
  }

  function isFrameLocked(fr) { return !!(fr && fr.locked); }

  function syncFrameChange(fr) {
    if (!fr) return;
    window.BoardSync.send('frame_update', fr);
    scheduleCloudSave();
    requestRender();
  }

  function setFrameLocked(fr, locked, silent) {
    if (!fr) return;
    if (!silent) pushHistory();
    fr.locked = !!locked;
    syncFrameChange(fr);
    if (!silent) showToast(locked ? 'Frame locked' : 'Frame unlocked');
  }

  function setFrameColour(fr, colour, silent) {
    if (!fr) return;
    if (isFrameLocked(fr)) { if (!silent) showToast('Frame is locked'); return; }
    if (!silent) pushHistory();
    fr.bg = colour;
    syncFrameChange(fr);
  }

  // ---- v4.4 marquee multi-selection helpers (instruments are never marquee-selectable) ----
  function boundsIntersect(b, rx1, ry1, rx2, ry2) {
    if (!b) return false;
    return b.x < rx2 && b.x + b.w > rx1 && b.y < ry2 && b.y + b.h > ry1;
  }
  function collectMarqueeSelection(rx1, ry1, rx2, ry2) {
    const list = [];
    const tryAdd = (category, obj) => {
      if (!obj) return;
      const b = getObjectBounds(category, obj);
      if (boundsIntersect(b, rx1, ry1, rx2, ry2)) list.push({ category: category, id: obj.id });
    };
    for (const fr of board.frames) tryAdd('frame', fr);
    for (const sh of board.shapes) tryAdd('shape', sh);
    for (const s3 of (board.shapes3d || [])) tryAdd('shape3d', s3); // v4.10
    for (const im of board.images) tryAdd('image', im);
    for (const tx of (board.texts || [])) tryAdd('text', tx);
    for (const ln of board.lines) tryAdd('line', ln);
    for (const st of board.strokes) tryAdd('stroke', st);
    return list;
  }
  // v4.25 LASSO SELECTION — pure functions, no DOM or board references,
  // so lasso-v425-test.js can extract this block verbatim and run it in
  // Node. A lasso selects by CENTRE: an object is in when the centre of
  // its bounds falls inside the loop (a long stroke's centre can sit
  // outside a loop that crosses it — that is the honest rule, same as
  // "the thing you circled").
  // @lasso-select-start
  // Ray casting: a point is inside when a ray from it crosses the polygon
  // an odd number of times. A point exactly on the loop's edge counts as
  // inside (checked first, per segment) — circling a thing so its centre
  // lands on your line still selects it.
  function pointInPolygon(px, py, poly) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      const cross = (px - xi) * (yj - yi) - (py - yi) * (xj - xi);
      if (Math.abs(cross) < 1e-9 &&
          px >= Math.min(xi, xj) - 1e-9 && px <= Math.max(xi, xj) + 1e-9 &&
          py >= Math.min(yi, yj) - 1e-9 && py <= Math.max(yi, yj) + 1e-9) return true;
    }
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  // Is the centre of these bounds inside the loop? Needs 3+ points —
  // a 2-point "loop" is a line, not an enclosure.
  function lassoContainsCentre(bounds, poly) {
    if (!bounds || !poly || poly.length < 3) return false;
    return pointInPolygon(bounds.x + bounds.w / 2, bounds.y + bounds.h / 2, poly);
  }
  // v6.4: everything under the boundary — centre inside, OR any
  // bounds corner inside, OR the loop passing through the bounds
  // (a loop vertex inside the bounds). Partially circled writing
  // still counts, as Rahul asked ("select everything under its
  // boundary").
  function lassoBoundsHit(bounds, poly) {
    if (!bounds || !poly || poly.length < 3) return false;
    if (lassoContainsCentre(bounds, poly)) return true;
    var corners = [
      [bounds.x, bounds.y], [bounds.x + bounds.w, bounds.y],
      [bounds.x, bounds.y + bounds.h],
      [bounds.x + bounds.w, bounds.y + bounds.h]
    ];
    for (var i = 0; i < corners.length; i++) {
      if (pointInPolygon(corners[i][0], corners[i][1], poly)) return true;
    }
    for (var j = 0; j < poly.length; j++) {
      var q = poly[j];
      if (q.x >= bounds.x && q.x <= bounds.x + bounds.w &&
          q.y >= bounds.y && q.y <= bounds.y + bounds.h) return true;
    }
    return false;
  }
  // @lasso-select-end
  // v6.4: Rahul's rule — the lasso selects EVERYTHING under its
  // boundary: writing strokes, lines, 2D shapes, text, images,
  // frames, instruments (when visible) and 3D shapes. Group
  // move/delete/duplicate ride the marquee multiSelection state
  // and sync with the existing per-object update/delete messages.
  function collectLassoSelection(poly) {
    const list = [];
    const tryAdd = (category, obj) => {
      if (!obj) return;
      if (lassoBoundsHit(getObjectBounds(category, obj), poly)) list.push({ category: category, id: obj.id });
    };
    for (const key of ['compass', 'ruler', 'protractor']) {
      const inst = board.instruments[key];
      if (inst && inst.visible) tryAdd('instrument', inst);
    }
    for (const fr of (board.frames || [])) tryAdd('frame', fr);
    for (const sh of (board.shapes || [])) tryAdd('shape', sh);
    for (const s3 of (board.shapes3d || [])) tryAdd('shape3d', s3);
    for (const im of (board.images || [])) tryAdd('image', im);
    for (const tx of (board.texts || [])) tryAdd('text', tx);
    for (const ln of (board.lines || [])) tryAdd('line', ln);
    for (const st of (board.strokes || [])) tryAdd('stroke', st);
    return list;
  }
  function drawLasso() {
    if (!lasso || lasso.length < 2) return;
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
    ctx.lineWidth = 1.5 / viewport.zoom;
    ctx.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
    ctx.beginPath();
    ctx.moveTo(lasso[0].x, lasso[0].y);
    for (let i = 1; i < lasso.length; i++) ctx.lineTo(lasso[i].x, lasso[i].y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
  function drawMarquee() {
    if (!marquee) return;
    const x = Math.min(marquee.x1, marquee.x2), y = Math.min(marquee.y1, marquee.y2);
    const w = Math.abs(marquee.x2 - marquee.x1), h = Math.abs(marquee.y2 - marquee.y1);
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
    ctx.lineWidth = 1.5 / viewport.zoom;
    ctx.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    ctx.restore();
  }
  // v6.6: lasso/marquee deselect (Rahul: could select writings/
  // pictures/shapes but could not deselect). One clear path used by
  // tap-outside, Select tool, Esc and the group box ✕. Selection is
  // per-device, so clearing syncs nothing and needs no new messages.
  function clearSelection() {
    selectedObject = null; multiActive = false; multiSelection = [];
  }
  function multiSelectionBounds() {
    if (!multiActive || !multiSelection.length) return null;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, found = false;
    for (const sel of multiSelection) {
      const obj = findObject(sel.category, sel.id);
      if (!obj) continue;
      const b = getObjectBounds(sel.category, obj);
      if (!b) continue;
      found = true;
      x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
      x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
    }
    if (!found) return null;
    const pad = 10 / viewport.zoom;
    return { x: x1 - pad, y: y1 - pad, w: (x2 - x1) + pad * 2, h: (y2 - y1) + pad * 2 };
  }
  function groupClearButton() {
    const b = multiSelectionBounds();
    if (!b) return null;
    return { x: b.x + b.w, y: b.y, r: 13 / viewport.zoom, bounds: b };
  }
  function groupClearHit(wx, wy) {
    const btn = groupClearButton();
    if (!btn) return false;
    return Math.hypot(wx - btn.x, wy - btn.y) <= btn.r * 1.5;
  }
  function drawGroupSelectionBox() {
    const btn = groupClearButton();
    if (!btn) return;
    const b = btn.bounds;
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.5 / viewport.zoom;
    ctx.setLineDash([7 / viewport.zoom, 5 / viewport.zoom]);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.setLineDash([]);
    // ✕ clear button on the top-right corner — big enough for touch
    // on the BenQ board, constant screen size at any zoom.
    ctx.fillStyle = '#dc2626';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2 / viewport.zoom;
    ctx.beginPath();
    ctx.arc(btn.x, btn.y, btn.r, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    const d = btn.r * 0.45;
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(btn.x - d, btn.y - d); ctx.lineTo(btn.x + d, btn.y + d);
    ctx.moveTo(btn.x + d, btn.y - d); ctx.lineTo(btn.x - d, btn.y + d);
    ctx.stroke();
    ctx.restore();
  }
  function setObjectFromOrig(category, obj, orig, dx, dy) {
    if (category === 'instrument') {
      // v5.6: group move (lasso) — compass moves both tips, ruler /
      // protractor move their origin; size/angles untouched.
      if (obj.id === 'inst_compass') {
        obj.nx = orig.nx + dx; obj.ny = orig.ny + dy;
        obj.px = orig.px + dx; obj.py = orig.py + dy;
      } else { obj.x = orig.x + dx; obj.y = orig.y + dy; }
    } else if (category === 'frame' || category === 'shape' || category === 'shape3d' || category === 'image' || category === 'text') {
      obj.x = orig.x + dx; obj.y = orig.y + dy;
    } else if (category === 'line') {
      obj.x1 = orig.x1 + dx; obj.y1 = orig.y1 + dy; obj.x2 = orig.x2 + dx; obj.y2 = orig.y2 + dy;
    } else if (category === 'stroke') {
      if (obj.kind === 'circle') { obj.cx = orig.cx + dx; obj.cy = orig.cy + dy; }
      else if (obj.kind === 'measure') { obj.x1 = orig.x1 + dx; obj.y1 = orig.y1 + dy; obj.x2 = orig.x2 + dx; obj.y2 = orig.y2 + dy; }
      else if (obj.points && orig.points) {
        for (let i = 0; i < obj.points.length; i++) { obj.points[i].x = orig.points[i].x + dx; obj.points[i].y = orig.points[i].y + dy; }
      }
    }
  }
  function addObjectDelta(category, obj, dx, dy) {
    if (category === 'instrument') {
      if (obj.id === 'inst_compass') { obj.nx += dx; obj.ny += dy; obj.px += dx; obj.py += dy; }
      else { obj.x += dx; obj.y += dy; }
    } else if (category === 'frame' || category === 'shape' || category === 'shape3d' || category === 'image' || category === 'text') {
      obj.x += dx; obj.y += dy;
    } else if (category === 'line') {
      obj.x1 += dx; obj.y1 += dy; obj.x2 += dx; obj.y2 += dy;
    } else if (category === 'stroke') {
      if (obj.kind === 'circle') { obj.cx += dx; obj.cy += dy; }
      else if (obj.kind === 'measure') { obj.x1 += dx; obj.y1 += dy; obj.x2 += dx; obj.y2 += dy; }
      else if (obj.points) { for (const p of obj.points) { p.x += dx; p.y += dy; } }
    }
  }
  function multiTargetFrames() {
    if (!frameMenuTargets || !frameMenuTargets.length) return [];
    return frameMenuTargets.map((f) => findObject('frame', f.id)).filter(Boolean);
  }

  // Snap a dragged frame's position to another frame's edges.
  // Primary contact snap: within 15 board px. When a frame stacks above/below
  // another (Y contact), its X is also aligned to the nearest left/centre/right
  // edge of that frame within 40 px, so same-width frames match on all corners;
  // the mirror rule applies for side-by-side (X contact) stacking.
  // Returns {x, y, guides:[{x1,y1,x2,y2}]} in world coords. Frames only, axis-aligned.
  function snapFramePosition(fr, nx, ny) {
    const TOL = 15, ALIGN = 40;
    if (!fr || fr.rotation) return { x: nx, y: ny, guides: [] };
    let x = nx, y = ny, snapY = null, snapX = null;
    for (const o of board.frames) {
      if (!o || o.id === fr.id || o.rotation) continue;
      const yCands = [
        { target: o.y + o.h, kind: 'top-to-bottom' },
        { target: o.y - fr.h, kind: 'bottom-to-top' },
        { target: o.y, kind: 'top-to-top' },
        { target: o.y + o.h - fr.h, kind: 'bottom-to-bottom' },
        { target: o.y + o.h / 2 - fr.h / 2, kind: 'centre-y' }
      ];
      for (const c of yCands) {
        const d = Math.abs(ny - c.target);
        if (d <= TOL && (!snapY || d < snapY.d)) snapY = { y: c.target, d: d, other: o, kind: c.kind };
      }
      const xCands = [
        { target: o.x - fr.w, kind: 'right-to-left' },
        { target: o.x + o.w, kind: 'left-to-right' },
        { target: o.x, kind: 'left-to-left' },
        { target: o.x + o.w - fr.w, kind: 'right-to-right' },
        { target: o.x + o.w / 2 - fr.w / 2, kind: 'centre-x' }
      ];
      for (const c of xCands) {
        const d = Math.abs(nx - c.target);
        if (d <= TOL && (!snapX || d < snapX.d)) snapX = { x: c.target, d: d, other: o, kind: c.kind };
      }
    }
    const guides = [];
    if (snapY) {
      y = snapY.y;
      // Secondary X alignment when stacking vertically: align to the same frame.
      const o = snapY.other;
      if (snapY.kind === 'top-to-bottom' || snapY.kind === 'bottom-to-top') {
        const opts = [
          { target: o.x, edge: 'left' },
          { target: o.x + o.w / 2 - fr.w / 2, edge: 'centre' },
          { target: o.x + o.w - fr.w, edge: 'right' }
        ];
        let best = null;
        for (const c of opts) { const d = Math.abs(nx - c.target); if (d <= ALIGN && (!best || d < best.d)) best = { x: c.target, d: d, edge: c.edge }; }
        if (best) {
          x = best.x;
          const gx = best.edge === 'left' ? x : (best.edge === 'right' ? x + fr.w : x + fr.w / 2);
          guides.push({ x1: gx, y1: Math.min(y, o.y), x2: gx, y2: Math.max(y + fr.h, o.y + o.h) });
        }
      }
      const gy = (snapY.kind === 'top-to-bottom') ? y : (snapY.kind === 'bottom-to-top' ? y + fr.h : (snapY.kind === 'centre-y' ? y + fr.h / 2 : y));
      guides.push({ x1: Math.min(x, snapY.other.x) - 20, y1: gy, x2: Math.max(x + fr.w, snapY.other.x + snapY.other.w) + 20, y2: gy });
    }
    if (snapX) {
      x = snapX.x;
      const o = snapX.other;
      if (snapX.kind === 'left-to-right' || snapX.kind === 'right-to-left') {
        const opts = [
          { target: o.y, edge: 'top' },
          { target: o.y + o.h / 2 - fr.h / 2, edge: 'centre' },
          { target: o.y + o.h - fr.h, edge: 'bottom' }
        ];
        let best = null;
        for (const c of opts) { const d = Math.abs(ny - c.target); if (d <= ALIGN && (!best || d < best.d)) best = { y: c.target, d: d, edge: c.edge }; }
        if (best) {
          y = best.y;
          const gy = best.edge === 'top' ? y : (best.edge === 'bottom' ? y + fr.h : y + fr.h / 2);
          guides.push({ x1: Math.min(x, o.x), y1: gy, x2: Math.max(x + fr.w, o.x + o.w), y2: gy });
        }
      }
      const gx = (snapX.kind === 'left-to-right') ? x : (snapX.kind === 'right-to-left' ? x + fr.w : (snapX.kind === 'centre-x' ? x + fr.w / 2 : x));
      guides.push({ x1: gx, y1: Math.min(y, snapX.other.y) - 20, x2: gx, y2: Math.max(y + fr.h, snapX.other.y + snapX.other.h) + 20 });
    }
    return { x: x, y: y, guides: guides };
  }

  function drawSnapGuides() {
    if (!frameSnapGuide || !frameSnapGuide.length) return;
    ctx.save();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2 / viewport.zoom;
    ctx.setLineDash([8 / viewport.zoom, 6 / viewport.zoom]);
    ctx.beginPath();
    for (const g of frameSnapGuide) { ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // ---- v4.3 frame right-click menu (DOM, positioned at the cursor) ----
  function frameMenuEl() { return document.getElementById('frameContextMenu'); }
  function closeFrameMenu() {
    cancelUnlockHold();
    const el = frameMenuEl();
    if (el) el.style.display = 'none';
    frameMenuFrameId = null;
    frameMenuTargets = null;
    const picker = document.getElementById('frameColourPicker');
    if (picker) picker.style.display = 'none';
  }
  function openFrameMenu(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const world = screenToWorld(clientX - rect.left, clientY - rect.top);
    const fr = frameHitTest(world.x, world.y);
    if (!fr) { closeFrameMenu(); return; }
    // v4.4: right-click on a frame inside a multi-selection applies to the whole selection.
    const inMulti = multiActive && multiSelection.some((s) => s.category === 'frame' && s.id === fr.id);
    frameMenuTargets = inMulti
      ? multiSelection.filter((s) => s.category === 'frame').map((s) => ({ id: s.id }))
      : [{ id: fr.id }];
    frameMenuFrameId = fr.id;
    if (!inMulti) selectedObject = { category: 'frame', id: fr.id };
    syncSelectedObjectToControls('frame', fr);
    const el = frameMenuEl();
    if (!el) return;
    const targets = multiTargetFrames();
    const locked = targets.length > 1 ? targets.every((f) => isFrameLocked(f)) : isFrameLocked(fr);
    const unlockedRow = document.getElementById('frameMenuUnlocked');
    const lockedRow = document.getElementById('frameMenuLocked');
    const picker = document.getElementById('frameColourPicker');
    if (unlockedRow) unlockedRow.style.display = locked ? 'none' : 'flex';
    if (lockedRow) lockedRow.style.display = locked ? 'block' : 'none';
    if (picker) picker.style.display = 'none';
    const bar = document.getElementById('unlockProgressBar');
    if (bar) bar.style.width = '0%';
    el.style.display = 'block';
    const w = 220, h = locked ? 110 : 60; // locked here = ALL targets locked (mixed selections show Lock + Colour)
    el.style.left = Math.max(8, Math.min(clientX, window.innerWidth - w - 8)) + 'px';
    el.style.top = Math.max(8, Math.min(clientY, window.innerHeight - h - 8)) + 'px';
    requestRender();
  }
  function menuFrame() {
    if (!frameMenuFrameId) return null;
    return board.frames.find((f) => f.id === frameMenuFrameId) || null;
  }
  function cancelUnlockHold() {
    if (!unlockHold) return;
    if (unlockHold.timeout) clearTimeout(unlockHold.timeout);
    if (unlockHold.raf) cancelAnimationFrame(unlockHold.raf);
    unlockHold = null;
    const bar = document.getElementById('unlockProgressBar');
    if (bar) bar.style.width = '0%';
  }
  function startUnlockHold() {
    // v4.4: unlocks every locked frame in the menu targets (single frame or whole selection).
    const targets = multiTargetFrames();
    if (!targets.length || !targets.every((f) => isFrameLocked(f))) return;
    cancelUnlockHold();
    const start = performance.now();
    const bar = document.getElementById('unlockProgressBar');
    const step = () => {
      if (!unlockHold) return;
      const pct = Math.min(100, ((performance.now() - start) / UNLOCK_HOLD_MS) * 100);
      if (bar) bar.style.width = pct + '%';
      if (pct < 100) unlockHold.raf = requestAnimationFrame(step);
    };
    unlockHold = {
      frameIds: targets.map((f) => f.id),
      raf: requestAnimationFrame(step),
      timeout: setTimeout(() => {
        unlockHold = null;
        if (bar) bar.style.width = '0%';
        pushHistory();
        for (const f of targets) setFrameLocked(f, false, true);
        showToast(targets.length > 1 ? 'Frames unlocked' : 'Frame unlocked');
        closeFrameMenu();
      }, UNLOCK_HOLD_MS)
    };
  }
  function bindFrameMenu() {
    const el = frameMenuEl();
    if (!el) return;
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); });
    // Clicking anywhere outside the menu closes it (canvas mousedown included).
    document.addEventListener('mousedown', (e) => {
      if (el.style.display === 'block' && !el.contains(e.target)) closeFrameMenu();
    });
    const lockBtn = document.getElementById('btnFrameLock');
    if (lockBtn) lockBtn.addEventListener('click', () => {
      // v4.4: locks every frame in the menu targets at once.
      const targets = multiTargetFrames();
      if (targets.length > 1) {
        pushHistory();
        for (const f of targets) setFrameLocked(f, true, true);
        showToast('Frames locked');
      } else {
        const fr = menuFrame();
        if (fr) setFrameLocked(fr, true);
      }
      closeFrameMenu();
    });
    const colourBtn = document.getElementById('btnFrameColour');
    if (colourBtn) colourBtn.addEventListener('click', () => {
      const picker = document.getElementById('frameColourPicker');
      if (picker) picker.style.display = (picker.style.display === 'none' || !picker.style.display) ? 'flex' : 'none';
    });
    document.querySelectorAll('[data-frame-menu-colour]').forEach((btn) => {
      btn.addEventListener('click', () => {
        // v4.4: colours every frame in the menu targets at once.
        const targets = multiTargetFrames();
        if (targets.length > 1) {
          pushHistory();
          for (const f of targets) setFrameColour(f, btn.getAttribute('data-frame-menu-colour'), true);
        } else {
          const fr = menuFrame();
          if (fr) setFrameColour(fr, btn.getAttribute('data-frame-menu-colour'));
        }
        closeFrameMenu();
      });
    });
    const colourInput = document.getElementById('frameColourInput');
    if (colourInput) {
      colourInput.addEventListener('input', (e) => {
        // v4.4: custom colour also applies to every frame in the menu targets.
        const targets = multiTargetFrames();
        if (targets.length > 1) {
          for (const f of targets) setFrameColour(f, e.target.value, true);
        } else {
          const fr = menuFrame();
          if (fr) setFrameColour(fr, e.target.value);
        }
      });
      colourInput.addEventListener('change', () => closeFrameMenu());
    }
    const unlockBtn = document.getElementById('btnFrameUnlock');
    if (unlockBtn) {
      unlockBtn.addEventListener('contextmenu', (e) => { e.preventDefault(); });
      unlockBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (e.button === 2) startUnlockHold();
        else showToast('Hold with the right button for 1 second to unlock');
      });
      const cancel = () => cancelUnlockHold();
      unlockBtn.addEventListener('pointerup', cancel);
      unlockBtn.addEventListener('pointerleave', cancel);
      unlockBtn.addEventListener('pointercancel', cancel);
    }
  }

  // ---------------------------------------------------------
  // POINTER, MOUSE WHEEL & TOUCH INTERACTION
  // ---------------------------------------------------------
  function getCanvasCoords(e) {
    const rect = getFastCanvasRect();
    return {
      sx: e.clientX - rect.left,
      sy: e.clientY - rect.top
    };
  }

  // v4.24: whole-stroke eraser hit radius = eraserSize x 2.5, so the
  // default size 4 keeps today's 10 px tolerance (and the 8 px dot).
  const ERASER_HIT_PER_SIZE = 2.5;

  // ---------------------------------------------------------
  // v4.24 PARTIAL (RUBBER) ERASE — pure functions, no DOM or
  // board references, so eraser-v424-test.js can extract this
  // block verbatim between the markers and run it in Node.
  // A freehand stroke is a polyline of points; the rubber erases
  // along the pointer segment (last pos -> current pos), so fast
  // drags leave no gaps. Points within the radius of that segment
  // are removed, and a stroke segment passing within the radius
  // cuts the stroke there — the surviving runs become separate
  // strokes (same colour/width), so the untouched part stays.
  // @rubber-erase-start
  function rubberPointToSegmentDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }
  function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }
  function segmentSegmentDist(ax, ay, bx, by, cx, cy, dx, dy) {
    // Distance between segments AB and CD (0 when they cross/touch).
    // Otherwise the closest endpoint-to-segment distance decides.
    if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
    return Math.min(
      rubberPointToSegmentDist(ax, ay, cx, cy, dx, dy),
      rubberPointToSegmentDist(bx, by, cx, cy, dx, dy),
      rubberPointToSegmentDist(cx, cy, ax, ay, bx, by),
      rubberPointToSegmentDist(dx, dy, ax, ay, bx, by)
    );
  }
  // Split one stroke's points by one erase segment. Returns the
  // surviving runs (each an array of points); a run of 1 point stays
  // as a dot, exactly as the pen draws a single-point stroke. A stroke
  // the erase never touches comes back as a single run of all points.
  function splitStrokeByErase(points, ex1, ey1, ex2, ey2, radius) {
    const n = points.length;
    if (n === 0) return [];
    const keep = new Array(n).fill(true);
    const cutAfter = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
      if (rubberPointToSegmentDist(points[i].x, points[i].y, ex1, ey1, ex2, ey2) <= radius) keep[i] = false;
    }
    for (let i = 0; i < n - 1; i++) {
      if (segmentSegmentDist(points[i].x, points[i].y, points[i + 1].x, points[i + 1].y, ex1, ey1, ex2, ey2) <= radius) cutAfter[i] = true;
    }
    const runs = [];
    let run = [];
    for (let i = 0; i < n; i++) {
      if (keep[i]) run.push(points[i]);
      if (i === n - 1 || !keep[i] || cutAfter[i]) {
        if (run.length >= 1) runs.push(run);
        run = [];
      }
    }
    return runs;
  }
  // @rubber-erase-end

  // ---------------------------------------------------------
  // v4.30 — RUBBER ERASES STRAIGHT LINES + LEGACY CIRCLES TOO
  // (wishlist item 13). Pure functions, no DOM or board
  // references, so rubber-lines-v430-test.js can extract this
  // block verbatim (together with the @rubber-erase block above,
  // which supplies rubberPointToSegmentDist) and run it in Node.
  // @rubber-lines-v430-start
  // Interval of t in [0,1] satisfying lo <= a*t + b <= hi (a linear
  // function). Returns [lo, hi] or null when no t qualifies.
  function linearRangeInterval(a, b, lo, hi) {
    if (Math.abs(a) < 1e-12) return (b >= lo && b <= hi) ? [0, 1] : null;
    let t1 = (lo - b) / a, t2 = (hi - b) / a;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    const l = Math.max(0, t1), h = Math.min(1, t2);
    return l <= h + 1e-12 ? [l, h] : null;
  }
  // Interval of t in [0,1] satisfying qa*t^2 + qb*t + qc <= 0
  // (qa > 0, so the solution is the interval between the roots).
  // Returns [lo, hi] or null.
  function quadraticLeInterval(qa, qb, qc) {
    const disc = qb * qb - 4 * qa * qc;
    if (disc < 0) return null;
    const s = Math.sqrt(disc);
    const l = Math.max(0, (-qb - s) / (2 * qa)), h = Math.min(1, (-qb + s) / (2 * qa));
    return l <= h + 1e-12 ? [l, h] : null;
  }
  // Split one straight line by one erase segment. The line is
  // P(t) = A + t*(B - A), t in [0,1]; the erase is the capsule
  // (radius r) around the segment (ex1,ey1)->(ex2,ey2). The set of t
  // the rubber touches is a single interval: the distance from P(t)
  // to the erase segment is a convex function of t, so {dist <= r}
  // is one interval, and it is the union of the three exact pieces
  // below (strip along the erase segment, disk around each end).
  // Returns null when the line is untouched, otherwise the surviving
  // pieces in line order (0, 1 or 2 pieces; [] = rubbed away whole).
  // A graze that removes less than half a pixel of line counts as
  // untouched, so a tangent touch does not split the line in two
  // for nothing.
  function splitLineByErase(x1, y1, x2, y2, ex1, ey1, ex2, ey2, radius) {
    const vx = x2 - x1, vy = y2 - y1;
    const len2 = vx * vx + vy * vy;
    const r = Math.max(0, radius);
    // A zero-length line is a dot: gone when the rubber covers it.
    if (len2 < 1e-12) {
      return rubberPointToSegmentDist(x1, y1, ex1, ey1, ex2, ey2) <= r ? [] : null;
    }
    const intervals = [];
    const edx = ex2 - ex1, edy = ey2 - ey1;
    const eLen = Math.hypot(edx, edy);
    if (eLen < 1e-12) {
      // A tap: the erase is a disk around (ex1, ey1).
      const q = quadraticLeInterval(len2,
        2 * (vx * (x1 - ex1) + vy * (y1 - ey1)),
        (x1 - ex1) * (x1 - ex1) + (y1 - ey1) * (y1 - ey1) - r * r);
      if (q) intervals.push(q);
    } else {
      const ux = edx / eLen, uy = edy / eLen;
      // Strip: |cross(u, P(t) - C)| <= r AND 0 <= dot(u, P(t) - C) <= eLen.
      const c0 = ux * (y1 - ey1) - uy * (x1 - ex1);
      const c1 = ux * vy - uy * vx;
      const crossI = linearRangeInterval(c1, c0, -r, r);
      const d0 = ux * (x1 - ex1) + uy * (y1 - ey1);
      const d1 = ux * vx + uy * vy;
      const dotI = linearRangeInterval(d1, d0, 0, eLen);
      if (crossI && dotI) {
        const l = Math.max(crossI[0], dotI[0]), h = Math.min(crossI[1], dotI[1]);
        if (l <= h + 1e-12) intervals.push([l, h]);
      }
      // Disks around the two ends of the erase segment.
      const qC = quadraticLeInterval(len2,
        2 * (vx * (x1 - ex1) + vy * (y1 - ey1)),
        (x1 - ex1) * (x1 - ex1) + (y1 - ey1) * (y1 - ey1) - r * r);
      if (qC) intervals.push(qC);
      const qD = quadraticLeInterval(len2,
        2 * (vx * (x1 - ex2) + vy * (y1 - ey2)),
        (x1 - ex2) * (x1 - ex2) + (y1 - ey2) * (y1 - ey2) - r * r);
      if (qD) intervals.push(qD);
    }
    if (!intervals.length) return null;
    let t0 = Math.min.apply(null, intervals.map((iv) => iv[0]));
    let t1 = Math.max.apply(null, intervals.map((iv) => iv[1]));
    t0 = Math.max(0, Math.min(1, t0));
    t1 = Math.max(0, Math.min(1, t1));
    if ((t1 - t0) * Math.sqrt(len2) < 0.5) return null;
    const pieces = [];
    if (t0 > 1e-9) pieces.push({ x1: x1, y1: y1, x2: x1 + vx * t0, y2: y1 + vy * t0 });
    if (t1 < 1 - 1e-9) pieces.push({ x1: x1 + vx * t1, y1: y1 + vy * t1, x2: x2, y2: y2 });
    return pieces;
  }
  // Given the original line object and the surviving split pieces (in
  // line order, from splitLineByErase), build the replacement line
  // objects (ids are assigned by the caller). The arrowhead lives on
  // the original x2/y2 end, so only a piece that still holds that end
  // keeps type 'arrow'; the angle label belongs to the ray from the
  // origin, so only a piece that still starts at x1/y1 keeps it. All
  // pieces keep colour, width and dash. (A single surviving piece
  // always holds exactly one end — the erased stretch is one
  // contiguous interval — so endpoint comparison, not piece index,
  // is what decides.)
  function linePiecesForSplit(ln, pieces) {
    return pieces.map((piece) => {
      const holdsEnd = Math.abs(piece.x2 - ln.x2) < 1e-6 && Math.abs(piece.y2 - ln.y2) < 1e-6;
      const holdsStart = Math.abs(piece.x1 - ln.x1) < 1e-6 && Math.abs(piece.y1 - ln.y1) < 1e-6;
      const nl = {
        type: (ln.type === 'arrow' && holdsEnd) ? 'arrow' : 'line',
        x1: piece.x1, y1: piece.y1, x2: piece.x2, y2: piece.y2,
        color: ln.color, width: ln.width, dashed: ln.dashed
      };
      if (holdsStart && ln.angleLabel) nl.angleLabel = ln.angleLabel;
      return nl;
    });
  }
  // Legacy compass circles (kind 'circle', centre + radius, no
  // points) gained start/end angles in v4.30 so a rubbed circle can
  // survive as an arc. Angles are radians; start is normalised to
  // [0, 2*pi) and end = start + span, span in (0, 2*pi]. A circle
  // with no angles is a full circle (start 0, end 2*pi).
  function circleStartAngle(st) {
    return st.startAngle === undefined ? 0 : st.startAngle;
  }
  function circleEndAngle(st) {
    return st.endAngle === undefined ? Math.PI * 2 : st.endAngle;
  }
  // Is `angle` on the arc from `start` to `end` (end > start)?
  function angleInArc(angle, start, end) {
    const span = end - start;
    if (span >= Math.PI * 2 - 1e-9) return true;
    let d = (angle - start) % (Math.PI * 2);
    if (d < 0) d += Math.PI * 2;
    return d <= span + 1e-9;
  }
  // Tight bounding box of an arc (sampled at ~2-degree steps; the
  // error at the cardinal extrema is under a thousandth of r).
  function circleArcBounds(cx, cy, r, start, end) {
    const span = end - start;
    if (span >= Math.PI * 2 - 1e-9) return { x: cx - r, y: cy - r, w: r * 2, h: r * 2 };
    const n = Math.max(8, Math.ceil(span / (Math.PI / 90)));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i <= n; i++) {
      const a = start + (span * i) / n;
      const px = cx + r * Math.cos(a), py = cy + r * Math.sin(a);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  // Split a legacy compass circle by one erase segment. The circle
  // is sampled (~2 world px between samples, at least 72 samples);
  // a sample is erased when it lies within the rubber's radius of
  // the erase segment. Returns null when the circle is untouched,
  // [] when it is rubbed away whole, otherwise the surviving arcs
  // as {start, end} (start in [0, 2*pi), end = start + span).
  // Boundaries sit halfway between the last surviving sample and
  // the first erased one, so the gap is at most one sample step
  // wider than the rubber itself.
  function splitCircleByErase(cx, cy, r, ex1, ey1, ex2, ey2, radius) {
    if (!(r > 0)) return null;
    const n = Math.max(72, Math.min(720, Math.ceil((2 * Math.PI * r) / 2)));
    const dAngle = (2 * Math.PI) / n;
    const erased = new Array(n).fill(false);
    let erasedCount = 0;
    for (let i = 0; i < n; i++) {
      const a = i * dAngle;
      if (rubberPointToSegmentDist(cx + r * Math.cos(a), cy + r * Math.sin(a), ex1, ey1, ex2, ey2) <= radius) {
        erased[i] = true;
        erasedCount++;
      }
    }
    if (erasedCount === 0) return null;
    if (erasedCount === n) return [];
    // Start scanning just after an erased sample, so no surviving
    // run wraps the 0/2*pi boundary.
    let start = 0;
    while (!erased[start]) start++;
    const order = [];
    for (let k = 0; k < n; k++) order.push((start + 1 + k) % n);
    const arcs = [];
    let runStart = -1; // position in `order` of the run's first sample
    for (let k = 0; k < n; k++) {
      const idx = order[k];
      if (!erased[idx]) {
        if (runStart < 0) runStart = k;
      } else if (runStart >= 0) {
        const count = k - runStart;
        let a0 = order[runStart] * dAngle - dAngle / 2;
        let a1 = a0 + count * dAngle;
        if (a0 < 0) { a0 += Math.PI * 2; a1 += Math.PI * 2; }
        arcs.push({ start: a0, end: a1 });
        runStart = -1;
      }
    }
    return arcs;
  }
  // Given a legacy circle object and the surviving arcs (from
  // splitCircleByErase), build the replacement circle objects (ids
  // are assigned by the caller). Radius, centre, colour, width and
  // the radius label all carry over; only the angles change.
  function circleArcsForSplit(st, arcs) {
    return arcs.map((arc) => ({
      kind: 'circle',
      cx: st.cx, cy: st.cy, r: st.r, rCm: st.rCm, label: st.label,
      startAngle: arc.start, endAngle: arc.end,
      color: st.color, width: st.width
    }));
  }
  // @rubber-lines-v430-end

  function eraseAtWorldPoint(wx, wy) {
    // v4.24: the whole-stroke eraser's hit radius follows its size slider
    // (default size 4 -> 10 px, exactly today's tolerance).
    const hit = hitTestBoardObjects(wx, wy, (uiState.eraserSize || 4) * ERASER_HIT_PER_SIZE / viewport.zoom);
    if (!hit) return;
    if (hit.category === 'stroke') {
      board.strokes = board.strokes.filter((s) => s.id !== hit.id);
      window.BoardSync.send('object_delete', { category: 'stroke', id: hit.id });
      requestRender();
    } else if (hit.category === 'line') {
      board.lines = board.lines.filter((l) => l.id !== hit.id);
      window.BoardSync.send('object_delete', { category: 'line', id: hit.id });
      requestRender();
    } else if (hit.category === 'shape') {
      board.shapes = board.shapes.filter((s) => s.id !== hit.id);
      window.BoardSync.send('object_delete', { category: 'shape', id: hit.id });
      requestRender();
    } else if (hit.category === 'text') {
      board.texts = (board.texts || []).filter((t) => t.id !== hit.id);
      window.BoardSync.send('object_delete', { category: 'text', id: hit.id });
      requestRender();
    }
  }

  // v4.24: partial (rubber) erase — apply one erase segment (last pointer
  // pos -> current pos) to the board's freehand strokes. v4.30: straight
  // lines (board.lines — ruler + Lines tab) and legacy compass circles
  // (kind 'circle', centre + radius, no points) are cut the same way;
  // shapes, text, images and measure segments are still the
  // whole-stroke eraser's job. Local only — the net result is synced
  // once, on pointer-up (see endPointerInteraction). Returns true when
  // anything changed.
  function rubberEraseSegment(x1, y1, x2, y2) {
    const radius = (uiState.rubberSize || 12) / viewport.zoom;
    let changed = false;
    const next = [];
    for (const st of board.strokes) {
      if (st.kind === 'circle') {
        // v4.30: legacy compass circle — rubbing part of it cuts an arc
        // out; the circle survives as one arc (or more, if the rubber
        // crossed it twice), each keeping centre, radius and colour.
        const arcs = splitCircleByErase(st.cx, st.cy, st.r, x1, y1, x2, y2, radius);
        if (arcs === null) {
          next.push(st); // untouched — keep the original object (and id)
          continue;
        }
        changed = true;
        for (const arc of circleArcsForSplit(st, arcs)) {
          next.push(Object.assign({ id: uid('stroke') }, arc));
        }
        continue;
      }
      if (!st.points || !st.points.length || st.kind === 'measure') {
        next.push(st);
        continue;
      }
      const runs = splitStrokeByErase(st.points, x1, y1, x2, y2, radius);
      if (runs.length === 1 && runs[0].length === st.points.length) {
        next.push(st); // untouched — keep the original object (and id)
        continue;
      }
      changed = true;
      for (const run of runs) {
        next.push({
          id: uid('stroke'),
          kind: st.kind || 'freehand',
          isHighlighter: !!st.isHighlighter,
          color: st.color,
          width: st.width,
          points: run
        });
      }
    }
    // v4.30: straight lines — rubbing across one cuts it; the surviving
    // pieces stay lines (same colour/width/dash), the arrowhead only on
    // the piece that still holds the original x2/y2 end.
    const nextLines = [];
    for (const ln of board.lines) {
      const pieces = splitLineByErase(ln.x1, ln.y1, ln.x2, ln.y2, x1, y1, x2, y2, radius);
      if (pieces === null) {
        nextLines.push(ln); // untouched — keep the original object (and id)
        continue;
      }
      changed = true;
      for (const nl of linePiecesForSplit(ln, pieces)) {
        nextLines.push(Object.assign({ id: uid('line') }, nl));
      }
    }
    if (changed) {
      board.strokes = next;
      board.lines = nextLines;
      requestRender();
    }
    return changed;
  }

  function startPointerInteraction(sx, sy, isMiddleOrSpace) {
    // v4.8: re-size at the start of every stroke — the board's height can
    // have changed (address bar, drawer, scroll) without any resize event.
    resizeCanvas();
    // v4.8: students are view-only — any pointer press only pans the board.
    if (!isTeacher()) {
      interaction = {
        type: 'pan',
        startSx: sx,
        startSy: sy,
        origPanX: viewport.panX,
        origPanY: viewport.panY
      };
      return;
    }
    const world = screenToWorld(sx, sy);
    const wx = world.x;
    const wy = world.y;

    // v6.6: ✕ on the group box deselects everything, from any tool.
    if (groupClearHit(wx, wy)) {
      clearSelection();
      interaction = null;
      updateReadouts();
      requestRender();
      return;
    }

    // v4.12: Check if teacher grabbed the Spotlight Curtain handle bar first
    if (board.spotlight && board.spotlight.enabled && isTeacher()) {
      const spFr = getSpotlightFrame();
      if (spFr) {
        const curY = spFr.y + spFr.h * Math.max(0.05, Math.min(0.98, board.spotlight.revealRatio || 0.35));
        if (wx >= spFr.x && wx <= spFr.x + spFr.w && Math.abs(wy - curY) <= 18 / viewport.zoom) {
          interaction = { type: 'spotlight_drag', frame: spFr };
          return;
        }
      }
    }

    // v3: crop mode captures the pointer first — drag a rectangle over the selected image
    if (cropMode) {
      interaction = { type: 'crop_image', startWx: wx, startWy: wy };
      cropMode.startWx = wx;
      cropMode.startWy = wy;
      cropMode.curWx = wx;
      cropMode.curWy = wy;
      return;
    }

    // 1. Pan mode if spacebar held, middle click, or hand pan toggle active
    if (isMiddleOrSpace || uiState.spacePanning || uiState.panModeToggle) {
      interaction = {
        type: 'pan',
        startSx: sx,
        startSy: sy,
        origPanX: viewport.panX,
        origPanY: viewport.panY
      };
      return;
    }

    // 2. Always check instrument interactive handles & bodies first if in Select or Instruments mode
    const instHit = hitTestInstruments(wx, wy);
    // v5.6: dragging the body of an instrument that is part of a lasso
    // multi-selection moves the WHOLE group (instruments + 3D shapes).
    // Handle drags (pencil, swing knob, hinge rotate, ray, resize...)
    // keep their single-instrument meaning and clear the group below.
    if (instHit && multiActive && multiSelection.length &&
        (instHit.type === 'compass_hinge' || instHit.type === 'compass_needle' ||
         instHit.type === 'ruler_body' || instHit.type === 'protractor_body') &&
        multiSelection.some((s) => s.category === 'instrument' && s.id === instHit.inst.id)) {
      const items = [];
      for (const s of multiSelection) {
        const o = findObject(s.category, s.id);
        if (o) items.push({ category: s.category, obj: o, orig: JSON.parse(JSON.stringify(o)) });
      }
      if (items.length) {
        pushHistory();
        interaction = {
          type: 'move_multi',
          items: items,
          primaryCategory: 'instrument',
          primaryId: instHit.inst.id,
          startWx: wx,
          startWy: wy
        };
        updateReadouts();
        requestRender();
        return;
      }
    }
    if (instHit) {
      multiActive = false; multiSelection = []; // handle drags act on one instrument only
      if (instHit.type === 'compass_pencil') {
        selectedObject = { category: 'instrument', id: 'inst_compass' };
        const comp0 = board.instruments.compass;
        interaction = {
          type: 'compass_pencil',
          // v4.26: resize-only — the angle is fixed at drag start;
          // the radius follows the pointer's distance from the needle.
          pencilAngle: Math.atan2(comp0.py - comp0.ny, comp0.px - comp0.nx)
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'compass_draw') {
        selectedObject = { category: 'instrument', id: 'inst_compass' };
        const comp = board.instruments.compass;
        interaction = {
          type: 'compass_draw',
          cx: comp.nx,
          cy: comp.ny,
          r: dist(comp.nx, comp.ny, comp.px, comp.py),
          lastAngle: Math.atan2(comp.py - comp.ny, comp.px - comp.nx),
          sweep: 0,
          preview: {
            id: uid('stroke'),
            kind: 'freehand',
            isHighlighter: false,
            color: comp.color || uiState.penColor || '#0f172a',
            width: uiState.penWidth,
            points: [{ x: comp.px, y: comp.py }]
          }
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'compass_needle') {
        selectedObject = { category: 'instrument', id: 'inst_compass' };
        const comp = board.instruments.compass;
        interaction = {
          type: 'compass_needle',
          dx: comp.px - comp.nx,
          dy: comp.py - comp.ny
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'compass_hinge') {
        selectedObject = { category: 'instrument', id: 'inst_compass' };
        const comp = board.instruments.compass;
        interaction = {
          type: 'compass_hinge',
          startWx: wx,
          startWy: wy,
          origNx: comp.nx,
          origNy: comp.ny,
          origPx: comp.px,
          origPy: comp.py
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'compass_rotate') {
        selectedObject = { category: 'instrument', id: 'inst_compass' };
        const comp = board.instruments.compass;
        interaction = {
          type: 'compass_rotate',
          // v4.26: rotate around the needle — radius fixed at drag
          // start; the pencil angle follows the pointer's angle
          // around the needle.
          r: dist(comp.nx, comp.ny, comp.px, comp.py),
          startPencilAngle: Math.atan2(comp.py - comp.ny, comp.px - comp.nx),
          startPointerAngle: Math.atan2(wy - comp.ny, wx - comp.nx)
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'protractor_ray') {
        selectedObject = { category: 'instrument', id: 'inst_protractor' };
        interaction = { type: 'protractor_ray' };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'protractor_rotate') {
        selectedObject = { category: 'instrument', id: 'inst_protractor' };
        interaction = { type: 'protractor_rotate' };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'protractor_resize') {
        selectedObject = { category: 'instrument', id: 'inst_protractor' };
        interaction = { type: 'protractor_resize' };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'protractor_body' && (uiState.activeTab === 'select' || uiState.activeTab === 'instruments')) {
        selectedObject = { category: 'instrument', id: 'inst_protractor' };
        const prot = board.instruments.protractor;
        interaction = {
          type: 'protractor_body',
          startWx: wx,
          startWy: wy,
          origX: prot.x,
          origY: prot.y
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'ruler_rotate') {
        selectedObject = { category: 'instrument', id: 'inst_ruler' };
        interaction = { type: 'ruler_rotate' };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'ruler_resize') {
        selectedObject = { category: 'instrument', id: 'inst_ruler' };
        const ruler = board.instruments.ruler;
        const rad = ruler.rotation * DEG_TO_RAD;
        const w = ruler.lengthCm * PX_PER_CM;
        interaction = {
          type: 'ruler_resize',
          origX: ruler.x,
          origY: ruler.y,
          origLenPx: w,
          axisX: Math.cos(rad),
          axisY: Math.sin(rad),
          rightX: ruler.x + Math.cos(rad) * w,
          rightY: ruler.y + Math.sin(rad) * w
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (instHit.type === 'ruler_body' && (uiState.activeTab === 'select' || uiState.activeTab === 'instruments')) {
        selectedObject = { category: 'instrument', id: 'inst_ruler' };
        const ruler = board.instruments.ruler;
        interaction = {
          type: 'ruler_body',
          startWx: wx,
          startWy: wy,
          origX: ruler.x,
          origY: ruler.y
        };
        updateReadouts();
        requestRender();
        return;
      }
    }

    // v5.6: dragging a 3D shape that is part of a lasso multi-selection
    // moves the whole group, from any tab (the lasso lives in the Pen
    // tab, so this must work before switching to Select). Guarded to
    // groups of 2+ so single-shape rotate-on-drag is unchanged.
    if (multiActive && multiSelection.length > 1) {
      const s3Hit = hitShape3dFaceAt(wx, wy);
      if (s3Hit && multiSelection.some((s) => s.category === 'shape3d' && s.id === s3Hit.obj.id)) {
        const items = [];
        for (const s of multiSelection) {
          const o = findObject(s.category, s.id);
          if (o) items.push({ category: s.category, obj: o, orig: JSON.parse(JSON.stringify(o)) });
        }
        if (items.length) {
          pushHistory();
          interaction = {
            type: 'move_multi',
            items: items,
            primaryCategory: 'shape3d',
            primaryId: s3Hit.obj.id,
            startWx: wx,
            startWy: wy
          };
          updateReadouts();
          requestRender();
          return;
        }
      }
    }

    // v6.4: with the Lasso tool still active, dragging inside the
    // lasso group moves EVERYTHING in it (writing/2D/text/3D/…);
    // dragging outside starts a fresh loop (pen branch below).
    if (uiState.activeTab === 'pen' && uiState.penSubTool === 'lasso' &&
        multiActive && multiSelection.length >= 1) {
      const gHit = hitTestBoardObjects(wx, wy);
      const gBounds = multiSelectionBounds();
      const insideGroup = gBounds && wx >= gBounds.x && wx <= gBounds.x + gBounds.w &&
        wy >= gBounds.y && wy <= gBounds.y + gBounds.h;
      // v6.6: press OUTSIDE the group box = deselect + start a fresh
      // lasso (pen branch below clears and replaces). Press inside
      // the box (on an item or empty space between items) moves it.
      if (insideGroup) {
        const items = [];
        for (const s of multiSelection) {
          const o = findObject(s.category, s.id);
          if (!o) continue;
          if (s.category === 'frame' && o.locked) continue;
          items.push({ category: s.category, obj: o, orig: JSON.parse(JSON.stringify(o)) });
        }
        if (items.length) {
          pushHistory();
          interaction = { type: 'move_multi', items: items,
            primaryCategory: gHit ? gHit.category : items[0].category,
            primaryId: gHit ? gHit.id : items[0].obj.id,
            startWx: wx, startWy: wy };
          updateReadouts();
          requestRender();
          return;
        }
      }
    }

    // 3. Mode-specific handling
    // v5.8: the 3D tab handles its own shapes directly (click select,
    // drag move, handles resize) — before, pointer presses in the 3D
    // tab fell through and did nothing, so a deployed shape could not
    // be dragged, resized or even selected until switching to Select.
    if (uiState.activeTab === 'select' || uiState.activeTab === 'instruments' || uiState.activeTab === 'shapes') {
      // v4.10: 3D fill mode — a colour is armed from the floating 3D toolbar;
      // tapping a 3D face fills that face instead of moving the shape.
      // The colour stays armed so several faces can be coloured in a row.
      // v6.2: ✕ on the volume demo box closes it (synced to students)
      if (isTeacher()) {
        const volCloseObj = volumeCloseHit(wx, wy);
        if (volCloseObj) { closeVolumeScene(volCloseObj); return; }
      }
      if (s3dFillColor) {
        const face = hitShape3dFaceAt(wx, wy);
        if (face) {
          pushHistory();
          face.obj.faceColors = face.obj.faceColors || {};
          face.obj.faceColors[face.name] = s3dFillColor;
          face.obj.noFill = false; // v4.11: colouring a face ends wireframe mode
          window.BoardSync.send('shape3d_update', face.obj);
          scheduleCloudSave();
          updateReadouts();
          refreshShape3dControls();
          requestRender();
          return;
        }
      }
      // Check selection handles on currently selected object (not for a multi-selection: drag moves it)
      let handleHit = multiActive ? null : hitTestSelectionHandles(wx, wy);
      if (uiState.activeTab === 'shapes' && !(selectedObject && (selectedObject.category === 'shape3d' || selectedObject.category === 'shape'))) handleHit = null; // v6.0
      // v4.3: a locked frame has no handles to grab — ignore handle hits on it.
      if (handleHit && selectedObject && selectedObject.category === 'frame') {
        const lockedFr = findObject('frame', selectedObject.id);
        if (lockedFr && lockedFr.locked) { updateReadouts(); requestRender(); return; }
      }
      if (handleHit) {
        pushHistory();
        const b = handleHit.bounds || getObjectBounds(selectedObject.category, handleHit.obj);
        interaction = {
          type: 'transform_object',
          handle: handleHit.handle,
          category: selectedObject.category,
          obj: handleHit.obj,
          startWx: wx,
          startWy: wy,
          origBounds: b ? { ...b } : null,
          origObj: JSON.parse(JSON.stringify(handleHit.obj))
        };
        return;
      }

      // Check clicking any object on the board
      let objHit = hitTestBoardObjects(wx, wy);
      if (uiState.activeTab === 'shapes' && objHit && objHit.category !== 'shape3d' && objHit.category !== 'shape') objHit = null; // v6.0
      // v5.8: overlapping 3D shapes — a repeated click at the same spot
      // (or Alt-click) cycles selection to the shape underneath, so the
      // bottom one can be moved/deleted without moving the top one.
      if (objHit && objHit.category === 'shape3d') {
        const stack = hitShape3dStack(wx, wy);
        const now = Date.now();
        const repeated = s3dLastClick && now - s3dLastClick.time < 700 &&
          Math.hypot(wx - s3dLastClick.x, wy - s3dLastClick.y) < 8 / viewport.zoom;
        if (stack.length > 1 && (altHeld || repeated)) {
          const curIdx = stack.findIndex((o) => selectedObject &&
            selectedObject.category === 'shape3d' && selectedObject.id === o.id);
          const target = curIdx >= 0 ? stack[(curIdx + 1) % stack.length] : stack[1];
          objHit = { category: 'shape3d', id: target.id, obj: target };
          showToast('Selected ' + (S3D_KIND_LABELS[target.kind] || '3D shape') +
            ' underneath (' + (stack.indexOf(target) + 1) + ' of ' + stack.length + ')');
        }
        s3dLastClick = { x: wx, y: wy, time: now };
      }
      // v6.0: same overlap cycling for 2D shapes — repeated click (or
      // Alt-click) at the same spot selects the shape underneath.
      if (objHit && objHit.category === 'shape') {
        const stack = board.shapes.filter((sh) => {
          const scx = sh.x + sh.w / 2, scy = sh.y + sh.h / 2;
          const local = sh.rotation ? unrotatePoint(wx, wy, scx, scy, sh.rotation) : { x: wx, y: wy };
          return local.x >= sh.x && local.x <= sh.x + sh.w && local.y >= sh.y && local.y <= sh.y + sh.h;
        }).reverse();
        const now = Date.now();
        const repeated = s3dLastClick && now - s3dLastClick.time < 700 &&
          Math.hypot(wx - s3dLastClick.x, wy - s3dLastClick.y) < 8 / viewport.zoom;
        if (stack.length > 1 && (altHeld || repeated)) {
          const curIdx = stack.findIndex((o) => selectedObject &&
            selectedObject.category === 'shape' && selectedObject.id === o.id);
          const target = curIdx >= 0 ? stack[(curIdx + 1) % stack.length] : stack[1];
          objHit = { category: 'shape', id: target.id, obj: target };
          showToast('Selected ' + (GEO2D.isGeo(target) ? GEO2D.LABELS[target.geo] : 'shape') +
            ' underneath (' + (stack.indexOf(target) + 1) + ' of ' + stack.length + ')');
        }
        s3dLastClick = { x: wx, y: wy, time: now };
      }
      // v4.4: dragging an object that is already in a multi-selection moves the whole selection.
      if (objHit && multiActive && multiSelection.some((s) => s.category === objHit.category && s.id === objHit.id)) {
        if (objHit.category === 'frame' && objHit.obj && objHit.obj.locked) {
          showToast('Frame is locked');
          updateReadouts();
          requestRender();
          return;
        }
        const items = [];
        for (const s of multiSelection) {
          const o = findObject(s.category, s.id);
          if (!o) continue;
          if (s.category === 'frame' && o.locked) continue; // locked frames stay put in a multi-move
          items.push({ category: s.category, obj: o, orig: JSON.parse(JSON.stringify(o)) });
        }
        if (!items.length) { showToast('Frame is locked'); updateReadouts(); requestRender(); return; }
        pushHistory();
        interaction = {
          type: 'move_multi',
          items: items,
          primaryCategory: objHit.category,
          primaryId: objHit.id,
          startWx: wx,
          startWy: wy
        };
        updateReadouts();
        requestRender();
        return;
      }
      if (objHit) {
        multiActive = false; multiSelection = []; // v4.4: a single click replaces any multi-selection
        // v4.3: a locked frame can be selected but never dragged — left-drag pans instead.
        if (objHit.category === 'frame' && objHit.obj && objHit.obj.locked) {
          selectedObject = { category: 'frame', id: objHit.id };
          syncSelectedObjectToControls('frame', objHit.obj);
          interaction = { type: 'pan', startSx: sx, startSy: sy, origPanX: viewport.panX, origPanY: viewport.panY };
          updateReadouts();
          requestRender();
          return;
        }
        // v5.8: dragging a 3D shape MOVES it following the pointer
        // (Rahul: selected-shape drag rotating instead felt broken).
        // Shift-drag spins/tilts; the rotate handle also spins.
        if (objHit.category === 'shape3d' && shiftHeld) {
          pushHistory();
          interaction = {
            type: 'rotate_shape3d',
            obj: objHit.obj,
            lastSx: sx,
            lastSy: sy
          };
          updateReadouts();
          requestRender();
          return;
        }
        pushHistory();
        selectedObject = { category: objHit.category, id: objHit.id };
        syncSelectedObjectToControls(objHit.category, objHit.obj);
        interaction = {
          type: 'move_object',
          category: objHit.category,
          obj: objHit.obj,
          startWx: wx,
          startWy: wy,
          origObj: JSON.parse(JSON.stringify(objHit.obj))
        };
        updateReadouts();
        requestRender();
        return;
      }

      if (uiState.activeTab === 'shapes') {
        // v6.0: empty-board drag in 2D mode draws the selected geometry
        // shape; in 3D mode it just deselects (solids insert by tap).
        selectedObject = null;
        multiActive = false; multiSelection = [];
        if (uiState.shapesMode === '2d') {
          pushHistory();
          const def = GEO2D.DEFAULT_CM[uiState.geo2dKind];
          interaction = {
            type: 'draw_shape', startWx: wx, startWy: wy,
            preview: {
              id: uid('shape'), shapeType: GEO2D.FALLBACK_TYPE[uiState.geo2dKind],
              geo: uiState.geo2dKind, x: wx, y: wy, w: 4, h: 4, rotation: 0,
              fill: uiState.shapeNoFill ? 'transparent' : uiState.shapeFill,
              stroke: uiState.shapeStroke, strokeWidth: uiState.shapeStrokeWidth,
              anim: { mode: null, t: 0, playing: false, speed: 1 },
              _defW: def.w * GEO2D.PX, _defH: def.h * GEO2D.PX
            }
          };
        }
        updateReadouts();
        requestRender();
        return;
      }
      // v4.4: clicked empty board in Select mode -> start a marquee selection box.
      // Left-drag on empty board NEVER pans any more; panning is right-button drag.
      selectedObject = null;
      multiActive = false; multiSelection = [];
      interaction = { type: 'marquee', startWx: wx, startWy: wy, curWx: wx, curWy: wy };
      marquee = { x1: wx, y1: wy, x2: wx, y2: wy };
      updateReadouts();
      requestRender();
      return;
    }

    if (uiState.activeTab === 'pen') {
      selectedObject = null;
      // v4.12: Live Laser Pointer — ephemeral glowing trail synced to students, never saved to undo/cloud
      if (uiState.penSubTool === 'laser') {
        const pt = { x: Math.round(wx * 10) / 10, y: Math.round(wy * 10) / 10, ts: performance.now() };
        activeLaserTrail = { color: '#ef4444', points: [pt] };
        laserTrails.push(activeLaserTrail);
        interaction = { type: 'laser_draw', trail: activeLaserTrail };
        window.BoardSync.send('laser_point', { x: pt.x, y: pt.y, start: true });
        scheduleLaserDecay();
        return;
      }
      // v4.25: Lasso selection — draw a freehand loop; on release everything
      // whose centre falls inside the loop is multi-selected (like the
      // marquee). Selection only, so no pushHistory. Teacher-only is already
      // enforced above (students pan instead).
      if (uiState.penSubTool === 'lasso') {
        // v6.6: a new lasso replaces the old selection; a plain tap
        // on empty board outside the group therefore deselects.
        clearSelection();
        interaction = { type: 'lasso', points: [{ x: wx, y: wy }] };
        lasso = [{ x: wx, y: wy }];
        requestRender();
        return;
      }
      pushHistory();
      if (uiState.penSubTool === 'eraser') {
        interaction = { type: 'erase' };
        eraseAtWorldPoint(wx, wy);
        return;
      }
      // v4.24: partial (rubber) eraser — the pushHistory() above covers
      // the whole drag, so one Undo restores everything it rubs out.
      // A tap erases the spot under the pointer (zero-length segment).
      if (uiState.penSubTool === 'rubber') {
        interaction = {
          type: 'rubber',
          lastX: wx,
          lastY: wy,
          // ids on the board when the drag started — the release sync
          // diffs against this (deletes for vanished originals, adds for
          // the surviving pieces). Intermediate pieces were never sent.
          startStrokeIds: new Set(board.strokes.map((s) => s.id)),
          // v4.30: lines get the same snapshot — the release sync diffs
          // them the same way (line deletes + line_add for survivors).
          startLineIds: new Set(board.lines.map((l) => l.id))
        };
        rubberEraseSegment(wx, wy, wx, wy);
        return;
      }
      if (uiState.penSubTool === 'measure') {
        const snapPt = maybeSnapToRulerEdge(wx, wy);
        interaction = {
          type: 'draw_stroke',
          preview: {
            id: uid('meas'),
            kind: 'measure',
            x1: snapPt.x,
            y1: snapPt.y,
            x2: snapPt.x,
            y2: snapPt.y,
            color: uiState.penColor,
            width: 2.5
          }
        };
        return;
      }
      // Pen or Highlighter: pressing on the ruler's top edge draws a straight line along the edge
      const edge = rulerEdgeInfo(wx, wy);
      if (edge.onEdge) {
        interaction = {
          type: 'ruler_line',
          edgeX: edge.ox,
          edgeY: edge.oy,
          edgeUx: edge.ux,
          edgeUy: edge.uy,
          preview: {
            id: uid('line'),
            type: 'line',
            x1: edge.x,
            y1: edge.y,
            x2: edge.x,
            y2: edge.y,
            color: uiState.penColor,
            width: uiState.penWidth,
            dashed: false
          }
        };
        requestRender();
        return;
      }
      // Pen or Highlighter
      const snapPt = maybeSnapToRulerEdge(wx, wy);
      const isHi = uiState.penSubTool === 'highlighter';
      interaction = {
        type: 'draw_stroke',
        preview: {
          id: uid('stroke'),
          kind: 'freehand',
          isHighlighter: isHi,
          color: uiState.penColor,
          width: isHi ? uiState.penWidth * 4.2 : uiState.penWidth,
          points: [{ x: snapPt.x, y: snapPt.y }]
        }
      };
      requestRender();
      return;
    }

    if (uiState.activeTab === 'lines') {
      pushHistory();
      selectedObject = null;
      const snapPt = maybeSnapToRulerEdge(wx, wy);
      if (uiState.lineType === 'measure') {
        interaction = {
          type: 'draw_stroke',
          preview: {
            id: uid('meas'),
            kind: 'measure',
            x1: snapPt.x,
            y1: snapPt.y,
            x2: snapPt.x,
            y2: snapPt.y,
            color: uiState.lineColor,
            width: uiState.lineWidth
          }
        };
      } else {
        interaction = {
          type: 'draw_line',
          preview: {
            id: uid('line'),
            type: uiState.lineType, // 'line' or 'arrow'
            x1: snapPt.x,
            y1: snapPt.y,
            x2: snapPt.x,
            y2: snapPt.y,
            color: uiState.lineColor,
            width: uiState.lineWidth,
            dashed: uiState.lineDashed
          }
        };
      }
      requestRender();
      return;
    }

    if (uiState.activeTab === 'textbox') {
      const hit = hitTestBoardObjects(wx, wy);
      const existing = (hit && hit.category === 'text') ? hit.obj : null;
      openTextEditor(wx, wy, existing);
      interaction = { type: 'text_edit' };
      return;
    }

    if (uiState.activeTab === 'frames') {
      // Clicking board in Frames mode pans or selects existing frame
      interaction = {
        type: 'pan',
        startSx: sx,
        startSy: sy,
        origPanX: viewport.panX,
        origPanY: viewport.panY
      };
    }
  }

  function movePointerInteraction(sx, sy) {
    if (!interaction) return;
    lastPointerSx = sx; lastPointerSy = sy; // v4.29: remembered for the wheel-during-drag re-run (item 18)
    const world = screenToWorld(sx, sy);
    const wx = world.x;
    const wy = world.y;

    if (interaction.type === 'spotlight_drag' && interaction.frame) {
      const spFr = interaction.frame;
      const ratio = Math.max(0.05, Math.min(0.98, (wy - spFr.y) / spFr.h));
      board.spotlight.revealRatio = Number(ratio.toFixed(3));
      window.BoardSync.send('spotlight_update', board.spotlight, 35);
      requestRender();
      return;
    }

    if (interaction.type === 'laser_draw' && interaction.trail) {
      const pt = { x: Math.round(wx * 10) / 10, y: Math.round(wy * 10) / 10, ts: performance.now() };
      const pts = interaction.trail.points;
      const last = pts[pts.length - 1];
      if (!last || dist(last.x, last.y, pt.x, pt.y) >= 1.5 / viewport.zoom) {
        pts.push(pt);
        window.BoardSync.send('laser_point', { x: pt.x, y: pt.y }, 28);
        scheduleLaserDecay();
      }
      return;
    }

    if (interaction.type === 'pan') {
      if (interaction.rightButton && Math.hypot(sx - interaction.startSx, sy - interaction.startSy) > 6) interaction.moved = true;
      viewport.panX = interaction.origPanX + (sx - interaction.startSx);
      viewport.panY = interaction.origPanY + (sy - interaction.startSy);
      requestRender();
      return;
    }

    // v4.4: marquee drag — just track the box; selection happens on release.
    // v4.11: only the left button marquees now (right-drag pans — see mousedown).
    if (interaction.type === 'marquee') {
      interaction.curWx = wx;
      interaction.curWy = wy;
      marquee = { x1: interaction.startWx, y1: interaction.startWy, x2: wx, y2: wy };
      requestRender();
      return;
    }

    // v4.25: lasso drag — grow the loop (points closer than 2 board px add
    // nothing); selection happens on release.
    if (interaction.type === 'lasso') {
      const pts = interaction.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(wx - last.x, wy - last.y) > 2) pts.push({ x: wx, y: wy });
      lasso = pts;
      requestRender();
      return;
    }

    // v4.4: moving a whole multi-selection together (locked frames were excluded at drag start).
    if (interaction.type === 'move_multi') {
      const dx = wx - interaction.startWx;
      const dy = wy - interaction.startWy;
      for (const it of interaction.items) setObjectFromOrig(it.category, it.obj, it.orig, dx, dy);
      const primary = interaction.items.find((it) => it.category === interaction.primaryCategory && it.obj.id === interaction.primaryId);
      if (primary && primary.category === 'frame') {
        if (!altHeld) {
          const snapped = snapFramePosition(primary.obj, primary.obj.x, primary.obj.y);
          const sdx = snapped.x - primary.obj.x, sdy = snapped.y - primary.obj.y;
          primary.obj.x = snapped.x; primary.obj.y = snapped.y; frameSnapGuide = snapped.guides;
          if (sdx || sdy) {
            for (const it of interaction.items) {
              if (it === primary) continue;
              addObjectDelta(it.category, it.obj, sdx, sdy);
            }
          }
        } else { frameSnapGuide = []; }
      }
      for (const it of interaction.items) sendObjectUpdate(it.category, it.obj, 40); // v5.6: instruments sync as instrument_update
      requestRender();
      return;
    }

    // v4.11: dragging the body of an already-selected 3D shape rotates it —
    // sideways drag spins it (azimuth), vertical drag tilts it (elevation).
    // Screen-pixel deltas accumulate, so one drag can spin it a full 360°+.
    if (interaction.type === 'rotate_shape3d') {
      const obj = interaction.obj;
      const dx = sx - interaction.lastSx;
      const dy = sy - interaction.lastSy;
      interaction.lastSx = sx;
      interaction.lastSy = sy;
      obj.azimuth = (obj.azimuth || 0) + dx * 0.01;
      obj.elevation = (obj.elevation || 0) + dy * 0.01;
      window.BoardSync.send('shape3d_update', obj, 40);
      requestRender();
      return;
    }

    // Instrument interactions
    if (interaction.type === 'compass_pencil') {
      const comp = board.instruments.compass;
      // v4.26: the pencil tip changes ONLY the size — the angle stays
      // fixed at its drag-start angle (rotation moved to the hinge
      // ball). The radius follows the pointer's distance from the
      // needle, clamped to 0.8–16 cm as before.
      if (interaction.pencilAngle === undefined) interaction.pencilAngle = Math.atan2(comp.py - comp.ny, comp.px - comp.nx);
      const d = dist(comp.nx, comp.ny, wx, wy);
      const pos = compassResizeStep(comp.nx, comp.ny, interaction.pencilAngle, d, PX_PER_CM * 0.8, PX_PER_CM * 16);
      comp.px = pos.x;
      comp.py = pos.y;
      window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(comp) }, 35); // v4.29: colour stays local (item 14)
      updateReadouts();
      requestRender();
      return;
    }

    if (interaction.type === 'compass_needle') {
      const comp = board.instruments.compass;
      comp.nx = wx;
      comp.ny = wy;
      comp.px = wx + interaction.dx;
      comp.py = wy + interaction.dy;
      window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(comp) }, 35); // v4.29: colour stays local (item 14)
      updateReadouts();
      requestRender();
      return;
    }

    if (interaction.type === 'compass_hinge') {
      const comp = board.instruments.compass;
      const dx = wx - interaction.startWx;
      const dy = wy - interaction.startWy;
      comp.nx = interaction.origNx + dx;
      comp.ny = interaction.origNy + dy;
      comp.px = interaction.origPx + dx;
      comp.py = interaction.origPy + dy;
      window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(comp) }, 35); // v4.29: colour stays local (item 14)
      updateReadouts();
      requestRender();
      return;
    }

    // v4.26: rotate the whole compass around the needle — the radius
    // is the drag-start radius, exactly, so rotating can never change
    // the size. The hinge follows automatically (it is derived from
    // the needle and pencil by getCompassHinge).
    if (interaction.type === 'compass_rotate') {
      const comp = board.instruments.compass;
      const dx = wx - comp.nx;
      const dy = wy - comp.ny;
      if (Math.hypot(dx, dy) < 5) return; // angle undefined at the pivot
      const ang = Math.atan2(dy, dx);
      const pos = compassRotateStep(comp.nx, comp.ny, interaction.r, interaction.startPencilAngle, interaction.startPointerAngle, ang);
      comp.px = pos.x;
      comp.py = pos.y;
      window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(comp) }, 35); // v4.29: colour stays local (item 14)
      updateReadouts();
      requestRender();
      return;
    }

    // Compass swing-to-draw: needle stays fixed, pencil sweeps an arc (partial swing) or a full circle
    if (interaction.type === 'compass_draw') {
      const comp = board.instruments.compass;
      const dx = wx - interaction.cx;
      const dy = wy - interaction.cy;
      if (Math.hypot(dx, dy) < 5) return;
      const ang = Math.atan2(dy, dx);
      // v4.24: arc stepping lives in arcSweepStep (pure, tested) — the sweep
      // starts exactly at the pencil's angle at press-down and stops where
      // the teacher releases, so a 70 deg sweep is a 70 deg arc, not a circle.
      const step = arcSweepStep(interaction.cx, interaction.cy, interaction.r, interaction.lastAngle, ang);
      if (step.points.length) {
        interaction.preview.points.push(...step.points);
        interaction.lastAngle = step.lastAngle;
        interaction.sweep += step.swept;
        comp.px = interaction.cx + Math.cos(ang) * interaction.r;
        comp.py = interaction.cy + Math.sin(ang) * interaction.r;
        window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(comp) }, 35); // v4.29: colour stays local (item 14)
        window.BoardSync.send('stroke_update', interaction.preview, 35);
        updateReadouts();
        requestRender();
      }
      return;
    }

    if (interaction.type === 'protractor_ray') {
      const prot = board.instruments.protractor;
      const local = unrotatePoint(wx, wy, prot.x, prot.y, prot.rotation);
      let deg = -Math.atan2(local.y - prot.y, local.x - prot.x) * RAD_TO_DEG;
      deg = Math.max(0, Math.min(180, deg));
      // Snap gently to whole degrees when close
      if (Math.abs(deg - Math.round(deg)) < 0.35) deg = Math.round(deg);
      prot.rayAngle = deg;
      window.BoardSync.send('instrument_update', { key: 'protractor', state: prot }, 35);
      updateReadouts();
      requestRender();
      return;
    }

    if (interaction.type === 'protractor_rotate') {
      const prot = board.instruments.protractor;
      const deg = Math.atan2(wy - prot.y, wx - prot.x) * RAD_TO_DEG;
      prot.rotation = Math.abs(deg - Math.round(deg)) < 0.4 ? Math.round(deg) : deg;
      window.BoardSync.send('instrument_update', { key: 'protractor', state: prot }, 35);
      updateReadouts();
      requestRender();
      return;
    }

    if (interaction.type === 'protractor_resize') {
      const prot = board.instruments.protractor;
      const local = unrotatePoint(wx, wy, prot.x, prot.y, prot.rotation);
      const d = Math.hypot(local.x - prot.x, local.y - prot.y);
      prot.radius = Math.max(140, Math.min(340, Math.round(d)));
      window.BoardSync.send('instrument_update', { key: 'protractor', state: prot }, 35);
      updateReadouts();
      requestRender();
      return;
    }

    if (interaction.type === 'protractor_body') {
      const prot = board.instruments.protractor;
      prot.x = interaction.origX + (wx - interaction.startWx);
      prot.y = interaction.origY + (wy - interaction.startWy);
      window.BoardSync.send('instrument_update', { key: 'protractor', state: prot }, 35);
      requestRender();
      return;
    }

    if (interaction.type === 'ruler_rotate') {
      const ruler = board.instruments.ruler;
      const deg = Math.atan2(wy - ruler.y, wx - ruler.x) * RAD_TO_DEG;
      ruler.rotation = Math.abs(deg - Math.round(deg)) < 0.4 ? Math.round(deg) : deg;
      window.BoardSync.send('instrument_update', { key: 'ruler', state: ruler }, 35);
      requestRender();
      return;
    }

    if (interaction.type === 'ruler_resize') {
      const ruler = board.instruments.ruler;
      const s = (wx - interaction.origX) * interaction.axisX + (wy - interaction.origY) * interaction.axisY;
      let newLen = (interaction.origLenPx - s) / PX_PER_CM;
      newLen = Math.max(5, Math.min(30, Math.round(newLen * 10) / 10));
      const newLenPx = newLen * PX_PER_CM;
      ruler.x = interaction.rightX - interaction.axisX * newLenPx;
      ruler.y = interaction.rightY - interaction.axisY * newLenPx;
      ruler.lengthCm = newLen;
      window.BoardSync.send('instrument_update', { key: 'ruler', state: ruler }, 35);
      updateReadouts();
      requestRender();
      return;
    }

    if (interaction.type === 'ruler_body') {
      const ruler = board.instruments.ruler;
      ruler.x = interaction.origX + (wx - interaction.startWx);
      ruler.y = interaction.origY + (wy - interaction.startWy);
      window.BoardSync.send('instrument_update', { key: 'ruler', state: ruler }, 35);
      requestRender();
      return;
    }

    // Moving selected board object
    if (interaction.type === 'move_object') {
      const dx = wx - interaction.startWx;
      const dy = wy - interaction.startWy;
      const obj = interaction.obj;
      const orig = interaction.origObj;

      if (interaction.category === 'frame' || interaction.category === 'shape' || interaction.category === 'shape3d' || interaction.category === 'image' || interaction.category === 'text') {
        obj.x = orig.x + dx;
        obj.y = orig.y + dy;
        // v4.3: magnetic snapping, frames only; Alt held disables it for this drag.
        if (interaction.category === 'frame' && !altHeld) {
          const snapped = snapFramePosition(obj, obj.x, obj.y);
          obj.x = snapped.x; obj.y = snapped.y; frameSnapGuide = snapped.guides;
        } else if (interaction.category === 'frame') { frameSnapGuide = []; }
        // v4.7: image moves send geometry only — re-sending the whole
        // photo on every move would exceed the 256 KB broadcast cap.
        // The receiver keeps the photo it already has (see image_update).
        window.BoardSync.send(interaction.category + '_update', updatePayloadFor(interaction.category, obj), 40);
      } else if (interaction.category === 'line') {
        obj.x1 = orig.x1 + dx;
        obj.y1 = orig.y1 + dy;
        obj.x2 = orig.x2 + dx;
        obj.y2 = orig.y2 + dy;
        window.BoardSync.send('line_update', obj, 40);
      } else if (interaction.category === 'stroke') {
        if (obj.kind === 'circle') {
          obj.cx = orig.cx + dx;
          obj.cy = orig.cy + dy;
        } else if (obj.kind === 'measure') {
          obj.x1 = orig.x1 + dx;
          obj.y1 = orig.y1 + dy;
          obj.x2 = orig.x2 + dx;
          obj.y2 = orig.y2 + dy;
        } else if (obj.points && orig.points) {
          for (let i = 0; i < obj.points.length; i++) {
            obj.points[i].x = orig.points[i].x + dx;
            obj.points[i].y = orig.points[i].y + dy;
          }
        }
        window.BoardSync.send('stroke_update', obj, 40);
      }
      requestRender();
      return;
    }

    // Transforming (resizing / rotating) selected object
    if (interaction.type === 'transform_object') {
      const obj = interaction.obj;
      const orig = interaction.origObj;
      const h = interaction.handle;

      if (h === 'p1') {
        obj.x1 = wx;
        obj.y1 = wy;
        uiState.liveLineLengthCm = dist(obj.x1, obj.y1, obj.x2, obj.y2) / PX_PER_CM;
        window.BoardSync.send(interaction.category + '_update', obj, 40);
        updateReadouts();
        requestRender();
        return;
      }
      if (h === 'p2') {
        obj.x2 = wx;
        obj.y2 = wy;
        uiState.liveLineLengthCm = dist(obj.x1, obj.y1, obj.x2, obj.y2) / PX_PER_CM;
        window.BoardSync.send(interaction.category + '_update', obj, 40);
        updateReadouts();
        requestRender();
        return;
      }

      const b = interaction.origBounds;
      if (!b) return;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;

      if (h === 'rotate') {
        if (interaction.category === 'shape3d') {
          // v5.9: the rotate handle now turns the shape on BOTH axes
          // (Rahul: "rotate in x axis only... rotate in any direction").
          // Root cause: the old handle accumulated only the circular
          // angle around the centre into azimuth, so elevation never
          // changed; the two-axis spin existed only as Shift-drag, which
          // touch users cannot do. Now the handle drag maps pointer
          // movement like a trackball: sideways = azimuth (Y axis),
          // up/down = elevation (X axis), diagonal = both together.
          // Screen-pixel deltas accumulate, so one drag can turn a full
          // 360°+ on either axis; elevation wraps through the poles
          // (cos/sin projection), no clamp, no flip glitch.
          if (interaction.lastSx === undefined) {
            interaction.lastSx = sx;
            interaction.lastSy = sy;
          }
          const rdx = sx - interaction.lastSx;
          const rdy = sy - interaction.lastSy;
          interaction.lastSx = sx;
          interaction.lastSy = sy;
          obj.azimuth = (obj.azimuth || 0) + rdx * 0.01;
          obj.elevation = (obj.elevation || 0) + rdy * 0.01;
          window.BoardSync.send('shape3d_update', obj, 40);
          requestRender();
          return;
        }
        const ang = Math.atan2(wy - cy, wx - cx) * RAD_TO_DEG + 90;
        obj.rotation = ang;
        if (interaction.category === 'instrument') {
          window.BoardSync.send('instrument_update', {
            key: obj.id === 'inst_protractor' ? 'protractor' : 'ruler',
            state: obj
          }, 40);
        } else {
          // v4.7: image rotate sends geometry only (see updatePayloadFor)
          window.BoardSync.send(interaction.category + '_update', updatePayloadFor(interaction.category, obj), 40);
        }
        requestRender();
        return;
      }

      // v4.10: 3D shapes scale uniformly — dragging a corner changes `size`.
      if (interaction.category === 'shape3d') {
        const origSize = orig.size || 150;
        const origDist = Math.max(20, dist(interaction.startWx, interaction.startWy, cx, cy));
        const curDist = Math.max(20, dist(wx, wy, cx, cy));
        obj.size = Math.max(40, Math.min(600, origSize * curDist / origDist));
        window.BoardSync.send('shape3d_update', obj, 40);
        requestRender();
        return;
      }

      // Resize handles
      if (interaction.category === 'stroke' && obj.kind === 'circle') {
        const newR = Math.max(15, dist(obj.cx, obj.cy, wx, wy));
        obj.r = newR;
        obj.rCm = Number((newR / PX_PER_CM).toFixed(2));
        obj.label = 'r = ' + (newR / PX_PER_CM).toFixed(1) + ' cm';
        window.BoardSync.send('stroke_update', obj, 40);
        updateReadouts();
        requestRender();
        return;
      }

      const local = b.rotation ? unrotatePoint(wx, wy, cx, cy, b.rotation) : { x: wx, y: wy };
      let nx = orig.x;
      let ny = orig.y;
      let nw = orig.w;
      let nh = orig.h;

      if (h.includes('e')) nw = Math.max(30, local.x - orig.x);
      if (h.includes('s')) nh = Math.max(30, local.y - orig.y);
      if (h.includes('w')) {
        const right = orig.x + orig.w;
        nx = Math.min(right - 30, local.x);
        nw = right - nx;
      }
      if (h.includes('n')) {
        const bottom = orig.y + orig.h;
        ny = Math.min(bottom - 30, local.y);
        nh = bottom - ny;
      }

      // v6.0: square/circle keep equal sides while resizing
      if (obj.geo === 'square' || obj.geo === 'circle') {
        const side = Math.max(nw, nh);
        if (h.includes('w')) nx = orig.x + orig.w - side;
        if (h.includes('n')) ny = orig.y + orig.h - side;
        nw = side; nh = side;
      }
      obj.x = nx;
      obj.y = ny;
      obj.w = nw;
      obj.h = nh;
      if (obj.geoParams && orig.w) { // v6.1: exact skew/inset follow drag
        const fx = nw / orig.w;
        const base = orig.geoParams || obj.geoParams;
        obj.geoParams = Object.assign({}, base);
        if (isFinite(base.skewCm)) obj.geoParams.skewCm = base.skewCm * fx;
        if (isFinite(base.insetCm)) obj.geoParams.insetCm = base.insetCm * fx;
      }
      // v4.7: image resize sends geometry only (see updatePayloadFor)
      window.BoardSync.send(interaction.category + '_update', updatePayloadFor(interaction.category, obj), 40);
      requestRender();
      return;
    }

    // v3: crop rectangle drag
    if (interaction.type === 'crop_image' && cropMode) {
      cropMode.curWx = wx;
      cropMode.curWy = wy;
      requestRender();
      return;
    }

    // Erasing
    if (interaction.type === 'erase') {
      eraseAtWorldPoint(wx, wy);
      return;
    }

    // v4.24: partial (rubber) erase — erase along the pointer segment so
    // fast drags leave no gaps; the stroke splits live on this device.
    if (interaction.type === 'rubber') {
      rubberEraseSegment(interaction.lastX, interaction.lastY, wx, wy);
      interaction.lastX = wx;
      interaction.lastY = wy;
      return;
    }

    // Drawing freehand stroke or measure line
    if (interaction.type === 'draw_stroke') {
      const p = interaction.preview;
      const snapPt = maybeSnapToRulerEdge(wx, wy);
      if (p.kind === 'measure') {
        p.x2 = snapPt.x;
        p.y2 = snapPt.y;
        uiState.liveLineLengthCm = dist(p.x1, p.y1, p.x2, p.y2) / PX_PER_CM;
        updateReadouts();
      } else {
        const last = p.points[p.points.length - 1];
        if (dist(last.x, last.y, snapPt.x, snapPt.y) >= 1.5 / viewport.zoom) {
          p.points.push({ x: Math.round(snapPt.x * 10) / 10, y: Math.round(snapPt.y * 10) / 10 });
          window.BoardSync.send('stroke_update', p, 45);
        }
      }
      requestRender();
      return;
    }

    // Drawing shape
    if (interaction.type === 'draw_shape') {
      const p = interaction.preview;
      p.x = Math.min(interaction.startWx, wx);
      p.y = Math.min(interaction.startWy, wy);
      p.w = Math.max(12, Math.abs(wx - interaction.startWx));
      p.h = Math.max(12, Math.abs(wy - interaction.startWy));
      if (p.geo === 'square' || p.geo === 'circle') { p.w = p.h = Math.max(p.w, p.h); } // v6.0
      requestRender();
      return;
    }

    // Drawing straight line or arrow
    if (interaction.type === 'draw_line') {
      const p = interaction.preview;
      const snapPt = maybeSnapToRulerEdge(wx, wy);
      p.x2 = snapPt.x;
      p.y2 = snapPt.y;
      uiState.liveLineLengthCm = dist(p.x1, p.y1, p.x2, p.y2) / PX_PER_CM;
      updateReadouts();
      requestRender();
      return;
    }

    // Straight line drawn along the ruler's top edge (stays on the edge axis)
    if (interaction.type === 'ruler_line') {
      const p = interaction.preview;
      const s = (wx - interaction.edgeX) * interaction.edgeUx + (wy - interaction.edgeY) * interaction.edgeUy;
      p.x2 = interaction.edgeX + interaction.edgeUx * s;
      p.y2 = interaction.edgeY + interaction.edgeUy * s;
      uiState.liveLineLengthCm = Math.abs(s) / PX_PER_CM;
      updateReadouts();
      requestRender();
      return;
    }
  }

  function endPointerInteraction() {
    if (!interaction) return;
    const act = interaction;
    interaction = null;
    frameSnapGuide = []; // v4.3: guide lines live only during the drag

    if (act.type === 'text_edit') return; // commit happens when the textarea loses focus

    // v3: crop rectangle released — apply it (or keep crop mode if the drag was a tap)
    if (act.type === 'crop_image') {
      if (cropMode && Math.abs(cropMode.curWx - cropMode.startWx) > 10 && Math.abs(cropMode.curWy - cropMode.startWy) > 10) {
        applyCropImage();
      } else {
        showToast('Drag a rectangle over the image to crop it');
        requestRender();
      }
      updateReadouts();
      scheduleCloudSave();
      return;
    }

    // v4.4: marquee released — select everything whose bounds intersect the box.
    if (act.type === 'marquee') {
      marquee = null;
      const rx1 = Math.min(act.startWx, act.curWx), ry1 = Math.min(act.startWy, act.curWy);
      const rx2 = Math.max(act.startWx, act.curWx), ry2 = Math.max(act.startWy, act.curWy);
      if (Math.abs(act.curWx - act.startWx) < 10 && Math.abs(act.curWy - act.startWy) < 10) {
        selectedObject = null; multiActive = false; multiSelection = [];
      } else {
        const list = collectMarqueeSelection(rx1, ry1, rx2, ry2);
        if (list.length) {
          multiSelection = list; multiActive = true; selectedObject = list[0];
          showToast('Selected ' + list.length + ' items');
        } else {
          selectedObject = null; multiActive = false; multiSelection = [];
        }
      }
      updateReadouts();
      requestRender();
      return;
    }

    // v4.25: lasso released — close the loop (last point back to the first)
    // and select EVERYTHING under its boundary (v6.4 rule: writing,
    // 2D, text, instruments, 3D — group move/delete synced). A plain click
    // (loop smaller than 10 px both ways) clears the selection, as the
    // marquee does. The selection state is the marquee's multiActive /
    // multiSelection, so move/delete/duplicate work unchanged.
    if (act.type === 'lasso') {
      lasso = null;
      const pts = act.points || [];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
      }
      if (pts.length < 3 || (maxX - minX < 10 && maxY - minY < 10)) {
        selectedObject = null; multiActive = false; multiSelection = [];
      } else {
        const closed = pts.concat([pts[0]]);
        const list = collectLassoSelection(closed);
        if (list.length) {
          multiSelection = list; multiActive = true; selectedObject = list[0];
          showToast('Selected ' + list.length + ' items');
        } else {
          selectedObject = null; multiActive = false; multiSelection = [];
          showToast('Nothing inside the lasso loop');
        }
      }
      updateReadouts();
      requestRender();
      return;
    }

    // Broadcast final instrument or object state
    if (act.type === 'compass_draw' && act.preview) {
      if (act.preview.points.length >= 2) {
        pushHistory(); // v5.5: snapshot before arc+dot so one Undo removes both
        board.strokes.push(act.preview);
        window.BoardSync.send('stroke_add', act.preview);
        // v5.5: mark the compass centre with a small dot (Rahul's ask).
        // A normal single-point freehand stroke, so it syncs, saves,
        // erases and rubs like any other stroke; old clients render it
        // as a dot and ignore the centreDot flag. Skipped if an identical
        // centre dot is already there (repeated arcs from one centre).
        const dotExists = board.strokes.some((s) => s.centreDot && s.color === act.preview.color &&
          s.points && s.points.length === 1 &&
          Math.hypot(s.points[0].x - act.cx, s.points[0].y - act.cy) < 1);
        if (!dotExists) {
          const centreDot = {
            id: uid('stroke'), kind: 'freehand', centreDot: true,
            isHighlighter: false, color: act.preview.color, width: 7,
            points: [{ x: act.cx, y: act.cy }]
          };
          board.strokes.push(centreDot);
          window.BoardSync.send('stroke_add', centreDot);
        }
        const deg = Math.round((act.sweep || 0) * RAD_TO_DEG);
        showToast(deg >= 359 ? 'Drew a full circle by swing' : 'Drew an arc (' + deg + '°)');
      }
      window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(board.instruments.compass) }); // v4.29: colour stays local (item 14)
    } else if (act.type && act.type.startsWith('compass_')) {
      window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(board.instruments.compass) }); // v4.29: colour stays local (item 14)
    } else if (act.type && act.type.startsWith('protractor_')) {
      window.BoardSync.send('instrument_update', { key: 'protractor', state: board.instruments.protractor });
    } else if (act.type === 'ruler_line' && act.preview) {
      // v4.19 FIX: this branch MUST sit above the startsWith('ruler_') check
      // below — 'ruler_line' starts with 'ruler_', so the old order swallowed
      // it and the preview line was never saved (it vanished on release).
      if (dist(act.preview.x1, act.preview.y1, act.preview.x2, act.preview.y2) < 10) {
        act.preview.x2 = act.preview.x1 + act.edgeUx * 150;
        act.preview.y2 = act.preview.y1 + act.edgeUy * 150;
      }
      board.lines.push(act.preview);
      selectedObject = { category: 'line', id: act.preview.id };
      window.BoardSync.send('line_add', act.preview);
    } else if (act.type && act.type.startsWith('ruler_')) {
      window.BoardSync.send('instrument_update', { key: 'ruler', state: board.instruments.ruler });
    } else if (act.type === 'spotlight_drag') {
      window.BoardSync.send('spotlight_update', board.spotlight);
    } else if (act.type === 'laser_draw') {
      activeLaserTrail = null;
      scheduleLaserDecay();
      return;
    } else if (act.type === 'move_multi') {
      for (const it of act.items) sendObjectUpdate(it.category, it.obj); // v5.6: instruments sync as instrument_update
    } else if (act.type === 'rotate_shape3d') {
      window.BoardSync.send('shape3d_update', act.obj);
    } else if (act.type === 'move_object' || act.type === 'transform_object') {
      if (act.category === 'instrument') {
        const key = act.obj.id === 'inst_protractor' ? 'protractor' : 'ruler';
        window.BoardSync.send('instrument_update', { key, state: act.obj });
      } else {
        // v4.12 FIX: use updatePayloadFor on release too so moving/resizing a >256KB image never drops the final packet
        window.BoardSync.send(act.category + '_update', updatePayloadFor(act.category, act.obj));
      }
    } else if (act.type === 'draw_stroke' && act.preview) {
      if (act.preview.kind === 'measure') {
        if (dist(act.preview.x1, act.preview.y1, act.preview.x2, act.preview.y2) > 4) {
          board.strokes.push(act.preview);
          window.BoardSync.send('stroke_add', act.preview);
        }
      } else {
        board.strokes.push(act.preview);
        window.BoardSync.send('stroke_add', act.preview);
      }
    } else if (act.type === 'draw_shape' && act.preview) {
      if (act.preview.w < 16 && act.preview.h < 16) {
        act.preview.w = act.preview._defW || 140; // v6.0: tap = default size
        act.preview.h = act.preview._defH || 100;
        act.preview.x -= act.preview.w / 2;
        act.preview.y -= act.preview.h / 2;
      }
      delete act.preview._defW; delete act.preview._defH;
      board.shapes.push(act.preview);
      selectedObject = { category: 'shape', id: act.preview.id };
      window.BoardSync.send('shape_add', act.preview);
    } else if (act.type === 'draw_line' && act.preview) {
      if (dist(act.preview.x1, act.preview.y1, act.preview.x2, act.preview.y2) < 10) {
        act.preview.x2 = act.preview.x1 + 150;
      }
      board.lines.push(act.preview);
      selectedObject = { category: 'line', id: act.preview.id };
      window.BoardSync.send('line_add', act.preview);
    } else if (act.type === 'rubber' && act.startStrokeIds) {
      // v4.24: sync the net result of the rubber drag. Deletes first for
      // the originals that are gone, then stroke_add for the surviving
      // pieces — no id is ever both deleted and added, and intermediate
      // pieces (created and re-rubbed mid-drag) were never sent at all.
      const nowIds = new Set(board.strokes.map((s) => s.id));
      for (const id of act.startStrokeIds) {
        if (!nowIds.has(id)) window.BoardSync.send('object_delete', { category: 'stroke', id });
      }
      for (const st of board.strokes) {
        if (!act.startStrokeIds.has(st.id)) window.BoardSync.send('stroke_add', st);
      }
      // v4.30: lines get the same net-result diff — deletes for the
      // originals that are gone, line_add for the surviving pieces.
      // No id is ever both deleted and added, and intermediate pieces
      // (created and re-rubbed mid-drag) were never sent at all.
      if (act.startLineIds) {
        const nowLineIds = new Set(board.lines.map((l) => l.id));
        for (const id of act.startLineIds) {
          if (!nowLineIds.has(id)) window.BoardSync.send('object_delete', { category: 'line', id });
        }
        for (const ln of board.lines) {
          if (!act.startLineIds.has(ln.id)) window.BoardSync.send('line_add', ln);
        }
      }
    }
    // (v4.19: the old 'ruler_line' branch that lived here was dead code —
    // the startsWith('ruler_') branch above caught it first. It now sits
    // above that branch.)

    updateReadouts();
    requestRender();
    if (act.type && act.type !== 'pan') scheduleCloudSave();
  }

  // ---------------------------------------------------------
  // ZOOM & FIT TO SCREEN (PER-DEVICE VIEWPORT)
  // ---------------------------------------------------------
  function zoomAtScreenPoint(factor, sx, sy) {
    const prevZoom = viewport.zoom;
    const nextZoom = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, prevZoom * factor));
    if (nextZoom === prevZoom) return;

    // Keep world coordinate under (sx, sy) anchored
    const wx = (sx - viewport.panX) / prevZoom;
    const wy = (sy - viewport.panY) / prevZoom;
    viewport.zoom = nextZoom;
    viewport.panX = sx - wx * nextZoom;
    viewport.panY = sy - wy * nextZoom;

    updateReadouts();
    requestRender();
  }

  function resetZoom100() {
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const wx = (cx - viewport.panX) / viewport.zoom;
    const wy = (cy - viewport.panY) / viewport.zoom;
    viewport.zoom = 1.0;
    viewport.panX = cx - wx;
    viewport.panY = cy - wy;
    updateReadouts();
    requestRender();
  }

  function fitBoardToScreen() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const expand = (b) => {
      if (!b) return;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x + b.w > maxX) maxX = b.x + b.w;
      if (b.y + b.h > maxY) maxY = b.y + b.h;
    };

    board.frames.forEach((f) => expand(getObjectBounds('frame', f)));
    board.shapes.forEach((s) => expand(getObjectBounds('shape', s)));
    (board.shapes3d || []).forEach((s3) => expand(getObjectBounds('shape3d', s3)));
    (board.texts || []).forEach((tx) => expand(getObjectBounds('text', tx)));
    board.images.forEach((im) => expand(getObjectBounds('image', im)));
    board.lines.forEach((l) => expand(getObjectBounds('line', l)));
    board.strokes.forEach((st) => expand(getObjectBounds('stroke', st)));
    if (board.instruments.protractor.visible) expand(getObjectBounds('instrument', board.instruments.protractor));
    if (board.instruments.ruler.visible) expand(getObjectBounds('instrument', board.instruments.ruler));
    if (board.instruments.compass.visible) expand(getObjectBounds('instrument', board.instruments.compass));

    if (!isFinite(minX)) {
      viewport.zoom = 1.0;
      viewport.panX = 100;
      viewport.panY = 80;
    } else {
      const rect = canvas.getBoundingClientRect();
      const pad = 60;
      const bw = Math.max(200, maxX - minX);
      const bh = Math.max(200, maxY - minY);
      const scaleX = Math.max(100, rect.width - pad * 2) / bw;
      const scaleY = Math.max(100, rect.height - pad * 2) / bh;
      viewport.zoom = Math.max(viewport.minZoom, Math.min(1.5, Math.min(scaleX, scaleY)));
      viewport.panX = (rect.width - bw * viewport.zoom) / 2 - minX * viewport.zoom;
      viewport.panY = (rect.height - bh * viewport.zoom) / 2 - minY * viewport.zoom;
    }
    updateReadouts();
    requestRender();
  }

  // ---------------------------------------------------------
  // ATTACH CANVAS INPUT LISTENERS (MOUSE + TOUCH)
  // ---------------------------------------------------------
  function bindCanvasEvents() {
    // v3: drag-and-drop images onto the canvas (never let the browser navigate away)
    canvas.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      // v4.8: students are view-only — nothing may be dropped onto the board.
      if (!isTeacher()) { showToast('View-only — only the teacher can change the board'); return; }
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      // v4.8: a picture dragged from the chat lands on the board.
      const chatId = e.dataTransfer ? e.dataTransfer.getData('application/x-chat-image') : '';
      if (chatId) {
        const msg = chatMessages.find((m) => m.id === chatId);
        if (msg && msg.src) addImageObject({ src: msg.src, displayW: msg.w || 400, displayH: msg.h || 300 }, world);
        return;
      }
      addImagesFromFiles(e.dataTransfer ? e.dataTransfer.files : [], world);
    });
    // v3: paste an image from the clipboard (Ctrl/Cmd+V)
    window.addEventListener('paste', (e) => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea') return;
      // v4.8: students are view-only — pasting cannot add to the board.
      if (!isTeacher()) return;
      const items = e.clipboardData ? e.clipboardData.items : [];
      const files = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          const f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        addImagesFromFiles(files);
      } else {
        // v4.21: pasted TEXT lands on the board as a text box, like a
        // pasted image. The board has one font (Inter) and no font
        // picker, so a pasted font cannot carry over — the words land,
        // the font does not. Images still win when both are pasted.
        const pastedText = e.clipboardData ? (e.clipboardData.getData('text/plain') || '') : '';
        if (pastedText.trim()) {
          e.preventDefault();
          addTextFromPaste(pastedText);
        }
      }
    });

    // Mouse events — v4: right-button drag also pans (context menu suppressed on canvas only)
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); });
    canvas.addEventListener('mousedown', (e) => {
      const { sx, sy } = getCanvasCoords(e);
      if (e.button === 2) {
        // v4.11: right-drag pans the board, in drag direction, regardless of
        // active tool (except while editing text). v4.10 made it marquee in
        // Select; Rahul wants left-drag = select, right-drag = pan.
        // v4.3: a right press that barely moves is a right-CLICK (frame menu), not a pan.
        if (textEditor) commitTextEditor();
        interaction = { type: 'pan', rightButton: true, moved: false, startSx: sx, startSy: sy, origPanX: viewport.panX, origPanY: viewport.panY };
        return;
      }
      if (e.button !== 0 && e.button !== 1) return;
      // v4.10: stop the browser's default focus move — it blurred the text
      // editor the instant it opened, so the box vanished before typing.
      // Keyboard shortcuts live on window, so this is safe for the canvas.
      e.preventDefault();
      shiftHeld = !!e.shiftKey; // v5.8: Shift-drag spins a 3D shape
      altHeld = !!e.altKey;     // v5.8: Alt-click cycles stacked 3D shapes
      startPointerInteraction(sx, sy, e.button === 1);
    });

    window.addEventListener('mousemove', (e) => {
      if (!interaction) return;
      altHeld = !!e.altKey;
      const { sx, sy } = getCanvasCoords(e);
      movePointerInteraction(sx, sy);
    });

    window.addEventListener('mouseup', (e) => {
      // v4.3: right-click = right press that did not drag; open the frame menu at the cursor.
      // v4.11: the press is a pan that never moved (right-drag pans since v4.11).
      const wasRightClick = !!(interaction && interaction.rightButton && !interaction.moved);
      if (interaction) endPointerInteraction();
      if (wasRightClick && isTeacher()) openFrameMenu(e.clientX, e.clientY); // v4.8: students get no frame menu
    });

    // v5.3: plain wheel / two-finger scroll ALWAYS pans; only
    // Ctrl+wheel (trackpad pinch, which macOS sends as Ctrl+wheel)
    // zooms. The v4.9 burst classifier guessed mouse-vs-trackpad from
    // delta shape and misread plain two-finger scrolls as zoom bursts
    // (|deltaY| >= 40, integer steps >= 10, repeated similar ticks, or
    // a lone tick after 50 ms all zoomed) — Rahul's scroll-up-zooms-in
    // glitch. No guessing now: no Ctrl, no zoom.
    // v4.29: drag types whose left-button drag the wheel should SCROLL
    // for (wishlist item 18) — select, move, draw and erase drags. NOT
    // in this set: 'pan' itself (right-drag / space / middle-button),
    // instrument adjustments (compass_pencil/needle/hinge/rotate,
    // ruler_*, protractor_*), spotlight and crop. Ctrl+wheel (pinch)
    // always zooms, even mid-drag.
    const WHEEL_DRAG_PAN_TYPES = new Set(['marquee', 'move_multi', 'move_object', 'transform_object', 'draw_stroke', 'draw_line', 'draw_shape', 'ruler_line', 'compass_draw', 'rubber', 'erase', 'lasso']);
    function isWheelDragPan() {
      return !!interaction && !interaction.rightButton && WHEEL_DRAG_PAN_TYPES.has(interaction.type);
    }
    function handleBoardWheel(e) {
      e.preventDefault(); // block the page scroll first, on every tick
      if (e.ctrlKey) {
        // Pinch zoom toward the cursor; clamp the anchor inside the
        // canvas so a wheel over the header/toolbar zooms sensibly.
        const rect = getFastCanvasRect();
        const sx = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
        const sy = Math.max(0, Math.min(e.clientY - rect.top, rect.height));
        zoomAtScreenPoint(Math.exp(-e.deltaY * 0.01), sx, sy);
        return;
      }
      // Plain two-finger scroll / wheel: pan, never zoom.
      viewport.panX -= e.deltaX;
      viewport.panY -= e.deltaY;
      updateFrameHudIndicator();
      requestRender();
      // v4.29: while a left-button drag is in progress, scrolling moves
      // the view under the drag; re-run the drag at the last pointer
      // position so the dragged things stay glued to the cursor (a
      // wheel event fires no mousemove).
      if (isWheelDragPan() && lastPointerSx !== null && lastPointerSy !== null) {
        movePointerInteraction(lastPointerSx, lastPointerSy);
      }
    }
    document.addEventListener('wheel', (e) => {
      // The chat list, the big-picture view and the 3D net picker keep their
      // own scrolling/zoom. (v4.11: the net picker joins this list — before,
      // the board swallowed its wheel events, so its 11 nets could only be
      // scrolled by dragging the scrollbar.)
      if (e.target && e.target.closest && (e.target.closest('#chatList') || e.target.closest('#imageLightbox') || e.target.closest('#s3dNetPicker'))) return;
      // v4.13: hovering the left toolbar scrolls the toolbar itself (it has
      // its own vertical scroll) instead of zooming the board.
      if (e.target && e.target.closest && e.target.closest('#bottomDock, .argon-card:not(#contextSubBar)')) return; // v5.0 floating UI
      // v4.13: hovering the tool-options strip scrolls it sideways instead
      // of zooming the board.
      if (e.target && e.target.closest) {
        const sub = e.target.closest('#contextSubBar');
        if (sub) {
          sub.scrollTop += e.deltaY; // v5.3: vertical sub-options column
          e.preventDefault();
          return;
        }
      }
      handleBoardWheel(e);
    }, { passive: false });

    // v4.13: double-click a text box (any tool) to edit its words again.
    canvas.addEventListener('dblclick', (e) => {
      if (!isTeacher()) return;
      const rect = canvas.getBoundingClientRect();
      const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const hit = hitTestBoardObjects(w.x, w.y);
      if (hit && hit.category === 'text') {
        interaction = null;
        openTextEditor(hit.obj.x, hit.obj.y, hit.obj);
        interaction = { type: 'text_edit' };
      }
    });

    // Touch Events: 1 finger pans (in Select) or draws (in Pen/Shapes/Lines); 2 fingers pinch-zoom!
    canvas.addEventListener('touchstart', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        activeTouches.set(t.identifier, {
          sx: t.clientX - rect.left,
          sy: t.clientY - rect.top
        });
      }

      if (activeTouches.size === 2) {
        // Cancel single-finger action and switch to 2-finger pinch zoom.
        marquee = null;
        interaction = null;
        const pts = Array.from(activeTouches.values());
        pinchState = {
          dist: Math.max(10, dist(pts[0].sx, pts[0].sy, pts[1].sx, pts[1].sy)),
          midX: (pts[0].sx + pts[1].sx) / 2,
          midY: (pts[0].sy + pts[1].sy) / 2
        };
      } else if (activeTouches.size === 1) {
        const pt = Array.from(activeTouches.values())[0];
        startPointerInteraction(pt.sx, pt.sy, false);
      }
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (activeTouches.has(t.identifier)) {
          activeTouches.set(t.identifier, {
            sx: t.clientX - rect.left,
            sy: t.clientY - rect.top
          });
        }
      }

      if (activeTouches.size === 2 && pinchState) {
        const pts = Array.from(activeTouches.values());
        const newDist = Math.max(10, dist(pts[0].sx, pts[0].sy, pts[1].sx, pts[1].sy));
        const midX = (pts[0].sx + pts[1].sx) / 2;
        const midY = (pts[0].sy + pts[1].sy) / 2;

        // Pan by midpoint delta
        viewport.panX += midX - pinchState.midX;
        viewport.panY += midY - pinchState.midY;

        // Zoom by finger spread ratio
        const factor = newDist / pinchState.dist;
        zoomAtScreenPoint(factor, midX, midY);

        pinchState.dist = newDist;
        pinchState.midX = midX;
        pinchState.midY = midY;
      } else if (activeTouches.size === 1 && interaction) {
        const pt = Array.from(activeTouches.values())[0];
        movePointerInteraction(pt.sx, pt.sy);
      }
    }, { passive: false });

    const onTouchEnd = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        activeTouches.delete(e.changedTouches[i].identifier);
      }
      if (activeTouches.size < 2) {
        pinchState = null;
      }
      if (activeTouches.size === 0 && interaction) {
        endPointerInteraction();
      }
    };

    canvas.addEventListener('touchend', onTouchEnd, { passive: false });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: false });

    // Keyboard shortcuts (Delete / Backspace to delete selected, Space to pan)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Alt') altHeld = true; // v4.3: Alt disables frame snapping while held
      if (e.key === 'Shift') shiftHeld = true; // v5.8
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) return; // v6.7: never steal keys while typing

      // v4.12: Standard Undo / Redo / Duplicate keyboard shortcuts
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') {
          e.preventDefault();
          if (e.shiftKey) doRedo();
          else doUndo();
          return;
        }
        if (k === 'y') {
          e.preventDefault();
          doRedo();
          return;
        }
        if (k === 'd') {
          e.preventDefault();
          duplicateSelectedObjects();
          return;
        }
      }

      if (e.code === 'Space') {
        uiState.spacePanning = true;
        canvas.style.cursor = 'grab';
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelectedObject();
      } else if (e.key === '[') {
        jumpToAdjacentFrame(-1);
      } else if (e.key === ']') {
        jumpToAdjacentFrame(1);
      } else if (e.key === '?') {
        toggleShortcutsModal();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && isTeacher()) {
        const k = e.key.toLowerCase();
        // v6.7: XP-Pen Deco mini7 V2 buttons send keys 1-8 (see
        // applyNumberShortcut). Plain digits only — Ctrl/Cmd/Alt
        // combos above/below are untouched, and typing fields
        // returned early at the top of this handler.
        if (applyNumberShortcut(k)) e.preventDefault();
        else if (k === 'v') switchTab('select');
        else if (k === 'p') { switchTab('pen'); selectPenSubTool('pen'); }
        else if (k === 'l') { switchTab('pen'); selectPenSubTool('laser'); }
        else if (k === 'e') { switchTab('pen'); selectPenSubTool('eraser'); }
        else if (k === 's') switchTab('shapes');
        else if (k === 'f') switchTab('frames');
        else if (k === 'i') switchTab('instruments');
        else if (k === 't') switchTab('textbox');
      }
      if (e.key === 'Escape') {
        closeFrameMenu(); // v4.3
        closeShape3dNetPicker();
        const scModal = document.getElementById('shortcutsModal');
        if (scModal) scModal.classList.add('hidden');
        if (s3dFillColor) {
          s3dFillColor = null;
          refreshShape3dControls();
        } else if (cropMode) {
          // v3: Esc cancels crop mode first, without deselecting the image
          cropMode = null;
          showToast('Crop cancelled');
        } else {
          clearSelection(); // v6.6: Esc deselects the lasso group
        }
        updateReadouts();
        requestRender();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.key === 'Alt') altHeld = false; // v4.3
      if (e.key === 'Shift') shiftHeld = false; // v5.8
      if (e.code === 'Space') {
        uiState.spacePanning = false;
        updateCursorStyle();
      }
    });
  }

  function updateCursorStyle() {
    if (!isTeacher()) {
      // v4.8: students are view-only — every drag pans, so show the pan hand.
      canvas.style.cursor = 'grab';
    } else if (uiState.panModeToggle || uiState.spacePanning) {
      canvas.style.cursor = 'grab';
    } else if (uiState.activeTab === 'select') {
      canvas.style.cursor = 'default';
    } else if (uiState.activeTab === 'pen') {
      // v4.8: a dot, not a + — white on dark, black on light.
      // v4.25: the lasso is a selection tool, not a drawing dot — crosshair.
      canvas.style.cursor = uiState.penSubTool === 'lasso' ? 'crosshair' : penDotCursor();
    } else {
      canvas.style.cursor = 'crosshair';
    }
  }

  // v4.8: CSS has no dot cursor, so the pen dot is a tiny SVG data-URL
  // cursor. Colour follows the theme.
  // v4.10: the dot follows the thickness — diameter = active stroke width x 2
  // (default penWidth 2 -> 4px dot), capped at 32px. The highlighter
  // uses penWidth x 4.2, measure uses penWidth; v4.24: the eraser dot
  // follows eraserSize (default 4 -> the 8 px dot it always had) and the
  // rubber dot is its footprint (diameter = rubberSize x 2).
  let cachedPenCursorKey = '';
  let cachedPenCursorVal = 'crosshair';
  function penDotCursor() {
    if (uiState.penSubTool === 'laser') {
      const svgLaser = "<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'><circle cx='12' cy='12' r='7' fill='rgba(239,68,68,0.35)'/><circle cx='12' cy='12' r='3.5' fill='#ef4444'/></svg>";
      return 'url("data:image/svg+xml,' + encodeURIComponent(svgLaser) + '") 12 12, crosshair';
    }
    const color = currentTheme === 'dark' ? '#ffffff' : '#000000';
    let w = uiState.penWidth || 2;
    if (uiState.penSubTool === 'highlighter') w = w * 4.2;
    if (uiState.penSubTool === 'eraser') w = uiState.eraserSize || 4;
    if (uiState.penSubTool === 'rubber') w = uiState.rubberSize || 12;
    const d = Math.max(4, Math.min(32, Math.round(w * 2)));
    const key = color + '_' + d;
    if (key === cachedPenCursorKey) return cachedPenCursorVal;
    const size = d + 8;
    const c = size / 2;
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='" + size + "' height='" + size + "'><circle cx='" + c + "' cy='" + c + "' r='" + (d / 2) + "' fill='" + color + "'/></svg>";
    cachedPenCursorKey = key;
    cachedPenCursorVal = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '") ' + c + ' ' + c + ', crosshair';
    return cachedPenCursorVal;
  }

  // ---------------------------------------------------------
  // v6.0 2D GEOMETRY SHAPES — pure functions only (no DOM,
  // canvas or board-state references, so shapes-v600-test.js
  // can extract this block verbatim and run it in Node).
  // A geo shape lives in board.shapes as
  // {id, shapeType:<old stamp type>, geo:<kind>, x, y, w, h,
  //  rotation, fill, stroke, strokeWidth, anim:{mode,t,playing,speed}}
  // so existing shape_add/shape_update/object_delete sync and
  // move/resize/rotate/clone machinery work unchanged, and old
  // clients still draw the closest old stamp shape.
  // Board scale: 30 px = 1 cm (PX_PER_CM).
  // @geo2d-start
  const GEO2D = (function () {
    'use strict';
    var PX = 30; // px per cm
    var KINDS = ['rectangle', 'square', 'trapezium', 'parallelogram', 'rhombus', 'circle'];
    var LABELS = {
      rectangle: 'Rectangle', square: 'Square', trapezium: 'Trapezium',
      parallelogram: 'Parallelogram', rhombus: 'Rhombus', circle: 'Circle'
    };
    // Default sizes in cm — chosen so every measurement is a whole
    // number for class: rect 8x5, square 5, trapezium 3/9 h4 leg5,
    // parallelogram base8 h4 side5, rhombus diagonals 8/6 side5,
    // circle r3.
    var DEFAULT_CM = {
      rectangle: { w: 8, h: 5 }, square: { w: 5, h: 5 },
      trapezium: { w: 9, h: 4 }, parallelogram: { w: 11, h: 4 },
      rhombus: { w: 8, h: 6 }, circle: { w: 6, h: 6 }
    };
    // Closest pre-v6.0 stamp type, so old clients still draw something.
    var FALLBACK_TYPE = {
      rectangle: 'rect', square: 'rect', trapezium: 'trapezium',
      parallelogram: 'diamond', rhombus: 'diamond', circle: 'ellipse'
    };
    function clamp01(t) { return Math.max(0, Math.min(1, t || 0)); }
    function fmt(n) {
      var v = Math.round(n * 100) / 100;
      return String(v);
    }
    function isGeo(sh) { return !!(sh && KINDS.indexOf(sh.geo) >= 0); }
    // Parallelogram horizontal skew (px): fixed ratio of height so the
    // shape stays a parallelogram at any resize. Default: h=4cm, skew=3cm.
    // v6.1: manual dimensions may store exact skew/inset (cm) in
    // sh.geoParams; drag-resize scales them (see transform handler).
    // Without geoParams the v6.0 fixed ratios apply unchanged.
    function skewPx(sh) {
      if (sh.geoParams && isFinite(sh.geoParams.skewCm)) {
        return Math.max(0, Math.min(sh.w * 0.9, sh.geoParams.skewCm * PX));
      }
      return Math.min(sh.h * 0.75, sh.w * 0.45);
    }
    // Trapezium top inset each side (px). Default: bottom 9, top 3, inset 3.
    function insetPx(sh) {
      if (sh.geoParams && isFinite(sh.geoParams.insetCm)) {
        return Math.max(0, Math.min(sh.w * 0.49, sh.geoParams.insetCm * PX));
      }
      return sh.w / 3;
    }

    // Vertices in unrotated board coords, clockwise from top-left area.
    function vertices(sh) {
      var x = sh.x, y = sh.y, w = sh.w, h = sh.h;
      switch (sh.geo) {
        case 'rectangle': case 'square':
          return [{ x: x, y: y }, { x: x + w, y: y }, { x: x + w, y: y + h }, { x: x, y: y + h }];
        case 'parallelogram': {
          var s = skewPx(sh);
          return [{ x: x + s, y: y }, { x: x + w, y: y }, { x: x + w - s, y: y + h }, { x: x, y: y + h }];
        }
        case 'trapezium': {
          var i = insetPx(sh);
          return [{ x: x + i, y: y }, { x: x + w - i, y: y }, { x: x + w, y: y + h }, { x: x, y: y + h }];
        }
        case 'rhombus':
          return [{ x: x + w / 2, y: y }, { x: x + w, y: y + h / 2 },
                  { x: x + w / 2, y: y + h }, { x: x, y: y + h / 2 }];
        default: return null; // circle
      }
    }
    function sideLengthsPx(sh) {
      var v = vertices(sh);
      if (!v) return [];
      return v.map(function (p, i) {
        var q = v[(i + 1) % v.length];
        return Math.hypot(q.x - p.x, q.y - p.y);
      });
    }
    function radiusPx(sh) { return sh.w / 2; }
    function perimeterCm(sh) {
      if (sh.geo === 'circle') return 2 * Math.PI * radiusPx(sh) / PX;
      return sideLengthsPx(sh).reduce(function (a, b) { return a + b; }, 0) / PX;
    }
    function polygonAreaCm2(v) {
      var a = 0;
      for (var i = 0; i < v.length; i++) {
        var p = v[i], q = v[(i + 1) % v.length];
        a += p.x * q.y - q.x * p.y;
      }
      return Math.abs(a / 2) / (PX * PX);
    }
    function areaCm2(sh) {
      if (sh.geo === 'circle') { var r = radiusPx(sh) / PX; return Math.PI * r * r; }
      return polygonAreaCm2(vertices(sh));
    }
    function anglesDeg(sh) {
      var v = vertices(sh);
      if (!v) return [];
      return v.map(function (p, i) {
        var a = v[(i + v.length - 1) % v.length], b = v[(i + 1) % v.length];
        var v1 = { x: a.x - p.x, y: a.y - p.y }, v2 = { x: b.x - p.x, y: b.y - p.y };
        var cos = (v1.x * v2.x + v1.y * v2.y) /
          (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1);
        return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
      });
    }
    // Named dimensions in cm for labels/formulas.
    function dimsCm(sh) {
      var w = sh.w / PX, h = sh.h / PX;
      var sides = sideLengthsPx(sh).map(function (s) { return s / PX; });
      switch (sh.geo) {
        case 'rectangle': return { l: w, b: h };
        case 'square': return { a: w };
        case 'parallelogram': return { base: w - skewPx(sh) / PX, height: h, side: sides[1] };
        case 'trapezium': return { top: w - 2 * insetPx(sh) / PX, bottom: w, height: h, leg: sides[1] };
        case 'rhombus': return { d1: w, d2: h, side: sides[0] };
        case 'circle': return { r: w / 2, d: w };
        default: return {};
      }
    }
    function perimeterFormula(sh) {
      var d = dimsCm(sh), P = perimeterCm(sh);
      switch (sh.geo) {
        case 'rectangle': return { symbolic: '2(l + b)', numeric: '2(' + fmt(d.l) + ' + ' + fmt(d.b) + ')', total: P };
        case 'square': return { symbolic: '4a', numeric: '4 × ' + fmt(d.a), total: P };
        case 'parallelogram': return { symbolic: '2(base + side)', numeric: '2(' + fmt(d.base) + ' + ' + fmt(d.side) + ')', total: P };
        case 'rhombus': return { symbolic: '4a', numeric: '4 × ' + fmt(d.side), total: P };
        case 'trapezium': return { symbolic: 'a + b + c + d', numeric: fmt(d.top) + ' + ' + fmt(d.leg) + ' + ' + fmt(d.bottom) + ' + ' + fmt(d.leg), total: P };
        case 'circle': return { symbolic: '2πr', numeric: '2 × π × ' + fmt(d.r), total: P };
        default: return { symbolic: '', numeric: '', total: P };
      }
    }
    function areaFormula(sh) {
      var d = dimsCm(sh), A = areaCm2(sh);
      switch (sh.geo) {
        case 'rectangle': return { symbolic: 'l × b', numeric: fmt(d.l) + ' × ' + fmt(d.b), total: A };
        case 'square': return { symbolic: 'a × a', numeric: fmt(d.a) + ' × ' + fmt(d.a), total: A };
        case 'parallelogram': return { symbolic: 'base × height', numeric: fmt(d.base) + ' × ' + fmt(d.height), total: A };
        case 'trapezium': return { symbolic: '½(a + b) × h', numeric: '½(' + fmt(d.top) + ' + ' + fmt(d.bottom) + ') × ' + fmt(d.height), total: A };
        case 'rhombus': return { symbolic: '½ × d₁ × d₂', numeric: '½ × ' + fmt(d.d1) + ' × ' + fmt(d.d2), total: A };
        case 'circle': return { symbolic: 'πr²', numeric: 'π × ' + fmt(d.r) + '²', total: A };
        default: return { symbolic: '', numeric: '', total: A };
      }
    }
    // Point at arc-distance distPx along the boundary, clockwise from
    // vertex 0 (circle: from top). Returns {x, y, side} side = index of
    // the side being walked (-1 for circle).
    function pointAtPerimeter(sh, distPx) {
      var total = perimeterCm(sh) * PX;
      var d = Math.max(0, Math.min(total, distPx));
      if (sh.geo === 'circle') {
        var cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2, r = radiusPx(sh);
        var ang = -Math.PI / 2 + d / r;
        return { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang), side: -1 };
      }
      var v = vertices(sh), sides = sideLengthsPx(sh);
      for (var i = 0; i < v.length; i++) {
        if (d <= sides[i] || i === v.length - 1) {
          var p = v[i], q = v[(i + 1) % v.length];
          var f = sides[i] ? Math.min(1, d / sides[i]) : 0;
          return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, side: i };
        }
        d -= sides[i];
      }
      return { x: v[0].x, y: v[0].y, side: 0 };
    }
    // Unit-square grid for rectangle/square area filling. Cols/rows are
    // whole cm when dimensions are whole; after a free resize the cells
    // scale so they still tile exactly (count stays honest).
    function unitGrid(sh) {
      var cols = Math.max(1, Math.round(sh.w / PX));
      var rows = Math.max(1, Math.round(sh.h / PX));
      return { cols: cols, rows: rows, total: cols * rows, cellW: sh.w / cols, cellH: sh.h / rows };
    }
    // Parallelogram cut-and-slide: left triangle + how far it slides.
    function parallelogramCut(sh) {
      var v = vertices(sh), s = skewPx(sh);
      return {
        triangle: [v[3], v[0], { x: sh.x + s, y: sh.y + sh.h }],
        slideDx: sh.w - s
      };
    }
    // Trapezium duplicate rotated by angle (0..π) about the midpoint of
    // the right leg; at π the pair forms a parallelogram (a+b) × h.
    function trapeziumCopy(sh, angle) {
      var v = vertices(sh);
      var mx = (v[1].x + v[2].x) / 2, my = (v[1].y + v[2].y) / 2;
      var c = Math.cos(angle), s = Math.sin(angle);
      return v.map(function (p) {
        var dx = p.x - mx, dy = p.y - my;
        return { x: mx + dx * c - dy * s, y: my + dx * s + dy * c };
      });
    }
    // Rhombus: 4 diagonal triangles and their targets tiling a
    // d1 × (d2/2) rectangle with the same centre (area preserved).
    function rhombusTriangles(sh) {
      var v = vertices(sh);
      var c = { x: sh.x + sh.w / 2, y: sh.y + sh.h / 2 };
      return [
        [v[0], v[1], c], [v[1], v[2], c], [v[2], v[3], c], [v[3], v[0], c]
      ];
    }
    function rhombusRectTargets(sh) {
      var x0 = sh.x, y0 = sh.y + sh.h / 4; // rectangle d1 wide, d2/2 tall
      var hw = sh.w / 2, hh = sh.h / 2;
      // Two columns (each hw wide, hh tall), each split into 2 triangles
      // with legs hw (=d1/2) and hh (=d2/2) — congruent to the source.
      return [
        [{ x: x0, y: y0 }, { x: x0 + hw, y: y0 }, { x: x0, y: y0 + hh }],
        [{ x: x0 + hw, y: y0 }, { x: x0 + hw, y: y0 + hh }, { x: x0, y: y0 + hh }],
        [{ x: x0 + hw, y: y0 }, { x: x0 + sh.w, y: y0 }, { x: x0 + hw, y: y0 + hh }],
        [{ x: x0 + sh.w, y: y0 }, { x: x0 + sh.w, y: y0 + hh }, { x: x0 + hw, y: y0 + hh }]
      ];
    }
    // Circle sectors: source wedges (apex + arc points) and the classic
    // alternating up/down strip targets forming ≈ πr × r rectangle.
    function circleSectors(sh, n) {
      var cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2, r = radiusPx(sh);
      var wedges = [];
      for (var i = 0; i < n; i++) {
        var a0 = -Math.PI / 2 + (i / n) * Math.PI * 2;
        var a1 = -Math.PI / 2 + ((i + 1) / n) * Math.PI * 2;
        var pts = [{ x: cx, y: cy }];
        for (var k = 0; k <= 4; k++) {
          var a = a0 + (a1 - a0) * k / 4;
          pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
        }
        wedges.push(pts);
      }
      return wedges;
    }
    function sectorTargets(sh, n) {
      var cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2, r = radiusPx(sh);
      var stripW = Math.PI * r; // half circumference
      var step = stripW / (n / 2);
      var wedges = [];
      for (var i = 0; i < n; i++) {
        var pair = Math.floor(i / 2);
        var up = (i % 2 === 0);
        var apexX = cx - stripW / 2 + pair * step + step / 2;
        var apexY = up ? cy + r / 2 : cy - r / 2;
        var pts = [{ x: apexX, y: apexY }];
        for (var k = 0; k <= 4; k++) {
          var a = (up ? -Math.PI / 2 : Math.PI / 2) + (k / 4 - 0.5) * (Math.PI * 2 / n);
          pts.push({ x: apexX + r * Math.cos(a), y: apexY + r * Math.sin(a) });
        }
        wedges.push(pts);
      }
      return wedges;
    }
    // ---- v6.1 manual dimension entry (exact cm, drag still works) ----
    // Field list per shape: [key, label]. Editing one field applies that
    // field exactly and keeps the others where geometry allows.
    var DIM_FIELDS = {
      rectangle: [['l', 'Length'], ['b', 'Breadth']],
      square: [['a', 'Side']],
      trapezium: [['top', 'Top a'], ['bottom', 'Bottom b'], ['height', 'Height h'], ['leg', 'Leg']],
      parallelogram: [['base', 'Base'], ['height', 'Height h'], ['side', 'Side']],
      rhombus: [['d1', 'Diagonal d₁'], ['d2', 'Diagonal d₂'], ['side', 'Side']],
      circle: [['r', 'Radius r'], ['d', 'Diameter d']]
    };
    function dimFieldValues(sh) {
      var d = dimsCm(sh), out = {};
      (DIM_FIELDS[sh.geo] || []).forEach(function (f) { out[f[0]] = d[f[0]]; });
      return out;
    }
    // Returns {w, h, geoParams} in px/cm, or null if the value is
    // geometrically impossible (e.g. leg shorter than height).
    function applyDimCm(sh, field, valueCm) {
      var v = Number(valueCm);
      if (!isFinite(v) || v < 0.5 || v > 60) return null;
      var d = dimsCm(sh), wCm = sh.w / PX, hCm = sh.h / PX;
      var params = {};
      if (sh.geoParams) { for (var k in sh.geoParams) params[k] = sh.geoParams[k]; }
      switch (sh.geo) {
        case 'rectangle':
          if (field === 'l') wCm = v; else if (field === 'b') hCm = v; else return null;
          break;
        case 'square':
          if (field !== 'a') return null; wCm = hCm = v; break;
        case 'circle':
          if (field === 'r') wCm = hCm = 2 * v;
          else if (field === 'd') wCm = hCm = v; else return null;
          break;
        case 'rhombus':
          if (field === 'd1') wCm = v;
          else if (field === 'd2') hCm = v;
          else if (field === 'side') {
            var f = v / d.side; wCm *= f; hCm *= f;
          } else return null;
          break;
        case 'parallelogram': {
          var skew = skewPx(sh) / PX;
          if (field === 'base') wCm = v + skew;
          else if (field === 'height') hCm = v;
          else if (field === 'side') {
            if (v <= d.height) return null; // side must exceed height
            skew = Math.sqrt(v * v - d.height * d.height);
            wCm = d.base + skew;
          } else return null;
          params.skewCm = skew;
          break;
        }
        case 'trapezium': {
          var inset = insetPx(sh) / PX;
          if (field === 'top') {
            if (v >= d.bottom) return null; // top must be shorter than bottom
            inset = (d.bottom - v) / 2;
          } else if (field === 'bottom') {
            if (v <= d.top) return null;
            inset = (v - d.top) / 2; wCm = v;
          } else if (field === 'height') hCm = v;
          else if (field === 'leg') {
            if (v <= d.height) return null;
            inset = Math.sqrt(v * v - d.height * d.height);
            wCm = d.top + 2 * inset;
          } else return null;
          params.insetCm = inset;
          break;
        }
        default: return null;
      }
      if (wCm < 0.5 || hCm < 0.5 || wCm > 80 || hCm > 80) return null;
      return { w: wCm * PX, h: hCm * PX, geoParams: params };
    }
    // ---- v6.1 perimeter unroll: boundary pieces in walking order ----
    // Each piece: {lenCm, colorIndex, label}; circle is one 2πr piece.
    function unrollPieces(sh) {
      if (sh.geo === 'circle') {
        var r = dimsCm(sh).r;
        return [{ lenCm: 2 * Math.PI * r, colorIndex: 0, label: '2πr = ' + fmt(2 * Math.PI * r) }];
      }
      return sideLengthsPx(sh).map(function (px, i) {
        return { lenCm: px / PX, colorIndex: i, label: fmt(px / PX) };
      });
    }
    // How much of each piece is laid straight at progress t (0..1):
    // pieces peel one by one; returns [{piece, shownCm, startCm}].
    function unrollLayout(sh, t) {
      var pieces = unrollPieces(sh);
      var total = pieces.reduce(function (a, p) { return a + p.lenCm; }, 0);
      var budget = clamp01(t) * total, start = 0, out = [];
      pieces.forEach(function (p) {
        var shown = Math.max(0, Math.min(p.lenCm, budget));
        out.push({ piece: p, shownCm: shown, startCm: start });
        budget -= p.lenCm; start += p.lenCm;
      });
      return { pieces: out, totalCm: total };
    }
    // ---- v6.3 perimeter unroll at the BASE (Rahul): the bottom
    // side stays anchored in place and the rest of the wire frame
    // hinges open one side at a time (smootherstep easing, slight
    // overlap between hinges) until every side lies in one straight
    // line along the base line, extending from the base. Reroll is
    // the same layout with t running 1 -> 0. Circle: the arc peels
    // from the bottom point, straight part lying along the base
    // tangent, total length 2πr preserved.
    function smoother01(x) {
      x = clamp01(x);
      return x * x * x * (x * (x * 6 - 15) + 10);
    }
    function unrollHingeLayout(sh, t) {
      t = clamp01(t);
      if (sh.geo === 'circle') {
        var cx = sh.x + sh.w / 2, cy = sh.y + sh.h / 2, r = radiusPx(sh);
        var totalPx = 2 * Math.PI * r;
        var straight = t * totalPx;
        var bx = cx, by = cy + r; // bottom point = base anchor
        return { circle: true, totalCm: totalPx / PX, baseAnchored: true,
          arc: { cx: cx, cy: cy, r: r, start: Math.PI / 2,
            end: Math.PI / 2 + (1 - t) * Math.PI * 2 },
          segments: straight > 0 ? [{ x1: bx, y1: by,
            x2: bx + straight, y2: by, colorIndex: 0,
            label: '2πr = ' + fmt(totalPx / PX), lenCm: totalPx / PX,
            opened: t }] : [] };
      }
      var v = vertices(sh), n = v.length;
      var lens = sideLengthsPx(sh);
      // Base side = bottom-most side (largest midpoint y; ties go to
      // the more horizontal / longer side, e.g. rhombus diagonals).
      var baseIdx = 0, bestScore = -Infinity;
      for (var i = 0; i < n; i++) {
        var q0 = v[(i + 1) % n];
        var midY = (v[i].y + q0.y) / 2;
        var horiz = Math.abs(q0.x - v[i].x);
        var score = midY * 1000 + horiz;
        if (score > bestScore) { bestScore = score; baseIdx = i; }
      }
      // Traverse starting along the base from its left end to its
      // right end, then continue around the polygon the way that
      // goes up from the base (reverse order when the polygon's own
      // base direction is right-to-left, as for a rectangle).
      var a0 = v[baseIdx], b0 = v[(baseIdx + 1) % n];
      var order = []; // [{from, to, sideIndex}] in traversal order
      if (b0.x >= a0.x) {
        for (var k = 0; k < n; k++) {
          var si = (baseIdx + k) % n;
          order.push({ from: v[si], to: v[(si + 1) % n], sideIndex: si });
        }
      } else {
        for (var k2 = 0; k2 < n; k2++) {
          var sj = ((baseIdx - k2) % n + n) % n;
          order.push({ from: v[(sj + 1) % n], to: v[sj], sideIndex: sj });
        }
      }
      var origAng = order.map(function (o) {
        return Math.atan2(o.to.y - o.from.y, o.to.x - o.from.x);
      });
      var turns = [0];
      for (var j = 1; j < n; j++) {
        var d = origAng[j] - origAng[j - 1];
        while (d > Math.PI) d -= Math.PI * 2;
        while (d <= -Math.PI) d += Math.PI * 2;
        turns.push(d);
      }
      // Hinges open one by one with a small overlap for smoothness:
      // hinge j owns phase starting at (j-1)/(n-1) of t, width
      // 1.25/(n-1), smootherstep eased. Base side never moves.
      var openFrac = [1];
      for (var m = 1; m < n; m++) {
        var f = n > 1 ? clamp01((t * (n - 0.75) - (m - 1)) / 1.25) : 1;
        openFrac.push(smoother01(f));
      }
      var segs = [], ang = origAng[0], x = order[0].from.x, y = order[0].from.y;
      for (var m2 = 0; m2 < n; m2++) {
        if (m2 > 0) ang += turns[m2] * (1 - openFrac[m2]);
        var len = lens[order[m2].sideIndex];
        var nx = x + len * Math.cos(ang), ny = y + len * Math.sin(ang);
        segs.push({ x1: x, y1: y, x2: nx, y2: ny,
          colorIndex: order[m2].sideIndex,
          label: fmt(len / PX), lenCm: len / PX,
          opened: m2 === 0 ? 1 : openFrac[m2],
          isBase: m2 === 0 });
        x = nx; y = ny;
      }
      return { circle: false, segments: segs, baseAnchored: true,
        baseSideIndex: baseIdx,
        totalCm: lens.reduce(function (a2, b2) { return a2 + b2; }, 0) / PX };
    }
    // v6.3 2D fill colours offered in the shape toolbar, plus
    // 'transparent' = no colour. Saved boards keep whatever fill
    // they already carry (any CSS colour renders as before).
    var FILL_COLORS = ['transparent', '#dbeafe', '#bbf7d0', '#fde68a',
      '#fecaca', '#ddd6fe', '#fbcfe8', '#ffffff'];
    function normalizeFill(fill) {
      if (!fill || fill === 'transparent' || fill === 'none') return 'transparent';
      return fill;
    }
    return {
      PX: PX, KINDS: KINDS, LABELS: LABELS, DEFAULT_CM: DEFAULT_CM,
      DIM_FIELDS: DIM_FIELDS, dimFieldValues: dimFieldValues,
      applyDimCm: applyDimCm, unrollPieces: unrollPieces, unrollLayout: unrollLayout,
      unrollHingeLayout: unrollHingeLayout,
      FALLBACK_TYPE: FALLBACK_TYPE, clamp01: clamp01, fmt: fmt, isGeo: isGeo,
      vertices: vertices, sideLengthsPx: sideLengthsPx, radiusPx: radiusPx,
      perimeterCm: perimeterCm, areaCm2: areaCm2, polygonAreaCm2: polygonAreaCm2,
      anglesDeg: anglesDeg, dimsCm: dimsCm,
      perimeterFormula: perimeterFormula, areaFormula: areaFormula,
      pointAtPerimeter: pointAtPerimeter, unitGrid: unitGrid,
      parallelogramCut: parallelogramCut, trapeziumCopy: trapeziumCopy,
      rhombusTriangles: rhombusTriangles, rhombusRectTargets: rhombusRectTargets,
      circleSectors: circleSectors, sectorTargets: sectorTargets,
      FILL_COLORS: FILL_COLORS, normalizeFill: normalizeFill,
      smoother01: smoother01
    };
  })();
  // @geo2d-end

  // ---------------------------------------------------------
  // v6.1 VOLUME + manual 3D dimensions (pure functions only,
  // so volume-v610-test.js can extract and run this block).
  // @vol-start
  const VOL = (function () {
    'use strict';
    function fmt(n) { return String(Math.round(n * 100) / 100); }
    // Whole-number default dimensions (cm) for class.
    var DEFAULT_CM = {
      cube: { a: 5 },
      cuboid: { l: 6, b: 3, h: 4 },
      rectPrism: { l: 6, b: 3, h: 4 },
      squarePrism: { a: 4, h: 6 },
      triPrism: { a: 4, l: 7 },
      cylinder: { r: 3, h: 7 },
      cone: { r: 3, h: 4 },
      sphere: { r: 3 },
      hemisphere: { r: 3 }
    };
    var DIM_FIELDS = {
      cube: [['a', 'Side a']],
      cuboid: [['l', 'Length l'], ['b', 'Breadth b'], ['h', 'Height h']],
      rectPrism: [['l', 'Length l'], ['b', 'Breadth b'], ['h', 'Height h']],
      squarePrism: [['a', 'Side a'], ['h', 'Length h']],
      triPrism: [['a', 'Triangle side a'], ['l', 'Length l'], ['height', 'Triangle height']],
      cylinder: [['r', 'Radius r'], ['d', 'Diameter d'], ['h', 'Height h']],
      cone: [['r', 'Radius r'], ['d', 'Diameter d'], ['h', 'Height h'], ['slant', 'Slant height l']],
      sphere: [['r', 'Radius r'], ['d', 'Diameter d']],
      hemisphere: [['r', 'Radius r'], ['d', 'Diameter d']]
    };
    // Volume demo modes available per kind: [mode, label].
    // v6.3: Scaling ×8 and Same-volume demos removed (Rahul).
    var MODES = {
      cube: [['cubes', 'Unit cubes'], ['water', 'Water filling']],
      cuboid: [['cubes', 'Unit cubes'], ['water', 'Water filling']],
      rectPrism: [['cubes', 'Unit cubes'], ['water', 'Water filling']],
      squarePrism: [['cubes', 'Unit cubes'], ['water', 'Water filling']],
      triPrism: [['slices', 'Slice stacking']],
      cylinder: [['slices', 'Slice stacking'], ['water', 'Water filling']],
      cone: [['pour', 'Cone pours ×3']],
      sphere: [['sphereCyl', 'Sphere in cylinder']],
      hemisphere: [['hemiCyl', 'Hemisphere in cylinder']]
    };
    // v6.2: prediction checkpoints removed (Rahul: no guess work,
    // show everything straight through).
    var CHECKPOINTS = {};
    function dimsCm(obj) {
      var def = DEFAULT_CM[obj.kind] || { a: 5 };
      var out = {}, k;
      for (k in def) out[k] = def[k];
      if (obj.dimsCm) for (k in obj.dimsCm) {
        if (isFinite(obj.dimsCm[k]) && obj.dimsCm[k] > 0) out[k] = obj.dimsCm[k];
      }
      return out;
    }
    function fieldValues(obj) {
      var d = dimsCm(obj), out = {};
      (DIM_FIELDS[obj.kind] || []).forEach(function (f) {
        if (f[0] === 'd') out.d = 2 * d.r;
        else if (f[0] === 'slant') out.slant = Math.hypot(d.r, d.h);
        else if (f[0] === 'height') out.height = d.a * Math.sqrt(3) / 2;
        else out[f[0]] = d[f[0]];
      });
      return out;
    }
    // Apply one typed field exactly; returns new dimsCm or null.
    function applyDimCm(obj, field, valueCm) {
      var v = Number(valueCm);
      if (!isFinite(v) || v < 0.5 || v > 60) return null;
      var d = dimsCm(obj);
      if (field === 'd') { if (!('r' in d)) return null; d.r = v / 2; }
      else if (field === 'slant') {
        if (obj.kind !== 'cone' || v <= d.r) return null;
        d.h = Math.sqrt(v * v - d.r * d.r);
      } else if (field === 'height') {
        if (obj.kind !== 'triPrism') return null;
        d.a = 2 * v / Math.sqrt(3);
      } else if (field in d) d[field] = v;
      else return null;
      return d;
    }
    function volumeCm3(obj) {
      var d = dimsCm(obj);
      switch (obj.kind) {
        case 'cube': return d.a * d.a * d.a;
        case 'cuboid': case 'rectPrism': return d.l * d.b * d.h;
        case 'squarePrism': return d.a * d.a * d.h;
        case 'triPrism': return Math.sqrt(3) / 4 * d.a * d.a * d.l;
        case 'cylinder': return Math.PI * d.r * d.r * d.h;
        case 'cone': return Math.PI * d.r * d.r * d.h / 3;
        case 'sphere': return 4 / 3 * Math.PI * Math.pow(d.r, 3);
        case 'hemisphere': return 2 / 3 * Math.PI * Math.pow(d.r, 3);
        default: return 0;
      }
    }
    // Total surface area (cm²).
    function surfaceAreaCm2(obj) {
      var d = dimsCm(obj);
      switch (obj.kind) {
        case 'cube': return 6 * d.a * d.a;
        case 'cuboid': case 'rectPrism': return 2 * (d.l * d.b + d.b * d.h + d.h * d.l);
        case 'squarePrism': return 2 * d.a * d.a + 4 * d.a * d.h;
        case 'triPrism': return Math.sqrt(3) / 2 * d.a * d.a + 3 * d.a * d.l;
        case 'cylinder': return 2 * Math.PI * d.r * (d.r + d.h);
        case 'cone': return Math.PI * d.r * (d.r + Math.hypot(d.r, d.h));
        case 'sphere': return 4 * Math.PI * d.r * d.r;
        case 'hemisphere': return 3 * Math.PI * d.r * d.r;
        default: return 0;
      }
    }
    function volumeFormula(obj) {
      var d = dimsCm(obj), V = volumeCm3(obj);
      var sym = '', num = '';
      switch (obj.kind) {
        case 'cube': sym = 'a³'; num = fmt(d.a) + '³'; break;
        case 'cuboid': case 'rectPrism':
          sym = 'l × b × h'; num = fmt(d.l) + ' × ' + fmt(d.b) + ' × ' + fmt(d.h); break;
        case 'squarePrism': sym = 'a² × h'; num = fmt(d.a) + '² × ' + fmt(d.h); break;
        case 'triPrism':
          sym = '(√3/4 a²) × l';
          num = '(√3/4 × ' + fmt(d.a) + '²) × ' + fmt(d.l); break;
        case 'cylinder': sym = 'πr²h'; num = 'π × ' + fmt(d.r) + '² × ' + fmt(d.h); break;
        case 'cone': sym = '⅓πr²h'; num = '⅓ × π × ' + fmt(d.r) + '² × ' + fmt(d.h); break;
        case 'sphere': sym = '4/3πr³'; num = '4/3 × π × ' + fmt(d.r) + '³'; break;
        case 'hemisphere': sym = '⅔πr³'; num = '⅔ × π × ' + fmt(d.r) + '³'; break;
      }
      return { symbolic: sym, numeric: num, total: V };
    }
    // Unit-cube counts for cube/cuboid filling (whole cm exact;
    // other sizes round to nearest whole cubes for the picture,
    // formula still uses exact typed dimensions).
    function unitCubeCounts(obj) {
      var d = dimsCm(obj), l, b, h;
      if (obj.kind === 'cube') { l = b = h = d.a; }
      else if (obj.kind === 'squarePrism') { l = d.h; b = d.a; h = d.a; }
      else { l = d.l; b = d.b; h = d.h; }
      var cl = Math.max(1, Math.min(10, Math.round(l)));
      var cb = Math.max(1, Math.min(10, Math.round(b)));
      var ch = Math.max(1, Math.min(10, Math.round(h)));
      return { l: cl, b: cb, h: ch, perLayer: cl * cb, total: cl * cb * ch,
        exact: cl === l && cb === b && ch === h };
    }
    // Cone pour: cylinder fill fraction after k pours (same r, h).
    function pourFraction(pours) { return Math.max(0, Math.min(1, pours / 3)); }
    // Sphere vs matching cylinder (r, h = 2r): exact 2/3.
    function sphereCylinderRatio() { return 2 / 3; }
    // Hemisphere vs cylinder (r, h = r): exact 2/3.
    function hemisphereCylinderRatio() { return 2 / 3; }
    // ---- v6.3 realistic volume demos (adapted from the vetted
    // other-AI lab, fixes applied). Pure helpers, board t is 0..1;
    // the physical action completes by t=0.85, formula after that
    // (no long static tail). ----
    function ease01(x) {
      x = Math.max(0, Math.min(1, x || 0));
      return x * x * (3 - 2 * x);
    }
    function actionT(t) { // 0..1 action progress inside board t
      return Math.max(0, Math.min(1, (t || 0) / 0.85));
    }
    // Litres to 3 decimal places: 24 cm³ = 0.024 L (vet fix).
    function fmtL(cm3) { return (cm3 / 1000).toFixed(3) + ' L'; }
    // Layer being filled for `placed` blocks (vet off-by-one fix:
    // exactly one full layer placed still reads layer 1).
    function layerForPlaced(placed, perLayer, layers) {
      if (!placed || placed <= 0) return 1;
      return Math.max(1, Math.min(layers,
        Math.floor((placed - 1) / Math.max(1, perLayer)) + 1));
    }
    // Clamp a label pill centre inside its demo box (360px fix).
    function clampPillCentre(x, halfW, boxX, boxW) {
      var lo = boxX + halfW + 4, hi = boxX + boxW - halfW - 4;
      if (hi < lo) return boxX + boxW / 2;
      return Math.max(lo, Math.min(hi, x));
    }
    function boxDimsCm(obj) {
      var d = dimsCm(obj);
      if (obj.kind === 'cube') return { l: d.a, b: d.a, h: d.a };
      if (obj.kind === 'squarePrism') return { l: d.h, b: d.a, h: d.a };
      return { l: d.l, b: d.b, h: d.h };
    }
    // Wooden-block plan: 1 cm³ blocks with partial cut blocks on
    // fractional edges. Board dims run to 60 cm, so the block unit
    // grows (1, 2, 5, 10… cm) to keep the drawn block count
    // clamped (each axis ≤ 10, total ≤ 400) while placed volume
    // stays exact — each block is unit³ cm³, cuts are exact.
    function blockPlan(obj) {
      var d = boxDimsCm(obj);
      var units = [1, 2, 5, 10, 20];
      var unit = units[units.length - 1], nx, ny, nz;
      for (var i = 0; i < units.length; i++) {
        unit = units[i];
        nx = Math.ceil(d.l / unit); ny = Math.ceil(d.b / unit);
        nz = Math.ceil(d.h / unit);
        if (nx <= 10 && ny <= 10 && nz <= 10 && nx * ny * nz <= 400) break;
      }
      return { l: d.l, b: d.b, h: d.h, unit: unit, nx: nx, ny: ny, nz: nz,
        perLayer: nx * ny, total: nx * ny * nz,
        exact: unit === 1 };
    }
    // Exact cm³ of the first `placed` blocks in layer order.
    function blocksPlacedVolume(plan, placed) {
      var vol = 0, count = 0;
      for (var k = 0; k < plan.nz && count < placed; k++) {
        for (var j = 0; j < plan.ny && count < placed; j++) {
          for (var i = 0; i < plan.nx && count < placed; i++) {
            vol += Math.min(plan.unit, plan.l - i * plan.unit) *
                   Math.min(plan.unit, plan.b - j * plan.unit) *
                   Math.min(plan.unit, plan.h - k * plan.unit);
            count++;
          }
        }
      }
      return vol;
    }
    // Slice plan along a length: 1 cm slices, partial final slice,
    // unit grows so at most 12 slices are drawn.
    function slicePlan(lengthCm) {
      var units = [1, 2, 5, 10, 20];
      var unit = units[units.length - 1], count;
      for (var i = 0; i < units.length; i++) {
        unit = units[i];
        count = Math.ceil(lengthCm / unit);
        if (count <= 12) break;
      }
      return { unit: unit, count: count, lengthCm: lengthCm };
    }
    // Cone pour state at board t: 3 pours inside the action phase,
    // cylinder fill is exact thirds at each pour end, cone fill
    // height follows the cube-root law.
    function pourState(t) {
      var at = actionT(t);
      var poursFloat = at * 3;
      var idx = Math.min(2, Math.floor(poursFloat + 1e-9));
      var local = at >= 1 ? 1 : poursFloat - idx;
      var cylFill, coneFill, pouring = false, tilt = 0, move = 0;
      if (at >= 1) { cylFill = 1; coneFill = 0; }
      else if (local < 0.2) { // cone fills under tap
        coneFill = ease01(local / 0.2); cylFill = idx / 3;
      } else if (local < 0.4) { // lift + tilt over cylinder
        move = ease01((local - 0.2) / 0.2);
        tilt = move; coneFill = 1; cylFill = idx / 3;
      } else if (local < 0.85) { // pour
        var p = ease01((local - 0.4) / 0.45);
        coneFill = 1 - p; cylFill = idx / 3 + p / 3;
        move = 1; tilt = 1; pouring = p > 0.02 && p < 0.98;
      } else { // return
        move = 1 - ease01((local - 0.85) / 0.15);
        tilt = move; coneFill = 0; cylFill = (idx + 1) / 3;
      }
      return { pourIndex: idx, local: local, cylFill: cylFill,
        coneFill: coneFill, coneHeightFrac: Math.cbrt(Math.max(0, coneFill)),
        pouring: pouring, tilt: tilt, move: move };
    }
    // Sphere/hemisphere displaced fill: exactly 2/3 at action end.
    function sphereFill(t) { return (2 / 3) * ease01(actionT(t) / 0.8); }
    // v6.5 unit cubes ONE BY ONE (Rahul's Count-the-cubes video):
    // cubes appear sequentially row -> layer -> layers, each layer
    // its own colour. This is NOT the water fill (that stays a
    // separate mode). Sequence state at board t: `placed` whole
    // cubes already landed, `current` index of the cube now
    // dropping in (or -1), `currentT` its 0..1 drop progress.
    // Placed count only ever changes by one cube at a time.
    var LAYER_COLORS = ['#d95f33', '#2e8b6e', '#2456a6', '#7c3aed',
      '#db2777', '#0e7490', '#b45309', '#4d7c0f'];
    function layerColor(k) {
      return LAYER_COLORS[((k % LAYER_COLORS.length) + LAYER_COLORS.length) %
        LAYER_COLORS.length];
    }
    function unitCubeSequence(plan, t) {
      var at = actionT(t);
      var total = Math.max(1, plan.total);
      var floatPlaced = at * total;
      var placed = Math.min(total, Math.floor(floatPlaced + 1e-9));
      var current = placed < total ? placed : -1;
      var currentT = current >= 0 ? Math.max(0, Math.min(1, floatPlaced - placed)) : 1;
      // At the very start show the first cube dropping in.
      if (at <= 0) { placed = 0; current = 0; currentT = 0; }
      if (at >= 1) { placed = total; current = -1; currentT = 1; }
      var shown = placed + (current >= 0 && currentT > 0 ? 1 : 0);
      return { placed: placed, current: current, currentT: currentT,
        shown: shown, total: total,
        layer: layerForPlaced(Math.max(shown, 1), plan.perLayer, plan.nz) };
    }
    // Position (i along length, j depth, k layer) of cube `index`
    // in row -> layer order, with its exact cm size (partial cuts
    // on fractional edges stay honest).
    function unitCubeAt(plan, index) {
      var k = Math.floor(index / plan.perLayer);
      var rem = index % plan.perLayer;
      var j = Math.floor(rem / plan.nx);
      var i = rem % plan.nx;
      return { i: i, j: j, k: k,
        dx: Math.min(plan.unit, plan.l - i * plan.unit),
        dy: Math.min(plan.unit, plan.b - j * plan.unit),
        dz: Math.min(plan.unit, plan.h - k * plan.unit) };
    }
    // v6.5 cone-net proportion fix: typed cm dims must be
    // NORMALISED to the engine's old extent before drawing. The
    // engine perspective (fov 8.5 geometry units) was tuned for
    // ~1-unit solids; feeding raw cm (cone net ~12 units tall)
    // blew up whichever part rotated nearest the camera — the
    // base circle looked far too big beside the sector (Rahul's
    // photo, r=3 slant=5). Proportions are unchanged (uniform
    // scale); only the perspective distortion goes away.
    function normalizedEngineDims(obj) {
      var ed = engineDims(obj);
      if (!ed || !(ed.extent > 0)) return null;
      var f = (OLD_EXTENT[obj.kind] || 1) / ed.extent;
      var dims = {};
      for (var k in ed.dims) dims[k] = ed.dims[k] * f;
      return { dims: dims, extent: ed.extent, factor: f };
    }
    // Exact cone-net geometry for typed r/h: sector radius =
    // slant, sector angle = 360r/slant, arc length = 2*pi*r =
    // base circumference, base radius = r.
    function coneNetGeometry(r, h) {
      var slant = Math.hypot(r, h);
      return { r: r, h: h, slant: slant,
        sectorRadius: slant, sectorAngleDeg: 360 * r / slant,
        arcLength: 2 * Math.PI * r, baseRadius: r,
        baseDiameter: 2 * r, baseCircumference: 2 * Math.PI * r };
    }
    // v6.4 clean fill (Rahul's video reference): one big outline,
    // smooth blue fill rising layer by layer, minimal text.
    // Fill fraction of the solid's volume at board t (eased,
    // action completes by t=0.85 so formula can reveal last).
    function cleanFill(t) { return ease01(actionT(t)); }
    function filledVolumeCm3(obj, t) { return volumeCm3(obj) * cleanFill(t); }
    // Spherical-cap height fraction (of diameter) whose cap holds
    // `frac` of the sphere volume. Cap h=2r*u: Vcap/V = 3u^2-2u^3.
    function sphereCapHeightFrac(frac) {
      var f = Math.max(0, Math.min(1, frac || 0)), lo = 0, hi = 1;
      for (var i = 0; i < 40; i++) {
        var u = (lo + hi) / 2;
        if (3 * u * u - 2 * u * u * u < f) lo = u; else hi = u;
      }
      return (lo + hi) / 2;
    }
    // Hemisphere fill height fraction (of r): cap of sphere r with
    // height r*u holds fraction (3u^2-u^3)/2 of hemisphere volume.
    function hemiCapHeightFrac(frac) {
      var f = Math.max(0, Math.min(1, frac || 0)), lo = 0, hi = 1;
      for (var i = 0; i < 40; i++) {
        var u = (lo + hi) / 2;
        if ((3 * u * u - u * u * u) / 2 < f) lo = u; else hi = u;
      }
      return (lo + hi) / 2;
    }
    // Water filling: same volume, wider base -> lower level.
    // Returns level fractions of vessel height for original/wider.
    function waterLevels(wideFactor) {
      var f = wideFactor || 1.6;
      return { original: 0.8, wider: 0.8 / f, wideFactor: f };
    }
    // Engine proportions (geometry units) from exact cm dims, plus
    // the cm extent so the caller can auto-fit the drawing scale.
    function engineDims(obj) {
      var d = dimsCm(obj);
      switch (obj.kind) {
        case 'cube': return { dims: { l: d.a, b: d.a, h: d.a }, extent: d.a };
        case 'cuboid': case 'rectPrism':
          return { dims: { l: d.l, b: d.b, h: d.h }, extent: Math.max(d.l, d.b, d.h) };
        case 'squarePrism':
          return { dims: { l: d.h, b: d.a, h: d.a }, extent: Math.max(d.h, d.a) };
        case 'triPrism':
          return { dims: { l: d.l, a: d.a }, extent: Math.max(d.l, d.a) };
        case 'cylinder': case 'cone':
          return { dims: { r: d.r, h: d.h }, extent: Math.max(2 * d.r, d.h) };
        case 'sphere': case 'hemisphere':
          return { dims: { r: d.r }, extent: 2 * d.r };
        default: return null;
      }
    }
    // Old (pre-v6.1) engine extent per kind, for auto-fit scaling.
    var OLD_EXTENT = {
      cube: 1, cuboid: 1.5, rectPrism: 1.6, squarePrism: 1.5,
      triPrism: 1.4, cylinder: 1.2, cone: 1.2, sphere: 1, hemisphere: 1
    };
    return {
      fmt: fmt, DEFAULT_CM: DEFAULT_CM, DIM_FIELDS: DIM_FIELDS, MODES: MODES,
      CHECKPOINTS: CHECKPOINTS, dimsCm: dimsCm, fieldValues: fieldValues,
      applyDimCm: applyDimCm, volumeCm3: volumeCm3,
      surfaceAreaCm2: surfaceAreaCm2, volumeFormula: volumeFormula,
      unitCubeCounts: unitCubeCounts, pourFraction: pourFraction,
      sphereCylinderRatio: sphereCylinderRatio,
      hemisphereCylinderRatio: hemisphereCylinderRatio,
      ease01: ease01, actionT: actionT, fmtL: fmtL,
      layerForPlaced: layerForPlaced, clampPillCentre: clampPillCentre,
      boxDimsCm: boxDimsCm, blockPlan: blockPlan,
      blocksPlacedVolume: blocksPlacedVolume, slicePlan: slicePlan,
      pourState: pourState, sphereFill: sphereFill, waterLevels: waterLevels,
      cleanFill: cleanFill, filledVolumeCm3: filledVolumeCm3,
      LAYER_COLORS: LAYER_COLORS, layerColor: layerColor,
      unitCubeSequence: unitCubeSequence, unitCubeAt: unitCubeAt,
      normalizedEngineDims: normalizedEngineDims,
      coneNetGeometry: coneNetGeometry,
      sphereCapHeightFrac: sphereCapHeightFrac,
      hemiCapHeightFrac: hemiCapHeightFrac,
      engineDims: engineDims, OLD_EXTENT: OLD_EXTENT
    };
  })();
  // @vol-end


  // ---------------------------------------------------------
  // v4.10 3D SHAPES — geometry (pure functions only: no DOM,
  // canvas or board-state references, so shape3d-test.js can
  // extract this block verbatim and run it in Node).
  // @s3d-geometry-start
  const S3D = (function () {
    'use strict';
    var COS30 = 0.8660254037844386;
    var SIN30 = 0.5;
    var TAU = Math.PI * 2;

    var OPPOSITE = { F: 'B', B: 'F', L: 'R', R: 'L', T: 'Bo', Bo: 'T' };
    function facesAdjacent(a, b) { return a !== b && OPPOSITE[a] !== b; }
    function lerp(a, b, t) { return a + (b - a) * t; }
    function smooth(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }
    function mod(n, m) { return ((n % m) + m) % m; }
    function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
    function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
    function norm3(a) { var l = Math.sqrt(dot3(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
    function dist3(a, b) { var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2]; return Math.sqrt(dx * dx + dy * dy + dz * dz); }
    function samePt(a, b) { return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(a[2] - b[2]) < 1e-6; }

    // Isometric projection of a shape-local 3D point (y up, origin centre).
    // az = rotation around the vertical (Y) axis; el = tilt around the
    // X axis (v4.11). el = 0 gives exactly the old projection.
    function project(x, y, z, az, el) {
      var e = el || 0;
      var ce = Math.cos(e), se = Math.sin(e);
      var y1 = y * ce - z * se;
      var z1 = y * se + z * ce;
      var c = Math.cos(az), s = Math.sin(az);
      var xr = x * c + z1 * s;
      var zr = -x * s + z1 * c;
      return { x: (xr - zr) * COS30, y: (xr + zr) * SIN30 - y1 };
    }
    // A face is visible when its outward normal points toward the viewer
    // (view direction (1, 1, 1) in this projection). Same combined
    // rotation as project(): tilt around X first, then spin around Y.
    function normalVisible(nx, ny, nz, az, el) {
      var e = el || 0;
      var ce = Math.cos(e), se = Math.sin(e);
      var ny1 = ny * ce - nz * se;
      var nz1 = ny * se + nz * ce;
      var c = Math.cos(az), s = Math.sin(az);
      var rx = nx * c + nz1 * s;
      var rz = -nx * s + nz1 * c;
      return (rx + ny1 + rz) > 0.001;
    }
    function pointInPoly(px, py, poly) {
      var inside = false;
      for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        var xi = poly[i][0], yi = poly[i][1];
        var xj = poly[j][0], yj = poly[j][1];
        if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
      }
      return inside;
    }

    // Rotate vector v around unit axis k by angle a (Rodrigues' formula).
    function rotVec(v, k, a) {
      var c = Math.cos(a), s = Math.sin(a);
      var dot = v[0] * k[0] + v[1] * k[1] + v[2] * k[2];
      var cr = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
      return [
        v[0] * c + cr[0] * s + k[0] * dot * (1 - c),
        v[1] * c + cr[1] * s + k[1] * dot * (1 - c),
        v[2] * c + cr[2] * s + k[2] * dot * (1 - c)
      ];
    }
    // Rotate point p around the line through a and b by angle a.
    function rotPointAroundLine(p, a, b, angle) {
      var axis = norm3([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      var d = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      var r = rotVec(d, axis, angle);
      return [a[0] + r[0], a[1] + r[1], a[2] + r[2]];
    }

    // Order 4 corners cyclically, clockwise as seen on screen (y down)
    // from outside the solid. (u = screen right, v = screen down, u x v = -normal.)
    function orderFaceVerts(corners, normal) {
      var cx = 0, cy = 0, cz = 0, i;
      for (i = 0; i < corners.length; i++) { cx += corners[i][0]; cy += corners[i][1]; cz += corners[i][2]; }
      cx /= corners.length; cy /= corners.length; cz /= corners.length;
      var up = Math.abs(normal[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      var u = norm3(cross(normal, up));
      var v = norm3(cross(u, normal));
      var pts = corners.map(function (p) {
        var d = [p[0] - cx, p[1] - cy, p[2] - cz];
        return { p: p, a: Math.atan2(dot3(d, v), dot3(d, u)) };
      });
      pts.sort(function (a, b) { return a.a - b.a; });
      return pts.map(function (q) { return q.p; });
    }

    // ---- Box faces (cube / cuboid / rectangular & square prisms) ----
    // Each face: { name, normal, verts (4 corners, cyclic), fw, fh }
    // fw = length of edge v0->v1, fh = length of edge v1->v2.
    function boxFaces(hl, hh, hw) {
      var defs = [
        { name: 'F', normal: [0, 0, 1], corners: [[-hl, -hh, hw], [hl, -hh, hw], [hl, hh, hw], [-hl, hh, hw]] },
        { name: 'B', normal: [0, 0, -1], corners: [[hl, -hh, -hw], [-hl, -hh, -hw], [-hl, hh, -hw], [hl, hh, -hw]] },
        { name: 'R', normal: [1, 0, 0], corners: [[hl, -hh, hw], [hl, -hh, -hw], [hl, hh, -hw], [hl, hh, hw]] },
        { name: 'L', normal: [-1, 0, 0], corners: [[-hl, -hh, -hw], [-hl, -hh, hw], [-hl, hh, hw], [-hl, hh, -hw]] },
        { name: 'T', normal: [0, 1, 0], corners: [[-hl, hh, hw], [hl, hh, hw], [hl, hh, -hw], [-hl, hh, -hw]] },
        { name: 'Bo', normal: [0, -1, 0], corners: [[-hl, -hh, -hw], [hl, -hh, -hw], [hl, -hh, hw], [-hl, -hh, hw]] }
      ];
      return defs.map(function (d) {
        var verts = orderFaceVerts(d.corners, d.normal);
        return {
          name: d.name, normal: d.normal, verts: verts,
          fw: dist3(verts[0], verts[1]), fh: dist3(verts[1], verts[2])
        };
      });
    }

    // ---- The 11 distinct cube nets (grids of face names) ----
    // Types: 1-4-1 (6), 2-3-1 (3), 2-2-2 (1), 3-3 (1).
    var NETS = [
      { type: '1-4-1', grid: [['', 'T', '', ''], ['L', 'F', 'R', 'B'], ['', 'Bo', '', '']] },
      { type: '1-4-1', grid: [['T', '', '', ''], ['L', 'F', 'R', 'B'], ['Bo', '', '', '']] },
      { type: '1-4-1', grid: [['T', '', '', ''], ['L', 'F', 'R', 'B'], ['', 'Bo', '', '']] },
      { type: '1-4-1', grid: [['T', '', '', ''], ['L', 'F', 'R', 'B'], ['', '', 'Bo', '']] },
      { type: '1-4-1', grid: [['T', '', '', ''], ['L', 'F', 'R', 'B'], ['', '', '', 'Bo']] },
      { type: '1-4-1', grid: [['', 'T', '', ''], ['L', 'F', 'R', 'B'], ['', '', 'Bo', '']] },
      { type: '2-3-1', grid: [['', 'L', ''], ['', 'T', ''], ['F', 'R', 'B'], ['Bo', '', '']] },
      { type: '2-3-1', grid: [['L', '', ''], ['T', '', ''], ['F', 'R', 'B'], ['', 'Bo', '']] },
      { type: '2-3-1', grid: [['L', '', ''], ['T', '', ''], ['F', 'R', 'B'], ['', '', 'Bo']] },
      { type: '2-2-2', grid: [['F', 'R', '', ''], ['', 'T', 'B', ''], ['', '', 'L', 'Bo']] },
      { type: '3-3', grid: [['F', 'R', 'B', ''], ['', 'T', 'L', 'Bo']] }
    ];

    // Shared edge between two faces: { a, b } = edge index in each face's
    // vertex list (edge k runs from vertex k to vertex k+1), or null.
    function sharedEdge(fa, fb) {
      for (var i = 0; i < 4; i++) {
        var a0 = fa.verts[i], a1 = fa.verts[(i + 1) % 4];
        for (var j = 0; j < 4; j++) {
          var b0 = fb.verts[j], b1 = fb.verts[(j + 1) % 4];
          if ((samePt(a0, b0) && samePt(a1, b1)) || (samePt(a0, b1) && samePt(a1, b0))) {
            return { a: i, b: j };
          }
        }
      }
      return null;
    }

    // Lay out one net in the plane, centred on (0,0). Returns
    // { type, cells: [{ face, x, y, w, h, rot, corners }], tree, order }
    // where corners are the 4 net-plane corners in the face's vertex order,
    // tree maps each face (except the anchor) to its parent and the shared
    // edge (as vertex indices in the child's and the parent's lists), and
    // order is the BFS order (anchor first) for the hinge fold.
    function netCells(faces, netIndex) {
      var net = NETS[mod(netIndex, NETS.length)];
      var byName = {};
      faces.forEach(function (f) { byName[f.name] = f; });
      var pos = {}; // face name -> {gx, gy}
      net.grid.forEach(function (row, gy) {
        row.forEach(function (name, gx) { if (name) pos[name] = { gx: gx, gy: gy }; });
      });
      // Grid side -> first corner index of that side (corners [TL,TR,BR,BL]).
      var SIDE_FIRST = { top: 0, right: 1, bottom: 2, left: 3 };
      var DIRS = [
        { dx: 0, dy: -1, side: 'top', from: 'bottom' },
        { dx: 1, dy: 0, side: 'right', from: 'left' },
        { dx: 0, dy: 1, side: 'bottom', from: 'top' },
        { dx: -1, dy: 0, side: 'left', from: 'right' }
      ];
      function rotFor(face, edgeIndex, side) {
        return mod(SIDE_FIRST[side] - edgeIndex, 4);
      }
      function cellWH(face, rot) {
        return (rot % 2 === 1) ? { w: face.fh, h: face.fw } : { w: face.fw, h: face.fh };
      }
      function cellCorners(x, y, w, h, rot) {
        var rc = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; // TL,TR,BR,BL
        var out = [];
        for (var i = 0; i < 4; i++) out.push(rc[(i + rot) % 4]);
        return out;
      }
      // BFS from the anchor (front face). The anchor's rot is set from its
      // first grid neighbour (up, right, down, left order).
      var placed = {}; // face name -> { face, x, y, w, h, rot, corners }
      var anchor = byName.F;
      var anchorPos = pos.F;
      var anchorRot = 0;
      for (var di = 0; di < DIRS.length; di++) {
        var d0 = DIRS[di];
        var nbName = null;
        Object.keys(pos).forEach(function (nm) {
          if (pos[nm].gx === anchorPos.gx + d0.dx && pos[nm].gy === anchorPos.gy + d0.dy) nbName = nm;
        });
        if (!nbName) continue;
        var se0 = sharedEdge(anchor, byName[nbName]);
        if (se0) { anchorRot = rotFor(anchor, se0.a, d0.side); break; }
      }
      var awh = cellWH(anchor, anchorRot);
      placed.F = {
        face: 'F', x: -awh.w / 2, y: -awh.h / 2, w: awh.w, h: awh.h, rot: anchorRot,
        corners: cellCorners(-awh.w / 2, -awh.h / 2, awh.w, awh.h, anchorRot)
      };
      // Hinge tree for the fold: each face (except the anchor) records its
      // parent and the shared edge as vertex indices in both lists.
      // sharedEdge(a, b) returns {a: edge index in a, b: edge index in b}.
      var tree = { F: { parent: null, childEdge: null, parentEdge: null } };
      var order = ['F'];
      var queue = ['F'];
      while (queue.length) {
        var curName = queue.shift();
        var cur = placed[curName];
        var curFace = byName[curName];
        var curPos = pos[curName];
        for (var k = 0; k < DIRS.length; k++) {
          var d = DIRS[k];
          var nx = curPos.gx + d.dx, ny = curPos.gy + d.dy;
          var nName = null;
          Object.keys(pos).forEach(function (nm) {
            if (pos[nm].gx === nx && pos[nm].gy === ny) nName = nm;
          });
          if (!nName || placed[nName]) continue;
          var nFace = byName[nName];
          var se = sharedEdge(curFace, nFace);
          if (!se) continue; // not a real shared edge — invalid net (caught by tests)
          // The neighbour's side facing this face is the opposite side.
          var nRot = rotFor(nFace, se.b, d.from);
          var nwh = cellWH(nFace, nRot);
          var rx, ry;
          if (d.dy === -1) { rx = cur.x; ry = cur.y - nwh.h; }
          else if (d.dy === 1) { rx = cur.x; ry = cur.y + cur.h; }
          else if (d.dx === -1) { rx = cur.x - nwh.w; ry = cur.y; }
          else { rx = cur.x + cur.w; ry = cur.y; }
          placed[nName] = {
            face: nName, x: rx, y: ry, w: nwh.w, h: nwh.h, rot: nRot,
            corners: cellCorners(rx, ry, nwh.w, nwh.h, nRot)
          };
          tree[nName] = {
            parent: curName,
            childEdge: [se.b, (se.b + 1) % 4],
            parentEdge: [se.a, (se.a + 1) % 4]
          };
          order.push(nName);
          queue.push(nName);
        }
      }
      // Centre the whole net on (0,0).
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      Object.keys(placed).forEach(function (nm) {
        var c = placed[nm];
        minX = Math.min(minX, c.x); minY = Math.min(minY, c.y);
        maxX = Math.max(maxX, c.x + c.w); maxY = Math.max(maxY, c.y + c.h);
      });
      var ox = -(minX + maxX) / 2, oy = -(minY + maxY) / 2;
      var cells = Object.keys(placed).map(function (nm) {
        var c = placed[nm];
        return {
          face: c.face, x: c.x + ox, y: c.y + oy, w: c.w, h: c.h, rot: c.rot,
          corners: c.corners.map(function (p) { return [p[0] + ox, p[1] + oy]; })
        };
      });
      return { type: net.type, cells: cells, tree: tree, order: order };
    }

    // ---- Hinge fold: the true unfold (no linear interpolation) ----
    // A linear interpolation between a face's projected quad and its net
    // cell can collapse a face to a line (two vertices meet) — a bowtie.
    // Instead each face rotates around the edge it shares with its parent
    // in the net tree (a kinematic chain, anchor first), by
    // phi = (1 - openT) * 90°. At openT 0 the faces form the closed box;
    // at openT 1 they lie flat as the net. Each hinge has a sign (+1/-1)
    // for the rotation direction, fixed per net (see foldSigns).
    var foldSignCache = {};
    function foldSigns(faces, net) {
      // Cache key must identify the exact net layout (not just its type —
      // six different nets are all type 1-4-1) and the face dimensions.
      var key = net.cells.map(function (c) { return c.face + ':' + c.x + ',' + c.y + ',' + c.w + ',' + c.h; }).sort().join('|') +
        '#' + faces.map(function (f) { return f.name + ':' + f.fw + 'x' + f.fh; }).join(',');
      if (foldSignCache[key]) return foldSignCache[key];
      var byName = {};
      faces.forEach(function (f) { byName[f.name] = f; });
      var cellByFace = {};
      net.cells.forEach(function (c) { cellByFace[c.face] = c; });
      // Net-plane vertices (z=0) for every face, in face-vertex order.
      // NOTE: net corners are screen coords (y down); 3D uses y up, so flip y.
      var cur = {};
      faces.forEach(function (f) {
        cur[f.name] = cellByFace[f.name].corners.map(function (p) { return [p[0], -p[1], 0]; });
      });
      var normals = {};
      faces.forEach(function (f) { normals[f.name] = [0, 0, 1]; });
      var signs = {};
      var PHI = Math.PI / 2; // full fold
      // Walk the path from the anchor to each face, rotating around each
      // hinge on the path (anchor first). The hinge edge for a step comes
      // from the ancestor's current vertices (already folded).
      function pathTo(name) {
        var path = [name];
        var n = name;
        while (net.tree[n] && net.tree[n].parent) { n = net.tree[n].parent; path.unshift(n); }
        return path;
      }
      for (var oi = 1; oi < net.order.length; oi++) {
        var name = net.order[oi];
        var path = pathTo(name);
        // Apply the ancestors' rotations first (their signs are already fixed).
        for (var pi = 1; pi < path.length - 1; pi++) {
          var anc = path[pi];
          var ancParent = net.tree[anc].parent;
          var pe = net.tree[anc].parentEdge;
          var a0 = cur[ancParent][pe[0]], a1 = cur[ancParent][pe[1]];
          var ang = PHI * signs[anc];
          cur[name] = cur[name].map(function (v) { return rotPointAroundLine(v, a0, a1, ang); });
          var ax = norm3([a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]]);
          normals[name] = rotVec(normals[name], ax, ang);
        }
        // Now this face's own hinge: try both signs, keep the one whose
        // normal lands closest to the face's cube normal.
        var parent = net.tree[name].parent;
        var pe2 = net.tree[name].parentEdge;
        var b0 = cur[parent][pe2[0]], b1 = cur[parent][pe2[1]];
        var axis = norm3([b1[0] - b0[0], b1[1] - b0[1], b1[2] - b0[2]]);
        var cubeN = byName[name].normal;
        var best = null, bestDot = -2;
        [1, -1].forEach(function (s) {
          var nn = rotVec(normals[name], axis, PHI * s);
          var d = nn[0] * cubeN[0] + nn[1] * cubeN[1] + nn[2] * cubeN[2];
          if (d > bestDot) { bestDot = d; best = s; }
        });
        signs[name] = best;
        cur[name] = cur[name].map(function (v) { return rotPointAroundLine(v, b0, b1, PHI * best); });
        normals[name] = rotVec(normals[name], axis, PHI * best);
      }
      foldSignCache[key] = signs;
      return signs;
    }

    // Folded 3D vertices + normals for every face at openT.
    // Returns { name: { verts: [[x,y,z] x4], normal: [nx,ny,nz] } }.
    // The folded box is centred on the origin (the anchor stays in the net
    // plane, so the centroid is subtracted to keep the shape centred).
    function foldNet(faces, net, openT) {
      var signs = foldSigns(faces, net);
      var phi = (1 - smooth(openT)) * Math.PI / 2;
      var cellByFace = {};
      net.cells.forEach(function (c) { cellByFace[c.face] = c; });
      var cur = {};
      faces.forEach(function (f) {
        cur[f.name] = cellByFace[f.name].corners.map(function (p) { return [p[0], -p[1], 0]; });
      });
      var normals = {};
      faces.forEach(function (f) { normals[f.name] = [0, 0, 1]; });
      function pathTo(name) {
        var path = [name];
        var n = name;
        while (net.tree[n] && net.tree[n].parent) { n = net.tree[n].parent; path.unshift(n); }
        return path;
      }
      for (var oi = 1; oi < net.order.length; oi++) {
        var name = net.order[oi];
        var path = pathTo(name);
        for (var pi = 1; pi < path.length; pi++) {
          var node = path[pi];
          var parent = net.tree[node].parent;
          var pe = net.tree[node].parentEdge;
          var a0 = cur[parent][pe[0]], a1 = cur[parent][pe[1]];
          var ang = phi * signs[node];
          cur[name] = cur[name].map(function (v) { return rotPointAroundLine(v, a0, a1, ang); });
          var ax = norm3([a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]]);
          normals[name] = rotVec(normals[name], ax, ang);
        }
      }
      // Centre the folded shape on its bounding-box centre, so it matches
      // the net (bounding-box centred) at openT 1 and the box (centred on
      // the origin) at openT 0. The centre moves smoothly as it opens.
      var minX = Infinity, minY = Infinity, minZ = Infinity;
      var maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      Object.keys(cur).forEach(function (nm) {
        cur[nm].forEach(function (v) {
          minX = Math.min(minX, v[0]); minY = Math.min(minY, v[1]); minZ = Math.min(minZ, v[2]);
          maxX = Math.max(maxX, v[0]); maxY = Math.max(maxY, v[1]); maxZ = Math.max(maxZ, v[2]);
        });
      });
      var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
      var out = {};
      Object.keys(cur).forEach(function (nm) {
        out[nm] = {
          verts: cur[nm].map(function (v) { return [v[0] - cx, v[1] - cy, v[2] - cz]; }),
          normal: normals[nm]
        };
      });
      return out;
    }

    // Face polygons of a box shape at its current openT / azimuth / elevation.
    // Returns [{ name, pts (shape-local), visible, depth }].
    // The faces swing open on their hinges (see foldNet), so no face
    // ever collapses into a bowtie while opening.
    function boxFacePolygons(faces, net, azimuth, openT, elevation) {
      var folded = foldNet(faces, net, openT);
      var t = smooth(openT);
      var el = elevation || 0;
      var ce = Math.cos(el), se = Math.sin(el);
      var ca = Math.cos(azimuth), sa = Math.sin(azimuth);
      return faces.map(function (f) {
        var fo = folded[f.name];
        var pts = fo.verts.map(function (v) {
          var p = project(v[0], v[1], v[2], azimuth, el);
          return [p.x, p.y];
        });
        // Depth for painter's order: average rotated (x+z) of the folded
        // vertices — larger means closer to the viewer (lower on screen).
        // Uses the same combined rotation as project().
        var depth = 0;
        fo.verts.forEach(function (v) {
          var y1 = v[1] * ce - v[2] * se;
          var z1 = v[1] * se + v[2] * ce;
          var xr = v[0] * ca + z1 * sa;
          var zr = -v[0] * sa + z1 * ca;
          depth += (xr + zr);
        });
        depth = (depth / 4) * (1 - t * 0.5);
        return {
          name: f.name, pts: pts,
          visible: openT > 0.02 || normalVisible(fo.normal[0], fo.normal[1], fo.normal[2], azimuth, el),
          depth: depth
        };
      });
    }

    // ---- Dimensions per shape kind (from the base size in px) ----
    function dimsFor(kind, size) {
      if (kind === 'cube') return { hl: size / 2, hh: size / 2, hw: size / 2 };
      if (kind === 'cuboid' || kind === 'rectPrism') return { hl: size * 0.75, hh: size / 2, hw: size * 0.375 };
      if (kind === 'squarePrism') return { hl: size * 0.7, hh: size * 0.4, hw: size * 0.4 };
      if (kind === 'cylinder' || kind === 'cone') return { r: size / 2, h: size * 1.2 };
      if (kind === 'sphere' || kind === 'hemisphere') return { r: size / 2 };
      return { hl: size / 2, hh: size / 2, hw: size / 2 };
    }
    function isBoxKind(kind) { return kind === 'cube' || kind === 'cuboid' || kind === 'rectPrism' || kind === 'squarePrism'; }
    function isOpenable(kind) { return kind !== 'sphere' && kind !== 'hemisphere'; }

    // Cylinder net: lateral rectangle + top/bottom circles, centred on (0,0).
    function cylinderNet(r, h) {
      var w = TAU * r;
      return {
        rect: { x: -w / 2, y: -h / 2, w: w, h: h },
        top: { x: 0, y: -h / 2 - r, r: r },
        bottom: { x: 0, y: h / 2 + r, r: r }
      };
    }
    // Cone net: sector (radius = slant, angle = 2*pi*r/slant) + base circle.
    // Sector apex at (0,0), opening downward; the circle sits tangent to the
    // arc at its midpoint. The whole net is centred on (0,0).
    function coneNet(r, h) {
      var s = Math.sqrt(r * r + h * h);
      var theta = TAU * r / s;
      var a0 = Math.PI / 2 - theta / 2, a1 = Math.PI / 2 + theta / 2;
      // Bounding box of sector + circle, then centre it.
      var pts = [[0, 0]];
      for (var i = 0; i <= 16; i++) {
        var a = a0 + (a1 - a0) * (i / 16);
        pts.push([Math.cos(a) * s, Math.sin(a) * s]);
      }
      var cc = [0, s + r]; // circle centre (tangent to the arc at its midpoint)
      pts.push([cc[0] - r, cc[1] - r], [cc[0] + r, cc[1] + r]);
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      pts.forEach(function (p) {
        minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
        maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]);
      });
      var ox = -(minX + maxX) / 2, oy = -(minY + maxY) / 2;
      return {
        apex: { x: ox, y: oy }, slant: s, a0: a0, a1: a1,
        circle: { x: cc[0] + ox, y: cc[1] + oy, r: r }
      };
    }

    return {
      project: project, normalVisible: normalVisible, pointInPoly: pointInPoly,
      boxFaces: boxFaces, NETS: NETS, netCells: netCells, boxFacePolygons: boxFacePolygons,
      foldNet: foldNet, foldSigns: foldSigns,
      dimsFor: dimsFor, isBoxKind: isBoxKind, isOpenable: isOpenable,
      cylinderNet: cylinderNet, coneNet: coneNet,
      facesAdjacent: facesAdjacent, sharedEdge: sharedEdge, lerp: lerp, smooth: smooth
    };
  })();
  // ---------------------------------------------------------
  // v4.10 3D SHAPES — render, hit test, toolbar, net picker
  // ---------------------------------------------------------
  const S3D_RX = 1.2247449; // isometric ellipse semi-axis (x) per unit radius
  const S3D_RY = 0.7071068; // isometric ellipse semi-axis (y) per unit radius
  const S3D_FILL_COLORS = ['#dc2626', '#ea580c', '#f59e0b', '#16a34a', '#2563eb', '#7c3aed', '#db2777', '#0f172a'];
  const S3D_KIND_LABELS = {
    cube: 'Cube', cuboid: 'Cuboid', cylinder: 'Cylinder', cone: 'Cone',
    sphere: 'Sphere', hemisphere: 'Hemisphere', triPrism: 'Triangular prism',
    rectPrism: 'Rectangular prism', squarePrism: 'Square prism' // v5.8: old kinds render from saved boards, no menu entry
  };
  let s3dFillColor = null; // armed fill colour (null = fill mode off)
  let s3dControlsEl = null; // floating toolbar div under the selected 3D shape
  let s3dControlsForId = null; // shape id the toolbar was last built for
  let s3dControlsForFill = null; // fill colour the toolbar was last built for
  let s3dControlsForVol = null; // v6.1 volume/dims state the toolbar was built for
  let textSizeControlsEl = null; // v4.13: floating size bar under the selected text box
  let textSizeControlsForId = null; // text id the size bar was last built for
  let textSizeHistoryPushed = false; // v4.13: one undo step per size gesture
  let s3dNetPickerEl = null; // net picker panel div

  // ---------------------------------------------------------
  // v5.7 3D ENGINE (GeoSolids3D) — vetted other-AI fold/unfold engine
  // with integration fixes; see FIXES.md. ONLY 3D shapes use this.
  // Board state is unchanged: {kind, x, y, size, azimuth, elevation,
  // openT, netIndex (0-based), faceColors, noFill} syncs exactly as
  // before via shape3d_update — no protocol change.
  // @geo-solids-3d-start
/**
 * GeoSolids3D — Self-Contained Pure Canvas 2D 3D Solid Fold/Unfold Engine
 * =======================================================================
 * Designed for "Geo Board" online geometry teaching whiteboard.
 * v5.7 integration fixes (2026-12-22, after vetting): sphere/hemisphere
 * gore chord width (closed radius exact), back-face fade instead of cull
 * pop, theme-aware edges/labels, user face-colour overrides + wireframe
 * (noFill), hidden dashed edges + vertex labels for boxes, exact cone
 * sector label, prism proportions/labels, per-part tags for hit testing.
 * Zero external dependencies, zero build step, smooth on low-end mobile devices.
 *
 * Supported Solids:
 *   - 'cube'              (all 11 canonical nets, selectable 1..11)
 *   - 'cuboid'            (11 net patterns, selectable 1..11; a cuboid
 *                          with l!=b!=h has 54 nets in total)
 *   - 'triangular_prism'  (v5.8: 2 triangles + 3 rectangles, exact fold)
 *   - 'rectangular_prism' (legacy saved boards only, no menu entry)
 *   - 'square_prism'      (legacy saved boards only, no menu entry)
 *   - 'cylinder'          (smooth curved-surface unroll + 2 hinged circles)
 *   - 'cone'              (isometric sector unroll with exact angle 360*r/l + hinged base)
 *   - 'sphere'            (12-gore orange-peel smooth unfolding)
 *   - 'hemisphere'        (12-gore dome unfolding + hinged flat circular base)
 *
 * Public API (attached to window.GeoSolids3D and exported if module.exports exists):
 *   GeoSolids3D.SOLIDS              — metadata for all 8 solids
 *   GeoSolids3D.NETS                — all 11 canonical cube/cuboid net definitions
 *   GeoSolids3D.easeInOutCubic(t)   — smooth easing helper
 *   GeoSolids3D.buildMesh(shape, t, options) — returns 3D faces + dimension segments
 *   GeoSolids3D.draw(ctx, shape, t, rotationX, rotationY, options) — main Canvas 2D renderer
 */
const GeoSolids3D = (function () {
  'use strict';

  // ============================================================================
  // 1. VECTOR & 4x4 MATRIX MATH
  // ============================================================================

  function v3(x, y, z) {
    return { x: x, y: y, z: z };
  }

  function vCopy(p) {
    return { x: p.x, y: p.y, z: p.z };
  }

  function vAdd(a, b) {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
  }

  function vScale(a, s) {
    return { x: a.x * s, y: a.y * s, z: a.z * s };
  }

  function vDot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function vNorm(a) {
    var len = Math.hypot(a.x, a.y, a.z) || 1;
    return { x: a.x / len, y: a.y / len, z: a.z / len };
  }

  function matIdentity() {
    return [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1
    ];
  }

  function matMul(a, b) {
    var out = new Array(16);
    for (var r = 0; r < 4; r++) {
      var r4 = r * 4;
      for (var c = 0; c < 4; c++) {
        out[r4 + c] =
          a[r4 + 0] * b[0 + c] +
          a[r4 + 1] * b[4 + c] +
          a[r4 + 2] * b[8 + c] +
          a[r4 + 3] * b[12 + c];
      }
    }
    return out;
  }

  function matTranslate(tx, ty, tz) {
    return [
      1, 0, 0, tx,
      0, 1, 0, ty,
      0, 0, 1, tz,
      0, 0, 0, 1
    ];
  }

  // Rodrigues' rotation matrix around unit axis (ux, uy, uz) by angle theta (radians)
  function matRotateAxis(ux, uy, uz, theta) {
    var c = Math.cos(theta);
    var s = Math.sin(theta);
    var omc = 1 - c;
    return [
      c + ux * ux * omc,      ux * uy * omc - uz * s, ux * uz * omc + uy * s, 0,
      uy * ux * omc + uz * s, c + uy * uy * omc,      uy * uz * omc - ux * s, 0,
      uz * ux * omc - uy * s, uz * uy * omc + ux * s, c + uz * uz * omc,      0,
      0,                      0,                      0,                      1
    ];
  }

  function transformPoint(m, p) {
    return {
      x: m[0] * p.x + m[1] * p.y + m[2] * p.z + m[3],
      y: m[4] * p.x + m[5] * p.y + m[6] * p.z + m[7],
      z: m[8] * p.x + m[9] * p.y + m[10] * p.z + m[11]
    };
  }

  function transformNormal(m, n) {
    return vNorm({
      x: m[0] * n.x + m[1] * n.y + m[2] * n.z,
      y: m[4] * n.x + m[5] * n.y + m[6] * n.z,
      z: m[8] * n.x + m[9] * n.y + m[10] * n.z
    });
  }

  // ============================================================================
  // 2. COLOUR PALETTE & SHADING HELPERS
  // ============================================================================

  var FACE_STYLE = {
    Front:  { hex: '#60A5FA', label: 'Front' },  // Sky Blue
    Back:   { hex: '#A78BFA', label: 'Back' },   // Soft Violet
    Right:  { hex: '#34D399', label: 'Right' },  // Mint Emerald
    Left:   { hex: '#FBBF24', label: 'Left' },   // Warm Amber
    Top:    { hex: '#F472B6', label: 'Top' },    // Rose Pink
    Bottom: { hex: '#38BDF8', label: 'Base' }    // Cyan
  };

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function shadeHex(hex, factor) {
    var rgb = hexToRgb(hex);
    var r = Math.max(0, Math.min(255, Math.round(rgb.r * factor)));
    var g = Math.max(0, Math.min(255, Math.round(rgb.g * factor)));
    var b = Math.max(0, Math.min(255, Math.round(rgb.b * factor)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function canonicalFaceName(n) {
    if (n.z > 0.5) return 'Front';
    if (n.z < -0.5) return 'Back';
    if (n.x > 0.5) return 'Right';
    if (n.x < -0.5) return 'Left';
    if (n.y > 0.5) return 'Top';
    return 'Bottom';
  }

  // Helper: subdivide a circular disk in local XY plane (transformed by mat) into
  // spoke pie wedges so Painter's Algorithm sorts rims cleanly against curved walls.
  function pushSubdividedCircle(faces, mat, radius, segs, color, label, part) {
    var worldNormal = transformNormal(mat, v3(0, 0, 1));
    var worldCenter = transformPoint(mat, v3(0, 0, 0));

    for (var i = 0; i < segs; i++) {
      var a0 = (i / segs) * Math.PI * 2;
      var a1 = ((i + 1) / segs) * Math.PI * 2;
      var p1 = transformPoint(mat, v3(radius * Math.cos(a0), radius * Math.sin(a0), 0));
      var p2 = transformPoint(mat, v3(radius * Math.cos(a1), radius * Math.sin(a1), 0));

      faces.push({
        verts: [vCopy(worldCenter), p1, p2],
        normal: worldNormal,
        color: color,
        label: (i === 0) ? label : null,
        labelPos: (i === 0) ? vCopy(worldCenter) : null,
        part: part || label,
        strokeEdges: false,
        edgeMask: [false, true, false] // stroke only outer circular rim
      });
    }
  }

  // ============================================================================
  // 3. ALL 11 CANONICAL CUBE & CUBOID NET DEFINITIONS (DATA-DRIVEN TREES)
  // ============================================================================
  // Nets 1-6:  1-4-1 family (6 nets)
  // Nets 7-9:  2-3-1 family (3 nets)
  // Net 10:    2-2-2 staircase family (1 net)
  // Net 11:    3-3 staggered family (1 net)

  var NETS = [
    {
      id: 1,
      name: 'Net 1 (1-4-1 Cross)',
      family: '1-4-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'L' },
        { parent: 0,  dir: 'R' },
        { parent: 2,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 0,  dir: 'B' }
      ]
    },
    {
      id: 2,
      name: 'Net 2 (1-4-1 End-End)',
      family: '1-4-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 2,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 0,  dir: 'B' }
      ]
    },
    {
      id: 3,
      name: 'Net 3 (1-4-1 Offset 1-2)',
      family: '1-4-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 2,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 1,  dir: 'B' }
      ]
    },
    {
      id: 4,
      name: 'Net 4 (1-4-1 Offset 1-3)',
      family: '1-4-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 2,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 2,  dir: 'B' }
      ]
    },
    {
      id: 5,
      name: 'Net 5 (1-4-1 Opposite Ends)',
      family: '1-4-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 2,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 3,  dir: 'B' }
      ]
    },
    {
      id: 6,
      name: 'Net 6 (1-4-1 Staggered Mid)',
      family: '1-4-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'L' },
        { parent: 0,  dir: 'R' },
        { parent: 2,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 2,  dir: 'B' }
      ]
    },
    {
      id: 7,
      name: 'Net 7 (2-3-1 Left Flap)',
      family: '2-3-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 3,  dir: 'L' },
        { parent: 0,  dir: 'B' }
      ]
    },
    {
      id: 8,
      name: 'Net 8 (2-3-1 Mid Flap)',
      family: '2-3-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 3,  dir: 'L' },
        { parent: 1,  dir: 'B' }
      ]
    },
    {
      id: 9,
      name: 'Net 9 (2-3-1 Right Flap)',
      family: '2-3-1',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 0,  dir: 'T' },
        { parent: 3,  dir: 'L' },
        { parent: 2,  dir: 'B' }
      ]
    },
    {
      id: 10,
      name: 'Net 10 (2-2-2 Staircase)',
      family: '2-2-2',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'T' },
        { parent: 2,  dir: 'R' },
        { parent: 3,  dir: 'T' },
        { parent: 4,  dir: 'R' }
      ]
    },
    {
      id: 11,
      name: 'Net 11 (3-3 Staggered)',
      family: '3-3',
      nodes: [
        { parent: -1, dir: null },
        { parent: 0,  dir: 'R' },
        { parent: 1,  dir: 'R' },
        { parent: 2,  dir: 'T' },
        { parent: 3,  dir: 'R' },
        { parent: 4,  dir: 'R' }
      ]
    }
  ];

  // ============================================================================
  // 4. SOLID DEFINITIONS & DEFAULT PROPORTIONS
  // ============================================================================

  var SOLIDS = {
    cube: {
      id: 'cube',
      name: 'Cube',
      hasNets: true,
      dims: { l: 1.0, b: 1.0, h: 1.0 },
      dimLabels: { x: 'a', y: 'a', z: 'a' },
      baseScale: 0.19,
      formula: 'Surface Area = 6a²'
    },
    cuboid: {
      id: 'cuboid',
      name: 'Cuboid',
      hasNets: true,
      dims: { l: 1.50, b: 0.75, h: 1.00 },
      dimLabels: { x: 'l', y: 'h', z: 'b' },
      baseScale: 0.175,
      formula: 'Surface Area = 2(lb + bh + hl)'
    },
    rectangular_prism: {
      id: 'rectangular_prism',
      name: 'Rectangular Prism',
      hasNets: true,
      dims: { l: 1.60, b: 0.90, h: 0.65 },
      dimLabels: { x: 'l', y: 'h', z: 'b' },
      baseScale: 0.165,
      formula: 'Surface Area = 2(lb + bh + hl)'
    },
    square_prism: {
      id: 'square_prism',
      name: 'Square Prism',
      hasNets: true,
      dims: { l: 1.50, b: 0.75, h: 0.75 },
      dimLabels: { x: 'a', y: 'h', z: 'a' },
      baseScale: 0.165,
      formula: 'Surface Area = 2a² + 4ah'
    },
    triangular_prism: {
      id: 'triangular_prism',
      name: 'Triangular Prism',
      hasNets: false,
      dims: { l: 1.40, a: 0.90 },
      baseScale: 0.17,
      formula: 'Surface Area = √3/2 a² + 3al'
    },
    cylinder: {
      id: 'cylinder',
      name: 'Cylinder',
      hasNets: false,
      dims: { r: 0.50, h: 1.20 },
      baseScale: 0.15,
      formula: 'Surface Area = 2πr² + 2πrh'
    },
    cone: {
      id: 'cone',
      name: 'Cone',
      hasNets: false,
      dims: { r: 0.50, h: 1.20 },
      baseScale: 0.18,
      formula: 'Surface Area = πr² + πrl'
    },
    sphere: {
      id: 'sphere',
      name: 'Sphere',
      hasNets: false,
      dims: { r: 0.50 },
      baseScale: 0.145,
      formula: 'Surface Area = 4πr²'
    },
    hemisphere: {
      id: 'hemisphere',
      name: 'Hemisphere',
      hasNets: false,
      dims: { r: 0.50 },
      baseScale: 0.145,
      formula: 'Total Surface Area = 3πr²'
    }
  };

  // ============================================================================
  // 5. FOLD ANGLE & EASING HELPERS
  // ============================================================================

  function clamp01(t) {
    return t < 0 ? 0 : t > 1 ? 1 : t;
  }

  function easeInOutCubic(t) {
    t = clamp01(t);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function boxFoldAngle(t) {
    return (1 - clamp01(t)) * (Math.PI / 2);
  }

  // ============================================================================
  // 6. BOX / PRISM MESH BUILDER (CUBE, CUBOID, RECTANGULAR & SQUARE PRISM)
  // ============================================================================

  function axisLength(axis, dims) {
    if (Math.abs(axis.x) > 0.5) return dims.l;
    if (Math.abs(axis.y) > 0.5) return dims.h;
    return dims.b;
  }

  function axisLabel(axis, dimLabels) {
    if (Math.abs(axis.x) > 0.5) return dimLabels.x;
    if (Math.abs(axis.y) > 0.5) return dimLabels.y;
    return dimLabels.z;
  }

  function buildBoxMesh(solidDef, t, options) {
    var netIndex = (options && options.netIndex != null) ? options.netIndex : 1;
    var net = NETS[Math.max(0, Math.min(NETS.length - 1, netIndex - 1))];
    var dims = (options && options.dims) ? options.dims : solidDef.dims;
    var dimLabels = solidDef.dimLabels;
    var theta = boxFoldAngle(t);

    // Subdivide each box face into a subGrid x subGrid patch mesh when partially open
    // so elongated prisms (Rectangular Prism, Square Prism, Cuboid) sort cleanly
    // with zero Painter's Algorithm face-popping at any fold angle or rotation.
    var subGrid = (options && options.subdivide === false) ? 1 : 4;

    var computed = new Array(net.nodes.length);

    for (var i = 0; i < net.nodes.length; i++) {
      var node = net.nodes[i];
      if (node.parent === -1) {
        var u0 = v3(1, 0, 0);
        var v0 = v3(0, 1, 0);
        var n0 = v3(0, 0, 1);
        computed[i] = {
          u: u0,
          v: v0,
          n: n0,
          w: axisLength(u0, dims),
          h: axisLength(v0, dims),
          uLabel: axisLabel(u0, dimLabels),
          vLabel: axisLabel(v0, dimLabels),
          matrix: matIdentity(),
          usedEdges: { R: false, L: false, T: false, B: false }
        };
      } else {
        var p = computed[node.parent];
        var d = node.dir;
        var u, v, n;
        var pivotX = 0, pivotY = 0;
        var axX = 0, axY = 0, axZ = 0;
        var offX = 0, offY = 0;
        var oppositeDir;

        if (d === 'R') {
          u = vScale(p.n, -1);
          v = p.v;
          n = p.u;
          pivotX = p.w / 2;
          axY = 1;
          oppositeDir = 'L';
        } else if (d === 'L') {
          u = p.n;
          v = p.v;
          n = vScale(p.u, -1);
          pivotX = -p.w / 2;
          axY = -1;
          oppositeDir = 'R';
        } else if (d === 'T') {
          u = p.u;
          v = vScale(p.n, -1);
          n = p.v;
          pivotY = p.h / 2;
          axX = -1;
          oppositeDir = 'B';
        } else { // 'B'
          u = p.u;
          v = p.n;
          n = vScale(p.v, -1);
          pivotY = -p.h / 2;
          axX = 1;
          oppositeDir = 'T';
        }

        var w = axisLength(u, dims);
        var h = axisLength(v, dims);
        if (d === 'R') offX = w / 2;
        else if (d === 'L') offX = -w / 2;
        else if (d === 'T') offY = h / 2;
        else offY = -h / 2;

        p.usedEdges[d] = true;

        var mPivot = matTranslate(pivotX, pivotY, 0);
        var mRot = matRotateAxis(axX, axY, axZ, theta);
        var mOff = matTranslate(offX, offY, 0);
        var mLocal = matMul(matMul(mPivot, mRot), mOff);
        var mWorld = matMul(p.matrix, mLocal);

        var used = { R: false, L: false, T: false, B: false };
        used[oppositeDir] = true;

        computed[i] = {
          u: u,
          v: v,
          n: n,
          w: w,
          h: h,
          uLabel: axisLabel(u, dimLabels),
          vLabel: axisLabel(v, dimLabels),
          matrix: mWorld,
          usedEdges: used
        };
      }
    }

    var faces = [];
    var rawFaces = []; // un-subdivided 6 logical faces for exact inspection/testing
    var dimAnnotations = [];
    var seenDimLabels = {};

    for (var j = 0; j < computed.length; j++) {
      var c = computed[j];
      var hw = c.w / 2;
      var hh = c.h / 2;
      var worldNormal = transformNormal(c.matrix, v3(0, 0, 1));
      var worldCenter = transformPoint(c.matrix, v3(0, 0, 0));
      var canonical = canonicalFaceName(c.n);
      var style = FACE_STYLE[canonical];

      var cornerLocal = [
        v3(-hw, -hh, 0),
        v3( hw, -hh, 0),
        v3( hw,  hh, 0),
        v3(-hw,  hh, 0)
      ];
      rawFaces.push({
        verts: cornerLocal.map(function (pt) { return transformPoint(c.matrix, pt); }),
        normal: worldNormal,
        color: style.hex,
        label: style.label,
        canonical: canonical,
        part: canonical
      });

      var midRow = Math.floor(subGrid / 2);
      var midCol = Math.floor(subGrid / 2);

      for (var gy = 0; gy < subGrid; gy++) {
        var y0 = -hh + (gy / subGrid) * c.h;
        var y1 = -hh + ((gy + 1) / subGrid) * c.h;
        for (var gx = 0; gx < subGrid; gx++) {
          var x0 = -hw + (gx / subGrid) * c.w;
          var x1 = -hw + ((gx + 1) / subGrid) * c.w;
          var isLabelCell = (gy === midRow && gx === midCol);

          faces.push({
            verts: [
              transformPoint(c.matrix, v3(x0, y0, 0)),
              transformPoint(c.matrix, v3(x1, y0, 0)),
              transformPoint(c.matrix, v3(x1, y1, 0)),
              transformPoint(c.matrix, v3(x0, y1, 0))
            ],
            normal: worldNormal,
            color: style.hex,
            label: isLabelCell ? style.label : null,
            labelPos: isLabelCell ? vCopy(worldCenter) : null,
            canonical: canonical,
            part: canonical,
            strokeEdges: (subGrid === 1),
            edgeMask: [
              gy === 0,            // bottom edge
              gx === subGrid - 1,  // right edge
              gy === subGrid - 1,  // top edge
              gx === 0             // left edge
            ]
          });
        }
      }

      // Collect clean textbook dimension labels on free outer edges of the net
      var edgeCandidates = [
        { dir: 'T', a: cornerLocal[3], b: cornerLocal[2], out: v3(0, 1, 0),  text: c.uLabel },
        { dir: 'B', a: cornerLocal[0], b: cornerLocal[1], out: v3(0, -1, 0), text: c.uLabel },
        { dir: 'R', a: cornerLocal[1], b: cornerLocal[2], out: v3(1, 0, 0),  text: c.vLabel },
        { dir: 'L', a: cornerLocal[0], b: cornerLocal[3], out: v3(-1, 0, 0), text: c.vLabel }
      ];
      for (var e = 0; e < edgeCandidates.length; e++) {
        var ec = edgeCandidates[e];
        if (!c.usedEdges[ec.dir] && !seenDimLabels[ec.text]) {
          seenDimLabels[ec.text] = true;
          var midLocal = vAdd(vScale(vAdd(ec.a, ec.b), 0.5), vScale(ec.out, 0.16));
          dimAnnotations.push({
            pos: transformPoint(c.matrix, midLocal),
            text: ec.text
          });
        }
      }
    }

    return { faces: faces, rawFaces: rawFaces, dimAnnotations: dimAnnotations };
  }

  // ============================================================================
  // 7. CYLINDER MESH BUILDER (SUBDIVIDED CURVED WALL + RADIAL WEDGE CAPS)
  // ============================================================================

  function buildCylinderMesh(solidDef, t, options) {
    var dims = (options && options.dims) ? options.dims : solidDef.dims;
    var r = dims.r;
    var h = dims.h;
    var C = 2 * Math.PI * r;
    var segs = 28;
    var rows = 4; // vertical subdivision guarantees clean Painter's Algorithm sorting near caps
    var u = clamp01(t);
    var oneMinusT = 1 - u;

    var faces = [];
    var dimAnnotations = [];

    function cylPoint(s, y) {
      if (oneMinusT < 1e-4) {
        return v3(s, y, 0);
      }
      var R = r / oneMinusT;
      var alpha = s / R;
      return v3(R * Math.sin(alpha), y, -R * (1 - Math.cos(alpha)));
    }

    function cylNormal(s) {
      if (oneMinusT < 1e-4) return v3(0, 0, 1);
      var R = r / oneMinusT;
      var alpha = s / R;
      return v3(Math.sin(alpha), 0, Math.cos(alpha));
    }

    // 1) Curved lateral surface (rows x segs quads)
    var midRow = Math.floor(rows / 2);
    var midCol = Math.floor(segs / 2);
    var wallCenter = cylPoint(0, 0);

    for (var row = 0; row < rows; row++) {
      var y0 = -h / 2 + (row / rows) * h;
      var y1 = -h / 2 + ((row + 1) / rows) * h;
      for (var i = 0; i < segs; i++) {
        var s0 = -C / 2 + (i / segs) * C;
        var s1 = -C / 2 + ((i + 1) / segs) * C;
        var sMid = (s0 + s1) * 0.5;
        var isLabelPatch = (row === midRow && i === midCol);

        faces.push({
          verts: [
            cylPoint(s0, y0),
            cylPoint(s1, y0),
            cylPoint(s1, y1),
            cylPoint(s0, y1)
          ],
          normal: cylNormal(sMid),
          color: '#60A5FA',
          label: isLabelPatch ? 'Curved Surface' : null,
          labelPos: isLabelPatch ? vCopy(wallCenter) : null,
          part: 'side',
          strokeEdges: false,
          edgeMask: [row === 0, i === segs - 1, row === rows - 1, i === 0]
        });
      }
    }

    // 2) Top & Bottom circular caps subdivided into spoke wedges (zero z-clipping!)
    var foldAngle = oneMinusT * (Math.PI / 2);

    var mTop = matMul(
      matTranslate(0, h / 2, 0),
      matMul(matRotateAxis(-1, 0, 0, foldAngle), matTranslate(0, r, 0))
    );
    pushSubdividedCircle(faces, mTop, r, segs, '#F472B6', 'Top', 'top');

    var mBot = matMul(
      matTranslate(0, -h / 2, 0),
      matMul(matRotateAxis(1, 0, 0, foldAngle), matTranslate(0, -r, 0))
    );
    pushSubdividedCircle(faces, mBot, r, segs, '#34D399', 'Base', 'bottom');

    // Textbook dimension annotations when open
    dimAnnotations.push({ pos: v3(C / 2 + 0.18, 0, 0), text: 'h' });
    dimAnnotations.push({ pos: v3(-C * 0.28, h / 2 + 0.18, 0), text: '2πr' });
    dimAnnotations.push({
      pos: transformPoint(mBot, v3(r * 0.52, -0.02, 0)),
      text: 'r',
      lineFrom: transformPoint(mBot, v3(0, 0, 0)),
      lineTo: transformPoint(mBot, v3(r, 0, 0))
    });

    return { faces: faces, dimAnnotations: dimAnnotations };
  }

  // ============================================================================
  // 8. CONE MESH BUILDER (ISOMETRIC SECTOR UNROLL + SUBDIVIDED RADIAL BANDS)
  // ============================================================================

  function buildConeMesh(solidDef, t, options) {
    var dims = (options && options.dims) ? options.dims : solidDef.dims;
    var r = dims.r;
    var h = dims.h;
    var l = Math.hypot(r, h);
    var u = clamp01(t);
    var segs = 28;
    var bands = 3; // spoke bands along slant height for crisp depth sorting

    var ratio = r / l;
    var gamma0 = Math.asin(ratio);
    var sinGamma = ratio + u * (1 - ratio);
    var gamma = Math.asin(Math.min(1, sinGamma));
    var cosGamma = Math.cos(gamma);

    // Exact azimuthal span so base arc length is ALWAYS 2*pi*r
    var phiSpan = (2 * Math.PI * ratio) / sinGamma;

    var apex = v3(0, l / 2, 0);
    var axis = v3(0, -cosGamma, -sinGamma);
    var e1 = v3(0, -sinGamma, cosGamma);
    var e2 = v3(1, 0, 0);

    function conePoint(slantU, phi) {
      var spoke = vAdd(vScale(e1, Math.cos(phi)), vScale(e2, Math.sin(phi)));
      var dir = vAdd(vScale(axis, cosGamma), vScale(spoke, sinGamma));
      return vAdd(apex, vScale(dir, slantU));
    }

    function coneNormal(phi) {
      var spoke = vAdd(vScale(e1, Math.cos(phi)), vScale(e2, Math.sin(phi)));
      return vNorm(vAdd(vScale(axis, -sinGamma), vScale(spoke, cosGamma)));
    }

    var faces = [];
    var dimAnnotations = [];
    var midSeg = Math.floor(segs / 2);
    var labelPt = conePoint(l * 0.62, 0);

    for (var i = 0; i < segs; i++) {
      var phi0 = -phiSpan / 2 + (i / segs) * phiSpan;
      var phi1 = -phiSpan / 2 + ((i + 1) / segs) * phiSpan;
      var phiMid = (phi0 + phi1) * 0.5;
      var norm = coneNormal(phiMid);

      for (var b = 0; b < bands; b++) {
        var u0 = (b / bands) * l;
        var u1 = ((b + 1) / bands) * l;
        var isLabelPatch = (i === midSeg && b === 1);

        if (b === 0) {
          // Apex triangle — fresh copy of apex per triangle (never shared by reference!)
          faces.push({
            verts: [vCopy(apex), conePoint(u1, phi0), conePoint(u1, phi1)],
            normal: norm,
            color: '#A78BFA',
            part: 'side',
            label: null,
            strokeEdges: false,
            edgeMask: [i === 0, false, i === segs - 1]
          });
        } else {
          faces.push({
            verts: [
              conePoint(u0, phi0),
              conePoint(u1, phi0),
              conePoint(u1, phi1),
              conePoint(u0, phi1)
            ],
            normal: norm,
            color: '#A78BFA',
            label: isLabelPatch ? 'Curved Sector' : null,
            labelPos: isLabelPatch ? vCopy(labelPt) : null,
            part: 'side',
            strokeEdges: false,
            edgeMask: [i === 0, b === bands - 1, i === segs - 1, false]
          });
        }
      }
    }

    // Hinged base circle subdivided into spoke wedges
    var baseFold = (1 - u) * (Math.PI / 2 + gamma0);
    var mBase = matMul(
      matTranslate(0, -l / 2, 0),
      matMul(matRotateAxis(1, 0, 0, baseFold), matTranslate(0, -r, 0))
    );
    pushSubdividedCircle(faces, mBase, r, segs, '#FBBF24', 'Base', 'base');

    // Textbook dimension annotations when open
    var halfSector = Math.PI * ratio;
    var slantMid = vAdd(apex, v3(Math.sin(halfSector) * l * 0.52 + 0.16, -Math.cos(halfSector) * l * 0.52, 0));
    var sectorDeg = Math.round(3600 * ratio) / 10; // exact to 0.1 degree (textbook-honest)
    dimAnnotations.push({ pos: slantMid, text: 'l' });
    dimAnnotations.push({ pos: vAdd(apex, v3(0, -0.28, 0)), text: sectorDeg + '°' });
    dimAnnotations.push({
      pos: transformPoint(mBase, v3(r * 0.52, -0.02, 0)),
      text: 'r',
      lineFrom: transformPoint(mBase, v3(0, 0, 0)),
      lineTo: transformPoint(mBase, v3(r, 0, 0))
    });

    return { faces: faces, dimAnnotations: dimAnnotations };
  }

  // ============================================================================
  // 9. SPHERE & HEMISPHERE MESH BUILDER (SMOOTH 12-GORE ORANGE-PEEL UNFOLDING)
  // ============================================================================

  function buildSphereLikeMesh(solidDef, t, options, isHemisphere) {
    var dims = (options && options.dims) ? options.dims : solidDef.dims;
    var r = dims.r;
    var u = clamp01(t);
    var oneMinusT = 1 - u;

    var numGores = 12;
    var latSteps = isHemisphere ? 7 : 12;
    var latMin = isHemisphere ? 0 : -Math.PI / 2;
    var latMax = Math.PI / 2;
    var dLam = (2 * Math.PI) / numGores;
    var C = 2 * Math.PI * r;

    var gorePalette = ['#60A5FA', '#38BDF8', '#34D399', '#A78BFA', '#F472B6', '#FBBF24'];
    var faces = [];
    var dimAnnotations = [];

    function equatorFrame(s) {
      if (oneMinusT < 1e-4) {
        return {
          origin: v3(s, 0, 0),
          tangentX: v3(1, 0, 0),
          normalZ: v3(0, 0, 1)
        };
      }
      var R = r / oneMinusT;
      var alpha = s / R;
      return {
        origin: v3(R * Math.sin(alpha), 0, -R * (1 - Math.cos(alpha))),
        tangentX: v3(Math.cos(alpha), 0, -Math.sin(alpha)),
        normalZ: v3(Math.sin(alpha), 0, Math.cos(alpha))
      };
    }

    function meridianOffset(phi) {
      var arcLen = r * phi;
      if (oneMinusT < 1e-4) {
        return { y: arcLen, zBack: 0, ny: 0, nz: 1 };
      }
      var R = r / oneMinusT;
      var beta = arcLen / R;
      return {
        y: R * Math.sin(beta),
        zBack: -R * (1 - Math.cos(beta)),
        ny: Math.sin(beta),
        nz: Math.cos(beta)
      };
    }

    for (var g = 0; g < numGores; g++) {
      var sCenter = -C / 2 + ((g + 0.5) / numGores) * C;
      var frame = equatorFrame(sCenter);
      var goreColor = gorePalette[g % gorePalette.length];

      for (var j = 0; j < latSteps; j++) {
        var phi0 = latMin + (j / latSteps) * (latMax - latMin);
        var phi1 = latMin + ((j + 1) / latSteps) * (latMax - latMin);
        var phiMid = (phi0 + phi1) * 0.5;

        var m0 = meridianOffset(phi0);
        var m1 = meridianOffset(phi1);
        var mMid = meridianOffset(phiMid);

        // v5.7 chord fix: gore half-width is the CHORD r*sin(dLam/2) when
        // closed (the old arc width r*dLam/2 bulged the closed sphere by
        // ~3.4%), easing to the true arc width when fully open so the flat
        // net is exactly 2*pi*r wide. The matching inward normal offset
        // (1-u scaled) puts closed gore edges exactly on the sphere.
        var halfLam = dLam * 0.5;
        var hwFactor = Math.sin(halfLam) + u * (halfLam - Math.sin(halfLam));
        var hw0 = r * hwFactor * Math.max(0, Math.cos(phi0));
        var hw1 = r * hwFactor * Math.max(0, Math.cos(phi1));

        function gorePt(m, dx, phi) {
          var chordIn = -r * (1 - Math.cos(halfLam)) * Math.max(0, Math.cos(phi)) * oneMinusT;
          return vAdd(
            vAdd(frame.origin, vScale(frame.tangentX, dx)),
            vAdd(v3(0, m.y, 0), vScale(frame.normalZ, m.zBack + chordIn))
          );
        }

        var p0 = gorePt(m0, -hw0, phi0);
        var p1 = gorePt(m0,  hw0, phi0);
        var p2 = gorePt(m1,  hw1, phi1);
        var p3 = gorePt(m1, -hw1, phi1);

        var nWorld = vNorm(vAdd(v3(0, mMid.ny, 0), vScale(frame.normalZ, mMid.nz)));
        var isLabelQuad = (g === Math.floor(numGores / 2) && j === Math.floor(latSteps / 2));

        faces.push({
          verts: [p0, p1, p2, p3],
          normal: nWorld,
          color: goreColor,
          label: isLabelQuad ? (isHemisphere ? 'Curved Dome' : 'Peel Gores') : null,
          part: isHemisphere ? 'dome' : 'all',
          strokeEdges: false,
          edgeMask: [j === 0, true, j === latSteps - 1, true]
        });
      }
    }

    if (isHemisphere) {
      var baseFold = oneMinusT * (Math.PI / 2);
      var mBase = matMul(
        matRotateAxis(1, 0, 0, baseFold),
        matTranslate(0, -r, 0)
      );
      pushSubdividedCircle(faces, mBase, r, 28, '#FBBF24', 'Flat Base', 'base');

      dimAnnotations.push({ pos: v3(0, (Math.PI * r) / 2 + 0.16, 0), text: '2πr (equator)' });
      dimAnnotations.push({ pos: v3(C / 2 + 0.22, (Math.PI * r) / 4, 0), text: 'πr/2' });
      dimAnnotations.push({
        pos: transformPoint(mBase, v3(r * 0.52, -0.02, 0)),
        text: 'r',
        lineFrom: transformPoint(mBase, v3(0, 0, 0)),
        lineTo: transformPoint(mBase, v3(r, 0, 0))
      });
    } else {
      dimAnnotations.push({ pos: v3(0, (Math.PI * r) / 2 + 0.18, 0), text: '2πr (equator)' });
      dimAnnotations.push({ pos: v3(C / 2 + 0.20, 0, 0), text: 'πr' });
    }

    return { faces: faces, dimAnnotations: dimAnnotations };
  }

  // ============================================================================
  // 9b. TRIANGULAR PRISM (v5.8) — 2 equilateral triangles + 3 rectangles.
  // Net: row of 3 rectangles (length l, width a) with a triangle hinged to
  // each short end of the middle (base) rectangle. Side rectangles fold
  // 120 degrees around their long hinges (equilateral dihedral), triangles
  // fold 90 degrees around the base ends — at t=0 every edge meets exactly:
  // triangle sides (a) land on the side rectangles' short edges (a).
  // ============================================================================

  function buildTriangularPrismMesh(solidDef, t, options) {
    var dims = (options && options.dims) ? options.dims : solidDef.dims;
    var L = dims.l;
    var a = dims.a;
    var ht = a * Math.sqrt(3) / 2; // triangle height
    var u = clamp01(t);
    var theta = (1 - u) * (2 * Math.PI / 3); // side-rectangle fold, 120deg closed
    var psi = (1 - u) * (Math.PI / 2);       // triangle fold, 90deg closed
    var faces = [];
    var rawFaces = [];

    // Subdivided rectangle from a point function pt(s, d): s along length
    // (-L/2..L/2), d across width (0..a). Edge mask strokes outer rim only.
    function pushRect(pt, normal, color, label, part) {
      var cols = 4, rows = 2;
      var midC = Math.floor(cols / 2), midR = Math.floor(rows / 2);
      rawFaces.push({
        verts: [pt(-L / 2, 0), pt(L / 2, 0), pt(L / 2, a), pt(-L / 2, a)],
        normal: normal, color: color, label: label, part: part
      });
      for (var r = 0; r < rows; r++) {
        for (var c = 0; c < cols; c++) {
          var s0 = -L / 2 + (c / cols) * L, s1 = -L / 2 + ((c + 1) / cols) * L;
          var d0 = (r / rows) * a, d1 = ((r + 1) / rows) * a;
          var isLabel = (r === midR && c === midC);
          faces.push({
            verts: [pt(s0, d0), pt(s1, d0), pt(s1, d1), pt(s0, d1)],
            normal: normal, color: color, part: part,
            label: isLabel ? label : null,
            labelPos: isLabel ? pt(0, a / 2) : null,
            strokeEdges: false,
            edgeMask: [r === 0, c === cols - 1, r === rows - 1, c === 0]
          });
        }
      }
    }

    // Base rectangle (middle of the net row), exterior facing -z.
    pushRect(function (s, d) { return v3(s, -a / 2 + d, 0); },
      v3(0, 0, -1), '#38BDF8', 'Base', 'base');
    // Side rectangle hinged on the base's top long edge (y = +a/2).
    pushRect(function (s, d) {
      return v3(s, a / 2 + d * Math.cos(theta), d * Math.sin(theta));
    }, v3(0, Math.sin(theta), -Math.cos(theta)), '#60A5FA', 'Side', 'side1');
    // Side rectangle hinged on the base's bottom long edge (y = -a/2).
    pushRect(function (s, d) {
      return v3(s, -a / 2 - d * Math.cos(theta), d * Math.sin(theta));
    }, v3(0, -Math.sin(theta), -Math.cos(theta)), '#34D399', 'Side', 'side2');

    // Triangles hinged to the base's short ends. Subdivided by midpoint
    // recursion (2 levels) so painter sorting stays clean mid-fold; the
    // edge mask keeps the true outline stroked.
    function pushTriangle(sign, color, part) {
      var A = v3(sign * L / 2, -a / 2, 0);
      var B = v3(sign * L / 2, a / 2, 0);
      var C = v3(sign * (L / 2 + ht * Math.cos(psi)), 0, ht * Math.sin(psi));
      var normal = v3(sign * Math.sin(psi), 0, -Math.cos(psi));
      rawFaces.push({
        verts: [vCopy(A), vCopy(B), vCopy(C)],
        normal: normal, color: color, label: 'Triangle', part: part
      });
      var centre = v3((A.x + B.x + C.x) / 3, 0, (A.z + B.z + C.z) / 3);
      var tris = [{ v: [A, B, C], m: [true, true, true] }];
      for (var level = 0; level < 2; level++) {
        var next = [];
        tris.forEach(function (tr) {
          var p = tr.v[0], q = tr.v[1], r2 = tr.v[2];
          var pq = vScale(vAdd(p, q), 0.5);
          var qr = vScale(vAdd(q, r2), 0.5);
          var rp = vScale(vAdd(r2, p), 0.5);
          next.push({ v: [p, pq, rp], m: [tr.m[0], false, tr.m[2]] });
          next.push({ v: [pq, q, qr], m: [tr.m[0], tr.m[1], false] });
          next.push({ v: [rp, qr, r2], m: [false, tr.m[1], tr.m[2]] });
          next.push({ v: [pq, qr, rp], m: [false, false, false] });
        });
        tris = next;
      }
      tris.forEach(function (tr, idx) {
        faces.push({
          verts: tr.v.map(vCopy), normal: normal, color: color, part: part,
          label: idx === 0 ? 'Triangle' : null,
          labelPos: idx === 0 ? vCopy(centre) : null,
          strokeEdges: false, edgeMask: tr.m
        });
      });
    }
    pushTriangle(1, '#FBBF24', 'tri1');
    pushTriangle(-1, '#F472B6', 'tri2');

    var dimAnnotations = [
      { pos: v3(0, -3 * a / 2 - 0.18, 0), text: 'l' },
      { pos: v3(L / 2 + ht + 0.18, 0, 0), text: 'a' },
      { pos: v3(-L / 2 - ht - 0.18, 0, 0), text: 'a' }
    ];
    return { faces: faces, rawFaces: rawFaces, dimAnnotations: dimAnnotations };
  }

  // ============================================================================
  // 10. UNIFIED MESH BUILDER + AUTO-CENTERING (ZERO JUMP DURING ANIMATION)
  // ============================================================================

  function buildMesh(shape, t, options) {
    var solidDef = SOLIDS[shape] || SOLIDS.cube;
    var u = clamp01(t);
    var built;

    if (
      solidDef.id === 'cube' ||
      solidDef.id === 'cuboid' ||
      solidDef.id === 'rectangular_prism' ||
      solidDef.id === 'square_prism'
    ) {
      built = buildBoxMesh(solidDef, u, options);
    } else if (solidDef.id === 'triangular_prism') {
      built = buildTriangularPrismMesh(solidDef, u, options);
    } else if (solidDef.id === 'cylinder') {
      built = buildCylinderMesh(solidDef, u, options);
    } else if (solidDef.id === 'cone') {
      built = buildConeMesh(solidDef, u, options);
    } else if (solidDef.id === 'sphere') {
      built = buildSphereLikeMesh(solidDef, u, options, false);
    } else {
      built = buildSphereLikeMesh(solidDef, u, options, true);
    }

    // Center the mesh continuously by its 3D bounding box so it never jumps
    var minX = Infinity, maxX = -Infinity;
    var minY = Infinity, maxY = -Infinity;
    var minZ = Infinity, maxZ = -Infinity;

    for (var i = 0; i < built.faces.length; i++) {
      var vs = built.faces[i].verts;
      for (var j = 0; j < vs.length; j++) {
        var p = vs[j];
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
    }

    var cx = (minX + maxX) * 0.5;
    var cy = (minY + maxY) * 0.5;
    var cz = (minZ + maxZ) * 0.5;

    for (var f = 0; f < built.faces.length; f++) {
      var faceObj = built.faces[f];
      var verts = faceObj.verts;
      for (var k = 0; k < verts.length; k++) {
        verts[k].x -= cx;
        verts[k].y -= cy;
        verts[k].z -= cz;
      }
      if (faceObj.labelPos) {
        faceObj.labelPos.x -= cx;
        faceObj.labelPos.y -= cy;
        faceObj.labelPos.z -= cz;
      }
    }

    if (built.rawFaces) {
      for (var rf = 0; rf < built.rawFaces.length; rf++) {
        var rv = built.rawFaces[rf].verts;
        for (var rk = 0; rk < rv.length; rk++) {
          rv[rk].x -= cx;
          rv[rk].y -= cy;
          rv[rk].z -= cz;
        }
      }
    }

    for (var a = 0; a < built.dimAnnotations.length; a++) {
      var ann = built.dimAnnotations[a];
      ann.pos.x -= cx;
      ann.pos.y -= cy;
      ann.pos.z -= cz;
      if (ann.lineFrom) {
        ann.lineFrom.x -= cx;
        ann.lineFrom.y -= cy;
        ann.lineFrom.z -= cz;
      }
      if (ann.lineTo) {
        ann.lineTo.x -= cx;
        ann.lineTo.y -= cy;
        ann.lineTo.z -= cz;
      }
    }

    return {
      solidDef: solidDef,
      faces: built.faces,
      rawFaces: built.rawFaces || built.faces,
      dimAnnotations: built.dimAnnotations
    };
  }

  // ============================================================================
  // 11. 3D VIEW ROTATION & PERSPECTIVE PROJECTION
  // ============================================================================

  function rotateView(p, cosX, sinX, cosY, sinY) {
    var x1 = p.x * cosY + p.z * sinY;
    var z1 = -p.x * sinY + p.z * cosY;
    var y2 = p.y * cosX - z1 * sinX;
    var z2 = p.y * sinX + z1 * cosX;
    return { x: x1, y: y2, z: z2 };
  }

  function projectPoint(p, cx, cy, scale, fov) {
    var denom = fov - p.z;
    if (denom < 0.5) denom = 0.5;
    var persp = fov / denom;
    return {
      x: cx + p.x * scale * persp,
      y: cy - p.y * scale * persp,
      z: p.z,
      persp: persp
    };
  }

  // ============================================================================
  // 12. MAIN CANVAS 2D RENDERER: draw(ctx, shape, t, rotationX, rotationY, options)
  // ============================================================================

  var LIGHT_DIR = vNorm(v3(0.32, 0.52, 0.79));

  function draw(ctx, shape, t, rotationX, rotationY, options) {
    options = options || {};
    var u = clamp01(t);
    var mesh = buildMesh(shape, u, options);

    var canvasW = ctx.canvas ? ctx.canvas.clientWidth || ctx.canvas.width : 600;
    var canvasH = ctx.canvas ? ctx.canvas.clientHeight || ctx.canvas.height : 450;
    var cx = (options.x != null) ? options.x : canvasW * 0.5;
    var cy = (options.y != null) ? options.y : canvasH * 0.5;
    var refSize = (options.size != null) ? options.size : Math.min(canvasW, canvasH);
    var scaleMul = (options.scale != null) ? options.scale : 1.0;
    // v5.7: pxScale = explicit pixels per geometry unit (board auto-fit).
    var scale = (options.pxScale != null) ? options.pxScale
      : refSize * mesh.solidDef.baseScale * scaleMul;
    var fov = 8.5;

    var showFaceLabels = (options.showFaceLabels !== false);
    var showDimLabels = (options.showDimLabels !== false);
    var edgeColor = options.edgeColor || '#1E293B';
    var edgeWidth = (options.edgeWidth != null) ? options.edgeWidth : 1.8;
    var opacity = (options.opacity != null) ? options.opacity : 1.0;
    // v5.7 theme + user-colour options (board integration).
    var faceColorsByPart = options.faceColorsByPart || null;
    var noFill = !!options.noFill;
    var dimBoxFill = options.dimBoxFill || '#FFFFFF';
    var dimBoxStroke = options.dimBoxStroke || '#CBD5E1';
    var dimTextColor = options.dimTextColor || '#0F172A';
    var dimLineColor = options.dimLineColor || '#0F172A';
    var faceLabelFront = options.faceLabelFront || '#0F172A';
    var faceLabelBack = options.faceLabelBack || '#F8FAFC';
    // v5.7 cull-pop fix: back faces fade in over t in [0, 0.12] instead of
    // appearing suddenly at t=0.002. In wireframe (noFill) they stay faintly
    // visible at all t, like hidden lines.
    var backAlpha = noFill ? 0.35 : Math.min(1, u / 0.12);

    var cosX = Math.cos(rotationX || 0);
    var sinX = Math.sin(rotationX || 0);
    var cosY = Math.cos(rotationY || 0);
    var sinY = Math.sin(rotationY || 0);

    var drawList = [];
    for (var i = 0; i < mesh.faces.length; i++) {
      var f = mesh.faces[i];
      var nRot = rotateView(f.normal, cosX, sinX, cosY, sinY);
      var isFront = (nRot.z >= 0);

      // Back faces are kept but faded (see backAlpha) — no pop at t=0.

      var projVerts = new Array(f.verts.length);
      var zSum = 0;
      var cx2 = 0;
      var cy2 = 0;

      for (var j = 0; j < f.verts.length; j++) {
        var rPt = rotateView(f.verts[j], cosX, sinX, cosY, sinY);
        var p2 = projectPoint(rPt, cx, cy, scale, fov);
        projVerts[j] = p2;
        zSum += rPt.z;
        cx2 += p2.x;
        cy2 += p2.y;
      }

      var count = f.verts.length;
      var lx2 = cx2 / count;
      var ly2 = cy2 / count;
      if (f.label && f.labelPos) {
        var lpRot = rotateView(f.labelPos, cosX, sinX, cosY, sinY);
        var lp2 = projectPoint(lpRot, cx, cy, scale, fov);
        lx2 = lp2.x;
        ly2 = lp2.y;
      }

      var shadeN = isFront ? nRot : vScale(nRot, -1);
      var diff = Math.max(0, vDot(shadeN, LIGHT_DIR));
      var lightFactor = isFront ? (0.80 + 0.24 * diff) : (0.66 + 0.20 * diff);
      var baseColor = (faceColorsByPart && f.part && faceColorsByPart[f.part])
        ? faceColorsByPart[f.part] : f.color;

      drawList.push({
        projVerts: projVerts,
        // v5.8: small front-face depth bias — when a net is nearly flat
        // the underside faces are near-coplanar with the top faces and
        // their sort order flipped frame to frame (visible shaking past
        // 50% open). Front faces now win near-ties deterministically.
        zAvg: zSum / count + (isFront ? 0.02 : -0.02),
        lx2: lx2,
        ly2: ly2,
        fill: shadeHex(baseColor, lightFactor),
        alpha: isFront ? 1 : backAlpha,
        label: f.label,
        nRotZ: nRot.z,
        isFront: isFront,
        strokeEdges: f.strokeEdges,
        edgeMask: f.edgeMask
      });
    }

    // Painter's Algorithm: sort back-to-front (smaller z drawn first)
    drawList.sort(function (a, b) {
      return a.zAvg - b.zAvg;
    });

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (var d = 0; d < drawList.length; d++) {
      var item = drawList[d];
      var pv = item.projVerts;
      if (pv.length < 3) continue;

      // 1) Fill polygon
      ctx.beginPath();
      ctx.moveTo(pv[0].x, pv[0].y);
      for (var k = 1; k < pv.length; k++) {
        ctx.lineTo(pv[k].x, pv[k].y);
      }
      ctx.closePath();

      if (!noFill && item.alpha > 0) {
        ctx.globalAlpha = opacity * item.alpha;
        ctx.fillStyle = item.fill;
        ctx.fill();

        // Same-colour hairline eliminates subpixel cracks between subdivided patches
        ctx.strokeStyle = item.fill;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      // 2) Crisp outer / fold edges only. v5.9 lines-only: hidden
      // (back-face) edges are dashed so the skeleton reads clearly;
      // front edges stay solid. Works closed, half-open and net.
      ctx.globalAlpha = 0.94 * item.alpha;
      ctx.strokeStyle = edgeColor;
      ctx.lineWidth = edgeWidth;
      if (noFill && !item.isFront) ctx.setLineDash([6, 5]);
      else ctx.setLineDash([]);

      if (item.strokeEdges) {
        ctx.stroke();
      } else if (item.edgeMask) {
        for (var e = 0; e < pv.length; e++) {
          if (item.edgeMask[e]) {
            var next = (e + 1) % pv.length;
            ctx.beginPath();
            ctx.moveTo(pv[e].x, pv[e].y);
            ctx.lineTo(pv[next].x, pv[next].y);
            ctx.stroke();
          }
        }
      }

      ctx.setLineDash([]);
    }
    // 3) Face labels in a SECOND pass (v6.2): drawn after every face
    // so a neighbouring face can never paint over half the writing
    // (Top -> "op" when rotating). Font shrinks to fit the face's
    // projected width so the whole word stays inside the face.
    if (showFaceLabels) {
      for (var d2 = 0; d2 < drawList.length; d2++) {
        var it2 = drawList[d2];
        if (!it2.label || Math.abs(it2.nRotZ) <= 0.22) continue;
        var fs = (options.faceLabelPx != null) ? options.faceLabelPx
          : Math.max(10, Math.min(14, Math.round(refSize * 0.025)));
        var minX = Infinity, maxX = -Infinity;
        for (var pvI = 0; pvI < it2.projVerts.length; pvI++) {
          minX = Math.min(minX, it2.projVerts[pvI].x);
          maxX = Math.max(maxX, it2.projVerts[pvI].x);
        }
        ctx.font = '600 ' + fs + 'px system-ui, -apple-system, sans-serif';
        var tw2 = ctx.measureText(it2.label).width;
        var fitW = Math.max(10, (maxX - minX) * 0.92);
        if (tw2 > fitW) {
          fs = Math.max(6, fs * fitW / tw2);
          ctx.font = '600 ' + fs + 'px system-ui, -apple-system, sans-serif';
        }
        ctx.globalAlpha = Math.min(0.95, (Math.abs(it2.nRotZ) - 0.18) * 1.6) * it2.alpha;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = it2.isFront ? faceLabelFront : faceLabelBack;
        ctx.fillText(it2.label, it2.lx2, it2.ly2);
      }
    }

    // 4) Textbook dimension labels (fade in smoothly as net opens: t > 0.72)
    if (showDimLabels && u > 0.72 && mesh.dimAnnotations.length > 0) {
      var dimAlpha = Math.min(1, (u - 0.72) / 0.24);
      var dimFont = (options.dimLabelPx != null) ? options.dimLabelPx
        : Math.max(11, Math.min(15, Math.round(refSize * 0.027)));
      ctx.font = 'italic 700 ' + dimFont + 'px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (var m = 0; m < mesh.dimAnnotations.length; m++) {
        var ann = mesh.dimAnnotations[m];
        // v6.2: single-letter edge labels (a/l/b/h) removed — Rahul
        // does not need them; 2πr / angle labels stay.
        if (!ann.text || ann.text.length < 2) continue;

        if (ann.lineFrom && ann.lineTo) {
          var rFrom = projectPoint(rotateView(ann.lineFrom, cosX, sinX, cosY, sinY), cx, cy, scale, fov);
          var rTo = projectPoint(rotateView(ann.lineTo, cosX, sinX, cosY, sinY), cx, cy, scale, fov);
          ctx.globalAlpha = dimAlpha * 0.85;
          ctx.strokeStyle = dimLineColor;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(rFrom.x, rFrom.y);
          ctx.lineTo(rTo.x, rTo.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        var pt = projectPoint(rotateView(ann.pos, cosX, sinX, cosY, sinY), cx, cy, scale, fov);
        var textW = ctx.measureText(ann.text).width;
        var padX = 6;
        var padY = 3;
        var boxW = textW + padX * 2;
        var boxH = dimFont + padY * 2;

        ctx.globalAlpha = dimAlpha * 0.94;
        ctx.fillStyle = dimBoxFill;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(pt.x - boxW / 2, pt.y - boxH / 2, boxW, boxH, 6);
        } else {
          ctx.rect(pt.x - boxW / 2, pt.y - boxH / 2, boxW, boxH);
        }
        ctx.fill();
        ctx.strokeStyle = dimBoxStroke;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.globalAlpha = dimAlpha;
        ctx.fillStyle = dimTextColor;
        ctx.fillText(ann.text, pt.x, pt.y + 0.5);
      }
    }

    // 5) v5.7: hidden dashed edges + vertex labels for closed boxes
    // (preserved from the board's previous 3D renderer). rawFaces carry
    // the 6 logical faces; an edge is hidden when both adjacent faces
    // face away from the viewer.
    if ((options.hiddenEdges || options.vertexLabels) && mesh.rawFaces &&
        mesh.rawFaces.length === 6 && mesh.rawFaces[0].canonical) {
      var edgeMap = {};
      var vertMap = {};
      for (var rf = 0; rf < mesh.rawFaces.length; rf++) {
        var raw = mesh.rawFaces[rf];
        var rn = rotateView(raw.normal, cosX, sinX, cosY, sinY);
        var rawVisible = rn.z >= 0;
        for (var vi = 0; vi < raw.verts.length; vi++) {
          var v0 = raw.verts[vi];
          var v1 = raw.verts[(vi + 1) % raw.verts.length];
          var key = [v0, v1].map(function (p) {
            return p.x.toFixed(3) + ',' + p.y.toFixed(3) + ',' + p.z.toFixed(3);
          }).sort().join('|');
          if (!edgeMap[key]) edgeMap[key] = { a: v0, b: v1, anyVisible: rawVisible };
          else edgeMap[key].anyVisible = edgeMap[key].anyVisible || rawVisible;
          var vk = v0.x.toFixed(3) + ',' + v0.y.toFixed(3) + ',' + v0.z.toFixed(3);
          if (!vertMap[vk]) vertMap[vk] = v0;
        }
      }
      if (options.hiddenEdges) {
        ctx.save();
        ctx.setLineDash(options.hiddenDash || [6, 5]);
        ctx.strokeStyle = options.hiddenEdgeColor || '#64748B';
        ctx.lineWidth = edgeWidth;
        ctx.globalAlpha = 0.9;
        Object.keys(edgeMap).forEach(function (k) {
          var e = edgeMap[k];
          if (e.anyVisible) return;
          var pa = projectPoint(rotateView(e.a, cosX, sinX, cosY, sinY), cx, cy, scale, fov);
          var pb = projectPoint(rotateView(e.b, cosX, sinX, cosY, sinY), cx, cy, scale, fov);
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.stroke();
        });
        ctx.restore();
      }
      if (options.vertexLabels) {
        var verts = Object.keys(vertMap).map(function (k) { return vertMap[k]; });
        verts.sort(function (a, b) { return (b.y - a.y) || (b.z - a.z) || (a.x - b.x); });
        var letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        ctx.save();
        ctx.font = '600 ' + ((options.vertexLabelPx != null) ? options.vertexLabelPx : 13) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = options.vertexLabelColor || '#B45309';
        ctx.globalAlpha = 1;
        verts.forEach(function (v, idx) {
          var p = projectPoint(rotateView(v, cosX, sinX, cosY, sinY), cx, cy, scale, fov);
          var dx = p.x - cx, dy = p.y - cy;
          var len = Math.hypot(dx, dy) || 1;
          var off = (options.vertexLabelOffset != null) ? options.vertexLabelOffset : 14;
          ctx.fillText(letters[idx] || ('V' + (idx + 1)), p.x + (dx / len) * off, p.y + (dy / len) * off);
        });
        ctx.restore();
      }
    }

    ctx.restore();
  }

  return {
    SOLIDS: SOLIDS,
    NETS: NETS,
    easeInOutCubic: easeInOutCubic,
    boxFoldAngle: boxFoldAngle,
    buildMesh: buildMesh,
    draw: draw,
    rotateView: rotateView,
    projectPoint: projectPoint
  };
})();
  // @geo-solids-3d-end

  // Board kind -> engine id. Unknown kinds return null at this mapping
  // layer (never silently become a cube — vet fix 7).
  const S3D_ENGINE_KIND = {
    cube: 'cube', cuboid: 'cuboid', triPrism: 'triangular_prism',
    // v5.8: rect/square prism left the menu (Rahul) but saved boards
    // containing them still render exactly as before.
    rectPrism: 'rectangular_prism', squarePrism: 'square_prism',
    cylinder: 'cylinder', cone: 'cone',
    sphere: 'sphere', hemisphere: 'hemisphere'
  };
  // Proportions (geometry units). Prisms lie down like v5.6 but now read
  // clearly apart: cuboid tall (h=1), rectangular prism a flat slab
  // (h=0.65, all sides different), square prism with obvious square
  // ends (b=h=0.75) and its long axis across.
  const S3D_ENGINE_DIMS = {
    cube: { l: 1, b: 1, h: 1 },
    cuboid: { l: 1.5, b: 0.75, h: 1 },
    rectPrism: { l: 1.6, b: 0.9, h: 0.65 },
    squarePrism: { l: 1.5, b: 0.75, h: 0.75 },
    triPrism: { l: 1.4, a: 0.9 },
    cylinder: { r: 0.5, h: 1.2 },
    cone: { r: 0.5, h: 1.2 },
    sphere: { r: 0.5 },
    hemisphere: { r: 0.5 }
  };
  // Auto-fit scale (px per geometry unit, as a multiple of obj.size):
  // [closed, fully open]. Closed shapes render ~1.0 x size across; open
  // nets ~2.3 x size across — never tiny, never clipping their bounds.
  // The scale interpolates geometrically with the eased open amount, so
  // there is no size jump at any point of the animation.
  const S3D_ENGINE_SCALE = {
    cube: [0.60, 0.46], cuboid: [0.51, 0.37], rectPrism: [0.53, 0.36],
    squarePrism: [0.55, 0.38], triPrism: [0.75, 0.55],
    cylinder: [0.65, 0.72], cone: [0.77, 0.95],
    sphere: [0.97, 0.73], hemisphere: [0.97, 0.73]
  };
  // Board face-colour keys -> engine part names.
  const S3D_PART_FOR_FACE = {
    F: 'Front', B: 'Back', R: 'Right', L: 'Left', T: 'Top', Bo: 'Bottom',
    side: 'side', top: 'top', bottom: 'bottom', base: 'base',
    all: 'all', dome: 'dome',
    side1: 'side1', side2: 'side2', tri1: 'tri1', tri2: 'tri2'
  };
  const S3D_FACE_FOR_PART = {
    Front: 'F', Back: 'B', Right: 'R', Left: 'L', Top: 'T', Bottom: 'Bo',
    side: 'side', top: 'top', bottom: 'bottom', base: 'base',
    all: 'all', dome: 'dome',
    side1: 'side1', side2: 'side2', tri1: 'tri1', tri2: 'tri2'
  };

  // Resolved engine spec for a board 3D object, or null for unknown kind.
  function s3dEngineSpec(obj) {
    if (!obj || !S3D_ENGINE_KIND[obj.kind]) return null;
    const size = obj.size || 150;
    const rawT = Math.max(0, Math.min(1, obj.openT || 0));
    const t = S3D.smooth(rawT); // eased ends, like the old renderer
    const sc = S3D_ENGINE_SCALE[obj.kind];
    let scale = size * Math.exp(Math.log(sc[0]) * (1 - t) + Math.log(sc[1]) * t);
    let dims = S3D_ENGINE_DIMS[obj.kind];
    if (obj.dimsCm) {
      // v6.1 manual dimensions: exact proportions from typed cm.
      // v6.5: dims are NORMALISED to the engine's old extent and
      // the px scale is left alone — same on-board size and same
      // proportions, but the engine perspective (fov 8.5) no
      // longer distorts cm-sized nets (cone base circle looked
      // too big beside its sector when rotated toward camera).
      const nd = VOL.normalizedEngineDims(obj);
      if (nd) dims = nd.dims;
    }
    return {
      engineKind: S3D_ENGINE_KIND[obj.kind],
      dims: dims,
      // Board netIndex is 0-based, engine is 1-based.
      netIndex: (((obj.netIndex || 0) % 11) + 11) % 11 + 1,
      t: t,
      rawT: rawT,
      rotX: 0.42 + (obj.elevation || 0),
      rotY: obj.azimuth || 0,
      scale: scale,
      size: size
    };
  }

  function s3dFaceColorsByPart(obj) {
    const colors = obj.faceColors || {};
    const out = {};
    Object.keys(colors).forEach((name) => {
      const part = S3D_PART_FOR_FACE[name];
      if (part && colors[name]) out[part] = colors[name];
    });
    return out;
  }


  // v5.8 anti-shake anchoring. The engine centres the 3D bounding box,
  // but the PROJECTED bounding-box centre still wanders as a solid opens
  // (measured up to ~36 px at size 150, reversing direction just past
  // 50% open — Rahul's "shaking after 50%"). Fix: shift the drawing so
  // the projected bbox centre stays on the shape's centre, using a
  // kernel-smoothed offset sampled across openT (exact offset would
  // reintroduce jitter when the extremal vertex switches). Result:
  // centre stays within ~1.5 px through the whole open/close.
  let s3dOffsetCache = { key: null, off: { x: 0, y: 0 } };
  function s3dProjectedCentre(obj, rawT) {
    const probe = Object.assign({}, obj, { openT: rawT });
    const spec = s3dEngineSpec(probe);
    if (!spec) return { x: 0, y: 0 };
    const mesh = GeoSolids3D.buildMesh(spec.engineKind, spec.t, {
      netIndex: spec.netIndex, dims: spec.dims
    });
    const cosX = Math.cos(spec.rotX), sinX = Math.sin(spec.rotX);
    const cosY = Math.cos(spec.rotY), sinY = Math.sin(spec.rotY);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const f of mesh.faces) {
      for (const v of f.verts) {
        const r = GeoSolids3D.rotateView(v, cosX, sinX, cosY, sinY);
        const pt = GeoSolids3D.projectPoint(r, 0, 0, spec.scale, 8.5);
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  }
  function s3dScreenOffset(obj) {
    const spec = s3dEngineSpec(obj);
    if (!spec) return { x: 0, y: 0 };
    const key = [obj.kind, spec.size, spec.rawT, spec.netIndex,
      obj.azimuth || 0, obj.elevation || 0,
      JSON.stringify(obj.dimsCm || {})].join('|');
    if (s3dOffsetCache.key === key) return s3dOffsetCache.off;
    const deltas = [-0.03, -0.02, -0.01, 0, 0.01, 0.02, 0.03];
    const weights = [1, 2, 3, 4, 3, 2, 1];
    let ox = 0, oy = 0, wSum = 0;
    deltas.forEach((d, i) => {
      const c = s3dProjectedCentre(obj, Math.max(0, Math.min(1, spec.rawT + d)));
      ox += weights[i] * c.x;
      oy += weights[i] * c.y;
      wSum += weights[i];
    });
    const off = { x: -ox / wSum, y: -oy / wSum };
    s3dOffsetCache = { key: key, off: off };
    return off;
  }

  // Hit polygons for a 3D shape (shape-local coords): [{name, pts}],
  // front-most first so the first hit wins. Built from the real engine
  // mesh projected exactly as drawn, so hit area and selection bounds
  // always match the picture at any open amount / spin. Memoised on the
  // object's visual state (bounds are asked for every render).
  let s3dHitCache = { key: null, polys: [] };
  function shape3dHitPolys(obj) {
    const spec = s3dEngineSpec(obj);
    if (!spec) return [];
    const key = [obj.kind, spec.size, spec.rawT, spec.netIndex,
      obj.azimuth || 0, obj.elevation || 0,
      JSON.stringify(obj.dimsCm || {})].join('|');
    if (s3dHitCache.key === key) return s3dHitCache.polys;
    const mesh = GeoSolids3D.buildMesh(spec.engineKind, spec.t, {
      netIndex: spec.netIndex, dims: spec.dims
    });
    const cosX = Math.cos(spec.rotX), sinX = Math.sin(spec.rotX);
    const cosY = Math.cos(spec.rotY), sinY = Math.sin(spec.rotY);
    const polys = mesh.faces.map((f) => {
      let zSum = 0;
      const pts = f.verts.map((v) => {
        const r = GeoSolids3D.rotateView(v, cosX, sinX, cosY, sinY);
        zSum += r.z;
        const p = GeoSolids3D.projectPoint(r, 0, 0, spec.scale, 8.5);
        return [p.x, p.y];
      });
      return {
        name: S3D_FACE_FOR_PART[f.part] || f.part,
        pts: pts,
        zAvg: zSum / f.verts.length
      };
    });
    const off = s3dScreenOffset(obj); // v5.8: hit area matches anchored drawing
    for (const p of polys) for (const pt of p.pts) { pt[0] += off.x; pt[1] += off.y; }
    polys.sort((a, b) => b.zAvg - a.zAvg); // closest first
    s3dHitCache = { key: key, polys: polys };
    return polys;
  }

  function shape3dBounds(obj) {
    const polys = shape3dHitPolys(obj);
    if (!polys.length) return { x: obj.x - 75, y: obj.y - 75, w: 150, h: 150, rotation: 0 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of polys) {
      for (const pt of p.pts) {
        minX = Math.min(minX, pt[0]); minY = Math.min(minY, pt[1]);
        maxX = Math.max(maxX, pt[0]); maxY = Math.max(maxY, pt[1]);
      }
    }
    const m = 14; // margin so the selection box clears the shape
    return { x: obj.x + minX - m, y: obj.y + minY - m, w: (maxX - minX) + m * 2, h: (maxY - minY) + m * 2, rotation: 0 };
  }

  // Face/part name at a shape-local point, or null.
  function hitShape3dFace(obj, lx, ly) {
    const polys = shape3dHitPolys(obj);
    for (const p of polys) {
      if (S3D.pointInPoly(lx, ly, p.pts)) return p.name;
    }
    return null;
  }
  // {obj, name} for the top-most 3D shape under a world point, or null.
  function hitShape3dFaceAt(wx, wy) {
    for (let i = (board.shapes3d || []).length - 1; i >= 0; i--) {
      const s3 = board.shapes3d[i];
      const name = hitShape3dFace(s3, wx - s3.x, wy - s3.y);
      if (name) return { obj: s3, name: name };
    }
    return null;
  }

  // v5.8: every 3D shape under a world point, top-most first — used to
  // cycle selection through overlapping shapes.
  function hitShape3dStack(wx, wy) {
    const stack = [];
    for (let i = (board.shapes3d || []).length - 1; i >= 0; i--) {
      const s3 = board.shapes3d[i];
      if (hitShape3dFace(s3, wx - s3.x, wy - s3.y)) stack.push(s3);
    }
    return stack;
  }

  // ---- Drawing (v5.7 engine) ----
  // Draws into the current ctx, already translated to the shape centre
  // in world coords. themeOverride ('light') is used for PDF export.
  function drawShape3dEngine(targetCtx, obj, themeOverride, zoom) {
    const spec = s3dEngineSpec(obj);
    if (!spec) return;
    const dark = (themeOverride || currentTheme) === 'dark';
    const isBox = S3D.isBoxKind(obj.kind);
    const closed = spec.rawT < 0.02;
    const selected = !themeOverride && selectedObject &&
      selectedObject.category === 'shape3d' && selectedObject.id === obj.id;
    const off = s3dScreenOffset(obj); // v5.8 anti-shake anchoring
    GeoSolids3D.draw(targetCtx, spec.engineKind, spec.t, spec.rotX, spec.rotY, {
      x: off.x, y: off.y,
      size: spec.size,
      pxScale: spec.scale,
      netIndex: spec.netIndex,
      dims: spec.dims,
      edgeColor: dark ? '#e2e8f0' : '#1e293b',
      edgeWidth: 1.8 / zoom,
      faceColorsByPart: s3dFaceColorsByPart(obj),
      noFill: !!obj.noFill,
      // Face labels always, except on a selected closed box where the
      // A/B/C vertex labels take their place (less clutter).
      // v5.9: lines-only = skeleton only, no face/dimension labels.
      showFaceLabels: !obj.noFill && !(isBox && closed && selected),
      showDimLabels: !obj.noFill,
      faceLabelPx: 12 / zoom,
      dimLabelPx: 13 / zoom,
      dimBoxFill: dark ? '#1e293b' : '#ffffff',
      dimBoxStroke: dark ? '#475569' : '#cbd5e1',
      dimTextColor: dark ? '#f8fafc' : '#0f172a',
      dimLineColor: dark ? '#e2e8f0' : '#0f172a',
      faceLabelFront: '#0f172a',
      faceLabelBack: '#f8fafc',
      hiddenEdges: isBox && closed,
      hiddenEdgeColor: dark ? '#94a3b8' : '#64748b',
      hiddenDash: [6 / zoom, 5 / zoom],
      vertexLabels: isBox && closed && selected,
      vertexLabelPx: 13 / zoom,
      vertexLabelOffset: 14 / zoom,
      vertexLabelColor: dark ? '#fbbf24' : '#b45309'
    });
  }

  // ---------------------------------------------------------
  // v6.1 VOLUME animations (3D). State rides on the object as
  // obj.volAnim {mode, t, playing, speed} and syncs via
  // the existing shape3d_update: teacher sends throttled
  // progress (~150ms); students advance locally from synced t.
  // Formula is revealed last (t > 0.85). v6.2: no prediction
  // pauses — animations run straight through.
  // ---------------------------------------------------------
  const volAnimClock = new Map();
  const volAnimSyncAt = new Map();

  function volDuration(mode) {
    return (mode === 'pour' || mode === 'cubes') ? 9000 : 7500;
  }

  function tickVolumeAnimations() {
    const now = performance.now();
    let anyPlaying = false;
    for (const obj of (board.shapes3d || [])) {
      const a = obj.volAnim;
      if (!a || !a.mode || !a.playing) continue;
      anyPlaying = true;
      const last = volAnimClock.get(obj.id) || now;
      volAnimClock.set(obj.id, now);
      const dt = Math.min(100, now - last);
      const dir = a.dir === -1 ? -1 : 1; // v6.3 Reroll
      let t = Math.max(0, Math.min(1, (a.t || 0) + dir * dt * (a.speed || 1) / volDuration(a.mode)));
      a.t = t;
      if ((dir > 0 && t >= 1) || (dir < 0 && t <= 0)) {
        a.playing = false;
        if (isTeacher()) {
          window.BoardSync.send('shape3d_update', obj);
          scheduleCloudSave();
        }
        refreshShape3dControls();
      } else if (isTeacher() && now - (volAnimSyncAt.get(obj.id) || 0) > 150) {
        volAnimSyncAt.set(obj.id, now);
        window.BoardSync.send('shape3d_update', obj);
      }
    }
    return anyPlaying;
  }

  function volSetAnim(obj, patch) {
    obj.volAnim = Object.assign({ mode: null, t: 0, playing: false, speed: 1 },
      obj.volAnim || {}, patch);
    volAnimClock.set(obj.id, performance.now());
    window.BoardSync.send('shape3d_update', obj);
    scheduleCloudSave();
    refreshShape3dControls();
    requestRender();
  }

  // v6.3 volume labels: pill with background, centre clamped inside
  // the demo box so nothing clips on a 360px phone (vet fix).
  function volPill(text, x, y, box, size, accent) {
    ctx.save();
    ctx.font = '700 ' + (size || 14) + 'px Inter, sans-serif';
    const tw = ctx.measureText(text).width;
    const bw = tw + 18, bh = (size || 14) + 12;
    const cxp = box ? VOL.clampPillCentre(x, bw / 2, box.x, box.w) : x;
    ctx.beginPath();
    ctx.roundRect(cxp - bw / 2, y - bh / 2, bw, bh, 8);
    ctx.fillStyle = currentTheme === 'dark' ? 'rgba(15,23,42,0.90)' : 'rgba(255,255,255,0.94)';
    ctx.fill();
    ctx.strokeStyle = accent || (currentTheme === 'dark' ? 'rgba(148,163,184,0.5)' : '#cbd5e1');
    ctx.lineWidth = accent ? 1.8 : 1.2;
    ctx.stroke();
    ctx.fillStyle = accent || (currentTheme === 'dark' ? '#f1f5f9' : '#0f172a');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cxp, y + 0.5);
    ctx.restore();
    return cxp;
  }
  function volLabel(text, x, y, size, color) {
    ctx.save();
    ctx.font = '700 ' + (size || 15) + 'px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = currentTheme === 'dark' ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.9)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color || (currentTheme === 'dark' ? '#f1f5f9' : '#0f172a');
    ctx.fillText(text, x, y);
    ctx.restore();
  }
  // Ruler edge with cm ticks + label pill (lab idea, canvas labels).
  function volRuler(x1, y1, x2, y2, ticksCm, label, box, accent) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const col = accent || (currentTheme === 'dark' ? '#cbd5e1' : '#475569');
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = accent ? 2.2 : 1.4;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    const steps = Math.max(1, Math.floor(ticksCm));
    for (let i = 0; i <= steps; i++) {
      const f = Math.min(1, i / ticksCm);
      const tx = x1 + dx * f, ty = y1 + dy * f;
      const tl = (i === 0 || i === steps) ? 6 : 3.5;
      ctx.beginPath();
      ctx.moveTo(tx - nx * tl / 2, ty - ny * tl / 2);
      ctx.lineTo(tx + nx * tl / 2, ty + ny * tl / 2);
      ctx.stroke();
    }
    ctx.restore();
    volPill(label, (x1 + x2) / 2 + nx * 18, (y1 + y2) / 2 + ny * 18, box, 12, accent);
  }
  function shadeVol(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const cl = (v) => Math.max(0, Math.min(255, v));
    const r = cl((n >> 16) + amt), g = cl(((n >> 8) & 255) + amt), b = cl((n & 255) + amt);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  // Bevelled wooden block (partial cuts allowed: dx,dy,dz are
  // fractions of the cell). Iso: x right, y depth up-right, z up.
  function volWoodBlock(ox, oy, cell, i, j, k, dx, dy, dz, lift, glow, partial) {
    const ddx = cell * 0.45, ddy = -cell * 0.26;
    const P = (a, b, c) => [ox + (i + a * dx) * cell + (j + b * dy) * ddx,
      oy - (k + c * dz + lift) * cell + (j + b * dy) * ddy];
    const topC = glow ? '#fde68a' : (partial ? '#fed7aa' : '#f6c989');
    const frontC = glow ? '#f59e0b' : (partial ? '#fdba74' : '#d99b52');
    const sideC = glow ? '#d97706' : (partial ? '#fb923c' : '#b87933');
    const faces = [
      [[P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)], frontC],
      [[P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)], sideC],
      [[P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)], topC]
    ];
    for (const [pts, col] of faces) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let n = 1; n < 4; n++) ctx.lineTo(pts[n][0], pts[n][1]);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = 'rgba(69,26,3,0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (cell > 16) { // bevel highlight on top face
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      const a = P(0.1, 0.1, 1), b = P(0.9, 0.1, 1);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.restore();
    }
  }
  // Graduated glass cylinder with meniscus, bubbles, ripples.
  // fillFrac is exact; graduations [{frac,label}] labels clamped.
  function volGlassCylinder(cx, baseY, rPx, hPx, fillFrac, opts) {
    opts = opts || {};
    const ry = Math.max(6, rPx * 0.32);
    const topY = baseY - hPx;
    const fill = Math.max(0, Math.min(1, fillFrac || 0));
    const surfY = baseY - hPx * fill;
    const dark = currentTheme === 'dark';
    ctx.save();
    // floor shadow
    ctx.beginPath();
    ctx.ellipse(cx, baseY + 4, rPx * 1.05, ry * 0.7, 0, 0, Math.PI * 2);
    ctx.fillStyle = dark ? 'rgba(2,6,23,0.42)' : 'rgba(15,23,42,0.16)';
    ctx.fill();
    // back glass
    ctx.fillStyle = dark ? 'rgba(186,230,253,0.07)' : 'rgba(14,116,144,0.07)';
    ctx.fillRect(cx - rPx, topY, rPx * 2, hPx);
    if (fill > 0.002) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - rPx + 1, surfY);
      ctx.lineTo(cx - rPx + 1, baseY);
      ctx.ellipse(cx, baseY, rPx - 1, ry * 0.85, 0, Math.PI, 0, true);
      ctx.lineTo(cx + rPx - 1, surfY);
      ctx.closePath();
      const grad = ctx.createLinearGradient(cx - rPx, surfY, cx + rPx, baseY);
      if (opts.hue === 'violet') {
        grad.addColorStop(0, 'rgba(167,139,250,0.82)');
        grad.addColorStop(1, 'rgba(91,33,182,0.92)');
      } else {
        grad.addColorStop(0, 'rgba(56,189,248,0.82)');
        grad.addColorStop(0.5, 'rgba(14,165,233,0.88)');
        grad.addColorStop(1, 'rgba(3,105,161,0.92)');
      }
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.clip();
      // capped rising bubbles
      const waterH = baseY - surfY;
      if (waterH > 14 && opts.active) {
        for (let i = 0; i < 6; i++) {
          const cyc = ((opts.time || 0) * (0.25 + (i % 3) * 0.07) + i * 0.17) % 1;
          const by = baseY - cyc * (waterH - 4);
          const bx = cx - rPx + rPx * 2 * (0.18 + ((i * 37) % 64) / 100);
          ctx.beginPath();
          ctx.arc(bx, by, 1.4 + (i % 2) * 0.8, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      ctx.restore();
      // meniscus surface + ripples
      ctx.beginPath();
      ctx.ellipse(cx, surfY, rPx - 1, ry * 0.82, 0, 0, Math.PI * 2);
      ctx.fillStyle = opts.hue === 'violet' ? 'rgba(221,214,254,0.85)' : 'rgba(147,235,255,0.85)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (opts.active) {
        for (let k = 0; k < 2; k++) {
          const rp = (((opts.time || 0) * 2 + k * 0.5) % 1);
          ctx.save();
          ctx.globalAlpha = (1 - rp) * 0.85;
          ctx.beginPath();
          ctx.ellipse(cx, surfY, 3 + rp * rPx * 0.7,
            Math.max(1, (3 + rp * rPx * 0.7) * 0.26), 0, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    // graduations (labels clamped inside demo box)
    if (opts.graduations) {
      ctx.font = '700 11px Inter, sans-serif';
      ctx.textBaseline = 'middle';
      for (const g of opts.graduations) {
        const gy = baseY - hPx * g.frac;
        ctx.strokeStyle = dark ? 'rgba(203,235,255,0.75)' : 'rgba(15,23,42,0.6)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(cx + rPx - 12, gy); ctx.lineTo(cx + rPx - 1, gy);
        ctx.stroke();
        if (g.label) {
          const tw = ctx.measureText(g.label).width;
          let lx = cx + rPx + 6;
          if (opts.box) lx = Math.min(lx, opts.box.x + opts.box.w - tw - 8);
          ctx.textAlign = 'left';
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = dark ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.9)';
          ctx.strokeText(g.label, lx, gy);
          ctx.fillStyle = dark ? '#f1f5f9' : '#0f172a';
          ctx.fillText(g.label, lx, gy);
        }
      }
    }
    // front glass outlines + refraction sheen
    ctx.strokeStyle = opts.accent || (dark ? 'rgba(203,235,255,0.8)' : 'rgba(15,23,42,0.55)');
    ctx.lineWidth = opts.accent ? 2.2 : 1.7;
    ctx.beginPath();
    ctx.moveTo(cx - rPx, topY); ctx.lineTo(cx - rPx, baseY);
    ctx.moveTo(cx + rPx, topY); ctx.lineTo(cx + rPx, baseY);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, baseY, rPx, ry * 0.85, 0, 0, Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, topY, rPx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.65)';
    ctx.fillRect(cx - rPx + 5, topY + ry * 0.6, Math.max(3, rPx * 0.12), hPx - ry * 1.1);
    ctx.restore();
    if (opts.label) volPill(opts.label, cx, baseY + 24, opts.box, 13);
    return { surfY: surfY, topY: topY };
  }
  // Steel tap with narrowing stream (continuity) into a surface.
  function volTap(spoutX, topY, scale, openAmt, flowAmt, surfaceY, time) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const steel = ctx.createLinearGradient(spoutX - 30 * scale, topY - 4, spoutX - 30 * scale, topY + 10);
    steel.addColorStop(0, '#cbd5e1');
    steel.addColorStop(0.5, '#64748b');
    steel.addColorStop(1, '#94a3b8');
    ctx.strokeStyle = steel;
    ctx.lineWidth = 8.5 * scale;
    ctx.beginPath();
    ctx.moveTo(spoutX - 30 * scale, topY);
    ctx.lineTo(spoutX, topY);
    ctx.lineTo(spoutX, topY + 17 * scale);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 1.8 * scale;
    ctx.beginPath();
    ctx.moveTo(spoutX - 27 * scale, topY - 2 * scale);
    ctx.lineTo(spoutX - 2 * scale, topY - 2 * scale);
    ctx.stroke();
    ctx.save();
    ctx.translate(spoutX - 16 * scale, topY - 6 * scale);
    ctx.rotate(-openAmt * 0.65);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 3.2 * scale;
    ctx.beginPath();
    ctx.moveTo(-9 * scale, 0); ctx.lineTo(9 * scale, 0);
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath(); ctx.arc(0, 0, 3 * scale, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (flowAmt > 0.02 && surfaceY > topY + 18 * scale) {
      const startY = topY + 17 * scale;
      const wTop = 3.4 * scale * flowAmt, wBot = 1.5 * scale * flowAmt;
      const sway = Math.sin((time || 0) * 7) * 1.4 * scale;
      ctx.globalAlpha = Math.max(0, Math.min(1, flowAmt));
      const sg = ctx.createLinearGradient(spoutX, startY, spoutX, surfaceY);
      sg.addColorStop(0, 'rgba(186,230,253,0.92)');
      sg.addColorStop(1, 'rgba(56,189,248,0.85)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(spoutX - wTop, startY);
      ctx.quadraticCurveTo(spoutX - wTop * 0.7 + sway,
        startY + (surfaceY - startY) * 0.5, spoutX - wBot, surfaceY);
      ctx.lineTo(spoutX + wBot, surfaceY);
      ctx.quadraticCurveTo(spoutX + wTop * 0.7 + sway,
        startY + (surfaceY - startY) * 0.5, spoutX + wTop, startY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  // Glass cone (apex down, open rim up) that can tilt to pour.
  // Fill height follows cube-root of volume fraction.
  function volGlassCone(cx, topY, w, h, fillFrac, tiltRad) {
    ctx.save();
    ctx.translate(cx, topY);
    ctx.rotate(tiltRad || 0);
    const rx = w / 2, ry = Math.max(5, w * 0.14);
    const dark = currentTheme === 'dark';
    if (fillFrac > 0.005) {
      const hRatio = Math.cbrt(Math.max(0, Math.min(1, fillFrac)));
      const surfY = h * (1 - hRatio);
      const surfRx = rx * hRatio, surfRy = ry * hRatio;
      ctx.beginPath();
      ctx.moveTo(-surfRx, surfY);
      ctx.lineTo(0, h);
      ctx.lineTo(surfRx, surfY);
      ctx.closePath();
      const g = ctx.createLinearGradient(-surfRx, surfY, surfRx, h);
      g.addColorStop(0, 'rgba(56,189,248,0.85)');
      g.addColorStop(1, 'rgba(3,105,161,0.92)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0, surfY, surfRx, surfRy, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(147,235,255,0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = dark ? 'rgba(186,230,253,0.07)' : 'rgba(14,116,144,0.07)';
    ctx.beginPath();
    ctx.moveTo(-rx, 0); ctx.lineTo(0, h); ctx.lineTo(rx, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = dark ? 'rgba(203,235,255,0.8)' : 'rgba(15,23,42,0.55)';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(-rx, 0); ctx.lineTo(0, h); ctx.lineTo(rx, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // v6.2: volume demo box geometry — shared by drawing, click-to-
  // select hit test and the ✕ close button.
  function volumeSceneBounds(obj) {
    const size = obj.size || 150;
    const W = Math.max(430, size * 3.1), H = Math.max(320, size * 2.35);
    return { x: obj.x - W / 2, y: obj.y - H / 2, w: W, h: H,
      closeX: obj.x + W / 2 - 22, closeY: obj.y - H / 2 + 22, closeR: 15 };
  }
  function volumeBoxHit(wx, wy) {
    for (let i = (board.shapes3d || []).length - 1; i >= 0; i--) {
      const o = board.shapes3d[i];
      if (!o.volAnim || !o.volAnim.mode) continue;
      const b = volumeSceneBounds(o);
      if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) return o;
    }
    return null;
  }
  function volumeCloseHit(wx, wy) {
    const o = volumeBoxHit(wx, wy);
    if (!o) return null;
    const b = volumeSceneBounds(o);
    const r = Math.max(b.closeR, 18 / viewport.zoom);
    return Math.hypot(wx - b.closeX, wy - b.closeY) <= r ? o : null;
  }
  function closeVolumeScene(obj) {
    pushHistory();
    obj.volAnim = Object.assign({}, obj.volAnim || {},
      { mode: null, t: 0, playing: false });
    selectedObject = { category: 'shape3d', id: obj.id };
    window.BoardSync.send('shape3d_update', obj); // students see it close
    scheduleCloudSave();
    refreshShape3dControls();
    updateReadouts();
    requestRender();
  }

  // Main volume scene — v6.4 CLEAN FILL style (Rahul's video
  // reference, 2026-12-23): clean panel, ONE big transparent shape
  // centre, smooth blue fill rising layer by layer inside it,
  // minimal text (title, counter, dims), formula + litre
  // conversion revealed last (t > 0.85). Replaces the busy v6.3
  // realistic demos for ALL 7 solids. Exact maths, typed dims,
  // Reroll, no prediction pauses, synced state unchanged
  // (shape3d_update, throttled). Cone keeps exact thirds into a
  // matching cylinder; sphere/hemisphere keep exact 2/3.
  function drawVolumeScene(obj) {
    const a = obj.volAnim;
    if (!a || !a.mode) return;
    if (!(VOL.MODES[obj.kind] || []).some((m) => m[0] === a.mode)) return;
    const t = Math.max(0, Math.min(1, a.t || 0));
    const at = VOL.actionT(t);
    const fill = VOL.cleanFill(t);
    const d = VOL.dimsCm(obj);
    const V = VOL.volumeCm3(obj);
    const vb = volumeSceneBounds(obj);
    const W = vb.w, H = vb.h;
    const cx = obj.x, top = vb.y;
    const dark = currentTheme === 'dark';
    const ink = dark ? '#f1f5f9' : '#334155';
    const muted = dark ? '#94a3b8' : '#64748b';
    const titleCol = dark ? '#7dd3fc' : '#256d85';
    const countCol = dark ? '#fbbf24' : '#c75b39';
    const outline = dark ? 'rgba(226,232,240,0.85)' : 'rgba(51,65,85,0.75)';
    const BLUE = 'rgba(59,130,246,0.78)';
    const BLUE_TOP = 'rgba(147,197,253,0.95)';
    const BLUE_SIDE = 'rgba(37,99,235,0.72)';

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - W / 2, top, W, H, 16);
    ctx.fillStyle = dark ? 'rgba(15,23,42,0.96)' : 'rgba(255,255,255,0.98)';
    ctx.fill();
    ctx.strokeStyle = dark ? 'rgba(148,163,184,0.45)' : '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.clip();

    const text = (str, x, y, size, col, weight) => {
      ctx.save();
      ctx.font = (weight || 600) + ' ' + size + 'px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = col;
      ctx.fillText(str, x, y);
      ctx.restore();
    };
    const poly = (pts, fillCol, strokeCol, lw) => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      if (fillCol) { ctx.fillStyle = fillCol; ctx.fill(); }
      if (strokeCol) { ctx.strokeStyle = strokeCol; ctx.lineWidth = lw || 1.4; ctx.stroke(); }
    };
    const seg = (p, q, col, lw) => {
      ctx.save();
      ctx.strokeStyle = col; ctx.lineWidth = lw || 1.4;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      ctx.restore();
    };
    // soft floor shadow ellipse (reference videos)
    const shadow = (x, y, rx) => {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, y, rx, rx * 0.13, 0, 0, Math.PI * 2);
      ctx.fillStyle = dark ? 'rgba(2,6,23,0.45)' : 'rgba(15,23,42,0.10)';
      ctx.fill();
      ctx.restore();
    };

    const isCubes = a.mode === 'cubes';
    const title = isCubes ? 'Count the cubes' : 'Volume has units';
    const subtitle = isCubes ? 'volume = how many unit cubes fit inside'
      : '1 cm³ = a cube 1 cm on every side';
    text(title, cx, top + 30, 21, titleCol, 700);
    text(subtitle, cx, top + 54, 13, muted, 500);

    let counter = '';
    let dimsLine = '';
    let subLine = '';
    const shapeTop = top + 92;
    const shapeBase = top + H - 108;
    const shapeH = shapeBase - shapeTop;

    // ---- iso box (cube / cuboid): blue fill rising, layer grid ----
    const drawIsoBox = (l, b, h, grid) => {
      const depthX = 0.42, depthY = -0.24;
      const unit = Math.min((W * 0.58) / (l + b * depthX),
        shapeH / (h + b * Math.abs(depthY)));
      const ox = cx - (l + b * depthX) * unit / 2;
      const oy = shapeBase;
      const P = (i, j, k) => [ox + (i + j * depthX) * unit,
        oy + (j * depthY - k) * unit];
      shadow(cx, oy + 14, (l + b * depthX) * unit * 0.42);
      const fh = h * fill;
      if (fill > 0.002) {
        // filled part: front, side, top surface
        poly([P(0, 0, 0), P(l, 0, 0), P(l, 0, fh), P(0, 0, fh)], BLUE);
        poly([P(l, 0, 0), P(l, b, 0), P(l, b, fh), P(l, 0, fh)], BLUE_SIDE);
        poly([P(0, 0, fh), P(l, 0, fh), P(l, b, fh), P(0, b, fh)], BLUE_TOP);
        if (grid) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = 1;
          const plan = VOL.blockPlan(obj);
          for (let i = 1; i < plan.nx; i++) {
            const x = i * plan.unit;
            if (x >= l) break;
            seg(P(x, 0, 0), P(x, 0, fh), 'rgba(255,255,255,0.55)', 1);
          }
          for (let k = 1; k < plan.nz; k++) {
            const z = k * plan.unit;
            if (z >= fh) break;
            seg(P(0, 0, z), P(l, 0, z), 'rgba(255,255,255,0.55)', 1);
            seg(P(l, 0, z), P(l, b, z), 'rgba(255,255,255,0.45)', 1);
          }
          ctx.restore();
        }
      }
      // clean thin outline of the whole box
      const edges = [
        [P(0,0,0),P(l,0,0)],[P(l,0,0),P(l,b,0)],[P(l,b,0),P(0,b,0)],[P(0,b,0),P(0,0,0)],
        [P(0,0,h),P(l,0,h)],[P(l,0,h),P(l,b,h)],[P(l,b,h),P(0,b,h)],[P(0,b,h),P(0,0,h)],
        [P(0,0,0),P(0,0,h)],[P(l,0,0),P(l,0,h)],[P(l,b,0),P(l,b,h)],[P(0,b,0),P(0,b,h)]
      ];
      for (const e of edges) seg(e[0], e[1], outline, 1.4);
    };

    // ---- v6.5 unit cubes ONE BY ONE (Count-the-cubes video) ----
    // Actual cubes appear sequentially: 1 cube -> a row -> a
    // layer -> layers stack, each layer a different colour,
    // white edges, soft shadow, nothing else. NOT a blue fill;
    // water filling is the separate mode below (drawIsoBox).
    const drawUnitCubes = (bd, plan, seq) => {
      const depthX = 0.42, depthY = -0.24;
      const unit = Math.min((W * 0.58) / (bd.l + bd.b * depthX),
        shapeH / (bd.h + bd.b * Math.abs(depthY) + plan.unit * 0.8));
      const ox = cx - (bd.l + bd.b * depthX) * unit / 2;
      const oy = shapeBase;
      const P = (i, j, k) => [ox + (i + j * depthX) * unit,
        oy + (j * depthY - k) * unit];
      shadow(cx, oy + 14, (bd.l + bd.b * depthX) * unit * 0.42);
      const cubes = [];
      for (let idx = 0; idx < seq.shown; idx++) {
        const c = VOL.unitCubeAt(plan, idx);
        c.idx = idx;
        c.lift = (idx === seq.current)
          ? (1 - VOL.ease01(seq.currentT)) * c.dz * 0.85 : 0;
        cubes.push(c);
      }
      // Painter order: bottom layer first, back rows before front
      // rows, so front cubes correctly overlap the ones behind.
      cubes.sort((a2, b2) => (a2.k - b2.k) || (b2.j - a2.j) || (a2.i - b2.i));
      for (const c of cubes) {
        const x = c.i * plan.unit, y = c.j * plan.unit;
        const z = c.k * plan.unit + c.lift;
        const col = VOL.layerColor(c.k);
        const edge = 'rgba(255,255,255,0.9)';
        poly([P(x, y, z), P(x + c.dx, y, z),
          P(x + c.dx, y, z + c.dz), P(x, y, z + c.dz)],
          shadeVol(col, -18), edge, 1.2); // front
        poly([P(x + c.dx, y, z), P(x + c.dx, y + c.dy, z),
          P(x + c.dx, y + c.dy, z + c.dz), P(x + c.dx, y, z + c.dz)],
          shadeVol(col, -42), edge, 1.2); // side
        poly([P(x, y, z + c.dz), P(x + c.dx, y, z + c.dz),
          P(x + c.dx, y + c.dy, z + c.dz), P(x, y + c.dy, z + c.dz)],
          shadeVol(col, 26), edge, 1.2); // top
      }
    };

    // ---- clean cylinder outline + blue fill ----
    const drawCyl = (ccx, baseY, rPx, hPx, fillFrac, ticks) => {
      const ry = Math.max(6, rPx * 0.30);
      const topY = baseY - hPx;
      const f = Math.max(0, Math.min(1, fillFrac || 0));
      const surfY = baseY - hPx * f;
      shadow(ccx, baseY + 10, rPx * 1.02);
      if (f > 0.002) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(ccx - rPx, surfY);
        ctx.lineTo(ccx - rPx, baseY);
        ctx.ellipse(ccx, baseY, rPx, ry * 0.85, 0, Math.PI, 0, true);
        ctx.lineTo(ccx + rPx, surfY);
        ctx.closePath();
        ctx.fillStyle = BLUE;
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.ellipse(ccx, surfY, rPx, ry * 0.85, 0, 0, Math.PI * 2);
        ctx.fillStyle = BLUE_TOP;
        ctx.fill();
      }
      ctx.save();
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(ccx - rPx, topY); ctx.lineTo(ccx - rPx, baseY);
      ctx.moveTo(ccx + rPx, topY); ctx.lineTo(ccx + rPx, baseY);
      ctx.stroke();
      ctx.beginPath(); ctx.ellipse(ccx, baseY, rPx, ry * 0.85, 0, 0, Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(ccx, topY, rPx, ry, 0, 0, Math.PI * 2); ctx.stroke();
      if (ticks) {
        ctx.font = '600 12px Inter, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillStyle = muted;
        for (const tk of ticks) {
          const gy = baseY - hPx * tk.frac;
          seg([ccx + rPx - 10, gy], [ccx + rPx, gy], outline, 1.2);
          if (tk.label) ctx.fillText(tk.label, ccx + rPx + 6, gy);
        }
      }
      ctx.restore();
      return surfY;
    };

    if (obj.kind === 'cube' || obj.kind === 'cuboid' ||
        obj.kind === 'rectPrism' || obj.kind === 'squarePrism') {
      const bd = VOL.boxDimsCm(obj);
      if (isCubes) {
        // v6.5: real cubes one by one, never the water fill.
        const plan = VOL.blockPlan(obj);
        const seq = VOL.unitCubeSequence(plan, t);
        drawUnitCubes(bd, plan, seq);
        counter = seq.shown + (seq.shown === 1 ? ' unit cube' : ' unit cubes');
        subLine = '1 row: ' + plan.nx + ' cubes · 1 layer: ' + plan.nx +
          ' × ' + plan.ny + ' = ' + plan.perLayer +
          (plan.nz > 1
            ? ' · ' + plan.nz + ' layers: ' + plan.perLayer + ' × ' +
              plan.nz + ' = ' + plan.total +
              ' (layer ' + seq.layer + ' of ' + plan.nz + ')'
            : '');
        if (plan.unit > 1) {
          subLine += ' · each cube ' + plan.unit + ' cm';
        } else if (!plan.exact || bd.l % 1 || bd.b % 1 || bd.h % 1) {
          subLine += ' · partial cubes on the fractional edge';
        }
      } else {
        drawIsoBox(bd.l, bd.b, bd.h, false);
        counter = VOL.fmt(V * fill) + ' cm³';
      }
      dimsLine = (obj.kind === 'cube' ? 'a cube ' : '') +
        VOL.fmt(bd.l) + ' cm × ' + VOL.fmt(bd.b) + ' cm × ' + VOL.fmt(bd.h) + ' cm';
    } else if (obj.kind === 'triPrism') {
      // Fill progresses along the length: base area × length.
      const triH = d.a * Math.sqrt(3) / 2;
      const lenPx = Math.min(W * 0.52, shapeH * 1.5);
      const triPx = Math.min(shapeH * 0.92, lenPx * (triH / d.l) * 1.6, W * 0.34);
      const x0 = cx - lenPx / 2 - triPx * 0.30;
      const baseY = shapeBase;
      const dx = triPx * 0.60, dy = -triPx * 0.34;
      const A = [x0, baseY], B = [x0 + triPx * 1.15, baseY],
        C = [x0 + triPx * 0.575, baseY - triPx];
      const A2 = [A[0] + lenPx, A[1] + dy], B2 = [B[0] + lenPx, B[1] + dy],
        C2 = [C[0] + lenPx, C[1] + dy];
      shadow(cx, baseY + 14, lenPx * 0.48);
      if (fill > 0.002) {
        const fx = lenPx * fill;
        const fA = [A[0] + fx, A[1] + dy * fill], fB = [B[0] + fx, B[1] + dy * fill],
          fC = [C[0] + fx, C[1] + dy * fill];
        poly([A, B, fB, fA], BLUE_SIDE);
        poly([B, C, fC, fB], BLUE);
        poly([fA, fB, fC], BLUE_TOP);
        const plan = VOL.slicePlan(d.l);
        ctx.save();
        for (let i = 1; i < plan.count; i++) {
          const fr = (i * plan.unit) / d.l;
          if (fr >= fill) break;
          const sA = [A[0] + lenPx * fr, A[1] + dy * fr];
          const sB = [B[0] + lenPx * fr, B[1] + dy * fr];
          const sC = [C[0] + lenPx * fr, C[1] + dy * fr];
          seg(sB, sC, 'rgba(255,255,255,0.55)', 1);
          seg(sA, sB, 'rgba(255,255,255,0.4)', 1);
        }
        ctx.restore();
      }
      for (const e of [[A,B],[B,C],[C,A],[A2,B2],[B2,C2],[C2,A2],[A,A2],[B,B2],[C,C2]]) {
        seg(e[0], e[1], outline, 1.4);
      }
      counter = VOL.fmt(V * fill) + ' cm³';
      dimsLine = 'triangle side ' + VOL.fmt(d.a) + ' cm · length ' + VOL.fmt(d.l) + ' cm';
      subLine = 'base area × length';
    } else if (obj.kind === 'cylinder') {
      const rPx = Math.min(W * 0.20, shapeH * 0.42);
      const hPx = Math.min(shapeH, rPx * 2 * (d.h / (2 * d.r)) * 1.15 + 40);
      drawCyl(cx, shapeBase, rPx, hPx, fill, null);
      if (a.mode === 'slices') {
        const plan = VOL.slicePlan(d.h);
        ctx.save();
        for (let i = 1; i < plan.count; i++) {
          const fr = (i * plan.unit) / d.h;
          if (fr >= fill) break;
          const gy = shapeBase - hPx * fr;
          ctx.beginPath();
          ctx.ellipse(cx, gy, rPx, rPx * 0.26, 0, 0, Math.PI);
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.restore();
        subLine = 'base area πr² × height';
      }
      counter = VOL.fmt(V * fill) + ' cm³';
      dimsLine = 'r = ' + VOL.fmt(d.r) + ' cm · h = ' + VOL.fmt(d.h) + ' cm';
    } else if (obj.kind === 'cone') {
      const st = VOL.pourState(t);
      const rPx = Math.min(W * 0.16, shapeH * 0.36);
      const hPx = Math.min(shapeH * 0.82, rPx * 2.1);
      const cylCx = cx + W * 0.20;
      const coneCx = cx - W * 0.24;
      const baseY = shapeBase;
      drawCyl(cylCx, baseY, rPx, hPx, st.cylFill, [
        { frac: 1 / 3, label: '⅓' }, { frac: 2 / 3, label: '⅔' },
        { frac: 1, label: 'full' }
      ]);
      // cone: clean outline, blue drains as it pours (tilt + move)
      const coneX = coneCx + (cylCx - rPx * 0.9 - coneCx) * st.move;
      const coneY = (baseY - hPx) - hPx * 0.55 * st.move;
      const tilt = st.tilt * 1.2;
      shadow(coneCx, baseY + 10, rPx);
      ctx.save();
      ctx.translate(coneX, coneY);
      ctx.rotate(tilt);
      const ry = Math.max(5, rPx * 0.30);
      if (st.coneFill > 0.005) {
        const hr = st.coneHeightFrac;
        const surfY = hPx * (1 - hr);
        poly([[-rPx * hr, surfY], [0, hPx], [rPx * hr, surfY]], BLUE);
        ctx.beginPath();
        ctx.ellipse(0, surfY, rPx * hr, ry * hr, 0, 0, Math.PI * 2);
        ctx.fillStyle = BLUE_TOP;
        ctx.fill();
      }
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-rPx, 0); ctx.lineTo(0, hPx); ctx.lineTo(rPx, 0);
      ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, rPx, ry, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      if (st.pouring) {
        const lipX = coneX + rPx * Math.cos(tilt);
        const lipY = coneY + rPx * Math.sin(tilt);
        const surfY = baseY - hPx * st.cylFill;
        ctx.save();
        ctx.strokeStyle = 'rgba(59,130,246,0.9)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(lipX, lipY);
        ctx.quadraticCurveTo(lipX + (cylCx - lipX) * 0.65, lipY + 12, cylCx, surfY);
        ctx.stroke();
        ctx.restore();
      }
      counter = at >= 1 ? '3 cones = 1 cylinder'
        : 'Pour ' + (st.pourIndex + 1) + ' of 3';
      dimsLine = 'cone r = ' + VOL.fmt(d.r) + ' cm · h = ' + VOL.fmt(d.h) +
        ' cm · cylinder same r, same h';
      subLine = 'cylinder ' + VOL.fmt(3 * V * st.cylFill) + ' cm³ · each cone = ⅓';
    } else if (obj.kind === 'sphere' || obj.kind === 'hemisphere') {
      const isSphere = obj.kind === 'sphere';
      const rPx = Math.min(W * 0.17, shapeH * (isSphere ? 0.40 : 0.52));
      const cylH = isSphere ? 2 * rPx : rPx;
      const baseY = shapeBase;
      const leftCx = cx - W * 0.21, rightCx = cx + W * 0.21;
      // matching cylinder (left) with solid inside, blue fill rising
      drawCyl(leftCx, baseY, rPx, cylH, 0, null);
      ctx.save();
      ctx.beginPath();
      if (isSphere) ctx.arc(leftCx, baseY - rPx, rPx, 0, Math.PI * 2);
      else ctx.arc(leftCx, baseY, rPx, Math.PI, 0);
      ctx.closePath();
      ctx.clip();
      const capFrac = isSphere ? VOL.sphereCapHeightFrac(fill)
        : VOL.hemiCapHeightFrac(fill);
      const fillH = (isSphere ? 2 * rPx : rPx) * capFrac;
      ctx.fillStyle = BLUE;
      ctx.fillRect(leftCx - rPx, baseY - fillH, rPx * 2, fillH);
      ctx.fillStyle = BLUE_TOP;
      ctx.fillRect(leftCx - rPx, baseY - fillH - 2, rPx * 2, 4);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      if (isSphere) ctx.arc(leftCx, baseY - rPx, rPx, 0, Math.PI * 2);
      else { ctx.arc(leftCx, baseY, rPx, Math.PI, 0); ctx.closePath(); }
      ctx.stroke();
      ctx.restore();
      // displaced volume cylinder (right) fills to exactly 2/3
      drawCyl(rightCx, baseY, rPx, cylH, VOL.sphereFill(t), [
        { frac: 2 / 3, label: '⅔' }, { frac: 1, label: 'full' }
      ]);
      counter = VOL.fmt(V * fill) + ' cm³';
      dimsLine = (isSphere ? 'sphere' : 'hemisphere') + ' r = ' + VOL.fmt(d.r) +
        ' cm · cylinder h = ' + (isSphere ? '2r' : 'r');
      subLine = 'exactly ⅔ of the matching cylinder';
    }

    if (counter) text(counter, cx, top + 80, 20, countCol, 700);
    if (dimsLine) text(dimsLine, cx, top + H - 78, 14, muted, 500);
    if (subLine) text(subLine, cx, top + H - 56, 13, ink, 600);

    // formula + litre conversion revealed last (reference video)
    if (t > 0.85) {
      const f = VOL.volumeFormula(obj);
      const litres = V / 1000;
      const litreStr = Math.abs(litres - 1) < 1e-9 ? '= 1 litre of water'
        : '= ' + VOL.fmtL(V) + ' of water';
      text(f.numeric + ' = ' + VOL.fmt(f.total) + ' cm³',
        cx, top + H - 34, 17, countCol, 700);
      text(litreStr, cx, top + H - 13, 14, titleCol, 700);
    }
    // ✕ close button (top-right)
    ctx.save();
    ctx.beginPath();
    ctx.arc(vb.closeX, vb.closeY, vb.closeR, 0, Math.PI * 2);
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    const xr = vb.closeR * 0.45;
    ctx.beginPath();
    ctx.moveTo(vb.closeX - xr, vb.closeY - xr);
    ctx.lineTo(vb.closeX + xr, vb.closeY + xr);
    ctx.moveTo(vb.closeX + xr, vb.closeY - xr);
    ctx.lineTo(vb.closeX - xr, vb.closeY + xr);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  function drawShape3d(obj) {
    if (!obj || !obj.kind) return;
    ctx.save();
    ctx.translate(obj.x, obj.y);
    ctx.lineJoin = 'round';
    drawShape3dEngine(ctx, obj, null, viewport.zoom);
    ctx.restore();
    drawVolumeScene(obj); // v6.1: volume lab overlay (synced state)
  }

  // ---- Creation / duplication ----
  // v4.13: insertion point for new shapes/lines — the centre of the
  // working frame (the frame containing the centre of the current view),
  // else the centre of the current view. Same rule as the v4.11
  // instruments (workingFrameTarget, defined inside the UI bindings
  // below, so this top-level copy is used by the insert functions).
  function workingFrameCentre() {
    const rect = canvas.getBoundingClientRect();
    const c = screenToWorld(rect.width / 2, rect.height / 2);
    for (let i = board.frames.length - 1; i >= 0; i--) {
      const fr = board.frames[i];
      const local = fr.rotation ? unrotatePoint(c.x, c.y, fr.x + fr.w / 2, fr.y + fr.h / 2, fr.rotation) : c;
      if (local.x >= fr.x && local.x <= fr.x + fr.w && local.y >= fr.y && local.y <= fr.y + fr.h) {
        return { x: fr.x + fr.w / 2, y: fr.y + fr.h / 2 };
      }
    }
    return { x: c.x, y: c.y };
  }

  function insertShape3d(kind) {
    if (!isTeacher()) return;
    pushHistory();
    // v4.13: land inside the working frame (its centre), else view centre.
    const centre = workingFrameCentre();
    // v5.8: cascade new shapes so repeated deploys never stack exactly
    // on top of an existing 3D shape (Rahul could not reach the one
    // underneath). Step diagonally until clear of other centres.
    let deployX = centre.x, deployY = centre.y;
    for (let step = 0; step < 12; step++) {
      const clash = (board.shapes3d || []).some((o) =>
        Math.hypot(o.x - deployX, o.y - deployY) < 56);
      if (!clash) break;
      deployX += 56; deployY += 40;
    }
    const obj = {
      id: uid('s3d'), kind: kind,
      x: Math.round(deployX), y: Math.round(deployY),
      size: 150, azimuth: -0.58, elevation: 0, openT: 0, netIndex: 0,
      faceColors: {}, rotation: 0,
      dimsCm: Object.assign({}, VOL.DEFAULT_CM[kind] || {}),
      volAnim: { mode: null, t: 0, playing: false, speed: 1 }
    };
    board.shapes3d = board.shapes3d || [];
    board.shapes3d.push(obj);
    selectedObject = { category: 'shape3d', id: obj.id };
    syncSelectedObjectToControls('shape3d', obj);
    window.BoardSync.send('shape3d_add', obj);
    scheduleCloudSave();
    updateReadouts();
    requestRender();
    showToast(S3D_KIND_LABELS[kind] + ' added — drag to move, slider below to open, drag the ⟳ handle any direction to rotate');
  }

  function cloneShape3d(obj) {
    if (!obj || !isTeacher()) return;
    pushHistory();
    const copy = JSON.parse(JSON.stringify(obj));
    copy.id = uid('s3d');
    copy.x = obj.x + 60;
    copy.y = obj.y + 60;
    board.shapes3d.push(copy);
    selectedObject = { category: 'shape3d', id: copy.id };
    syncSelectedObjectToControls('shape3d', copy);
    window.BoardSync.send('shape3d_add', copy);
    scheduleCloudSave();
    updateReadouts();
    requestRender();
  }

  // ---- Floating toolbar under the selected 3D shape ----
  function ensureShape3dControls() {
    if (s3dControlsEl) return s3dControlsEl;
    const el = document.createElement('div');
    el.id = 's3dControls';
    el.style.position = 'fixed';
    el.style.zIndex = '9998';
    el.style.display = 'none';
    el.style.alignItems = 'center';
    el.style.gap = '8px';
    el.style.flexWrap = 'wrap';
    el.style.maxWidth = '92vw';
    el.style.background = currentTheme === 'dark' ? '#1e293b' : '#ffffff';
    el.style.border = '2px solid #2563eb';
    el.style.borderRadius = '10px';
    el.style.padding = '6px 10px';
    el.style.boxShadow = '0 4px 16px rgba(0,0,0,0.25)';
    el.style.fontFamily = 'Inter, sans-serif';
    el.style.fontSize = '12px';
    document.body.appendChild(el);
    s3dControlsEl = el;
    return el;
  }

  function refreshShape3dControls() {
    const el = ensureShape3dControls();
    const sel = selectedObject && selectedObject.category === 'shape3d'
      ? findObject('shape3d', selectedObject.id) : null;
    if (!sel || !isTeacher()) { el.style.display = 'none'; return; }
    const isBox = S3D.isBoxKind(sel.kind);
    let html = '';
    // v5.7: every solid opens now — sphere/hemisphere peel into gores.
    const pct = Math.round((sel.openT || 0) * 100);
    html += '<label style="display:flex;align-items:center;gap:6px;white-space:nowrap;">Open ' +
      '<input type="range" id="s3dOpenSlider" min="0" max="100" step="1" value="' + pct + '" style="width:120px;accent-color:#2563eb;">' +
      '<span id="s3dOpenReadout">' + pct + '%</span></label>';
    // v5.8: clear size control (Rahul could not resize) — minus/plus
    // step the size, corner handles on the selection also resize.
    html += '<span style="display:flex;align-items:center;gap:4px;white-space:nowrap;">Size ' +
      '<button type="button" id="s3dSizeMinus" title="Smaller" style="width:24px;height:24px;cursor:pointer;font-size:15px;line-height:1;">−</button>' +
      '<span id="s3dSizeReadout">' + Math.round(sel.size || 150) + '</span>' +
      '<button type="button" id="s3dSizePlus" title="Bigger" style="width:24px;height:24px;cursor:pointer;font-size:15px;line-height:1;">+</button></span>';
    html += '<span style="display:flex;align-items:center;gap:4px;">' +
      S3D_FILL_COLORS.map((c) => {
        const armed = s3dFillColor === c;
        return '<button type="button" data-s3d-fill="' + c + '" title="Fill a face with this colour" style="width:22px;height:22px;border-radius:50%;border:' +
          (armed ? '3px solid #2563eb' : '2px solid #94a3b8') + ';background:' + c + ';cursor:pointer;padding:0;"></button>';
      }).join('') + '</span>';
    // v5.9: clear labelled "Lines only" toggle (Rahul could not find/use
    // the old tiny ✕, which also erased face colours permanently).
    // Toggling off restores colours exactly — faceColors are kept.
    html += '<button type="button" data-s3d-nofill aria-pressed="' + (sel.noFill ? 'true' : 'false') +
      '" title="Lines only — no colour, see all the edges (tap again for colour)" style="cursor:pointer;padding:3px 9px;border-radius:999px;font-weight:700;border:' +
      (sel.noFill ? '2px solid #2563eb;background:#2563eb;color:#ffffff' : '2px solid #94a3b8;background:transparent;color:inherit') +
      ';">' + (sel.noFill ? '✓ Lines only' : 'Lines only') + '</button>';
    if (isBox) html += '<button type="button" id="s3dNetBtn" style="cursor:pointer;">Net</button>';
    // v6.1 manual dimensions (cm) + volume animation controls.
    const dimVals3d = VOL.fieldValues(sel);
    html += '<span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
      (VOL.DIM_FIELDS[sel.kind] || []).map((f) =>
        '<label style="display:flex;align-items:center;gap:3px;white-space:nowrap;">' + f[1] +
        ' <input type="number" min="0.5" max="60" step="0.5" data-s3d-dim="' + f[0] +
        '" value="' + VOL.fmt(dimVals3d[f[0]]) +
        '" style="width:56px;padding:2px 4px;border-radius:6px;border:1.5px solid #94a3b8;font-weight:700;">cm</label>'
      ).join('') + '</span>';
    const volA = sel.volAnim || { mode: null, t: 0, playing: false, speed: 1 };
    const volModes = VOL.MODES[sel.kind] || [];
    const curMode = volModes.some((m) => m[0] === volA.mode) ? volA.mode : (volModes[0] || [])[0];
    html += '<span style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">' +
      '<select id="s3dVolMode" title="Volume demo" style="width:118px;max-width:118px;padding:3px;border-radius:6px;font-weight:700;background:' + (currentTheme === 'dark' ? '#0f172a;color:#f1f5f9' : '#1e293b;color:#f8fafc') + ';border:1.5px solid #7c3aed;">' +
      volModes.map((m) => '<option value="' + m[0] + '"' +
        (m[0] === curMode ? ' selected' : '') + '>' + m[1] + '</option>').join('') +
      '</select>' +
      '<button type="button" id="s3dVolBtn" title="Animate volume — formula revealed last" style="cursor:pointer;padding:3px 9px;border-radius:999px;font-weight:700;border:' +
      (volA.mode ? '2px solid #7c3aed;background:#7c3aed;color:#ffffff' : '2px solid #94a3b8;background:transparent;color:inherit') +
      ';">' + (volA.playing ? '⏸ Volume' : '▶ Volume') + '</button>' +
      '<button type="button" id="s3dVolReroll" title="Roll the demo back to the start" style="cursor:pointer;">↩ Reroll</button>' +
      '<button type="button" id="s3dVolSpeed" style="cursor:pointer;">Speed ×' + (volA.speed || 1) + '</button>' +
      '<span id="s3dVolProgress" style="font-weight:700;">' +
      Math.round(Math.max(0, Math.min(1, volA.t || 0)) * 100) + '%</span>' +
      '<span style="font-weight:700;white-space:nowrap;">V = ' + VOL.fmt(VOL.volumeCm3(sel)) +
      ' cm³ · SA = ' + VOL.fmt(VOL.surfaceAreaCm2(sel)) + ' cm²</span></span>';
    html += '<button type="button" id="s3dDeleteBtn" style="cursor:pointer;">Delete</button>';
    el.innerHTML = html;
    el.style.display = 'flex';
    const slider = el.querySelector('#s3dOpenSlider');
    if (slider) {
      slider.addEventListener('input', () => {
        const v = Number(slider.value) / 100;
        sel.openT = v;
        const ro = el.querySelector('#s3dOpenReadout');
        if (ro) ro.textContent = slider.value + '%';
        requestRender();
      });
      slider.addEventListener('change', () => {
        window.BoardSync.send('shape3d_update', sel);
        scheduleCloudSave();
      });
    }
    el.querySelectorAll('[data-s3d-fill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = btn.getAttribute('data-s3d-fill');
        s3dFillColor = (s3dFillColor === c) ? null : c; // tap again to disarm
        refreshShape3dControls();
        if (s3dFillColor) showToast('Tap a face to fill it ' + s3dFillColor);
      });
    });
    const noFillBtn = el.querySelector('[data-s3d-nofill]');
    if (noFillBtn) noFillBtn.addEventListener('click', () => {
      pushHistory();
      sel.noFill = !sel.noFill; // v5.9: true toggle; faceColors kept
      if (sel.noFill) s3dFillColor = null;
      window.BoardSync.send('shape3d_update', sel);
      scheduleCloudSave();
      refreshShape3dControls();
      requestRender();
      showToast(sel.noFill ? 'Lines only — no colour' : 'Colour back');
    });
    const sizeStep = (factor) => {
      pushHistory();
      sel.size = Math.max(40, Math.min(600, Math.round((sel.size || 150) * factor)));
      window.BoardSync.send('shape3d_update', sel);
      scheduleCloudSave();
      refreshShape3dControls();
      requestRender();
    };
    const sizeMinus = el.querySelector('#s3dSizeMinus');
    if (sizeMinus) sizeMinus.addEventListener('click', () => sizeStep(0.85));
    const sizePlus = el.querySelector('#s3dSizePlus');
    if (sizePlus) sizePlus.addEventListener('click', () => sizeStep(1.18));
    const netBtn = el.querySelector('#s3dNetBtn');
    if (netBtn) netBtn.addEventListener('click', () => {
      // v4.11: the Net button toggles the picker (the outside-click closer
      // below ignores this button, so its own toggle decides).
      if (s3dNetPickerEl) closeShape3dNetPicker();
      else openShape3dNetPicker(sel);
    });
    el.querySelectorAll('[data-s3d-dim]').forEach((input) => {
      input.addEventListener('change', () => {
        const field = input.getAttribute('data-s3d-dim');
        const res = VOL.applyDimCm(sel, field, Number(input.value));
        if (!res) {
          showToast('That size is not possible for this solid — check the value');
          refreshShape3dControls();
          return;
        }
        pushHistory();
        sel.dimsCm = res;
        window.BoardSync.send('shape3d_update', sel);
        scheduleCloudSave();
        refreshShape3dControls();
        requestRender();
      });
      input.addEventListener('keydown', (e) => { e.stopPropagation(); });
    });
    const volBtn = el.querySelector('#s3dVolBtn');
    if (volBtn) volBtn.addEventListener('click', () => {
      const mode = el.querySelector('#s3dVolMode').value;
      const a = sel.volAnim || {};
      if (a.mode === mode && a.playing && a.dir !== -1) volSetAnim(sel, { playing: false });
      else if (a.mode === mode && a.t > 0 && a.t < 1) volSetAnim(sel, { playing: true, dir: 1 });
      else volSetAnim(sel, { mode: mode, t: 0, playing: true, dir: 1 });
    });
    const volModeSel = el.querySelector('#s3dVolMode');
    if (volModeSel) volModeSel.addEventListener('change', () => {
      volSetAnim(sel, { mode: volModeSel.value, t: 0, playing: false });
    });
    const volReroll = el.querySelector('#s3dVolReroll');
    if (volReroll) volReroll.addEventListener('click', () => {
      const a = sel.volAnim || {};
      const mode = a.mode || el.querySelector('#s3dVolMode').value;
      const fromT = (a.mode === mode && a.t > 0) ? a.t : 1;
      volSetAnim(sel, { mode: mode, t: fromT, playing: true, dir: -1 });
    });
    const volSpeed = el.querySelector('#s3dVolSpeed');
    if (volSpeed) volSpeed.addEventListener('click', () => {
      const speeds = [0.5, 1, 2];
      const cur = (sel.volAnim && sel.volAnim.speed) || 1;
      volSetAnim(sel, { speed: speeds[(speeds.indexOf(cur) + 1) % speeds.length] });
    });
    const delBtn = el.querySelector('#s3dDeleteBtn');
    if (delBtn) delBtn.addEventListener('click', () => { deleteSelectedObject(); });
  }

  function positionShape3dControls() {
    const sel = selectedObject && selectedObject.category === 'shape3d'
      ? findObject('shape3d', selectedObject.id) : null;
    if (!sel || !isTeacher()) {
      if (s3dControlsEl) s3dControlsEl.style.display = 'none';
      s3dControlsForId = null;
      return;
    }
    const el = ensureShape3dControls();
    // Rebuild only when the shape or the armed fill colour changed — never
    // on every render, or the slider would lose focus mid-drag.
    const volKey = JSON.stringify([sel.volAnim && sel.volAnim.mode,
      sel.volAnim && sel.volAnim.playing, sel.volAnim && sel.volAnim.speed,
      sel.dimsCm || {}, sel.noFill || false]);
    const typing3d = el.contains(document.activeElement) &&
      (document.activeElement.tagName === 'INPUT' ||
       document.activeElement.tagName === 'SELECT');
    if ((s3dControlsForId !== sel.id || s3dControlsForFill !== s3dFillColor ||
        s3dControlsForVol !== volKey) && !typing3d) {
      refreshShape3dControls();
      s3dControlsForId = sel.id;
      s3dControlsForFill = s3dFillColor;
      s3dControlsForVol = volKey;
    }
    const volProg = el.querySelector('#s3dVolProgress');
    if (volProg && sel.volAnim) {
      volProg.textContent = Math.round(Math.max(0, Math.min(1, sel.volAnim.t || 0)) * 100) + '%';
    }
    // Keep the slider in sync if the value changed elsewhere (and the user
    // is not dragging it right now).
    const slider = el.querySelector('#s3dOpenSlider');
    if (slider && document.activeElement !== slider) {
      const pct = Math.round((sel.openT || 0) * 100);
      if (Number(slider.value) !== pct) {
        slider.value = String(pct);
        const ro = el.querySelector('#s3dOpenReadout');
        if (ro) ro.textContent = pct + '%';
      }
    }
    const b = shape3dBounds(sel);
    const rect = canvas.getBoundingClientRect();
    const sx = (b.x + b.w / 2) * viewport.zoom + viewport.panX;
    const sy = (b.y + b.h) * viewport.zoom + viewport.panY + 10;
    el.style.left = Math.max(8, Math.min(window.innerWidth - 320, rect.left + sx - 160)) + 'px';
    el.style.top = Math.min(window.innerHeight - 60, rect.top + sy) + 'px';
    el.style.display = 'flex';
  }

  // ---- v4.22: text fonts & styles (font picker + B / I / U) ----
  // The five fonts the picker offers. Every family is loaded from Google
  // Fonts (index.html) in weights 600 + 700, so the board's usual weight
  // (600) and bold (700) both render in every font. Old text boxes carry
  // no font fields at all — they fall back to Inter at 600, exactly as
  // they looked before v4.22.
  const TEXT_FONTS = [
    { name: 'Inter', label: 'Inter (Default)', fallback: 'sans-serif' },
    { name: 'Noto Serif', label: 'Serif', fallback: 'serif' },
    { name: 'Caveat', label: 'Handwriting', fallback: 'cursive' },
    { name: 'JetBrains Mono', label: 'Mono', fallback: 'monospace' },
    { name: 'Hind Siliguri', label: 'Bengali', fallback: 'sans-serif' }
  ];
  function textFontEntry(tx) {
    return TEXT_FONTS.find((f) => f.name === (tx && tx.fontFamily)) || TEXT_FONTS[0];
  }
  // CSS family string, e.g. '"Noto Serif", serif' — for canvas + textarea.
  function textFontCss(tx) {
    const f = textFontEntry(tx);
    return '"' + f.name + '", ' + f.fallback;
  }
  // Full canvas font string: style + weight + size + family.
  // Bold off = 600 (the v4.0–v4.21 look, unchanged for old boxes).
  function textFontString(tx) {
    return (tx && tx.italic ? 'italic ' : '') + (tx && tx.bold ? 700 : 600) +
      ' ' + ((tx && tx.fontSize) || 22) + 'px ' + textFontCss(tx);
  }

  // ---- v4.13: floating font-size bar under the selected text box ----
  function ensureTextSizeControls() {
    if (textSizeControlsEl) return textSizeControlsEl;
    const el = document.createElement('div');
    el.id = 'textSizeControls';
    el.style.position = 'fixed';
    el.style.zIndex = '9998';
    el.style.display = 'none';
    el.style.alignItems = 'center';
    el.style.gap = '6px';
    el.style.background = 'rgba(15, 23, 42, 0.92)';
    el.style.color = '#f8fafc';
    el.style.borderRadius = '999px';
    el.style.padding = '5px 8px';
    el.style.boxShadow = '0 4px 16px rgba(0,0,0,0.35)';
    el.style.fontSize = '13px';
    el.innerHTML = '<span style="opacity:.8">A</span>' +
      '<button type="button" id="textSizeMinus" title="Smaller text" style="width:24px;height:24px;border-radius:999px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font-size:14px;line-height:1">−</button>' +
      '<input id="textSelSizeInput" type="number" min="12" max="72" value="22" title="Text size in px" style="width:52px;text-align:center;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#f8fafc;padding:2px 4px;font-size:13px">' +
      '<button type="button" id="textSizePlus" title="Bigger text" style="width:24px;height:24px;border-radius:999px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font-size:14px;line-height:1">+</button>' +
      // v4.22: font picker + B / I / U — same bar, same sync as the size.
      '<select id="textFontSelInput" title="Font" style="max-width:118px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#f8fafc;padding:2px 4px;font-size:13px;cursor:pointer"></select>' +
      '<button type="button" id="textBoldBtn" title="Bold" style="width:24px;height:24px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font-size:13px;font-weight:700;line-height:1">B</button>' +
      '<button type="button" id="textItalicBtn" title="Italic" style="width:24px;height:24px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font-size:13px;font-style:italic;line-height:1">I</button>' +
      '<button type="button" id="textUnderlineBtn" title="Underline" style="width:24px;height:24px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font-size:13px;text-decoration:underline;line-height:1">U</button>';
    document.body.appendChild(el);
    textSizeControlsEl = el;
    // v4.22: one option per font, each shown in its own font.
    const fsel = el.querySelector('#textFontSelInput');
    TEXT_FONTS.forEach((f) => {
      const opt = document.createElement('option');
      opt.value = f.name;
      opt.textContent = f.label;
      opt.style.fontFamily = '"' + f.name + '", ' + f.fallback;
      fsel.appendChild(opt);
    });
    fsel.addEventListener('change', () => applyTextStyle({ fontFamily: fsel.value }, true));
    const toggleStyle = (key, btnId) => {
      el.querySelector('#' + btnId).addEventListener('click', () => {
        const obj = (textEditor && textEditor.obj) || (selectedObject && selectedObject.category === 'text' ? findObject('text', selectedObject.id) : null);
        const cur = obj ? !!obj[key] : !!uiState['text' + key.charAt(0).toUpperCase() + key.slice(1)];
        applyTextStyle({ [key]: !cur }, true);
      });
    };
    toggleStyle('bold', 'textBoldBtn');
    toggleStyle('italic', 'textItalicBtn');
    toggleStyle('underline', 'textUnderlineBtn');
    el.querySelector('#textSizeMinus').addEventListener('click', () => stepTextFontSize(-2));
    el.querySelector('#textSizePlus').addEventListener('click', () => stepTextFontSize(2));
    const inp = el.querySelector('#textSelSizeInput');
    inp.addEventListener('input', () => {
      const v = parseInt(inp.value, 10);
      if (v) applyTextFontSize(v, false);
    });
    inp.addEventListener('change', () => {
      const v = parseInt(inp.value, 10) || 22;
      applyTextFontSize(v, true);
    });
    return el;
  }

  function remeasureTextObj(obj) {
    if (!obj || !obj.text) {
      obj.h = Math.max(32, Math.round((obj.fontSize || 22) * 1.35 + 14));
      return;
    }
    const lines = String(obj.text).split('\n');
    ctx.save();
    ctx.font = textFontString(obj); // v4.22: measure in the picked font/style
    let maxW = 0;
    for (const ln of lines) maxW = Math.max(maxW, ctx.measureText(ln).width);
    ctx.restore();
    obj.w = Math.max(120, Math.round(maxW + 24));
    obj.h = Math.max(32, Math.round(lines.length * (obj.fontSize || 22) * 1.35 + 14));
  }

  // Live-apply a font size to the selected / edited text box.
  // commit=false: local preview (first tick banks one undo step).
  // commit=true: sync + cloud save.
  function applyTextFontSize(size, commit) {
    const obj = (textEditor && textEditor.obj) || (selectedObject && selectedObject.category === 'text' ? findObject('text', selectedObject.id) : null);
    if (!obj) return;
    const v = Math.max(12, Math.min(72, Math.round(size) || 22));
    if (!commit && !textSizeHistoryPushed) {
      pushHistory();
      textSizeHistoryPushed = true;
    }
    obj.fontSize = v;
    remeasureTextObj(obj);
    if (textEditor && textEditor.obj === obj) {
      textEditor.textarea.style.fontSize = Math.max(12, v * viewport.zoom) + 'px';
    }
    if (commit) {
      window.BoardSync.send('text_update', obj);
      scheduleCloudSave();
      textSizeHistoryPushed = false;
    }
    requestRender();
  }

  function stepTextFontSize(delta) {
    const obj = (textEditor && textEditor.obj) || (selectedObject && selectedObject.category === 'text' ? findObject('text', selectedObject.id) : null);
    if (!obj) return;
    pushHistory();
    applyTextFontSize((obj.fontSize || 22) + delta, true);
    textSizeHistoryPushed = false;
  }

  // v4.22: apply font / bold / italic / underline to the selected (or
  // edited) text box, and remember it as the default for the next box —
  // the same dual behaviour as the Size control. commit=false: local
  // preview (first tick banks one undo step). commit=true: sync + save.
  function applyTextStyle(patch, commit) {
    const obj = (textEditor && textEditor.obj) || (selectedObject && selectedObject.category === 'text' ? findObject('text', selectedObject.id) : null);
    if (patch.fontFamily) uiState.textFont = patch.fontFamily;
    if ('bold' in patch) uiState.textBold = !!patch.bold;
    if ('italic' in patch) uiState.textItalic = !!patch.italic;
    if ('underline' in patch) uiState.textUnderline = !!patch.underline;
    if (!obj) { syncTextStyleControls(); requestRender(); return; }
    if (!commit && !textSizeHistoryPushed) {
      pushHistory();
      textSizeHistoryPushed = true;
    }
    Object.assign(obj, patch);
    remeasureTextObj(obj);
    if (textEditor && textEditor.obj === obj) applyTextEditorStyle(obj);
    if (commit) {
      window.BoardSync.send('text_update', obj);
      scheduleCloudSave();
      textSizeHistoryPushed = false;
    }
    syncTextStyleControls();
    requestRender();
  }

  // v4.22: restyle the open editor textarea to match its text box.
  function applyTextEditorStyle(obj) {
    if (!textEditor || !textEditor.textarea) return;
    const ta = textEditor.textarea;
    ta.style.fontFamily = textFontCss(obj);
    ta.style.fontWeight = obj.bold ? '700' : '600';
    ta.style.fontStyle = obj.italic ? 'italic' : 'normal';
    ta.style.textDecoration = obj.underline ? 'underline' : 'none';
  }

  // v4.22: the effective style = the selected box's, else the defaults.
  // Keeps the panel controls AND the floating bar showing the same thing.
  function syncTextStyleControls() {
    const sel = selectedObject && selectedObject.category === 'text'
      ? findObject('text', selectedObject.id) : null;
    const eff = sel || {
      fontFamily: uiState.textFont, bold: uiState.textBold,
      italic: uiState.textItalic, underline: uiState.textUnderline
    };
    const entry = textFontEntry(eff);
    [['textFontSelect', 'value', entry.name],
     ['textFontSelInput', 'value', entry.name]].forEach(([id, prop, val]) => {
      const el = document.getElementById(id);
      if (el) el[prop] = val;
    });
    [['textBoldToggle', 'bold'], ['textItalicToggle', 'italic'], ['textUnderlineToggle', 'underline'],
     ['textBoldBtn', 'bold'], ['textItalicBtn', 'italic'], ['textUnderlineBtn', 'underline']].forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (!el) return;
      const on = !!eff[key];
      el.classList.toggle('active', on);
      el.style.background = on ? '#2563eb' : '';
      el.style.color = on ? '#ffffff' : '';
    });
  }

  function positionTextSizeControls() {
    const sel = selectedObject && selectedObject.category === 'text'
      ? findObject('text', selectedObject.id) : null;
    if (!sel || !isTeacher() || (textEditor && textEditor.obj === sel)) {
      // While the editor is open the panel Size box is the control.
      if (textSizeControlsEl) textSizeControlsEl.style.display = 'none';
      textSizeControlsForId = null;
      return;
    }
    const el = ensureTextSizeControls();
    if (textSizeControlsForId !== sel.id) {
      textSizeControlsForId = sel.id;
      textSizeHistoryPushed = false;
    }
    const inp = el.querySelector('#textSelSizeInput');
    if (inp && document.activeElement !== inp) {
      const v = String(sel.fontSize || 22);
      if (inp.value !== v) inp.value = v;
    }
    const panel = document.getElementById('textSizeInput');
    if (panel && document.activeElement !== panel) panel.value = String(sel.fontSize || 22);
    syncTextStyleControls(); // v4.22: font select + B/I/U follow the box
    const rect = canvas.getBoundingClientRect();
    const sx = (sel.x + (sel.w || 120) / 2) * viewport.zoom + viewport.panX;
    const sy = (sel.y + (sel.h || 40)) * viewport.zoom + viewport.panY + 10;
    // v4.22: the bar is wider now (font select + B/I/U) — re-centre it.
    el.style.left = Math.max(8, Math.min(window.innerWidth - 360, rect.left + sx - 170)) + 'px';
    el.style.top = Math.min(window.innerHeight - 50, rect.top + sy) + 'px';
    el.style.display = 'flex';
  }

  // v4.11: clicking anywhere outside the net picker closes it. A click on
  // the board is swallowed so it doesn't also start a draw/select; clicks
  // on other UI (toolbar, panels) pass through and work as usual. The Net
  // button is excluded — its own toggle decides.
  function onNetPickerOutsideDown(e) {
    if (!s3dNetPickerEl) return;
    if (!e.target || !e.target.closest) return;
    if (e.target.closest('#s3dNetPicker')) return;
    if (e.target.closest('#s3dNetBtn')) return;
    closeShape3dNetPicker();
    if (e.target === canvas) { e.preventDefault(); e.stopPropagation(); }
  }

  // ---- Net picker (cube: all 11 nets; cuboid/prisms: 11 patterns) ----
  function openShape3dNetPicker(obj) {
    closeShape3dNetPicker();
    const el = document.createElement('div');
    el.id = 's3dNetPicker';
    el.style.position = 'fixed';
    el.style.zIndex = '9999';
    el.style.background = currentTheme === 'dark' ? '#1e293b' : '#ffffff';
    el.style.border = '2px solid #2563eb';
    el.style.borderRadius = '10px';
    el.style.padding = '10px';
    el.style.boxShadow = '0 4px 16px rgba(0,0,0,0.3)';
    el.style.fontFamily = 'Inter, sans-serif';
    el.style.fontSize = '12px';
    el.style.maxWidth = '92vw';
    el.style.maxHeight = '70vh';
    el.style.overflow = 'auto';
    const spec = s3dEngineSpec(obj);
    let html = '<div style="font-weight:700;margin-bottom:6px;">Choose a net — ' + S3D_KIND_LABELS[obj.kind] + '</div>';
    if (obj.kind === 'cuboid' || obj.kind === 'rectPrism') {
      // Honest labelling: 11 patterns are shown; a cuboid with all sides
      // different has 54 distinct nets in total.
      html += '<div style="margin-bottom:6px;opacity:0.8;">11 net patterns (a cuboid has 54 nets in total)</div>';
    } else if (obj.kind === 'squarePrism') {
      html += '<div style="margin-bottom:6px;opacity:0.8;">11 net patterns</div>';
    }
    html += '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">';
    GeoSolids3D.NETS.forEach((net, idx) => {
      // Mini SVG thumbnail from the engine mesh at t=1 (flat net), so the
      // picture always matches what the board will draw.
      const mesh = GeoSolids3D.buildMesh(spec.engineKind, 1, { netIndex: idx + 1, dims: spec.dims });
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      mesh.rawFaces.forEach((f) => f.verts.forEach((v) => {
        minX = Math.min(minX, v.x); minY = Math.min(minY, v.y);
        maxX = Math.max(maxX, v.x); maxY = Math.max(maxY, v.y);
      }));
      const W = 84, H = 64;
      const sc = Math.min(W / (maxX - minX), H / (maxY - minY));
      const ox = (W - (maxX - minX) * sc) / 2 - minX * sc;
      const oy = (H - (maxY - minY) * sc) / 2 - minY * sc;
      let svg = '<svg width="' + W + '" height="' + H + '" style="background:' +
        (currentTheme === 'dark' ? '#0f172a' : '#f1f5f9') + ';border-radius:6px;">';
      mesh.rawFaces.forEach((f) => {
        const pts = f.verts.map((v) => (v.x * sc + ox).toFixed(1) + ',' + (H - (v.y * sc + oy)).toFixed(1)).join(' ');
        const faceName = S3D_FACE_FOR_PART[f.part];
        svg += '<polygon points="' + pts + '" fill="' +
          (obj.noFill ? 'none' : ((obj.faceColors || {})[faceName] || f.color)) +
          '" stroke="' + (currentTheme === 'dark' ? '#e2e8f0' : '#0f172a') + '" stroke-width="1"/>';
      });
      svg += '</svg>';
      const active = (obj.netIndex || 0) === idx;
      html += '<button type="button" data-s3d-net="' + idx + '" style="cursor:pointer;padding:6px;border-radius:8px;border:' +
        (active ? '2px solid #2563eb' : '1px solid #94a3b8') + ';background:' +
        (currentTheme === 'dark' ? '#1e293b' : '#ffffff') + ';color:inherit;">' + svg +
        '<div style="margin-top:4px;font-weight:600;">' + (idx + 1) + ' · ' + net.family + '</div></button>';
    });
    html += '</div><div style="margin-top:8px;text-align:right;"><button type="button" id="s3dNetClose" style="cursor:pointer;">Close</button></div>';
    el.innerHTML = html;
    document.body.appendChild(el);
    const rect = canvas.getBoundingClientRect();
    el.style.left = Math.max(8, rect.left + rect.width / 2 - 160) + 'px';
    el.style.top = Math.max(8, rect.top + 80) + 'px';
    s3dNetPickerEl = el;
    document.addEventListener('mousedown', onNetPickerOutsideDown, true);
    document.addEventListener('touchstart', onNetPickerOutsideDown, { capture: true, passive: false });
    el.querySelectorAll('[data-s3d-net]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pushHistory();
        obj.netIndex = Number(btn.getAttribute('data-s3d-net'));
        window.BoardSync.send('shape3d_update', obj);
        scheduleCloudSave();
        closeShape3dNetPicker();
        requestRender();
      });
    });
    el.querySelector('#s3dNetClose').addEventListener('click', () => closeShape3dNetPicker());
  }
  function closeShape3dNetPicker() {
    if (s3dNetPickerEl && s3dNetPickerEl.parentNode) s3dNetPickerEl.parentNode.removeChild(s3dNetPickerEl);
    s3dNetPickerEl = null;
    document.removeEventListener('mousedown', onNetPickerOutsideDown, true);
    document.removeEventListener('touchstart', onNetPickerOutsideDown, { capture: true });
  }

  // @s3d-geometry-end

  // ---------------------------------------------------------
  // OBJECT ACTIONS (DELETE, ADD FRAME, ADD SHAPE, CLEAR)
  // ---------------------------------------------------------
  function deleteSelectedObject() {
    if (!isTeacher()) return; // v4.8: students are view-only
    if (!selectedObject && !multiActive) return;
    // v4.4: delete a whole multi-selection together; locked frames are kept, never deleted.
    if (multiActive && multiSelection.length > 1) {
      const items = multiSelection.map((s) => ({ category: s.category, obj: findObject(s.category, s.id) })).filter((i) => i.obj);
      const locked = items.filter((i) => i.category === 'frame' && i.obj.locked);
      const deletable = items.filter((i) => !(i.category === 'frame' && i.obj.locked));
      if (!deletable.length) { showToast('Frame is locked'); return; }
      pushHistory();
      let hidInstrument = false;
      for (const it of deletable) {
        if (it.category === 'instrument') {
          // v5.6: deleting a lasso-selected instrument hides it (same
          // as single delete) and syncs instrument_update.
          it.obj.visible = false;
          hidInstrument = true;
          sendObjectUpdate('instrument', it.obj);
          continue;
        }
        if (it.category === 'frame') board.frames = board.frames.filter((f) => f.id !== it.obj.id);
        else if (it.category === 'shape') board.shapes = board.shapes.filter((s) => s.id !== it.obj.id);
        else if (it.category === 'shape3d') board.shapes3d = (board.shapes3d || []).filter((s) => s.id !== it.obj.id); // v4.10
        else if (it.category === 'text') board.texts = (board.texts || []).filter((t) => t.id !== it.obj.id);
        else if (it.category === 'image') board.images = board.images.filter((im) => im.id !== it.obj.id);
        else if (it.category === 'line') board.lines = board.lines.filter((l) => l.id !== it.obj.id);
        else if (it.category === 'stroke') board.strokes = board.strokes.filter((s) => s.id !== it.obj.id);
        window.BoardSync.send('object_delete', { category: it.category, id: it.obj.id });
      }
      multiActive = false; multiSelection = []; selectedObject = null;
      scheduleCloudSave(); // v4.12 FIX: persist multi-delete to cloud & IndexedDB
      updateReadouts();
      requestRender();
      if (hidInstrument) renderBoard(); // v4.24 ruler-ghost guard, as single delete
      showToast(locked.length ? ('Removed ' + deletable.length + ' items; locked frames kept') : ('Removed ' + deletable.length + ' items'));
      return;
    }
    // v4.3: a locked frame cannot be deleted (button or Delete key).
    if (selectedObject.category === 'frame') {
      const fr = findObject('frame', selectedObject.id);
      if (fr && fr.locked) { showToast('Frame is locked'); return; }
    }
    pushHistory();
    const { category, id } = selectedObject;

    if (category === 'frame') {
      board.frames = board.frames.filter((f) => f.id !== id);
    } else if (category === 'shape') {
      board.shapes = board.shapes.filter((s) => s.id !== id);
    } else if (category === 'shape3d') {
      board.shapes3d = (board.shapes3d || []).filter((s) => s.id !== id); // v4.10
    } else if (category === 'text') {
      board.texts = (board.texts || []).filter((t) => t.id !== id);
    } else if (category === 'image') {
      board.images = board.images.filter((im) => im.id !== id);
    } else if (category === 'line') {
      board.lines = board.lines.filter((l) => l.id !== id);
    } else if (category === 'stroke') {
      board.strokes = board.strokes.filter((s) => s.id !== id);
    } else if (category === 'instrument') {
      const inst = findObject('instrument', id);
      if (inst) {
        inst.visible = false;
        const key = id === 'inst_protractor' ? 'protractor' : (id === 'inst_ruler' ? 'ruler' : 'compass');
        window.BoardSync.send('instrument_update', { key, state: key === 'compass' ? compassStateForSync(inst) : inst }); // v4.29: a hidden compass sends no colour (item 14)
      }
    }

    if (category !== 'instrument') {
      window.BoardSync.send('object_delete', { category, id });
    }
    selectedObject = null;
    scheduleCloudSave(); // v4.12 FIX: persist single-object delete to cloud & IndexedDB
    updateReadouts();
    requestRender();
    // v4.24: ruler-ghost fix — after deleting an instrument, repaint
    // synchronously too. The delete only asked for a rAF repaint, and a
    // missed rAF frame left the instrument's shadow on the board until
    // the next click. renderBoard() is in the same scope (defined above).
    if (category === 'instrument') renderBoard();
    showToast('Removed selected item');
  }

  function syncSelectedObjectToControls(category, obj) {
    if (!obj) return;
    if (category === 'frame') {
      const titleInput = document.getElementById('frameTitleInput');
      const bgInput = document.getElementById('frameBgInput');
      if (titleInput) titleInput.value = obj.title || '';
      if (bgInput) bgInput.value = obj.bg || '#ffffff';
    } else if (category === 'shape') {
      const fillInput = document.getElementById('shapeFillPicker');
      const strokeInput = document.getElementById('shapeStrokePicker');
      if (fillInput && obj.fill && obj.fill !== 'transparent') fillInput.value = obj.fill;
      if (strokeInput && obj.stroke) strokeInput.value = obj.stroke;
    }
  }

    // v4.8: frame numbers follow creation time — a frame keeps its number
    // for life (deleting a frame leaves a gap, never renumbers the rest),
    // so the number on each frame shows the board's chronology at a glance.
    // Numbers also match the PDF page order (pages are creation order).
    function nextFrameSeq() {
      let m = 0;
      for (const f of board.frames) m = Math.max(m, f.seq || 0);
      return m + 1;
    }
    function ensureFrameSeqs() {
      let m = 0;
      for (const f of board.frames) m = Math.max(m, f.seq || 0);
      for (const f of board.frames) {
        if (!f.seq) { m++; f.seq = m; }
      }
      // Two devices creating at the same moment can collide on a number:
      // keep the first, renumber the rest in board order.
      const seen = new Set();
      for (const f of board.frames) {
        if (seen.has(f.seq)) { m++; f.seq = m; }
        seen.add(f.seq);
      }
    }
    // v4.25: size of the last frame added (16:9 desktop until one is added) —
  // the "Add multiple" batch reuses it so a batch matches the frames
  // Rahul was just adding.
  let lastFrameAddSize = { w: 960, h: 540, label: '16:9' };

  function addFrameToBoard(preset) {
    pushHistory();
    const rect = canvas.getBoundingClientRect();
    const center = screenToWorld(rect.width / 2, rect.height / 2);

    let w = 960, h = 540, label = '16:9';
    if (preset === '9:16') {
      w = 450;
      h = 800;
      label = '9:16';
    } else if (preset === '16:9') {
      w = 960;
      h = 540;
      label = '16:9';
    } else {
      const cw = parseInt(document.getElementById('frameCustomWInput').value, 10) || 600;
      const ch = parseInt(document.getElementById('frameCustomHInput').value, 10) || 450;
      w = Math.max(160, Math.min(2400, cw));
      h = Math.max(160, Math.min(2400, ch));
      label = w + '×' + h;
    }
    lastFrameAddSize = { w: w, h: h, label: label }; // v4.25: the multi-add reuses the last added size

    const titleInput = document.getElementById('frameTitleInput');
    const titleVal = (titleInput && titleInput.value.trim())
      ? titleInput.value.trim()
      : ('Frame ' + (board.frames.length + 1));

    const newFrame = {
      id: uid('frame'),
      type: 'frame',
      seq: nextFrameSeq(),
      x: Math.round(center.x - w / 2),
      y: Math.round(center.y - h / 2),
      w: w,
      h: h,
      bg: uiState.frameBg || '#ffffff',
      pattern: uiState.framePattern || 'dots',
      title: titleVal,
      preset: label,
      locked: false
    };

    board.frames.push(newFrame);
    selectedObject = { category: 'frame', id: newFrame.id };
    window.BoardSync.send('frame_add', newFrame);
    scheduleCloudSave(); // v4.12 FIX
    updateReadouts();
    requestRender();
    showToast('Added ' + label + ' frame');
  }

  // v4.25 ADD N FRAMES — pure geometry, no DOM or board references, so
  // frames-multi-v425-test.js can extract this block verbatim and run it
  // in Node.
  // @frames-stack-start
  // A vertical column of count same-size frames: the first at (firstX,
  // firstY), each next directly below the previous with `gap` px between
  // them. Returns the rects in top-to-bottom order.
  function computeStackedFrameRects(firstX, firstY, w, h, count, gap) {
    const rects = [];
    for (let i = 0; i < count; i++) {
      rects.push({ x: firstX, y: firstY + i * (h + gap), w: w, h: h });
    }
    return rects;
  }
  // @frames-stack-end

  // v4.25: add N frames at once from the number box in the Frames section,
  // stacked vertically. First frame centred on the current view (exactly
  // like addFrameToBoard), the rest directly below it with NO gap — each
  // frame starts where the one above ends (v4.29, wishlist item 16).
  // Titles run in sequence ('Frame ' + running number). One pushHistory
  // for the whole batch (one Undo removes all N), one frame_add per frame
  // (the same sync path as addFrameToBoard), one cloud save.
  function addMultipleFramesToBoard() {
    const input = document.getElementById('frameCountInput');
    let n = parseInt(input && input.value, 10);
    if (isNaN(n) || n < 1) {
      showToast('Enter how many frames (1–20)');
      return;
    }
    if (n > 20) n = 20;
    pushHistory();
    const rect = canvas.getBoundingClientRect();
    const center = screenToWorld(rect.width / 2, rect.height / 2);
    const size = lastFrameAddSize;
    const firstX = Math.round(center.x - size.w / 2);
    const firstY = Math.round(center.y - size.h / 2);
    const rects = computeStackedFrameRects(firstX, firstY, size.w, size.h, n, 0); // v4.29: frames touch edge to edge, no gap (item 16)
    const made = [];
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const fr = {
        id: uid('frame'),
        type: 'frame',
        seq: nextFrameSeq(),
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        bg: uiState.frameBg || '#ffffff',
        pattern: uiState.framePattern || 'dots',
        title: 'Frame ' + (board.frames.length + 1),
        preset: size.label,
        locked: false
      };
      board.frames.push(fr);
      made.push(fr);
    }
    for (const fr of made) window.BoardSync.send('frame_add', fr);
    selectedObject = { category: 'frame', id: made[made.length - 1].id };
    scheduleCloudSave();
    updateReadouts();
    requestRender();
    showToast('Added ' + made.length + ' frames');
  }

  function insertShapeCentered(shapeType) {
    pushHistory();
    // v4.13: land inside the working frame (its centre), else view centre.
    const center = workingFrameCentre();
    const w = shapeType === 'ellipse' ? 140 : 160;
    const h = shapeType === 'ellipse' ? 140 : 120;
    const newShape = {
      id: uid('shape'),
      shapeType: shapeType,
      x: Math.round(center.x - w / 2),
      y: Math.round(center.y - h / 2),
      w: w,
      h: h,
      rotation: 0,
      fill: uiState.shapeNoFill ? 'transparent' : uiState.shapeFill,
      stroke: uiState.shapeStroke,
      strokeWidth: uiState.shapeStrokeWidth
    };
    board.shapes.push(newShape);
    selectedObject = { category: 'shape', id: newShape.id };
    window.BoardSync.send('shape_add', newShape);
    scheduleCloudSave(); // v4.12 FIX
    updateReadouts();
    requestRender();
  }

  function insertLineCentered(lineType) {
    pushHistory();
    // v4.13: land inside the working frame (its centre), else view centre.
    const center = workingFrameCentre();
    if (lineType === 'measure') {
      const m = {
        id: uid('meas'),
        kind: 'measure',
        x1: Math.round(center.x - 90),
        y1: Math.round(center.y),
        x2: Math.round(center.x + 90),
        y2: Math.round(center.y),
        color: uiState.lineColor,
        width: uiState.lineWidth
      };
      board.strokes.push(m);
      selectedObject = { category: 'stroke', id: m.id };
      window.BoardSync.send('stroke_add', m);
    } else {
      const ln = {
        id: uid('line'),
        type: lineType,
        x1: Math.round(center.x - 90),
        y1: Math.round(center.y),
        x2: Math.round(center.x + 90),
        y2: Math.round(center.y),
        color: uiState.lineColor,
        width: uiState.lineWidth,
        dashed: uiState.lineDashed
      };
      board.lines.push(ln);
      selectedObject = { category: 'line', id: ln.id };
      window.BoardSync.send('line_add', ln);
    }
    scheduleCloudSave(); // v4.12 FIX
    updateReadouts();
    requestRender();
  }

  function clearDrawingsOnly() {
    pushHistory();
    board.strokes = [];
    board.shapes = [];
    board.shapes3d = []; // v4.10
    board.lines = [];
    board.texts = [];
    if (selectedObject && selectedObject.category !== 'instrument' && selectedObject.category !== 'frame') {
      selectedObject = null;
    }
    multiActive = false; multiSelection = [];
    window.BoardSync.send('clear_drawings', {});
    scheduleCloudSave(); // v4.12 FIX
    updateReadouts();
    requestRender();
    showToast('Cleared drawings (instruments & frames kept)');
  }

  // ---- v4 text box editor (floating textarea over the board) ----
  function openTextEditor(wx, wy, existing) {
    if (textEditor) commitTextEditor();
    let obj = existing;
    if (!obj) {
      pushHistory();
      obj = {
        id: uid('text'), type: 'text',
        x: Math.round(wx), y: Math.round(wy), w: 260, h: 40, rotation: 0,
        text: '', color: uiState.textColor, fontSize: uiState.textSize,
        fontFamily: uiState.textFont, bold: uiState.textBold, // v4.22
        italic: uiState.textItalic, underline: uiState.textUnderline
      };
      board.texts.push(obj);
      selectedObject = { category: 'text', id: obj.id };
    } else {
      pushHistory();
    }
    const rect = canvas.getBoundingClientRect();
    const sx = wx * viewport.zoom + viewport.panX;
    const sy = wy * viewport.zoom + viewport.panY;
    const ta = document.createElement('textarea');
    ta.value = obj.text || '';
    ta.placeholder = 'Type here…';
    ta.style.position = 'fixed';
    ta.style.left = (rect.left + sx) + 'px';
    ta.style.top = (rect.top + sy) + 'px';
    ta.style.width = Math.max(120, obj.w * viewport.zoom) + 'px';
    ta.style.minHeight = Math.max(32, obj.h * viewport.zoom) + 'px';
    ta.style.fontSize = Math.max(12, (obj.fontSize || 22) * viewport.zoom) + 'px';
    ta.style.fontFamily = textFontCss(obj); // v4.22: edit in the picked font
    ta.style.fontWeight = obj.bold ? '700' : '600';
    ta.style.fontStyle = obj.italic ? 'italic' : 'normal';
    ta.style.textDecoration = obj.underline ? 'underline' : 'none';
    ta.style.zIndex = '9999';
    ta.style.background = currentTheme === 'dark' ? '#1e293b' : '#ffffff';
    ta.style.color = currentTheme === 'dark' ? '#f8fafc' : '#0f172a';
    ta.style.border = '2px solid #2563eb';
    ta.style.borderRadius = '6px';
    ta.style.padding = '4px 6px';
    ta.style.resize = 'both';
    document.body.appendChild(ta);
    textEditor = { textarea: ta, obj: obj };
    ta.focus();
    ta.addEventListener('blur', () => commitTextEditor());
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') commitTextEditor();
    });
  }
  function commitTextEditor() {
    if (!textEditor) return;
    const { textarea, obj } = textEditor;
    textEditor = null;
    const val = textarea.value;
    if (textarea.parentNode) textarea.parentNode.removeChild(textarea);
    if (!val.trim()) {
      board.texts = (board.texts || []).filter((t) => t.id !== obj.id);
      if (selectedObject && selectedObject.id === obj.id) selectedObject = null;
      window.BoardSync.send('object_delete', { category: 'text', id: obj.id }); // v4.12 FIX: remove emptied text box on peers
    } else {
      obj.text = val;
      remeasureTextObj(obj); // v4.22: same measuring as the size bar
      selectedObject = { category: 'text', id: obj.id };
      window.BoardSync.send('text_add', obj);
    }
    scheduleCloudSave();
    requestRender();
  }

  // ---------------------------------------------------------
  // BIND UI CONTROLS & TABS
  // ---------------------------------------------------------
  // v4.25 SHARED ERASER/RUBBER SIZE SLIDER — pure functions, no DOM
  // or board references, so shared-slider-v425-test.js can extract
  // this block verbatim and run it in Node.
  // @shared-eraser-slider-start
  // The slider's range follows the eraser tool it edits (v4.24 ranges kept).
  function sharedEraserRange(tool) {
    return tool === 'rubber' ? { min: 4, max: 40 } : { min: 2, max: 20 };
  }
  // Which eraser the ONE shared slider edits right now: the selected
  // eraser tool when one is active, else the last-used eraser tool.
  function sharedEraserTarget(penSubTool, lastEraserTool) {
    if (penSubTool === 'eraser' || penSubTool === 'rubber') return penSubTool;
    return (lastEraserTool === 'rubber') ? 'rubber' : 'eraser';
  }
  // @shared-eraser-slider-end

  // v6.7: number-key tool shortcuts for Rahul's XP-Pen Deco mini7 V2
  // (its 8 express keys are set in the XP-Pen driver to send 1..8):
  //   1 Pen   2 Eraser   3 Lasso   4 Select
  //   5 Laser 6 Ruler    7 Protractor 8 Compass
  // Each key does exactly what clicking the dock does. Instruments
  // are shown ready (never toggled OFF by the key): if hidden, the
  // key clicks the same dock toggle button, so placement in the
  // working frame, history and sync all match a dock tap; if the
  // instrument is already on the board it stays where it is.
  // Returns true when the key was a number shortcut.
  function applyNumberShortcut(key) {
    if (key === '1') { switchTab('pen'); selectPenSubTool('pen'); return true; }
    if (key === '2') { switchTab('pen'); selectPenSubTool('eraser'); return true; }
    if (key === '3') { switchTab('pen'); selectPenSubTool('lasso'); return true; }
    if (key === '4') { switchTab('select'); return true; }
    if (key === '5') { switchTab('pen'); selectPenSubTool('laser'); return true; }
    const instrumentKeys = {
      '6': ['ruler', 'btnToggleRuler'],
      '7': ['protractor', 'btnToggleProtractor'],
      '8': ['compass', 'btnToggleCompass']
    };
    const entry = instrumentKeys[key];
    if (entry) {
      switchTab('instruments');
      const inst = board.instruments[entry[0]];
      if (inst && !inst.visible) {
        const btn = document.getElementById(entry[1]);
        if (btn) btn.click(); // same path as tapping the dock button
      }
      return true;
    }
    return false;
  }

  function selectPenSubTool(sub) {
    // v6.6: leaving the Lasso tool for Pen/Eraser/etc. deselects
    // the group, so the box never lingers while writing.
    if (sub !== 'lasso' && multiActive) { clearSelection(); updateReadouts(); requestRender(); }
    uiState.penSubTool = sub;
    // v4.25: remember which eraser was last used, so the shared size
    // slider still has a tool to edit when a non-eraser tool is active.
    if (sub === 'eraser' || sub === 'rubber') uiState.lastEraserTool = sub;
    document.querySelectorAll('[data-pen-sub]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-pen-sub') === uiState.penSubTool);
    });
    syncSharedEraserSlider(); // v4.25: label + range + value follow the tool
    updateCursorStyle();
  }

  // v4.25: ONE shared size slider for Eraser + Rubber. It shows the size
  // of whichever eraser tool the slider currently edits (see
  // sharedEraserTarget) — label, min/max and value all swap with it, so
  // each tool keeps its own remembered size.
  function syncSharedEraserSlider() {
    const slider = document.getElementById('sharedEraserSizeSlider');
    if (!slider) return;
    const label = document.getElementById('sharedEraserSizeLabel');
    const readout = document.getElementById('sharedEraserSizeReadout');
    const tool = sharedEraserTarget(uiState.penSubTool, uiState.lastEraserTool);
    const range = sharedEraserRange(tool);
    const size = tool === 'rubber' ? (uiState.rubberSize || 12) : (uiState.eraserSize || 4);
    slider.min = String(range.min);
    slider.max = String(range.max);
    slider.value = String(size);
    if (label) label.textContent = tool === 'rubber' ? 'Rubber:' : 'Eraser:';
    if (readout) readout.textContent = size + ' px';
  }

  // v5.1: the sub-toolbar is hidden by default; choosing a tab opens it,
  // tapping the same dock tab / the collapse button / the canvas closes it.
  function setSubBarOpen(open) {
    const el = document.getElementById('contextSubBar');
    if (el) el.classList.toggle('subbar-hidden', !open);
  }
  function isSubBarOpen() {
    const el = document.getElementById('contextSubBar');
    return !!el && !el.classList.contains('subbar-hidden');
  }

  function switchTab(tabName) {
    // v6.6: tapping the Select tool deselects any lasso group
    // (Rahul's ask). Group move/delete stay available with the
    // Lasso tool still active, Delete key and the ✕ button.
    if (tabName === 'select') { clearSelection(); updateReadouts(); requestRender(); }
    uiState.activeTab = tabName;
    // v4.25: the Pen tab always opens on the Pen tool itself — the last-used
    // sub-tool (eraser, rubber, highlighter, laser) must not stick across
    // tab visits. selectPenSubTool runs first here, so an explicit choice
    // made right after (keyboard 'e'/'l'/'p') still wins.
    if (tabName === 'pen') selectPenSubTool('pen');
    if (tabName !== 'select' && tabName !== 'shapes' && s3dFillColor) {
      s3dFillColor = null;
      refreshShape3dControls();
    }
    document.querySelectorAll('[data-tab-btn]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-tab-btn') === tabName);
    });
    document.querySelectorAll('[data-tab-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.getAttribute('data-tab-panel') !== tabName);
    });
    setSubBarOpen(true);
    updateCursorStyle();
  }

  // v5.9: class list lives in a popover opened from the single dock
  // Classes icon (below Text Box). Top-middle tray removed — student
  // phones get the writing space back.
  function closeClassPopover() {
    const wrap = document.getElementById('classTabBarWrap');
    if (wrap) wrap.classList.add('class-pop-hidden');
    const btn = document.getElementById('btnClassTabs');
    if (btn) btn.classList.remove('active');
  }
  function toggleClassPopover() {
    const wrap = document.getElementById('classTabBarWrap');
    if (!wrap) return;
    const opening = wrap.classList.contains('class-pop-hidden');
    wrap.classList.toggle('class-pop-hidden', !opening);
    const btn = document.getElementById('btnClassTabs');
    if (btn) btn.classList.toggle('active', opening);
    if (opening) renderClassTabs();
  }

  function bindToolbarControls() {
    const btnClassTabs = document.getElementById('btnClassTabs');
    if (btnClassTabs) {
      btnClassTabs.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleClassPopover();
      });
    }
    document.addEventListener('pointerdown', (e) => {
      const wrap = document.getElementById('classTabBarWrap');
      if (!wrap || wrap.classList.contains('class-pop-hidden')) return;
      const t = e.target;
      if (t && t.closest && (t.closest('#classTabBarWrap') || t.closest('#btnClassTabs'))) return;
      closeClassPopover();
    });
    // Main tool tabs
    document.querySelectorAll('[data-tab-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tabName = btn.getAttribute('data-tab-btn');
        if (tabName === 'select') { clearSelection(); updateReadouts(); requestRender(); } // v6.6
        if (tabName === uiState.activeTab && isSubBarOpen()) setSubBarOpen(false);
        else switchTab(tabName);
      });
    });

    // v5.1: the ▾ button closes the sub-toolbar (a dock tap reopens it);
    // starting to draw / tapping the canvas closes it too.
    const btnCollapseSubBar = document.getElementById('btnCollapseSubBar');
    if (btnCollapseSubBar) {
      btnCollapseSubBar.addEventListener('click', () => setSubBarOpen(false));
    }
    const boardCanvasEl = document.getElementById('boardCanvas');
    if (boardCanvasEl) {
      boardCanvasEl.addEventListener('mousedown', () => setSubBarOpen(false));
      boardCanvasEl.addEventListener('touchstart', () => setSubBarOpen(false), { passive: true });
    }

    // v5.3: clicking/tapping anywhere outside the sub-toolbar and
    // outside the dock tabs closes the sub-options. Clicks inside the
    // sub-toolbar keep it open; a different dock tab switches panel
    // (its own click handler); other buttons still fire normally —
    // this only hides the tray, it never blocks the click.
    document.addEventListener('pointerdown', (e) => {
      if (!isSubBarOpen()) return;
      const t = e.target;
      if (t && t.closest && (t.closest('#contextSubBar') || t.closest('[data-tab-btn]'))) return;
      setSubBarOpen(false);
    });

    // v5.1: room card (code / Copy Link / Save / cloud / lock) is hidden by
    // default; tapping the Geo Board brand row shows/hides it (v5.2: the
    // room card opens just below the brand card). The Live pill
    // and device count stay visible.
    const brandRowEl = document.querySelector('#topLeftCard .brand-row');
    const roomCardEl = document.getElementById('topRightCard');
    if (brandRowEl && roomCardEl) {
      brandRowEl.addEventListener('click', () => {
        roomCardEl.classList.toggle('room-hidden');
      });
    }

    // v4.10: 3D shape buttons — tap one to place that shape at the centre
    // of the current view (they insert immediately; there is no drag-to-draw).
    document.querySelectorAll('[data-shape3d-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        insertShape3d(btn.getAttribute('data-shape3d-kind'));
      });
    });

    // Pan mode toggle button
    const btnPanMode = document.getElementById('btnPanMode');
    if (btnPanMode) {
      btnPanMode.addEventListener('click', () => {
        uiState.panModeToggle = !uiState.panModeToggle;
        btnPanMode.classList.toggle('active', uiState.panModeToggle);
        updateCursorStyle();
      });
    }

    // Delete selected object button
    const btnDelete = document.getElementById('btnDeleteSelected');
    if (btnDelete) {
      btnDelete.addEventListener('click', () => deleteSelectedObject());
    }

    // v4.7: Delete button in the left toolbar — the header Delete button
    // is unreachable on a phone (no keyboard, and the header scrolls away
    // in landscape), so this is the mobile delete control. It deletes
    // whatever is selected, images included.
    const btnDeleteToolbar = document.getElementById('btnDeleteToolbar');
    if (btnDeleteToolbar) {
      btnDeleteToolbar.addEventListener('click', () => deleteSelectedObject());
    }

    // v3: Images — + picker button, hidden file input, Crop button
    const btnAddImage = document.getElementById('btnAddImage');
    const imageFileInput = document.getElementById('imageFileInput');
    if (btnAddImage && imageFileInput) {
      btnAddImage.addEventListener('click', () => imageFileInput.click());
      imageFileInput.addEventListener('change', () => {
        addImagesFromFiles(imageFileInput.files);
        imageFileInput.value = '';
      });
    }
    const btnCropImage = document.getElementById('btnCropImage');
    if (btnCropImage) {
      btnCropImage.addEventListener('click', () => startCropMode());
    }

    // v3: Frames-only PDF export
    const btnExportPdf = document.getElementById('btnExportPdf');
    if (btnExportPdf) {
      btnExportPdf.addEventListener('click', () => exportFramesToPdf());
    }

    // v3: Voice call buttons
    const btnVoiceCall = document.getElementById('btnVoiceCall');
    const btnVoiceMic = document.getElementById('btnVoiceMic');
    const btnVoiceSpeaker = document.getElementById('btnVoiceSpeaker');
    if (btnVoiceCall) btnVoiceCall.addEventListener('click', () => joinVoiceCall());
    if (btnVoiceMic) btnVoiceMic.addEventListener('click', () => toggleVoiceMic());
    if (btnVoiceSpeaker) btnVoiceSpeaker.addEventListener('click', () => toggleVoiceSpeaker());
    const btnVoiceLeave = document.getElementById('btnVoiceLeave');
    if (btnVoiceLeave) btnVoiceLeave.addEventListener('click', () => leaveVoiceCall());
    updateVoiceButtons();

    // Pen sub-tools
    document.querySelectorAll('[data-pen-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectPenSubTool(btn.getAttribute('data-pen-sub'));
      });
    });

    // Pen color swatches & custom picker
    document.querySelectorAll('[data-pen-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.penColor = btn.getAttribute('data-pen-color');
        board.instruments.compass.color = uiState.penColor;
        document.querySelectorAll('[data-pen-color]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-pen-color') === uiState.penColor);
        });
        const customInput = document.getElementById('penColorCustom');
        if (customInput) customInput.value = uiState.penColor;
      });
    });

    const penColorCustom = document.getElementById('penColorCustom');
    if (penColorCustom) {
      penColorCustom.addEventListener('input', (e) => {
        uiState.penColor = e.target.value;
        board.instruments.compass.color = uiState.penColor;
      });
    }

    // v4.10: Pen Thickness slider (1–20 px) — replaces the 3 fixed widths.
    // New strokes only; the pen dot cursor follows the thickness (updateCursorStyle).
    const thicknessSlider = document.getElementById('penThicknessSlider');
    const thicknessReadout = document.getElementById('penThicknessReadout');
    if (thicknessSlider) {
      thicknessSlider.addEventListener('input', () => {
        uiState.penWidth = parseFloat(thicknessSlider.value) || 2;
        if (thicknessReadout) thicknessReadout.textContent = uiState.penWidth + ' px';
        updateCursorStyle();
      });
    }

    // v4.25: ONE shared size slider for Eraser + Rubber (the two separate
    // sliders are gone). It edits whichever eraser tool it currently
    // shows (see sharedEraserTarget); each tool remembers its own size,
    // and the cursor dot follows the active eraser (updateCursorStyle).
    const sharedEraserSizeSlider = document.getElementById('sharedEraserSizeSlider');
    const sharedEraserSizeReadout = document.getElementById('sharedEraserSizeReadout');
    if (sharedEraserSizeSlider) {
      sharedEraserSizeSlider.addEventListener('input', () => {
        const tool = sharedEraserTarget(uiState.penSubTool, uiState.lastEraserTool);
        const val = parseFloat(sharedEraserSizeSlider.value);
        if (tool === 'rubber') {
          uiState.rubberSize = val || 12;
          if (sharedEraserSizeReadout) sharedEraserSizeReadout.textContent = uiState.rubberSize + ' px';
        } else {
          uiState.eraserSize = val || 4;
          if (sharedEraserSizeReadout) sharedEraserSizeReadout.textContent = uiState.eraserSize + ' px';
        }
        updateCursorStyle();
      });
    }
    syncSharedEraserSlider(); // v4.25: label + range + value for the startup tool

    // Snap to Ruler edge checkbox
    const chkSnapRuler = document.getElementById('chkSnapRuler');
    if (chkSnapRuler) {
      chkSnapRuler.addEventListener('change', (e) => {
        uiState.snapToRuler = e.target.checked;
      });
    }

    // Shapes tab controls
    document.querySelectorAll('[data-shape-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.shapeType = btn.getAttribute('data-shape-type');
        uiState.drawLineMode = false;
        document.querySelectorAll('[data-shape-type]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-shape-type') === uiState.shapeType);
        });
        document.querySelectorAll('[data-line-type]').forEach((b) => b.classList.remove('active'));
      });
    });

    const btnInsertShapeNow = document.getElementById('btnInsertShapeNow');
    if (btnInsertShapeNow) {
      btnInsertShapeNow.addEventListener('click', () => {
        insertGeo2d(uiState.geo2dKind); // v6.0
      });
    }
    // v6.0: Shapes panel 2D/3D toggle + 2D geometry shape buttons
    document.querySelectorAll('[data-shapes-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.shapesMode = btn.getAttribute('data-shapes-mode');
        document.querySelectorAll('[data-shapes-mode]').forEach((b) =>
          b.classList.toggle('active', b === btn));
        const c2 = document.getElementById('shapes2dCluster');
        const c3 = document.getElementById('shapes3dCluster');
        if (c2) c2.style.display = uiState.shapesMode === '2d' ? 'flex' : 'none';
        if (c3) c3.style.display = uiState.shapesMode === '3d' ? 'flex' : 'none';
      });
    });
    document.querySelectorAll('[data-geo2d-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.geo2dKind = btn.getAttribute('data-geo2d-kind');
        document.querySelectorAll('[data-geo2d-kind]').forEach((b) =>
          b.classList.toggle('active', b === btn));
        insertGeo2d(uiState.geo2dKind);
      });
    });

    const shapeFillPicker = document.getElementById('shapeFillPicker');
    if (shapeFillPicker) {
      shapeFillPicker.addEventListener('input', (e) => {
        uiState.shapeFill = e.target.value;
        uiState.shapeNoFill = false;
        const noFillChk = document.getElementById('chkShapeNoFill');
        if (noFillChk) noFillChk.checked = false;
        if (selectedObject && selectedObject.category === 'shape') {
          const sh = findObject('shape', selectedObject.id);
          if (sh) {
            sh.fill = uiState.shapeFill;
            window.BoardSync.send('shape_update', sh);
            requestRender();
          }
        }
      });
    }

    const chkShapeNoFill = document.getElementById('chkShapeNoFill');
    if (chkShapeNoFill) {
      chkShapeNoFill.addEventListener('change', (e) => {
        uiState.shapeNoFill = e.target.checked;
        if (selectedObject && selectedObject.category === 'shape') {
          const sh = findObject('shape', selectedObject.id);
          if (sh) {
            sh.fill = uiState.shapeNoFill ? 'transparent' : uiState.shapeFill;
            window.BoardSync.send('shape_update', sh);
            requestRender();
          }
        }
      });
    }

    const shapeStrokePicker = document.getElementById('shapeStrokePicker');
    if (shapeStrokePicker) {
      shapeStrokePicker.addEventListener('input', (e) => {
        uiState.shapeStroke = e.target.value;
        if (selectedObject && selectedObject.category === 'shape') {
          const sh = findObject('shape', selectedObject.id);
          if (sh) {
            sh.stroke = uiState.shapeStroke;
            window.BoardSync.send('shape_update', sh);
            requestRender();
          }
        }
      });
    }

    document.querySelectorAll('[data-shape-width]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.shapeStrokeWidth = parseFloat(btn.getAttribute('data-shape-width')) || 3;
        document.querySelectorAll('[data-shape-width]').forEach((b) => {
          b.classList.toggle('active', parseFloat(b.getAttribute('data-shape-width')) === uiState.shapeStrokeWidth);
        });
        if (selectedObject && selectedObject.category === 'shape') {
          const sh = findObject('shape', selectedObject.id);
          if (sh) {
            sh.strokeWidth = uiState.shapeStrokeWidth;
            window.BoardSync.send('shape_update', sh);
            requestRender();
          }
        }
      });
    });

    // Lines tab controls
    document.querySelectorAll('[data-line-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.lineType = btn.getAttribute('data-line-type');
        uiState.drawLineMode = true;
        document.querySelectorAll('[data-line-type]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-line-type') === uiState.lineType);
        });
        document.querySelectorAll('[data-shape-type]').forEach((b) => b.classList.remove('active'));
      });
    });

    const btnInsertLineNow = document.getElementById('btnInsertLineNow');
    if (btnInsertLineNow) {
      btnInsertLineNow.addEventListener('click', () => {
        insertLineCentered(uiState.lineType);
      });
    }

    const lineColorPicker = document.getElementById('lineColorPicker');
    if (lineColorPicker) {
      lineColorPicker.addEventListener('input', (e) => {
        uiState.lineColor = e.target.value;
        if (selectedObject && selectedObject.category === 'line') {
          const ln = findObject('line', selectedObject.id);
          if (ln) {
            ln.color = uiState.lineColor;
            window.BoardSync.send('line_update', ln);
            requestRender();
          }
        }
      });
    }

    document.querySelectorAll('[data-line-width]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.lineWidth = parseFloat(btn.getAttribute('data-line-width')) || 3;
        document.querySelectorAll('[data-line-width]').forEach((b) => {
          b.classList.toggle('active', parseFloat(b.getAttribute('data-line-width')) === uiState.lineWidth);
        });
        if (selectedObject && selectedObject.category === 'line') {
          const ln = findObject('line', selectedObject.id);
          if (ln) {
            ln.width = uiState.lineWidth;
            window.BoardSync.send('line_update', ln);
            requestRender();
          }
        }
      });
    });

    const chkLineDashed = document.getElementById('chkLineDashed');
    if (chkLineDashed) {
      chkLineDashed.addEventListener('change', (e) => {
        uiState.lineDashed = e.target.checked;
        if (selectedObject && selectedObject.category === 'line') {
          const ln = findObject('line', selectedObject.id);
          if (ln) {
            ln.dashed = uiState.lineDashed;
            window.BoardSync.send('line_update', ln);
            requestRender();
          }
        }
      });
    }

    // Frames tab controls
    const btnAddFrameMobile = document.getElementById('btnAddFrameMobile');
    const btnAddFrameDesktop = document.getElementById('btnAddFrameDesktop');
    const btnAddFrameCustom = document.getElementById('btnAddFrameCustom');

    if (btnAddFrameMobile) btnAddFrameMobile.addEventListener('click', () => addFrameToBoard('9:16'));
    if (btnAddFrameDesktop) btnAddFrameDesktop.addEventListener('click', () => addFrameToBoard('16:9'));
    if (btnAddFrameCustom) btnAddFrameCustom.addEventListener('click', () => addFrameToBoard('custom'));

    // v4.25: add N frames at once, stacked vertically
    const btnAddFramesMultiple = document.getElementById('btnAddFramesMultiple');
    if (btnAddFramesMultiple) btnAddFramesMultiple.addEventListener('click', () => addMultipleFramesToBoard());

    const frameTitleInput = document.getElementById('frameTitleInput');
    if (frameTitleInput) {
      frameTitleInput.addEventListener('input', (e) => {
        uiState.frameTitle = e.target.value;
        if (selectedObject && selectedObject.category === 'frame') {
          const fr = findObject('frame', selectedObject.id);
          if (fr && fr.locked) { showToast('Frame is locked'); if (frameTitleInput) frameTitleInput.value = fr.title || ''; return; }
          if (fr) {
            fr.title = e.target.value;
            window.BoardSync.send('frame_update', fr, 50);
            requestRender();
          }
        }
      });
    }

    const frameBgInput = document.getElementById('frameBgInput');
    if (frameBgInput) {
      frameBgInput.addEventListener('input', (e) => {
        uiState.frameBg = e.target.value;
        if (selectedObject && selectedObject.category === 'frame') {
          const fr = findObject('frame', selectedObject.id);
          if (fr && fr.locked) { showToast('Frame is locked'); if (frameBgInput) frameBgInput.value = fr.bg || '#ffffff'; return; }
          if (fr) {
            fr.bg = e.target.value;
            window.BoardSync.send('frame_update', fr, 50);
            requestRender();
          }
        }
      });
    }

    document.querySelectorAll('[data-frame-bg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = btn.getAttribute('data-frame-bg');
        uiState.frameBg = col;
        if (frameBgInput) frameBgInput.value = col;
        if (selectedObject && selectedObject.category === 'frame') {
          const fr = findObject('frame', selectedObject.id);
          if (fr && fr.locked) { showToast('Frame is locked'); return; }
          if (fr) {
            fr.bg = col;
            window.BoardSync.send('frame_update', fr);
            requestRender();
          }
        }
      });
    });

    // Instruments controls
    // v4.11: an instrument toggled on lands inside the frame being worked on.
    // Working frame = the frame containing the centre of the current view;
    // if none contains it, the viewport centre itself. The instrument only
    // moves when it is currently outside that frame, so a deliberately
    // placed instrument stays where the teacher left it.
    function workingFrameTarget() {
      const rect = canvas.getBoundingClientRect();
      const c = screenToWorld(rect.width / 2, rect.height / 2);
      for (let i = board.frames.length - 1; i >= 0; i--) {
        const fr = board.frames[i];
        const local = fr.rotation ? unrotatePoint(c.x, c.y, fr.x + fr.w / 2, fr.y + fr.h / 2, fr.rotation) : c;
        if (local.x >= fr.x && local.x <= fr.x + fr.w && local.y >= fr.y && local.y <= fr.y + fr.h) {
          return { frame: fr, x: fr.x + fr.w / 2, y: fr.y + fr.h / 2 };
        }
      }
      return { frame: null, x: c.x, y: c.y };
    }
    function instrumentAnchor(key) {
      const inst = board.instruments[key];
      if (!inst) return null;
      if (key === 'ruler') {
        const w = (inst.lengthCm || 30) * PX_PER_CM;
        return { x: inst.x + w / 2, y: inst.y + (inst.heightPx || 54) / 2 };
      }
      if (key === 'protractor') return { x: inst.x, y: inst.y };
      if (key === 'compass') return { x: inst.nx, y: inst.ny };
      return null;
    }
    function placeInstrumentInWorkingFrame(key) {
      const inst = board.instruments[key];
      if (!inst) return;
      const target = workingFrameTarget();
      const a = instrumentAnchor(key);
      // Already inside the working frame (or on screen when there is no
      // frame)? Leave it where the teacher put it.
      if (target.frame) {
        if (a && a.x >= target.frame.x && a.x <= target.frame.x + target.frame.w &&
            a.y >= target.frame.y && a.y <= target.frame.y + target.frame.h) return;
      } else if (a) {
        const rect = canvas.getBoundingClientRect();
        const s = worldToScreen(a.x, a.y);
        if (s.x >= 0 && s.x <= rect.width && s.y >= 0 && s.y <= rect.height) return;
      }
      // Move it to the frame centre (clamped inside the frame when there is one).
      if (key === 'ruler') {
        const w = (inst.lengthCm || 30) * PX_PER_CM;
        const h = inst.heightPx || 54;
        let nx = target.x - w / 2, ny = target.y - h / 2;
        if (target.frame) {
          nx = Math.max(target.frame.x, Math.min(target.frame.x + target.frame.w - w, nx));
          ny = Math.max(target.frame.y, Math.min(target.frame.y + target.frame.h - h, ny));
          // Frame narrower than the ruler: centre it anyway (it can be dragged).
          if (w > target.frame.w) nx = target.frame.x + target.frame.w / 2 - w / 2;
          if (h > target.frame.h) ny = target.frame.y + target.frame.h / 2 - h / 2;
        }
        inst.x = nx; inst.y = ny;
      } else if (key === 'protractor') {
        inst.x = target.x; inst.y = target.y;
      } else if (key === 'compass') {
        const d = dist(inst.nx, inst.ny, inst.px, inst.py) || 150;
        inst.nx = target.x; inst.ny = target.y;
        inst.px = target.x + d; inst.py = target.y;
      }
    }

    const btnToggleProtractor = document.getElementById('btnToggleProtractor');
    const btnToggleRuler = document.getElementById('btnToggleRuler');
    const btnToggleCompass = document.getElementById('btnToggleCompass');
    const btnStampProtractorRay = document.getElementById('btnStampProtractorRay');

    if (btnToggleProtractor) {
      btnToggleProtractor.addEventListener('click', () => {
        pushHistory();
        board.instruments.protractor.visible = !board.instruments.protractor.visible;
        if (board.instruments.protractor.visible) placeInstrumentInWorkingFrame('protractor');
        window.BoardSync.send('instrument_update', { key: 'protractor', state: board.instruments.protractor });
        scheduleCloudSave();
        updateReadouts();
        requestRender();
      });
    }
    if (btnToggleRuler) {
      btnToggleRuler.addEventListener('click', () => {
        pushHistory();
        board.instruments.ruler.visible = !board.instruments.ruler.visible;
        if (board.instruments.ruler.visible) placeInstrumentInWorkingFrame('ruler');
        window.BoardSync.send('instrument_update', { key: 'ruler', state: board.instruments.ruler });
        scheduleCloudSave();
        updateReadouts();
        requestRender();
      });
    }
    if (btnToggleCompass) {
      btnToggleCompass.addEventListener('click', () => {
        pushHistory();
        board.instruments.compass.visible = !board.instruments.compass.visible;
        if (board.instruments.compass.visible) placeInstrumentInWorkingFrame('compass');
        window.BoardSync.send('instrument_update', { key: 'compass', state: compassStateForSync(board.instruments.compass) }); // v4.29: colour stays local (item 14)
        scheduleCloudSave();
        updateReadouts();
        requestRender();
      });
    }
    if (btnStampProtractorRay) {
      btnStampProtractorRay.addEventListener('click', () => {
        if (!board.instruments.protractor.visible) {
          board.instruments.protractor.visible = true;
          placeInstrumentInWorkingFrame('protractor');
          window.BoardSync.send('instrument_update', { key: 'protractor', state: board.instruments.protractor });
        }
        stampProtractorRayAction();
      });
    }

    const btnFlipProtractor = document.getElementById('btnFlipProtractor');
    if (btnFlipProtractor) {
      btnFlipProtractor.addEventListener('click', () => {
        const prot = board.instruments.protractor;
        prot.rayAngle = 180 - prot.rayAngle;
        window.BoardSync.send('instrument_update', { key: 'protractor', state: prot });
        updateReadouts();
        requestRender();
        showToast('Protractor flipped');
      });
    }

    // Clear Drawings button & in-page confirmation popover
    const btnClearDrawings = document.getElementById('btnClearDrawings');
    const clearConfirmModal = document.getElementById('clearConfirmModal');
    const btnConfirmClearYes = document.getElementById('btnConfirmClearYes');
    const btnConfirmClearNo = document.getElementById('btnConfirmClearNo');

    if (btnClearDrawings && clearConfirmModal) {
      btnClearDrawings.addEventListener('click', () => {
        clearConfirmModal.classList.remove('hidden');
      });
    }
    if (btnConfirmClearNo && clearConfirmModal) {
      btnConfirmClearNo.addEventListener('click', () => {
        clearConfirmModal.classList.add('hidden');
      });
    }
    if (btnConfirmClearYes && clearConfirmModal) {
      btnConfirmClearYes.addEventListener('click', () => {
        clearConfirmModal.classList.add('hidden');
        clearDrawingsOnly();
      });
    }

    // Viewport Zoom Controls (Bottom-Right Floating Bar)
    const btnZoomIn = document.getElementById('btnZoomIn');
    const btnZoomOut = document.getElementById('btnZoomOut');
    const btnZoomReset = document.getElementById('btnZoomReset');
    const btnZoomFit = document.getElementById('btnZoomFit');

    if (btnZoomIn) {
      btnZoomIn.addEventListener('click', () => {
        const rect = canvas.getBoundingClientRect();
        zoomAtScreenPoint(1.2, rect.width / 2, rect.height / 2);
      });
    }
    if (btnZoomOut) {
      btnZoomOut.addEventListener('click', () => {
        const rect = canvas.getBoundingClientRect();
        zoomAtScreenPoint(1 / 1.2, rect.width / 2, rect.height / 2);
      });
    }
    if (btnZoomReset) {
      btnZoomReset.addEventListener('click', () => resetZoom100());
    }
    if (btnZoomFit) {
      btnZoomFit.addEventListener('click', () => fitBoardToScreen());
    }

    // v4.12: Bind new classroom controls (Prev/Next frame, Bring students, Spotlight curtain, Duplicate, Frame patterns, Math symbols, Shortcuts modal)
    const btnPrevFrame = document.getElementById('btnPrevFrame');
    const btnNextFrame = document.getElementById('btnNextFrame');
    if (btnPrevFrame) btnPrevFrame.addEventListener('click', () => jumpToAdjacentFrame(-1));
    if (btnNextFrame) btnNextFrame.addEventListener('click', () => jumpToAdjacentFrame(1));

    const btnBringStudents = document.getElementById('btnBringStudents');
    if (btnBringStudents) btnBringStudents.addEventListener('click', () => broadcastBringStudentsHere());

    const btnToggleSpotlight = document.getElementById('btnToggleSpotlight');
    if (btnToggleSpotlight) btnToggleSpotlight.addEventListener('click', () => toggleSpotlightCurtain());

    const btnDuplicateSelected = document.getElementById('btnDuplicateSelected');
    if (btnDuplicateSelected) btnDuplicateSelected.addEventListener('click', () => duplicateSelectedObjects());

    const btnShortcutsHelp = document.getElementById('btnShortcutsHelp');
    const btnShortcutsClose = document.getElementById('btnShortcutsClose');
    const shortcutsModal = document.getElementById('shortcutsModal');
    if (btnShortcutsHelp) btnShortcutsHelp.addEventListener('click', () => toggleShortcutsModal());
    if (btnShortcutsClose && shortcutsModal) btnShortcutsClose.addEventListener('click', () => shortcutsModal.classList.add('hidden'));
    if (shortcutsModal) shortcutsModal.addEventListener('click', (e) => { if (e.target === shortcutsModal) shortcutsModal.classList.add('hidden'); });

    // v4.12: Frame paper pattern buttons ('grid' | 'dots' | 'lined' | 'blank')
    document.querySelectorAll('[data-frame-pattern]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pat = btn.getAttribute('data-frame-pattern') || 'grid';
        uiState.framePattern = pat;
        document.querySelectorAll('[data-frame-pattern]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-frame-pattern') === pat);
        });
        if (selectedObject && selectedObject.category === 'frame') {
          const fr = findObject('frame', selectedObject.id);
          if (fr && fr.locked) { showToast('Frame is locked'); return; }
          if (fr) {
            pushHistory();
            fr.pattern = pat;
            syncFrameChange(fr);
          }
        }
      });
    });

    // v4.12: Quick Geometry & Math Symbol buttons in Text Box bar
    document.querySelectorAll('[data-math-sym]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        // Prevent blurring an open textEditor when clicking a math symbol button
        e.preventDefault();
      });
      btn.addEventListener('click', () => {
        const sym = btn.getAttribute('data-math-sym') || '';
        if (!sym) return;
        if (textEditor && textEditor.textarea) {
          const ta = textEditor.textarea;
          const start = ta.selectionStart || 0;
          const end = ta.selectionEnd || 0;
          ta.value = ta.value.slice(0, start) + sym + ta.value.slice(end);
          ta.selectionStart = ta.selectionEnd = start + sym.length;
          ta.focus();
        } else if (selectedObject && selectedObject.category === 'text') {
          const tx = findObject('text', selectedObject.id);
          if (tx) {
            pushHistory();
            tx.text = (tx.text || '') + sym;
            window.BoardSync.send('text_update', tx);
            scheduleCloudSave();
            requestRender();
          }
        } else {
          const c = viewCentreWorld();
          openTextEditor(c.x - 80, c.y - 20, null);
          if (textEditor && textEditor.textarea) {
            textEditor.textarea.value = sym;
            textEditor.textarea.selectionStart = textEditor.textarea.selectionEnd = sym.length;
          }
        }
      });
    });
  }
  // =========================================================
  // v4.12 HELPFUL LIVE-TEACHING ADDITIONS (MODULAR & SEPARATE)
  // =========================================================

  // ADDITION 1: Live Laser Pointer rendering (ephemeral fading red trail)
  function drawLaserTrails() {
    if (!laserTrails.length) return;
    const now = performance.now();
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const tr of laserTrails) {
      const pts = tr.points;
      if (!pts || !pts.length) continue;
      for (let i = 1; i < pts.length; i++) {
        const age = now - pts[i].ts;
        const alpha = Math.max(0, 1 - age / LASER_TRAIL_MS);
        if (alpha <= 0.02) continue;
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = 'rgba(239, 68, 68, ' + (alpha * 0.35).toFixed(3) + ')';
        ctx.lineWidth = (12 * alpha) / viewport.zoom;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(239, 68, 68, ' + (alpha * 0.95).toFixed(3) + ')';
        ctx.lineWidth = (3.5 * alpha) / viewport.zoom;
        ctx.stroke();
      }
      const head = pts[pts.length - 1];
      const headAge = now - head.ts;
      if (headAge < 250) {
        ctx.beginPath();
        ctx.arc(head.x, head.y, 5 / viewport.zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#ef4444';
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // ADDITION 2: "Bring Students Here" (Focus Class on Teacher's Current Frame / Viewport)
  function broadcastBringStudentsHere() {
    if (!isTeacher()) return;
    const rect = getFastCanvasRect();
    const centre = screenToWorld(rect.width / 2, rect.height / 2);
    // If the teacher is looking inside a frame, send that frame ID so students fit that frame cleanly
    let targetFrameId = null;
    for (let i = board.frames.length - 1; i >= 0; i--) {
      const fr = board.frames[i];
      if (centre.x >= fr.x && centre.x <= fr.x + fr.w && centre.y >= fr.y && centre.y <= fr.y + fr.h) {
        targetFrameId = fr.id;
        break;
      }
    }
    window.BoardSync.send('follow_frame', {
      frameId: targetFrameId,
      wx: Math.round(centre.x),
      wy: Math.round(centre.y),
      zoom: Number(viewport.zoom.toFixed(3))
    });
    showToast(targetFrameId ? 'Focused class on current frame' : 'Focused class on your current view');
  }

  function animateViewportTo(targetPanX, targetPanY, targetZoom) {
    const startPanX = viewport.panX;
    const startPanY = viewport.panY;
    const startZoom = viewport.zoom;
    const startTime = performance.now();
    const dur = 260;
    const step = (now) => {
      const t = Math.min(1, (now - startTime) / dur);
      const ease = 1 - Math.pow(1 - t, 3);
      viewport.panX = startPanX + (targetPanX - startPanX) * ease;
      viewport.panY = startPanY + (targetPanY - startPanY) * ease;
      viewport.zoom = startZoom + (targetZoom - startZoom) * ease;
      updateReadouts();
      requestRender();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function fitFrameInView(fr) {
    if (!fr) return;
    const rect = getFastCanvasRect();
    const pad = 48;
    const scaleX = Math.max(100, rect.width - pad * 2) / fr.w;
    const scaleY = Math.max(100, rect.height - pad * 2) / fr.h;
    const targetZoom = Math.max(viewport.minZoom, Math.min(1.6, Math.min(scaleX, scaleY)));
    const targetPanX = (rect.width - fr.w * targetZoom) / 2 - fr.x * targetZoom;
    const targetPanY = (rect.height - fr.h * targetZoom) / 2 - fr.y * targetZoom;
    animateViewportTo(targetPanX, targetPanY, targetZoom);
  }

  // ADDITION 3: Quick Frame Stepper (Prev / Next Frame in bottom-right HUD & [ / ] keys)
  function getActiveFrameIndex() {
    if (!board.frames.length) return -1;
    if (selectedObject && selectedObject.category === 'frame') {
      const idx = board.frames.findIndex((f) => f.id === selectedObject.id);
      if (idx >= 0) return idx;
    }
    const rect = getFastCanvasRect();
    const c = screenToWorld(rect.width / 2, rect.height / 2);
    let bestIdx = 0;
    let bestDist = Infinity;
    board.frames.forEach((fr, i) => {
      const d = dist(c.x, c.y, fr.x + fr.w / 2, fr.y + fr.h / 2);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    });
    return bestIdx;
  }

  function updateFrameHudIndicator() {
    const el = document.getElementById('hudFrameIndicator');
    if (!el) return;
    if (!board.frames.length) {
      el.textContent = '0/0';
      return;
    }
    const idx = getActiveFrameIndex();
    const fr = board.frames[idx] || board.frames[0];
    el.textContent = 'F' + (fr.seq || (idx + 1)) + '/' + board.frames.length;
  }

  function jumpToAdjacentFrame(delta) {
    if (!board.frames.length) { showToast('No frames on the board'); return; }
    const cur = getActiveFrameIndex();
    const nextIdx = (cur + delta + board.frames.length) % board.frames.length;
    const target = board.frames[nextIdx];
    if (isTeacher()) selectedObject = { category: 'frame', id: target.id };
    fitFrameInView(target);
    showToast('Frame ' + (target.seq || (nextIdx + 1)) + ' of ' + board.frames.length);
  }

  // ADDITION 4: Frame Spotlight / Step-by-Step Reveal Curtain
  function getSpotlightFrame() {
    if (!board.frames.length) return null;
    if (board.spotlight && board.spotlight.frameId) {
      const found = board.frames.find((f) => f.id === board.spotlight.frameId);
      if (found) return found;
    }
    const idx = getActiveFrameIndex();
    return board.frames[idx] || board.frames[0];
  }

  function toggleSpotlightCurtain() {
    if (!isTeacher()) return;
    if (!board.frames.length) { showToast('Add a frame first to use the Spotlight Curtain'); return; }
    board.spotlight = board.spotlight || { enabled: false, frameId: null, revealRatio: 0.35 };
    board.spotlight.enabled = !board.spotlight.enabled;
    if (board.spotlight.enabled) {
      const fr = getSpotlightFrame();
      board.spotlight.frameId = fr ? fr.id : board.frames[0].id;
      if (typeof board.spotlight.revealRatio !== 'number') board.spotlight.revealRatio = 0.35;
      showToast('Curtain on — drag the blue bar down to reveal steps');
    } else {
      showToast('Spotlight curtain off');
    }
    window.BoardSync.send('spotlight_update', board.spotlight);
    scheduleCloudSave();
    updateReadouts();
    requestRender();
  }

  function drawSpotlightCurtain() {
    if (!board.spotlight || !board.spotlight.enabled) return;
    const fr = getSpotlightFrame();
    if (!fr) return;
    const ratio = Math.max(0.05, Math.min(0.98, board.spotlight.revealRatio || 0.35));
    const curY = fr.y + fr.h * ratio;
    const curH = fr.y + fr.h - curY;
    if (curH <= 1) return;

    ctx.save();
    ctx.fillStyle = currentTheme === 'dark' ? 'rgba(15, 23, 42, 0.94)' : 'rgba(30, 41, 59, 0.92)';
    ctx.fillRect(fr.x + 1, curY, fr.w - 2, curH - 1);

    // Draggable top handle bar along the curtain edge
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 3 / viewport.zoom;
    ctx.beginPath();
    ctx.moveTo(fr.x + 1, curY);
    ctx.lineTo(fr.x + fr.w - 1, curY);
    ctx.stroke();

    if (isTeacher()) {
      const pillW = 136 / viewport.zoom;
      const pillH = 22 / viewport.zoom;
      const px = fr.x + fr.w / 2 - pillW / 2;
      const py = curY - pillH / 2;
      ctx.fillStyle = '#2563eb';
      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 11 / viewport.zoom);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 ' + (11 / viewport.zoom) + 'px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('↕ Drag to reveal', fr.x + fr.w / 2, curY);
    }
    ctx.restore();
  }

  // ADDITION 5: Universal Clone / Duplicate Selected Object(s) (Ctrl/Cmd+D or button)
  function duplicateSelectedObjects() {
    if (!isTeacher()) return;
    const targets = (multiActive && multiSelection.length > 0)
      ? multiSelection.slice()
      : (selectedObject ? [selectedObject] : []);
    if (!targets.length) { showToast('Select an item first to clone it'); return; }
    // v5.6: instruments are singletons — a lasso selection of only
    // instruments has nothing cloneable (3D shapes in it still clone).
    if (targets.every((t) => t.category === 'instrument')) {
      showToast('Instruments cannot be cloned');
      return;
    }
    if (targets.length === 1 && targets[0].category === 'shape3d') {
      const s3 = findObject('shape3d', targets[0].id);
      if (s3) cloneShape3d(s3);
      return;
    }
    pushHistory();
    const newSelection = [];
    const offset = 36;
    for (const item of targets) {
      const orig = findObject(item.category, item.id);
      if (!orig || item.category === 'instrument') continue;
      const copy = JSON.parse(JSON.stringify(orig));
      copy.id = uid(item.category);
      if (item.category === 'frame') {
        copy.seq = nextFrameSeq();
        copy.locked = false;
        copy.x += offset; copy.y += offset;
        board.frames.push(copy);
        window.BoardSync.send('frame_add', copy);
      } else if (item.category === 'shape') {
        copy.x += offset; copy.y += offset;
        board.shapes.push(copy);
        window.BoardSync.send('shape_add', copy);
      } else if (item.category === 'shape3d') {
        copy.x += offset; copy.y += offset;
        board.shapes3d.push(copy);
        window.BoardSync.send('shape3d_add', copy);
      } else if (item.category === 'text') {
        copy.x += offset; copy.y += offset;
        board.texts.push(copy);
        window.BoardSync.send('text_add', copy);
      } else if (item.category === 'image') {
        copy.x += offset; copy.y += offset;
        board.images.push(copy);
        sendImageFull(copy);
      } else if (item.category === 'line') {
        copy.x1 += offset; copy.y1 += offset; copy.x2 += offset; copy.y2 += offset;
        board.lines.push(copy);
        window.BoardSync.send('line_add', copy);
      } else if (item.category === 'stroke') {
        if (copy.kind === 'circle') { copy.cx += offset; copy.cy += offset; }
        else if (copy.kind === 'measure') { copy.x1 += offset; copy.y1 += offset; copy.x2 += offset; copy.y2 += offset; }
        else if (copy.points) { copy.points.forEach((p) => { p.x += offset; p.y += offset; }); }
        board.strokes.push(copy);
        window.BoardSync.send('stroke_add', copy);
      }
      newSelection.push({ category: item.category, id: copy.id });
    }
    if (newSelection.length > 1) {
      multiSelection = newSelection;
      multiActive = true;
      selectedObject = newSelection[0];
    } else if (newSelection.length === 1) {
      multiActive = false;
      multiSelection = [];
      selectedObject = newSelection[0];
    }
    scheduleCloudSave();
    updateReadouts();
    requestRender();
    showToast('Cloned ' + newSelection.length + (newSelection.length === 1 ? ' item' : ' items'));
  }

  // Helper to draw 3D shapes into any 2D context (for Frames-only PDF export)
  function drawShape3dOnContext(targetCtx, obj) {
    if (!obj || !obj.kind) return;
    // v5.7: same engine as on screen, printable light theme.
    targetCtx.save();
    targetCtx.translate(obj.x, obj.y);
    targetCtx.lineJoin = 'round';
    drawShape3dEngine(targetCtx, obj, 'light', 1);
    targetCtx.restore();
  }

  function toggleShortcutsModal() {
    const m = document.getElementById('shortcutsModal');
    if (m) m.classList.toggle('hidden');
  }


  // =========================================================
  // v3 FEATURES
  // =========================================================

  // ---------------------------------------------------------
  // v3.1 IMAGES — compress, add, crop
  // ---------------------------------------------------------
  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image'));
      el.src = src;
    });
  }

  // Compress one image file: longest side at most 1400px, JPEG 0.85.
  // PNG is used only if the source is PNG and the resized PNG is smaller.
  // Returns { src, displayW, displayH } — display size fits in 600 board px.
  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const probe = new Image();
      probe.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const scale = Math.min(1, 1400 / Math.max(probe.naturalWidth, probe.naturalHeight));
        const cw = Math.max(1, Math.round(probe.naturalWidth * scale));
        const ch = Math.max(1, Math.round(probe.naturalHeight * scale));
        const cnv = document.createElement('canvas');
        cnv.width = cw;
        cnv.height = ch;
        const cctx = cnv.getContext('2d');
        cctx.fillStyle = '#ffffff';
        cctx.fillRect(0, 0, cw, ch);
        cctx.drawImage(probe, 0, 0, cw, ch);
        const jpeg = cnv.toDataURL('image/jpeg', 0.85);
        let src = jpeg;
        if (file.type === 'image/png') {
          const png = cnv.toDataURL('image/png');
          if (png.length < jpeg.length) src = png;
        }
        const dispScale = Math.min(1, 600 / Math.max(cw, ch));
        resolve({
          src: src,
          displayW: Math.max(60, Math.round(cw * dispScale)),
          displayH: Math.max(60, Math.round(ch * dispScale))
        });
      };
      probe.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Could not read that image'));
      };
      probe.src = objectUrl;
    });
  }

  // ---------------------------------------------------------
  // v4.7 CHUNKED IMAGE TRANSFER
  // Supabase's free plan caps each Realtime broadcast message at 256 KB,
  // but a compressed photo (up to 1400px JPEG 0.85) is commonly 200 KB–
  // 1 MB as a data URL, so sending a whole photo in one message is
  // silently dropped and the photo never appears on the other device
  // (pen strokes are tiny, so they always got through). Photos are
  // therefore sent as one small metadata message plus ~32 KB pieces,
  // reassembled on the receiving side. Small photos (data URL <= 96 KB)
  // still go in a single plain image_add message.
  // ---------------------------------------------------------
  const IMAGE_CHUNK_SIZE = 32768; // chars of data URL per chunk (~32 KB)
  const IMAGE_DIRECT_LIMIT = 98304; // data URLs at or below this go direct

  function imageMetaFor(im) {
    return { id: im.id, type: 'image', x: im.x, y: im.y, w: im.w, h: im.h, rotation: im.rotation || 0 };
  }

  // v4.7: geometry-only update payload for live drags — for images this
  // strips the photo data URL (the receiver keeps the photo it already
  // has). Other object types pass through unchanged.
  function updatePayloadFor(category, obj) {
    if (category === 'image') return imageMetaFor(obj);
    return obj;
  }

  // v5.6: one update sender for group moves — instruments keep their
  // existing instrument_update {key, state} message (compass colour
  // stays local), everything else keeps category_update. No new
  // sync message types.
  function sendObjectUpdate(category, obj, throttleMs) {
    if (category === 'instrument') {
      const key = obj.id === 'inst_protractor' ? 'protractor' : (obj.id === 'inst_ruler' ? 'ruler' : 'compass');
      window.BoardSync.send('instrument_update', { key: key, state: key === 'compass' ? compassStateForSync(obj) : obj }, throttleMs);
    } else {
      window.BoardSync.send(category + '_update', updatePayloadFor(category, obj), throttleMs);
    }
  }

  function splitDataUrlForTransfer(src) {
    const chunks = [];
    for (let i = 0; i < src.length; i += IMAGE_CHUNK_SIZE) chunks.push(src.slice(i, i + IMAGE_CHUNK_SIZE));
    return chunks;
  }

  // v4.8: generic chunked transfer — the same 256 KB broadcast cap that
  // forced chunking for board photos applies to chat pictures too. One
  // sender + one receiver factory, shared by board images and chat images.
  // sendChunked returns true when it chunked, false when the payload fits
  // in one direct message (the caller sends that itself).
  // v4.12 FIX: Pace chunked transfers (25ms between chunks) so a 600KB–1MB photo
  // (20–32 chunks) never overflows Supabase Realtime's token-bucket rate limiter.
  function sendChunked(metaEvent, chunkEvent, id, meta, src) {
    if (!src || src.length <= IMAGE_DIRECT_LIMIT) return false;
    const transferId = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const chunks = splitDataUrlForTransfer(src);
    window.BoardSync.send(metaEvent, Object.assign({}, meta, { id: id, transferId: transferId, totalChunks: chunks.length, totalLength: src.length }));
    chunks.forEach((chunkStr, i) => {
      setTimeout(() => {
        window.BoardSync.send(chunkEvent, { id: id, transferId: transferId, index: i, chunk: chunkStr });
      }, (i + 1) * 24);
    });
    return true;
  }
  // v4.19: chunked transfers had no timeout — one lost chunk (socket drop)
  // left the receiver waiting forever (chat pictures stuck on "Receiving
  // picture…"). 10 s after the meta message, an incomplete transfer is
  // abandoned and reported as failed (onComplete with null); every receiver
  // already handles null (chat: "Picture unavailable"; board image:
  // "arrived incomplete"; snapshot: "arrived incomplete"). Chunks are paced
  // 24 ms apart, so a healthy transfer finishes in well under a second.
  function registerChunkReceiver(metaEvent, chunkEvent, onMeta, onComplete) {
    // v4.19: the 10 s timeout lives INSIDE this function (not as a file-level
    // const) so it stays self-contained when extracted verbatim by the node
    // test harness (sync-test.js evals this function standalone).
    const CHUNK_TRANSFER_TIMEOUT_MS = 10000;
    const pending = new Map(); // id -> { transferId, totalChunks, totalLength, chunks, received, timer }
    const bus = window.BoardSync;
    bus.on(metaEvent, (meta) => {
      if (!meta || !meta.id) return;
      const old = pending.get(meta.id);
      if (old && old.timer) clearTimeout(old.timer);
      const entry = { transferId: meta.transferId, totalChunks: meta.totalChunks, totalLength: meta.totalLength, chunks: new Array(meta.totalChunks), received: 0, timer: null };
      pending.set(meta.id, entry);
      entry.timer = setTimeout(() => {
        if (pending.get(meta.id) !== entry) return;
        pending.delete(meta.id);
        if (onComplete) onComplete(meta.id, null);
      }, CHUNK_TRANSFER_TIMEOUT_MS);
      if (onMeta) onMeta(meta);
    });
    bus.on(chunkEvent, (c) => {
      if (!c || !c.id) return;
      const t = pending.get(c.id);
      if (!t || t.transferId !== c.transferId) return; // stale chunk from an older transfer
      if (t.chunks[c.index] === undefined) { t.chunks[c.index] = c.chunk; t.received++; }
      if (t.received >= t.totalChunks) {
        if (t.timer) clearTimeout(t.timer);
        const src = t.chunks.join('');
        pending.delete(c.id);
        if (onComplete) onComplete(c.id, src.length === t.totalLength ? src : null);
      }
    });
  }

  function sendImageFull(im) {
    if (!im || !im.src) return;
    if (im.src.length <= IMAGE_DIRECT_LIMIT) {
      window.BoardSync.send('image_add', im);
      return;
    }
    sendChunked('image_meta', 'image_chunk', im.id, imageMetaFor(im), im.src);
    showToast('Sending image…');
  }

  // v4.7: a board snapshot carries photos as metadata only (no src) — a
  // full board with photos would exceed the 256 KB broadcast cap and be
  // dropped whole. Each photo's data then follows via sendImageFull.
  // v4.16: the STROKES are the part that outgrew the cap — a 15–20 min
  // class writes ~250+ strokes and the whole-board snapshot passes
  // 256 KB, so a rejoining phone's catch-up was silently dropped. The
  // snapshot itself now travels chunked (same 32 KB machinery as the
  // photos); small boards still go direct, exactly as before.
  const SNAPSHOT_DIRECT_LIMIT = 98304; // same as IMAGE_DIRECT_LIMIT
  function sendBoardSnapshot(opts) {
    const snap = serializeBoard();
    // v4.23: the snapshot carries the tab list + active tab, so a joining
    // student learns the classes and lands on the one being taught.
    snap.tabs = classTabs.map((t) => ({ id: t.id, name: t.name }));
    snap.activeTab = activeClassTabId;
    // v4.28: a deliberate clear (newBoardCloud) flags its empty snapshot
    // so the receiver's empty-snapshot guard lets it through; every
    // other empty snapshot is dropped over a board with content.
    if (opts && opts.cleared) snap.cleared = true;
    snap.images = board.images.map((im) => imageMetaFor(im));
    const json = JSON.stringify(snap);
    if (json.length > SNAPSHOT_DIRECT_LIMIT) {
      sendChunked('snapshot_meta', 'snapshot_chunk', 'board_snapshot', { kind: 'board_snapshot' }, json);
    } else {
      window.BoardSync.send('board_snapshot', snap);
    }
    for (const im of board.images) {
      if (im.src) sendImageFull(im);
    }
  }

  // ---------------------------------------------------------
  // v4.8: CLASS CHAT — text + pictures over the same live room.
  // No history: messages live in memory only while people are in the
  // room; a student who joins late sees only new messages. Pictures are
  // compressed like board photos (<=1400px JPEG) and chunked like them.
  // ---------------------------------------------------------
  const chatMessages = []; // { id, kind, from, text?, src?, w?, h?, ts, mine?, loading?, _el? }
  let chatOpen = false;
  let chatUnread = 0;

  function chatTime(ts) {
    try {
      const d = new Date(ts);
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (e) { return ''; }
  }
  function chatSenderLabel(msg) {
    if (msg.mine) return 'You';
    return msg.from === 'teacher' ? 'Teacher' : 'Student';
  }
  function updateChatBadge() {
    const badge = document.getElementById('chatUnreadBadge');
    if (!badge) return;
    badge.textContent = String(chatUnread);
    badge.classList.toggle('hidden', chatUnread <= 0);
  }
  function setChatOpen(open) {
    chatOpen = open;
    const panel = document.getElementById('chatPanel');
    if (panel) panel.classList.toggle('open', open);
    if (open) {
      chatUnread = 0;
      updateChatBadge();
      const list = document.getElementById('chatList');
      if (list) list.scrollTop = list.scrollHeight;
      const input = document.getElementById('chatInput');
      if (input) input.focus();
    }
  }
  function buildChatMessageNode(msg) {
    const wrap = document.createElement('div');
    wrap.className = 'flex flex-col items-start';
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble' + (msg.mine ? ' own' : '');
    const from = document.createElement('div');
    from.className = 'chat-from';
    from.textContent = chatSenderLabel(msg) + ' · ' + chatTime(msg.ts);
    bubble.appendChild(from);
    if (msg.kind === 'text') {
      const t = document.createElement('div');
      t.textContent = msg.text || '';
      bubble.appendChild(t);
    } else {
      if (msg.src) {
        const img = document.createElement('img');
        img.className = 'chat-img';
        img.src = msg.src;
        img.alt = 'Shared picture';
        img.draggable = true;
        img.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('application/x-chat-image', msg.id);
          e.dataTransfer.effectAllowed = 'copy';
        });
        img.addEventListener('click', () => openLightbox(msg.src));
        bubble.appendChild(img);
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'chat-add-board';
        addBtn.textContent = '⤢ Add to board';
        addBtn.addEventListener('click', () => addChatImageToBoard(msg));
        bubble.appendChild(addBtn);
      } else {
        const ph = document.createElement('div');
        ph.className = 'text-xs';
        ph.textContent = msg.loading ? 'Receiving picture…' : 'Picture unavailable';
        bubble.appendChild(ph);
      }
    }
    wrap.appendChild(bubble);
    msg._el = wrap;
    return wrap;
  }
  function refreshChatMessageNode(msg) {
    const list = document.getElementById('chatList');
    if (!list || !msg._el) return;
    const fresh = buildChatMessageNode(msg);
    list.replaceChild(fresh, msg._el);
    list.scrollTop = list.scrollHeight;
  }
  function addChatMessage(msg) {
    if (!msg || !msg.id) return;
    if (chatMessages.some((m) => m.id === msg.id)) return; // dedupe
    chatMessages.push(msg);
    const list = document.getElementById('chatList');
    if (list) {
      list.appendChild(buildChatMessageNode(msg));
      list.scrollTop = list.scrollHeight;
    }
    if (!chatOpen && !msg.mine) {
      chatUnread++;
      updateChatBadge();
    }
  }
  function sendChatText() {
    const input = document.getElementById('chatInput');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    const msg = { id: uid('chat'), kind: 'text', from: myRole, text: text, ts: Date.now(), mine: true };
    input.value = '';
    addChatMessage(msg);
    window.BoardSync.send('chat_text', { id: msg.id, kind: 'text', from: msg.from, text: msg.text, ts: msg.ts });
  }
  function sendChatPicture(file) {
    compressImageFile(file).then((compressed) => {
      if (!compressed || !compressed.src) return;
      const msg = { id: uid('chat'), kind: 'image', from: myRole, src: compressed.src, w: compressed.displayW, h: compressed.displayH, ts: Date.now(), mine: true };
      addChatMessage(msg);
      if (compressed.src.length <= IMAGE_DIRECT_LIMIT) {
        window.BoardSync.send('chat_image', { id: msg.id, kind: 'image', from: msg.from, src: msg.src, w: msg.w, h: msg.h, ts: msg.ts });
      } else {
        sendChunked('chat_image_meta', 'chat_image_chunk', msg.id, { from: msg.from, w: msg.w, h: msg.h, ts: msg.ts }, msg.src);
        showToast('Sending picture…');
      }
    }).catch(() => { showToast('Could not read that picture'); });
  }
  function addChatImageToBoard(msg) {
    if (!msg || !msg.src) return;
    if (!isTeacher()) { showToast('Only the teacher can add pictures to the board'); return; }
    const rect = canvas.getBoundingClientRect();
    const centre = screenToWorld(rect.width / 2, rect.height / 2);
    addImageObject({ src: msg.src, displayW: msg.w || 400, displayH: msg.h || 300 }, centre);
  }

  // v4.8: big-picture view — scroll to zoom, drag to move, tap outside to close.
  let lightboxScale = 1, lightboxTx = 0, lightboxTy = 0;
  function applyLightboxTransform() {
    const img = document.getElementById('lightboxImg');
    if (img) img.style.transform = 'translate(' + lightboxTx + 'px,' + lightboxTy + 'px) scale(' + lightboxScale + ')';
  }
  function openLightbox(src) {
    const box = document.getElementById('imageLightbox');
    const img = document.getElementById('lightboxImg');
    if (!box || !img || !src) return;
    img.src = src;
    lightboxScale = 1; lightboxTx = 0; lightboxTy = 0;
    applyLightboxTransform();
    box.classList.add('open');
  }
  function closeLightbox() {
    const box = document.getElementById('imageLightbox');
    if (box) box.classList.remove('open');
  }
  function lightboxZoom(factor) {
    lightboxScale = Math.max(0.5, Math.min(6, lightboxScale * factor));
    applyLightboxTransform();
  }
  function bindChatUI() {
    const btnChat = document.getElementById('btnChat');
    if (btnChat) btnChat.addEventListener('click', () => setChatOpen(!chatOpen));
    const btnClose = document.getElementById('btnChatClose');
    if (btnClose) btnClose.addEventListener('click', () => setChatOpen(false));
    const btnSend = document.getElementById('btnChatSend');
    if (btnSend) btnSend.addEventListener('click', sendChatText);
    const input = document.getElementById('chatInput');
    if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendChatText(); } });
    const btnAdd = document.getElementById('btnChatAddImage');
    const fileInput = document.getElementById('chatImageInput');
    if (btnAdd && fileInput) {
      btnAdd.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => {
        const files = Array.from(fileInput.files || []);
        files.forEach((f) => sendChatPicture(f));
        fileInput.value = '';
      });
    }
    // Lightbox: tap the backdrop (not the picture) to close; scroll zooms.
    const box = document.getElementById('imageLightbox');
    const img = document.getElementById('lightboxImg');
    if (box) {
      box.addEventListener('click', (e) => { if (e.target === box) closeLightbox(); });
      box.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); lightboxZoom(Math.exp(-e.deltaY * 0.002)); }, { passive: false });
    }
    const zIn = document.getElementById('btnLightboxZoomIn');
    if (zIn) zIn.addEventListener('click', () => lightboxZoom(1.25));
    const zOut = document.getElementById('btnLightboxZoomOut');
    if (zOut) zOut.addEventListener('click', () => lightboxZoom(1 / 1.25));
    const zReset = document.getElementById('btnLightboxReset');
    if (zReset) zReset.addEventListener('click', () => { lightboxScale = 1; lightboxTx = 0; lightboxTy = 0; applyLightboxTransform(); });
    const zClose = document.getElementById('btnLightboxClose');
    if (zClose) zClose.addEventListener('click', closeLightbox);
    if (img) {
      let drag = null;
      img.addEventListener('pointerdown', (e) => {
        drag = { x: e.clientX - lightboxTx, y: e.clientY - lightboxTy };
        try { img.setPointerCapture(e.pointerId); } catch (err) {}
      });
      img.addEventListener('pointermove', (e) => {
        if (!drag) return;
        lightboxTx = e.clientX - drag.x;
        lightboxTy = e.clientY - drag.y;
        applyLightboxTransform();
      });
      img.addEventListener('pointerup', () => { drag = null; });
      img.addEventListener('pointercancel', () => { drag = null; });
    }
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });
  }

  function addImageObject(compressed, centreWorld) {
    pushHistory();
    const im = {
      id: uid('image'),
      type: 'image',
      x: Math.round(centreWorld.x - compressed.displayW / 2),
      y: Math.round(centreWorld.y - compressed.displayH / 2),
      w: compressed.displayW,
      h: compressed.displayH,
      rotation: 0,
      src: compressed.src
    };
    board.images.push(im);
    selectedObject = { category: 'image', id: im.id };
    sendImageFull(im); // v4.7: chunked transfer for large photos
    scheduleCloudSave(); // v4.12 FIX: save added/pasted/dropped image to cloud & IndexedDB
    updateReadouts();
    requestRender();
    return im;
  }

  function viewCentreWorld() {
    const rect = canvas.getBoundingClientRect();
    return screenToWorld(rect.width / 2, rect.height / 2);
  }

  // Add every image file in `files` (FileList/Array), staggered so multiples do not stack.
  function addImagesFromFiles(files, centreWorld) {
    const list = Array.from(files || []).filter((f) => f && f.type && f.type.indexOf('image/') === 0);
    if (!list.length) return;
    // v4.21: with no explicit spot, images land in the working frame
    // (its centre) — same rule as shapes/lines since v4.13 — else the
    // view centre. So a pasted image lands on the frame being worked on.
    const base = centreWorld || workingFrameCentre();
    let done = 0;
    list.forEach((file, idx) => {
      compressImageFile(file).then((compressed) => {
        addImageObject(compressed, {
          x: base.x + idx * 32,
          y: base.y + idx * 32
        });
        done++;
        if (done === list.length) showToast('Added ' + list.length + ' image' + (list.length > 1 ? 's' : ''));
      }).catch(() => {
        showToast('Could not add one image — try a JPG or PNG');
      });
    });
  }

  // v4.21: turn pasted plain text into a text box on the board, centred
  // on the working frame (same rule as shapes since v4.13) — else the
  // view centre. Mirrors the textbox tool: same font size/colour, same
  // width/height measuring, same 'text_add' sync + cloud save. Long
  // lines are wrapped at ~70 chars (the board draws one line per \n and
  // never wraps by itself), and pastes are capped at 2000 chars so one
  // paste cannot flood the room sync.
  function addTextFromPaste(rawText) {
    let text = String(rawText || '').replace(/\r\n?/g, '\n');
    let trimmed = false;
    if (text.length > 2000) { text = text.slice(0, 2000); trimmed = true; }
    text = text.split('\n').map((line) => {
      if (line.length <= 70) return line;
      const out = [];
      let rest = line;
      while (rest.length > 70) {
        let cut = rest.lastIndexOf(' ', 70);
        if (cut <= 0) cut = 70;
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut).replace(/^ +/, '');
      }
      if (rest) out.push(rest);
      return out.join('\n');
    }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return;
    pushHistory();
    const centre = workingFrameCentre();
    const obj = {
      id: uid('text'), type: 'text',
      x: Math.round(centre.x), y: Math.round(centre.y),
      w: 260, h: 40, rotation: 0,
      text: text, color: uiState.textColor, fontSize: uiState.textSize || 22,
      fontFamily: uiState.textFont, bold: uiState.textBold, // v4.22
      italic: uiState.textItalic, underline: uiState.textUnderline
    };
    remeasureTextObj(obj); // v4.22: measure in the picked font/style
    obj.x = Math.round(centre.x - obj.w / 2);
    obj.y = Math.round(centre.y - obj.h / 2);
    board.texts.push(obj);
    selectedObject = { category: 'text', id: obj.id };
    window.BoardSync.send('text_add', obj);
    scheduleCloudSave();
    updateReadouts();
    requestRender();
    showToast(trimmed ? 'Pasted text (trimmed to 2000 characters)' : 'Pasted text');
  }

  function startCropMode() {
    if (!selectedObject || selectedObject.category !== 'image') {
      showToast('Select an image first, then Crop image');
      return;
    }
    if (cropMode) {
      cropMode = null;
      showToast('Crop cancelled');
    } else {
      const im = findObject('image', selectedObject.id);
      if (!im) return;
      cropMode = { imageId: im.id, startWx: 0, startWy: 0, curWx: 0, curWy: 0 };
      showToast('Crop: drag a rectangle over the image, release to apply, Esc to cancel');
    }
    updateReadouts();
    requestRender();
  }

  // Cut the crop rectangle out of the selected image via an offscreen canvas.
  function applyCropImage() {
    if (!cropMode) return;
    pushHistory();
    const im = findObject('image', cropMode.imageId);
    const rect = cropMode;
    cropMode = null;
    if (!im) {
      requestRender();
      return;
    }
    const cx = im.x + im.w / 2;
    const cy = im.y + im.h / 2;
    // Convert the world-space drag rectangle into image-local coordinates.
    const p1 = im.rotation ? unrotatePoint(rect.startWx, rect.startWy, cx, cy, im.rotation) : { x: rect.startWx, y: rect.startWy };
    const p2 = im.rotation ? unrotatePoint(rect.curWx, rect.curWy, cx, cy, im.rotation) : { x: rect.curWx, y: rect.curWy };
    const lx = Math.max(im.x, Math.min(p1.x, p2.x));
    const ly = Math.max(im.y, Math.min(p1.y, p2.y));
    const rx = Math.min(im.x + im.w, Math.max(p1.x, p2.x));
    const ry = Math.min(im.y + im.h, Math.max(p1.y, p2.y));
    const cropDisplayW = rx - lx;
    const cropDisplayH = ry - ly;
    if (cropDisplayW < 10 || cropDisplayH < 10) {
      showToast('Crop area too small — try again');
      updateReadouts();
      requestRender();
      return;
    }
    const el = getImageElement(im);
    if (!el || !el.complete || el.naturalWidth === 0) {
      showToast('Image still loading — try Crop again in a moment');
      updateReadouts();
      requestRender();
      return;
    }
    // Map display coordinates to source-image pixels.
    const sxScale = el.naturalWidth / im.w;
    const syScale = el.naturalHeight / im.h;
    const cnv = document.createElement('canvas');
    cnv.width = Math.max(1, Math.round(cropDisplayW * sxScale));
    cnv.height = Math.max(1, Math.round(cropDisplayH * syScale));
    const cctx = cnv.getContext('2d');
    cctx.fillStyle = '#ffffff';
    cctx.fillRect(0, 0, cnv.width, cnv.height);
    cctx.drawImage(
      el,
      Math.round((lx - im.x) * sxScale), Math.round((ly - im.y) * syScale),
      cnv.width, cnv.height,
      0, 0, cnv.width, cnv.height
    );
    im.src = cnv.toDataURL('image/jpeg', 0.9);
    im.x = Math.round(lx);
    im.y = Math.round(ly);
    im.w = Math.round(cropDisplayW);
    im.h = Math.round(cropDisplayH);
    imageElementCache.delete(im.id);
    sendImageFull(im); // v4.7: crop changed the photo — send it chunked, not as one big image_update
    selectedObject = { category: 'image', id: im.id };
    updateReadouts();
    requestRender();
    showToast('Image cropped');
  }

  // ---------------------------------------------------------
  // v3.2 FRAMES-ONLY PDF EXPORT (self-contained, no library)
  // ---------------------------------------------------------
  function isInsideFrame(objBounds, fr) {
    if (!objBounds) return false;
    const cx = objBounds.x + objBounds.w / 2;
    const cy = objBounds.y + objBounds.h / 2;
    const centreInside = cx >= fr.x && cx <= fr.x + fr.w && cy >= fr.y && cy <= fr.y + fr.h;
    const overlaps = objBounds.x < fr.x + fr.w && objBounds.x + objBounds.w > fr.x &&
      objBounds.y < fr.y + fr.h && objBounds.y + objBounds.h > fr.y;
    return centreInside || overlaps;
  }

  function drawContentForPdf(pctx, fr, scale) {
    // pctx is already translated so board (0,0) maps correctly; draw only frame content.
    pctx.save();
    pctx.beginPath();
    pctx.rect(fr.x, fr.y, fr.w, fr.h);
    pctx.clip();
    pctx.fillStyle = fr.bg || '#ffffff';
    pctx.fillRect(fr.x, fr.y, fr.w, fr.h);
    // Shapes
    for (const sh of board.shapes) {
      const b = getObjectBounds('shape', sh);
      if (!isInsideFrame(b, fr)) continue;
      pctx.save();
      const cx = sh.x + sh.w / 2;
      const cy = sh.y + sh.h / 2;
      if (sh.rotation) {
        pctx.translate(cx, cy);
        pctx.rotate(sh.rotation * DEG_TO_RAD);
        pctx.translate(-cx, -cy);
      }
      pctx.beginPath();
      if (sh.shapeType === 'rect') pctx.rect(sh.x, sh.y, sh.w, sh.h);
      else if (sh.shapeType === 'ellipse') pctx.ellipse(cx, cy, Math.abs(sh.w / 2), Math.abs(sh.h / 2), 0, 0, Math.PI * 2);
      else if (sh.shapeType === 'triangle') {
        pctx.moveTo(cx, sh.y);
        pctx.lineTo(sh.x + sh.w, sh.y + sh.h);
        pctx.lineTo(sh.x, sh.y + sh.h);
        pctx.closePath();
      } else if (sh.shapeType === 'diamond') {
        pctx.moveTo(cx, sh.y);
        pctx.lineTo(sh.x + sh.w, cy);
        pctx.lineTo(cx, sh.y + sh.h);
        pctx.lineTo(sh.x, cy);
        pctx.closePath();
      } else if (sh.shapeType === 'trapezium') {
        pctx.moveTo(sh.x + sh.w * 0.2, sh.y);
        pctx.lineTo(sh.x + sh.w * 0.8, sh.y);
        pctx.lineTo(sh.x + sh.w, sh.y + sh.h);
        pctx.lineTo(sh.x, sh.y + sh.h);
        pctx.closePath();
      }
      if (sh.fill && sh.fill !== 'transparent') {
        pctx.fillStyle = sh.fill;
        pctx.fill();
      }
      pctx.strokeStyle = sh.stroke || '#1d4ed8';
      pctx.lineWidth = sh.strokeWidth || 3;
      pctx.stroke();
      pctx.restore();
    }
    // Text boxes (v4) — drawn in the PDF with their own colour (printable, not dark-mapped)
    for (const tx of (board.texts || [])) {
      if (!tx.text) continue;
      const b = getObjectBounds('text', tx);
      if (!isInsideFrame(b, fr)) continue;
      pctx.save();
      const cx = tx.x + tx.w / 2;
      const cy = tx.y + tx.h / 2;
      if (tx.rotation) {
        pctx.translate(cx, cy);
        pctx.rotate(tx.rotation * DEG_TO_RAD);
        pctx.translate(-cx, -cy);
      }
      pctx.fillStyle = tx.color || '#0f172a';
      pctx.font = textFontString(tx); // v4.22: picked font + bold/italic in the PDF too
      pctx.textBaseline = 'top';
      String(tx.text).split('\n').forEach((line, i) => {
        const y = tx.y + 6 + i * (tx.fontSize || 22) * 1.35;
        pctx.fillText(line, tx.x + 6, y);
        if (tx.underline) { // v4.22: underline by hand, like the board
          const wLine = pctx.measureText(line).width;
          pctx.beginPath();
          pctx.moveTo(tx.x + 6, y + (tx.fontSize || 22) + 2);
          pctx.lineTo(tx.x + 6 + wLine, y + (tx.fontSize || 22) + 2);
          pctx.strokeStyle = tx.color || '#0f172a';
          pctx.lineWidth = Math.max(1, (tx.fontSize || 22) / 16);
          pctx.stroke();
        }
      });
      pctx.restore();
    }
    // Lines
    for (const ln of board.lines) {
      const b = {
        x: Math.min(ln.x1, ln.x2), y: Math.min(ln.y1, ln.y2),
        w: Math.abs(ln.x2 - ln.x1), h: Math.abs(ln.y2 - ln.y1)
      };
      if (!isInsideFrame(b, fr)) continue;
      pctx.save();
      pctx.strokeStyle = ln.color || '#0f172a';
      pctx.fillStyle = ln.color || '#0f172a';
      pctx.lineWidth = ln.width || 3;
      pctx.lineCap = 'round';
      if (ln.dashed) pctx.setLineDash([8, 6]);
      pctx.beginPath();
      pctx.moveTo(ln.x1, ln.y1);
      pctx.lineTo(ln.x2, ln.y2);
      pctx.stroke();
      pctx.setLineDash([]);
      if (ln.type === 'arrow') {
        const angle = Math.atan2(ln.y2 - ln.y1, ln.x2 - ln.x1);
        const headLen = Math.max(12, (ln.width || 3) * 3.8);
        pctx.beginPath();
        pctx.moveTo(ln.x2, ln.y2);
        pctx.lineTo(ln.x2 - headLen * Math.cos(angle - Math.PI / 6), ln.y2 - headLen * Math.sin(angle - Math.PI / 6));
        pctx.lineTo(ln.x2 - headLen * Math.cos(angle + Math.PI / 6), ln.y2 - headLen * Math.sin(angle + Math.PI / 6));
        pctx.closePath();
        pctx.fill();
      }
      pctx.restore();
    }
    // 3D Shapes (v4.12: draw 3D solids and unfolded nets in frames-only PDF export)
    for (const s3 of (board.shapes3d || [])) {
      const b = getObjectBounds('shape3d', s3);
      if (!isInsideFrame(b, fr)) continue;
      drawShape3dOnContext(pctx, s3);
    }
    // Images
    for (const im of board.images) {
      const b = getObjectBounds('image', im);
      if (!isInsideFrame(b, fr)) continue;
      drawImageObject(im, pctx);
    }
    // Strokes (freehand, measure, circle)
    for (const st of board.strokes) {
      const b = getStrokeBounds(st);
      if (!isInsideFrame(b, fr)) continue;
      pctx.save();
      if (st.kind === 'circle') {
        pctx.strokeStyle = st.color || '#dc2626';
        pctx.lineWidth = st.width || 2.5;
        pctx.beginPath();
        // v4.30: a rubbed circle exports as the arc it became, not the
        // full circle it came from.
        pctx.arc(st.cx, st.cy, st.r, circleStartAngle(st), circleEndAngle(st));
        pctx.stroke();
      } else if (st.kind === 'measure') {
        pctx.strokeStyle = st.color || '#059669';
        pctx.lineWidth = st.width || 2.5;
        pctx.beginPath();
        pctx.moveTo(st.x1, st.y1);
        pctx.lineTo(st.x2, st.y2);
        pctx.stroke();
      } else if (st.points && st.points.length) {
        pctx.globalAlpha = st.isHighlighter ? 0.36 : 1.0;
        pctx.strokeStyle = st.color || '#0f172a';
        pctx.lineWidth = st.width || 4;
        pctx.lineCap = 'round';
        pctx.lineJoin = 'round';
        if (st.points.length === 1) {
          pctx.beginPath();
          pctx.arc(st.points[0].x, st.points[0].y, (st.width || 4) / 2, 0, Math.PI * 2);
          pctx.fill();
        } else {
          pctx.beginPath();
          pctx.moveTo(st.points[0].x, st.points[0].y);
          for (let i = 1; i < st.points.length - 1; i++) {
            const xc = (st.points[i].x + st.points[i + 1].x) / 2;
            const yc = (st.points[i].y + st.points[i + 1].y) / 2;
            pctx.quadraticCurveTo(st.points[i].x, st.points[i].y, xc, yc);
          }
          const last = st.points[st.points.length - 1];
          pctx.lineTo(last.x, last.y);
          pctx.stroke();
        }
      }
      pctx.restore();
    }
    pctx.restore();
  }

  function dataUrlToBytes(dataUrl) {
    const base64 = dataUrl.split(',')[1] || '';
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function asciiBytes(str) {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
    return bytes;
  }

  function concatBytes(parts) {
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      out.set(p, off);
      off += p.length;
    }
    return out;
  }

  // Minimal PDF 1.4 writer: one page per frame, each page embeds one JPEG XObject.
  function buildMinimalPdf(pages) {
    // pages: [{ widthPt, heightPt, jpegBytes, imgW, imgH }]
    const objects = []; // index 0 unused; objects[i] = Uint8Array body (without "N 0 obj" wrapper)
    const catalogId = 1;
    const pagesId = 2;
    const pageIds = [];
    const imageIds = [];
    const contentIds = [];
    let nextId = 3;
    for (let i = 0; i < pages.length; i++) {
      pageIds.push(nextId++);
      imageIds.push(nextId++);
      contentIds.push(nextId++);
    }
    const kids = pageIds.join(' 0 R ') + (pageIds.length ? ' 0 R' : '');
    objects[catalogId] = asciiBytes('<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>');
    objects[pagesId] = asciiBytes('<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>');
    pages.forEach((pg, i) => {
      objects[pageIds[i]] = asciiBytes(
        '<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 ' + pg.widthPt + ' ' + pg.heightPt + ']' +
        ' /Resources << /XObject << /Im0 ' + imageIds[i] + ' 0 R >> >> /Contents ' + contentIds[i] + ' 0 R >>'
      );
      const stream = 'q ' + pg.widthPt + ' 0 0 ' + pg.heightPt + ' 0 0 cm /Im0 Do Q';
      objects[contentIds[i]] = concatBytes([
        asciiBytes('<< /Length ' + stream.length + ' >>\nstream\n'),
        asciiBytes(stream),
        asciiBytes('\nendstream')
      ]);
      objects[imageIds[i]] = concatBytes([
        asciiBytes('<< /Type /XObject /Subtype /Image /Width ' + pg.imgW + ' /Height ' + pg.imgH +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + pg.jpegBytes.length + ' >>\nstream\n'),
        pg.jpegBytes,
        asciiBytes('\nendstream')
      ]);
    });
    const parts = [asciiBytes('%PDF-1.4\n')];
    const offsets = [0];
    for (let id = 1; id < nextId; id++) {
      offsets[id] = parts.reduce((sum, p) => sum + p.length, 0);
      parts.push(asciiBytes(id + ' 0 obj\n'));
      parts.push(objects[id]);
      parts.push(asciiBytes('\nendobj\n'));
    }
    const xrefPos = parts.reduce((sum, p) => sum + p.length, 0);
    let xref = 'xref\n0 ' + nextId + '\n0000000000 65535 f \n';
    for (let id = 1; id < nextId; id++) {
      xref += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
    }
    xref += 'trailer\n<< /Size ' + nextId + ' /Root ' + catalogId + ' 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF';
    parts.push(asciiBytes(xref));
    return new Blob([concatBytes(parts)], { type: 'application/pdf' });
  }

  function waitForBoardImages(timeoutMs) {
    const pending = board.images.map((im) => {
      const el = getImageElement(im);
      if (!el || el.complete) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        el.addEventListener('load', done, { once: true });
        el.addEventListener('error', done, { once: true });
        setTimeout(done, timeoutMs || 2000);
      });
    });
    return Promise.all(pending);
  }

  function exportFramesToPdf() {
    if (!board.frames.length) {
      showToast('Add a frame first');
      return;
    }
    showToast('Making PDF…');
    waitForBoardImages(2000).then(() => {
      const pages = [];
      for (const fr of board.frames) {
        const scale = 2000 / Math.max(fr.w, fr.h);
        const pw = Math.max(1, Math.round(fr.w * scale));
        const ph = Math.max(1, Math.round(fr.h * scale));
        const cnv = document.createElement('canvas');
        cnv.width = pw;
        cnv.height = ph;
        const pctx = cnv.getContext('2d');
        pctx.scale(scale, scale);
        pctx.translate(-fr.x, -fr.y);
        drawContentForPdf(pctx, fr, scale);
        const dataUrl = cnv.toDataURL('image/jpeg', 0.9);
        const longSide = 842;
        let widthPt, heightPt;
        if (fr.w >= fr.h) {
          widthPt = longSide;
          heightPt = Math.max(1, Math.round(longSide * fr.h / fr.w));
        } else {
          heightPt = longSide;
          widthPt = Math.max(1, Math.round(longSide * fr.w / fr.h));
        }
        pages.push({ widthPt: widthPt, heightPt: heightPt, jpegBytes: dataUrlToBytes(dataUrl), imgW: pw, imgH: ph });
      }
      const blob = buildMinimalPdf(pages);
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const name = 'whiteboard-frames-' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
        '-' + pad(now.getHours()) + pad(now.getMinutes()) + '.pdf';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast('PDF saved (' + pages.length + ' frame page' + (pages.length > 1 ? 's' : '') + ') — check Downloads');
    }).catch(() => {
      showToast('PDF export failed — try again');
    });
  }

  // ---------------------------------------------------------
  // v3.3 LIVE VOICE CALL (WebRTC, small group, signalling via Broadcast)
  // ---------------------------------------------------------
  function voiceAudioContainer() {
    let el = document.getElementById('voiceAudioContainer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'voiceAudioContainer';
      el.style.display = 'none';
      document.body.appendChild(el);
    }
    return el;
  }

  function updateVoiceButtons() {
    // v4: icon-only with hover names; mic/speaker/leave live in the top-right stack under Voice call.
    const btnCall = document.getElementById('btnVoiceCall');
    const btnMic = document.getElementById('btnVoiceMic');
    const btnSpk = document.getElementById('btnVoiceSpeaker');
    const btnLeave = document.getElementById('btnVoiceLeave');
    const stack = document.getElementById('voiceStack');
    if (stack) stack.style.display = voiceState.inCall ? 'flex' : 'none';
    if (btnCall) {
      btnCall.textContent = '📞';
      btnCall.title = voiceState.inCall ? 'In voice call — use Leave voice call below' : 'Voice call';
      btnCall.classList.toggle('active', voiceState.inCall);
    }
    if (btnLeave) {
      btnLeave.textContent = '📞';
      btnLeave.title = 'Leave voice call';
    }
    if (btnMic) {
      btnMic.textContent = voiceState.micOn ? '🎤' : '🔇';
      // v4.8: students listen only — say so on the mic button.
      btnMic.title = voiceState.micOn ? 'Mic on' : 'Mic off'; // v5.8: students use the call fully, no teacher password
      btnMic.classList.toggle('active', voiceState.micOn);
    }
    if (btnSpk) {
      btnSpk.textContent = voiceState.speakerOn ? '🔊' : '🔈';
      btnSpk.title = voiceState.speakerOn ? 'Speaker on' : 'Speaker off';
      btnSpk.classList.toggle('active', voiceState.speakerOn);
    }
  }

  function closeVoicePeer(peerId) {
    const peer = voiceState.peers.get(peerId);
    if (!peer) return;
    try {
      if (peer.pc) peer.pc.close();
    } catch (e) {}
    if (peer.audioEl && peer.audioEl.parentNode) peer.audioEl.parentNode.removeChild(peer.audioEl);
    voiceState.peers.delete(peerId);
  }

  function createVoicePeer(peerId) {
    if (voiceState.peers.has(peerId)) return voiceState.peers.get(peerId);
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    });
    if (voiceState.localStream) {
      voiceState.localStream.getTracks().forEach((t) => pc.addTrack(t, voiceState.localStream));
    }
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        window.BoardSync.send('voice_ice', { from: window.BoardSync.clientId, to: peerId, candidate: e.candidate });
      }
    };
    pc.ontrack = (e) => {
      const peer = voiceState.peers.get(peerId);
      if (!peer) return;
      let audioEl = peer.audioEl;
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        voiceAudioContainer().appendChild(audioEl);
        peer.audioEl = audioEl;
      }
      audioEl.srcObject = e.streams[0];
      audioEl.muted = !voiceState.speakerOn;
      audioEl.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        closeVoicePeer(peerId);
        // v4.19: the call died unexpectedly (not an intentional leave — that
        // arrives as voice_leave and never reaches this handler with a live
        // peer). If this was the last peer, re-announce once so the other
        // side re-offers. Bounded to one re-announce per 10 s, and only
        // while still in the call with no peers, so a broken network
        // cannot loop it. A deliberate leave from the other side is
        // harmless here: they are no longer inCall, so they ignore it.
        if (voiceState.inCall && voiceState.peers.size === 0) {
          const now = Date.now();
          if (now - (voiceState.lastVoiceReannounce || 0) > 10000) {
            voiceState.lastVoiceReannounce = now;
            setTimeout(() => {
              if (voiceState.inCall && voiceState.peers.size === 0) {
                window.BoardSync.send('voice_join', { from: window.BoardSync.clientId });
              }
            }, 2000);
          }
        }
      }
    };
    const peer = { pc: pc, audioEl: null };
    voiceState.peers.set(peerId, peer);
    return peer;
  }

  // v4.19: voice_join is a single fire-and-forget broadcast — if it (or the
  // answering offer) is lost in a socket drop, the joiner sits alone forever.
  // Re-announce at 2 s and 5 s until at least one peer connects; the guard
  // (peers.size === 0) means a healthy handshake is never re-offered.
  function clearVoiceJoinRetries() {
    (voiceState.joinRetryTimers || []).forEach((t) => clearTimeout(t));
    voiceState.joinRetryTimers = [];
  }
  function scheduleVoiceJoinRetries() {
    clearVoiceJoinRetries();
    [2000, 5000].forEach((delay) => {
      voiceState.joinRetryTimers.push(setTimeout(() => {
        if (voiceState.inCall && voiceState.peers.size === 0) {
          window.BoardSync.send('voice_join', { from: window.BoardSync.clientId });
        }
      }, delay));
    });
  }

  function joinVoiceCall() {
    if (voiceState.inCall) {
      leaveVoiceCall();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Voice calls need a browser with microphone support');
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then((stream) => {
      voiceState.localStream = stream;
      voiceState.inCall = true;
      // v5.8: students use the call button freely without the teacher
      // password (Rahul) — mic starts on for everyone, Mic button mutes.
      // Before, students were forced listen-only (mic locked off).
      voiceState.micOn = true;
      voiceState.speakerOn = true;
      stream.getTracks().forEach((t) => { t.enabled = true; });
      updateVoiceButtons();
      window.BoardSync.send('voice_join', { from: window.BoardSync.clientId });
      scheduleVoiceJoinRetries(); // v4.19: retry the join until a peer answers
      showToast('Voice call on — tap Mic / Speaker to mute either side');
    }).catch(() => {
      showToast('Microphone blocked — allow microphone access and try again');
    });
  }

  function leaveVoiceCall() {
    clearVoiceJoinRetries(); // v4.19: no retries after an intentional leave
    window.BoardSync.send('voice_leave', { from: window.BoardSync.clientId });
    Array.from(voiceState.peers.keys()).forEach((pid) => closeVoicePeer(pid));
    if (voiceState.localStream) {
      voiceState.localStream.getTracks().forEach((t) => t.stop());
      voiceState.localStream = null;
    }
    voiceState.inCall = false;
    updateVoiceButtons();
    showToast('Left voice call');
  }

  function toggleVoiceMic() {
    if (!voiceState.inCall || !voiceState.localStream) return;
    // v5.8: no student mic block — anyone in the call can speak/mute.
    voiceState.micOn = !voiceState.micOn;
    voiceState.localStream.getTracks().forEach((t) => { t.enabled = voiceState.micOn; });
    updateVoiceButtons();
    showToast(voiceState.micOn ? 'Microphone on' : 'Microphone off');
  }

  function toggleVoiceSpeaker() {
    if (!voiceState.inCall) return;
    voiceState.speakerOn = !voiceState.speakerOn;
    voiceState.peers.forEach((peer) => {
      if (peer.audioEl) peer.audioEl.muted = !voiceState.speakerOn;
    });
    updateVoiceButtons();
    showToast(voiceState.speakerOn ? 'Speaker on' : 'Speaker off');
  }

  // Handle one incoming voice signalling message. Board handlers never see these types.
  function handleVoiceMessage(type, data) {
    if (!data || !data.from || data.from === window.BoardSync.clientId) return;
    const myId = window.BoardSync.clientId;
    if (data.to && data.to !== myId) return; // addressed to another peer
    if (type === 'voice_join') {
      // Existing call members initiate to the newcomer (one offer per pair, no glare).
      if (!voiceState.inCall) return;
      // v4.19: never reuse a stale pc — if the newcomer's leave was lost in a
      // socket drop, the old pc is dead and an offer on it dies mid-handshake.
      // A fresh pc per join; the offer below then starts clean.
      closeVoicePeer(data.from);
      const peer = createVoicePeer(data.from);
      peer.pc.createOffer().then((offer) => {
        return peer.pc.setLocalDescription(offer).then(() => {
          window.BoardSync.send('voice_offer', { from: myId, to: data.from, sdp: offer });
        });
      }).catch(() => {});
      return;
    }
    if (type === 'voice_leave') {
      closeVoicePeer(data.from);
      return;
    }
    if (!voiceState.inCall) return;
    if (type === 'voice_offer') {
      const peer = createVoicePeer(data.from);
      peer.pc.setRemoteDescription(new RTCSessionDescription(data.sdp)).then(() => {
        return peer.pc.createAnswer();
      }).then((answer) => {
        return peer.pc.setLocalDescription(answer).then(() => {
          window.BoardSync.send('voice_answer', { from: myId, to: data.from, sdp: answer });
        });
      }).catch(() => {});
      return;
    }
    if (type === 'voice_answer') {
      const peer = voiceState.peers.get(data.from);
      if (peer && peer.pc.signalingState !== 'stable') {
        peer.pc.setRemoteDescription(new RTCSessionDescription(data.sdp)).catch(() => {});
      }
      return;
    }
    if (type === 'voice_ice') {
      const peer = voiceState.peers.get(data.from);
      if (peer && data.candidate) {
        peer.pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
      }
      return;
    }
  }

  // ---------------------------------------------------------
  // REGISTER SYNC EVENT HANDLERS
  // ---------------------------------------------------------
  function bindSyncEvents() {
    const sync = window.BoardSync;
    if (!sync) return;

    sync.on('toast', (msg) => showToast(msg));

    sync.on('provide_snapshot', () => {
      // v4.16: only the creator or the teacher answers snapshot requests
      // — with chunked snapshots, six peers answering at once would burst
      // ~80 messages and risk the 100 msg/sec project limit. The
      // creator's / teacher's copy is the authoritative one. A room with
      // neither still loads from the cloud on a fresh page load.
      if (window.BoardSync.isCreator || isTeacher()) {
        // v4.28: never answer with a board that has not finished loading
        // for the current tab. A fresh load — or a blank-first switch to
        // a tab whose cloud row is still in flight — leaves the board
        // empty until loadCloudBoard resolves; an empty snapshot from
        // here would wipe a peer's full board, and it is useless to the
        // requester anyway: it loads the same board from the cloud.
        if (!cloudLoadDone || cloudLoadInFlight) return;
        sendBoardSnapshot(); // v4.7: photos travel chunked, not in the snapshot
        broadcastTabs(); // v4.23: a joining student learns the tabs too
      }
    });

    sync.on('apply_snapshot', (snap) => {
      if (!snap) return;
      // v4.23: adopt the tab list the snapshot carries, then decide
      // whether its board belongs on this device's current tab.
      if (snap.tabs) adoptTabList(snap.tabs);
      if (snap.activeTab && snap.activeTab !== activeClassTabId
        && classTabs.some((t) => t.id === snap.activeTab)) {
        if (!boardHasContent()) {
          // Joining (or following) with an empty board: land on the tab
          // being taught and take its board below.
          saveCurrentTabState();
          activeClassTabId = snap.activeTab;
          if (window.BoardSync) window.BoardSync.activeTab = activeClassTabId;
          renderClassTabs();
        } else {
          // Mid-class on another tab with work on it: keep the list, do
          // not yank the student over and do not apply foreign content.
          return;
        }
      }
      // v4.28: never apply an EMPTY snapshot over a board that has
      // content — whatever the tab. The old guard above only ran when
      // the snapshot's tab differed from this device's tab, so a
      // snapshot of a momentarily blank board (a peer mid-load, or a
      // peer that just switched tabs and is still fetching) wiped a
      // full board on the SAME tab with no check at all. A deliberate
      // clear still passes: newBoardCloud flags its empty snapshot
      // (snap.cleared), and only it may clear another window. Note the
      // undo-to-empty edge: an undo that empties the board sends an
      // unflagged empty snapshot, which this guard now drops on peers
      // with content — the undo still reaches students a moment later
      // through the cloud (autosave + cloud_updated → pullCloudBoard),
      // and a second teacher window catches up on its next snapshot or
      // reload; the screen is never wiped by a peer's half-loaded
      // board, which is the trade that matters.
      if (!snap.cleared && boardHasContent() && !snapshotHasContent(snap)) return;
      if (Array.isArray(snap.frames)) board.frames = snap.frames;
      ensureFrameSeqs(); // v4.8: snapshots may carry frames without numbers
      if (Array.isArray(snap.shapes)) board.shapes = snap.shapes;
      if (Array.isArray(snap.shapes3d)) board.shapes3d = snap.shapes3d; // v4.10
      if (Array.isArray(snap.texts)) board.texts = snap.texts;
      if (Array.isArray(snap.lines)) board.lines = snap.lines;
      if (Array.isArray(snap.images)) {
        // v4.7: snapshots carry photo metadata only (no src). Keep the
        // photo data this device already has for the same id; a photo
        // this device has never seen arrives with src '' and is filled
        // in by the chunked transfer that follows the snapshot.
        const prevSrc = new Map(board.images.map((im) => [im.id, im.src]));
        board.images = snap.images.map((im) => {
          const out = Object.assign({}, im);
          if (!out.src && prevSrc.has(im.id)) out.src = prevSrc.get(im.id);
          return out;
        });
      }
      if (Array.isArray(snap.strokes)) board.strokes = snap.strokes;
      if (snap.instruments) {
        if (snap.instruments.protractor) Object.assign(board.instruments.protractor, snap.instruments.protractor);
        if (snap.instruments.ruler) Object.assign(board.instruments.ruler, snap.instruments.ruler);
        if (snap.instruments.compass) assignCompassKeepingColor(board.instruments.compass, snap.instruments.compass); // v4.29: a peer's snapshot must never flip this device's pencil colour (item 14)
      }
      if (snap.spotlight) {
        board.spotlight = Object.assign({ enabled: false, frameId: null, revealRatio: 0.35 }, snap.spotlight);
      }
      updateReadouts();
      requestRender();
      // v4.19: no snapshot toast — the board visibly updates and the sync
      // badge already says Live Sync; the toast fired on every rejoin.
    });

    // v4.16: the teacher just saved to the cloud — students pull it.
    // Teachers ignore it (they ARE the source). Students are view-only,
    // so the cloud copy cannot clobber any local edit of theirs.
    sync.on('cloud_updated', (data) => {
      if (isTeacher()) return;
      // v4.23: the save names its tab — if the teacher is on another tab,
      // follow them there (the switch loads that tab's cloud board);
      // pulling into the wrong tab is exactly the old bug.
      if (data && data.tab && data.tab !== activeClassTabId) {
        followTeacherTab(data.tab);
        return;
      }
      pullCloudBoard();
    });

    // v4.23: the teacher's tab list changed (add / rename / close /
    // switch). Adopt the list; if the teacher is on another tab, follow.
    // v4.28: a second TEACHER window must not be yanked to another
    // teacher's tab mid-class — each teacher window keeps its own tab
    // (that yank is what let one window's board get wiped by the
    // other's snapshot). Students follow as before; a teacher with an
    // EMPTY board may still follow (fresh-join landing case).
    sync.on('tabs_update', (msg) => {
      if (!msg || !adoptTabList(msg.tabs)) return;
      if (msg.active && msg.active !== activeClassTabId
        && (!isTeacher() || !boardHasContent())) followTeacherTab(msg.active);
    });

    // v4.28: a deliberate close from another window (see the close
    // button in renderClassTabs). This is the ONLY way a tab leaves the
    // list now — adoptTabList merges and never drops tabs, so a close
    // needs its own message. The closer also sends tabs_update, which
    // older peers (replace adoption) use to drop the tab; new peers
    // drop it here. A close never deletes the cloud row: the board
    // stays saved until New board clears it.
    sync.on('tab_closed', (data) => {
      if (!data || !data.id) return;
      const idx = classTabs.findIndex((t) => t.id === data.id);
      if (idx < 0) return;
      const wasActive = activeClassTabId === data.id;
      classTabs.splice(idx, 1);
      if (!classTabs.length) classTabs = defaultClassTabs();
      if (wasActive) {
        // The closed tab is already out of the list, so the switch
        // below saves nothing for it and lands on the first tab,
        // loading that tab's own board (cached, cloud or blank-first).
        switchClassTab(classTabs[0].id);
      } else {
        renderClassTabs();
      }
    });

    sync.on('instrument_update', (payload) => {
      if (!payload || !payload.key || !payload.state) return;
      if (board.instruments[payload.key]) {
        // v4.29: a peer's compass move must never flip this device's
        // pencil colour — the colour stays local (wishlist item 14).
        if (payload.key === 'compass') assignCompassKeepingColor(board.instruments.compass, payload.state);
        else Object.assign(board.instruments[payload.key], payload.state);
        updateReadouts();
        requestRender();
      }
    });

    sync.on('stroke_add', (st) => {
      if (!st || !st.id) return;
      const idx = board.strokes.findIndex((x) => x.id === st.id);
      if (idx >= 0) board.strokes[idx] = st;
      else board.strokes.push(st);
      updateReadouts();
      requestRender();
    });

    sync.on('stroke_update', (st) => {
      if (!st || !st.id) return;
      const idx = board.strokes.findIndex((x) => x.id === st.id);
      if (idx >= 0) board.strokes[idx] = st;
      else board.strokes.push(st);
      updateReadouts();
      requestRender();
    });

    sync.on('shape_add', (sh) => {
      if (!sh || !sh.id) return;
      const idx = board.shapes.findIndex((x) => x.id === sh.id);
      if (idx >= 0) board.shapes[idx] = sh;
      else board.shapes.push(sh);
      requestRender();
    });

    // v4.10: 3D shapes — same find-or-push pattern as 2D shapes.
    sync.on('shape3d_add', (sh) => {
      if (!sh || !sh.id) return;
      board.shapes3d = board.shapes3d || [];
      const idx = board.shapes3d.findIndex((x) => x.id === sh.id);
      if (idx >= 0) board.shapes3d[idx] = sh;
      else board.shapes3d.push(sh);
      requestRender();
    });

    sync.on('shape3d_update', (sh) => {
      if (!sh || !sh.id) return;
      board.shapes3d = board.shapes3d || [];
      const idx = board.shapes3d.findIndex((x) => x.id === sh.id);
      if (idx >= 0) board.shapes3d[idx] = sh;
      else board.shapes3d.push(sh);
      requestRender();
    });

    sync.on('shape_update', (sh) => {
      if (!sh || !sh.id) return;
      const idx = board.shapes.findIndex((x) => x.id === sh.id);
      if (idx >= 0) board.shapes[idx] = sh;
      else board.shapes.push(sh);
      requestRender();
    });

    sync.on('line_add', (ln) => {
      if (!ln || !ln.id) return;
      const idx = board.lines.findIndex((x) => x.id === ln.id);
      if (idx >= 0) board.lines[idx] = ln;
      else board.lines.push(ln);
      requestRender();
    });

    sync.on('line_update', (ln) => {
      if (!ln || !ln.id) return;
      const idx = board.lines.findIndex((x) => x.id === ln.id);
      if (idx >= 0) board.lines[idx] = ln;
      else board.lines.push(ln);
      requestRender();
    });

    sync.on('frame_add', (fr) => {
      if (!fr || !fr.id) return;
      const idx = board.frames.findIndex((x) => x.id === fr.id);
      if (idx >= 0) board.frames[idx] = fr;
      else board.frames.push(fr);
      ensureFrameSeqs(); // v4.8
      requestRender();
    });

    sync.on('frame_update', (fr) => {
      if (!fr || !fr.id) return;
      const idx = board.frames.findIndex((x) => x.id === fr.id);
      if (idx >= 0) board.frames[idx] = fr;
      else board.frames.push(fr);
      ensureFrameSeqs(); // v4.8
      requestRender();
    });

    // v4: text boxes (add / update via the generic move/transform path)
    sync.on('text_add', (tx) => {
      if (!tx || !tx.id) return;
      board.texts = board.texts || [];
      const idx = board.texts.findIndex((x) => x.id === tx.id);
      if (idx >= 0) board.texts[idx] = tx;
      else board.texts.push(tx);
      requestRender();
    });
    sync.on('text_update', (tx) => {
      if (!tx || !tx.id) return;
      board.texts = board.texts || [];
      const idx = board.texts.findIndex((x) => x.id === tx.id);
      if (idx >= 0) board.texts[idx] = tx;
      else board.texts.push(tx);
      requestRender();
    });

    // v3: images (add / update / delete) + voice signalling (routed only to voice handler)
    sync.on('image_add', (im) => {
      if (!im || !im.id) return;
      const idx = board.images.findIndex((x) => x.id === im.id);
      if (idx >= 0) board.images[idx] = im;
      else board.images.push(im);
      requestRender();
    });

    sync.on('image_update', (im) => {
      if (!im || !im.id) return;
      // v4.7: move updates carry geometry only (no src) — keep the photo
      // this device already has. Never let a src-less update erase it.
      const idx = board.images.findIndex((x) => x.id === im.id);
      if (idx >= 0) {
        const keepSrc = board.images[idx].src || '';
        board.images[idx] = Object.assign({}, im, { src: im.src || keepSrc });
      } else if (im.src) {
        board.images.push(im);
      }
      requestRender();
    });

    // v4.7: chunked image transfer — reassemble a photo sent in pieces
    // (v4.8: now via the shared registerChunkReceiver; behaviour unchanged).
    registerChunkReceiver('image_meta', 'image_chunk',
      (meta) => {
        // Show the photo's place on the board at once (geometry now, pixels
        // in the chunks that follow); keep any photo data already here.
        const idx = board.images.findIndex((x) => x.id === meta.id);
        const base = { id: meta.id, type: 'image', x: meta.x, y: meta.y, w: meta.w, h: meta.h, rotation: meta.rotation || 0, src: '' };
        if (idx >= 0) {
          const keepSrc = board.images[idx].src || '';
          board.images[idx] = Object.assign(base, { src: keepSrc });
        } else {
          board.images.push(base);
        }
        requestRender();
      },
      (id, src) => {
        const idx = board.images.findIndex((x) => x.id === id);
        if (idx >= 0 && src) {
          board.images[idx].src = src;
          imageElementCache.delete(id);
          updateReadouts();
          requestRender();
          showToast('Image received');
        } else if (idx >= 0) {
          showToast('Image arrived incomplete — please add it again');
        }
      });

    // v4.16: chunked board snapshot — reassemble a big board sent in
    // pieces and apply it through the normal apply_snapshot path.
    // (Boards that still go direct arrive as board_snapshot; this
    // receiver is in addition to that handler, not a replacement.)
    registerChunkReceiver('snapshot_meta', 'snapshot_chunk',
      null,
      (id, src) => {
        if (!src) { showToast('Board sync arrived incomplete — ask the teacher to tap Save now'); return; }
        let snap = null;
        try { snap = JSON.parse(src); } catch (e) { snap = null; }
        if (snap) window.BoardSync.emitLocal('apply_snapshot', snap);
      });

    // v4.8: class chat — text goes direct (tiny); pictures go chunked.
    sync.on('chat_text', (m) => {
      if (!m || !m.id) return;
      addChatMessage({ id: m.id, kind: 'text', from: m.from, text: m.text, ts: m.ts });
    });
    sync.on('chat_image', (m) => {
      if (!m || !m.id) return;
      addChatMessage({ id: m.id, kind: 'image', from: m.from, src: m.src, w: m.w, h: m.h, ts: m.ts });
    });
    registerChunkReceiver('chat_image_meta', 'chat_image_chunk',
      (meta) => {
        addChatMessage({ id: meta.id, kind: 'image', from: meta.from, w: meta.w, h: meta.h, ts: meta.ts, loading: true });
      },
      (id, src) => {
        const msg = chatMessages.find((m) => m.id === id);
        if (!msg) return;
        if (src) msg.src = src;
        msg.loading = false;
        refreshChatMessageNode(msg);
      });

    sync.on('voice_join', (d) => handleVoiceMessage('voice_join', d));
    sync.on('voice_offer', (d) => handleVoiceMessage('voice_offer', d));
    sync.on('voice_answer', (d) => handleVoiceMessage('voice_answer', d));
    sync.on('voice_ice', (d) => handleVoiceMessage('voice_ice', d));
    sync.on('voice_leave', (d) => handleVoiceMessage('voice_leave', d));

    sync.on('object_delete', (info) => {
      if (!info || !info.id) return;
      if (info.category === 'stroke') board.strokes = board.strokes.filter((s) => s.id !== info.id);
      else if (info.category === 'shape') board.shapes = board.shapes.filter((s) => s.id !== info.id);
      else if (info.category === 'shape3d') board.shapes3d = (board.shapes3d || []).filter((s) => s.id !== info.id); // v4.10
      else if (info.category === 'image') board.images = board.images.filter((im) => im.id !== info.id);
      else if (info.category === 'line') board.lines = board.lines.filter((l) => l.id !== info.id);
      else if (info.category === 'text') board.texts = (board.texts || []).filter((t) => t.id !== info.id);
      else if (info.category === 'frame') {
        const existing = board.frames.find((f) => f.id === info.id);
        if (!(existing && existing.locked)) board.frames = board.frames.filter((f) => f.id !== info.id); // v4.3: locked frames refuse remote delete
      }
      if (selectedObject && selectedObject.id === info.id) selectedObject = null;
      updateReadouts();
      requestRender();
    });

    sync.on('clear_drawings', () => {
      board.strokes = [];
      board.shapes = [];
      board.shapes3d = []; // v4.10
      board.lines = [];
      board.texts = [];
      if (selectedObject && selectedObject.category !== 'instrument' && selectedObject.category !== 'frame') {
        selectedObject = null;
      }
      multiActive = false; multiSelection = [];
      updateReadouts();
      requestRender();
      showToast('Room drawings cleared');
    });

    // v4.12: Live Laser Pointer sync receiver
    let remoteLaserTrail = null;
    sync.on('laser_point', (pt) => {
      if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') return;
      const now = performance.now();
      if (pt.start || !remoteLaserTrail || !laserTrails.includes(remoteLaserTrail)) {
        remoteLaserTrail = { color: '#ef4444', points: [{ x: pt.x, y: pt.y, ts: now }] };
        laserTrails.push(remoteLaserTrail);
      } else {
        remoteLaserTrail.points.push({ x: pt.x, y: pt.y, ts: now });
      }
      scheduleLaserDecay();
    });

    // v4.12: Teacher "Bring Students Here" viewport focus receiver
    sync.on('follow_frame', (info) => {
      if (!info) return;
      if (info.frameId) {
        const fr = board.frames.find((f) => f.id === info.frameId);
        if (fr) {
          fitFrameInView(fr);
          showToast('Teacher focused view on Frame ' + (fr.seq || ''));
          return;
        }
      }
      if (typeof info.wx === 'number' && typeof info.wy === 'number') {
        const rect = getFastCanvasRect();
        const z = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, info.zoom || viewport.zoom));
        animateViewportTo(rect.width / 2 - info.wx * z, rect.height / 2 - info.wy * z, z);
        showToast('Teacher synced class view');
      }
    });

    // v4.12: Spotlight / Reveal Curtain sync receiver
    sync.on('spotlight_update', (sp) => {
      if (!sp) return;
      board.spotlight = Object.assign({ enabled: false, frameId: null, revealRatio: 0.35 }, sp);
      updateReadouts();
      requestRender();
    });
  }

  // ---------------------------------------------------------
  // INITIALIZE APPLICATION
  // ---------------------------------------------------------
  function initApp() {
    bindToolbarControls();
    bindSyncEvents();
    migrateTeacherPinOnce(); // v4.17: retire the per-device PIN before restoreRole reads the flag
    restoreRole(); // v4.8: teacher PIN remembered per device (before any UI renders)
    bindTeacherUI(); // v4.8
    // v4: theme (first open always dark, choice remembered per device), class tabs, undo/redo
    applyTheme(currentTheme);
    if (window.BoardSync && window.BoardSync.roomCode) restoreClassTabs(window.BoardSync.roomCode);
    renderClassTabs();
    ensureFrameSeqs(); // v4.8: the default frame needs its number
    const btnTheme = document.getElementById('btnThemeToggle');
    if (btnTheme) btnTheme.addEventListener('click', () => applyTheme(currentTheme === 'dark' ? 'light' : 'dark'));
    const btnUndo = document.getElementById('btnUndo');
    if (btnUndo) btnUndo.addEventListener('click', () => doUndo());
    const btnRedo = document.getElementById('btnRedo');
    if (btnRedo) btnRedo.addEventListener('click', () => doRedo());
    updateUndoButtons();
    const btnNewBoard = document.getElementById('btnNewBoard');
    if (btnNewBoard) btnNewBoard.addEventListener('click', () => {
      if (window.confirm('Start a new board for this tab? The saved cloud board for this tab will be cleared.')) newBoardCloud();
    });
    const textColor = document.getElementById('textColorPicker');
    if (textColor) textColor.addEventListener('input', (e) => { uiState.textColor = e.target.value; });
    // v4.22: font picker + B / I / U in the Text Box tab — same dual
    // behaviour as Size: sets the default for the next box AND live-applies
    // to the selected/edited box (which also syncs it to students).
    const textFont = document.getElementById('textFontSelect');
    if (textFont) {
      TEXT_FONTS.forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f.name;
        opt.textContent = f.label;
        opt.style.fontFamily = '"' + f.name + '", ' + f.fallback;
        textFont.appendChild(opt);
      });
      textFont.value = uiState.textFont;
      textFont.addEventListener('change', () => applyTextStyle({ fontFamily: textFont.value }, true));
    }
    const panelToggleStyle = (key, btnId) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.addEventListener('click', () => {
        const obj = (textEditor && textEditor.obj) || (selectedObject && selectedObject.category === 'text' ? findObject('text', selectedObject.id) : null);
        const cur = obj ? !!obj[key] : !!uiState['text' + key.charAt(0).toUpperCase() + key.slice(1)];
        applyTextStyle({ [key]: !cur }, true);
      });
    };
    panelToggleStyle('bold', 'textBoldToggle');
    panelToggleStyle('italic', 'textItalicToggle');
    panelToggleStyle('underline', 'textUnderlineToggle');
    syncTextStyleControls();
    const textSize = document.getElementById('textSizeInput');
    if (textSize) {
      // v4.13: with no text selected this sets the size for the NEXT box
      // (old behaviour); with a text selected/edited it resizes THAT box.
      textSize.addEventListener('input', (e) => {
        uiState.textSize = parseInt(e.target.value, 10) || 22;
        const v = parseInt(e.target.value, 10);
        if (v) applyTextFontSize(v, false);
      });
      textSize.addEventListener('change', (e) => {
        const v = parseInt(e.target.value, 10) || 22;
        applyTextFontSize(v, true);
      });
    }
    // v4: after joining/creating a room, try the cloud-saved board (fails silently without the table).
    // v4.1: restore this room's tab list FIRST (stable tab ids), reset the load guard,
    // and only then load — otherwise load queries a random tab id and finds nothing.
    if (window.BoardSync && window.BoardSync.connectToRoom) {
      const origConnect = window.BoardSync.connectToRoom.bind(window.BoardSync);
      window.BoardSync.connectToRoom = function () {
        const r = origConnect.apply(null, arguments);
        // v4.18: restore the cloud board on the first/manual join only
        // (arguments[2] is isAuto). Auto-rejoins must NOT re-restore: the
        // snapshot catches a rejoining device up, and the old wrapper ran
        // loadCloudBoard on EVERY rejoin — so each socket drop replayed
        // "Restored saved board for this tab" (the loop reported
        // 2026-11-11 ~20:56 IST). The load guard is reset only with the
        // load, so a skipped load can never leave saves blocked: with the
        // guard left true from the first load, scheduleCloudSave proceeds.
        if (!arguments[2] && window.BoardSync.roomCode) {
          restoreClassTabs(window.BoardSync.roomCode);
          renderClassTabs();
          cloudLoadDone = false; cloudLoadResolvedFor = '';
          setTimeout(loadCloudBoard, 800);
        }
        return r;
      };
      // Auto-joined via ?room= in the URL: initUI already connected, so load directly too.
      if (window.BoardSync.roomCode) setTimeout(loadCloudBoard, 800);
    }
    if (window.BoardSync) {
      window.BoardSync.initUI();
    }
    // v4.8: open the on-device backup store. If this browser did not
    // auto-join a room (no keys / no saved room), try restoring the last
    // room's board from the device backup so the board still remembers.
    // Also save the backup when the page closes, and tell a first-time
    // visitor that the board is view-only until the teacher unlocks it.
    openLocalBackup().then(() => {
      setTimeout(() => {
        if (!window.BoardSync.roomCode) loadCloudBoard();
      }, 900);
    });
    window.addEventListener('pagehide', saveLocalBackup);
    if (!isTeacher()) {
      setTimeout(() => showToast('View-only mode — tap 👨‍🏫 to unlock teacher controls'), 1200);
    }
    // v4.2: manual cloud-save test button + initial status line in the sync bar drawer.
    setCloudStatus('Cloud: never saved yet');
    const btnSaveCloudNow = document.getElementById('btnSaveCloudNow');
    if (btnSaveCloudNow) btnSaveCloudNow.addEventListener('click', () => saveCloudBoard(true));
    bindFrameMenu(); // v4.3
    bindCanvasEvents();
    bindChatUI(); // v4.8
    window.addEventListener('resize', resizeCanvas);
    // v4.8: the board's size also changes WITHOUT a window resize — the
    // phone browser's address bar sliding away, the Room Sync drawer
    // toggling, and scrolling in landscape all resize the board shell, and
    // a stale backing store is what made the ink drift from the finger.
    // Watch the box itself (ResizeObserver), the phone's visual viewport,
    // and pixel-density changes (moving the window between displays).
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      const boardResizeObserver = new ResizeObserver(() => resizeCanvas());
      boardResizeObserver.observe(canvas.parentElement);
    }
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', resizeCanvas);
    }
    let observedDpr = window.devicePixelRatio || 1;
    function watchDpr() {
      try {
        const mq = window.matchMedia('(resolution: ' + observedDpr + 'dppx)');
        const onChange = () => {
          observedDpr = window.devicePixelRatio || 1;
          resizeCanvas();
          watchDpr();
        };
        if (mq.addEventListener) mq.addEventListener('change', onChange, { once: true });
        else if (mq.addListener) mq.addListener(onChange);
      } catch (e) {}
    }
    watchDpr();
    resizeCanvas();
    updateReadouts();
    // Fit initial view cleanly on mobile screens
    if (window.innerWidth < 768) {
      setTimeout(fitBoardToScreen, 60);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
