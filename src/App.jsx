import React, { useCallback, useEffect, useRef, useState } from 'react';
import Spreadsheet from './components/Spreadsheet/Spreadsheet';
import Toolbar, { FormulaBar } from './components/Spreadsheet/Toolbar';
import SheetTabs from './components/Spreadsheet/SheetTabs';
import { createStore } from './engine/cellStore';
import { getCellDisplay, addr, COLS, ROWS } from './engine/formulaEngine';
import { MA_LAYOUT, MA_TOOLTIPS } from './disciplines/ma';
import './styles/theme.css';
import './styles/global.css';

const ZOOM_STEPS = [0.60, 0.70, 0.80, 0.90, 1.00, 1.10, 1.25, 1.50, 2.00];

export default function App() {
  const storeRef = useRef(null);
  if (!storeRef.current) {
    const s = createStore(['model']);
    s.loadLayout('model', MA_LAYOUT);
    s._recompute();
    storeRef.current = s;
  }
  const store = storeRef.current;

  // tick increments on data changes — Spreadsheet memo only re-renders when tick changes
  const [tick, setTick]           = useState(0);
  const [fontSize, setFontSize]   = useState(11);
  const [lightMode, setLightMode] = useState(false);
  const [sheets, setSheets]       = useState([{ id:'model', label:'Model' }]);

  // Zoom is stored as a ref + drives a display-only React state so only Toolbar re-renders
  const zoomRef = useRef(1.0);
  // No React state for zoom — label and sel-box are updated via direct DOM.

  // Formula bar value — only Toolbar/FormulaBar re-render when this changes
  const [fbarVal, setFbarVal] = useState('');
  const [selDisplay, setSelDisplay] = useState({ r:2, c:1 });

  const spreadsheetRef = useRef(null);

  const refresh = useCallback(() => setTick(t => t + 1), []);

  // Pure DOM zoom — zero React re-renders, instant response.
  const applyZoom = useCallback((z) => {
    zoomRef.current = z;
    // 1. Scale the grid
    const gridEl = document.querySelector('.ib-grid-inner');
    if (gridEl) gridEl.style.zoom = z === 1 ? '' : String(z);
    // 2. Update the label text directly
    const labelEl = document.getElementById('ib-zoom-label');
    if (labelEl) labelEl.textContent = Math.round(z * 100) + '%';
    // 3. Reposition the sel-box after layout settles (getBoundingClientRect changes with zoom)
    requestAnimationFrame(() => {
      spreadsheetRef.current?.repositionOverlays();
    });
  }, [spreadsheetRef]);

  const onZoomIn  = useCallback(() => {
    const i = ZOOM_STEPS.indexOf(zoomRef.current);
    if (i < ZOOM_STEPS.length - 1) applyZoom(ZOOM_STEPS[i + 1]);
  }, [applyZoom]);

  const onZoomOut = useCallback(() => {
    const i = ZOOM_STEPS.indexOf(zoomRef.current);
    if (i > 0) applyZoom(ZOOM_STEPS[i - 1]);
  }, [applyZoom]);

  // Ctrl+scroll zoom
  useEffect(() => {
    const handler = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const i = ZOOM_STEPS.indexOf(zoomRef.current);
      if (e.deltaY < 0 && i < ZOOM_STEPS.length-1) applyZoom(ZOOM_STEPS[i+1]);
      else if (e.deltaY > 0 && i > 0)               applyZoom(ZOOM_STEPS[i-1]);
    };
    window.addEventListener('wheel', handler, { passive: false });
    return () => window.removeEventListener('wheel', handler);
  }, [applyZoom]);

  // Light mode
  useEffect(() => {
    document.documentElement.classList.toggle('light', lightMode);
  }, [lightMode]);

  // Auto-fit all columns once after first render
  useEffect(() => {
    const ruler = document.getElementById('ib-ruler');
    if (!ruler) return;
    const cells = store.cells();
    const cache = store.cache();
    const cw    = store.colWidths();
    ruler.style.fontFamily = 'Calibri,Arial,sans-serif';

    for (let c = 0; c < COLS; c++) {
      let maxW = c === 0 ? 160 : 60;
      ruler.style.fontSize = fontSize + 'px';
      for (let r = 0; r < Math.min(ROWS, 60); r++) {
        const t = getCellDisplay(r, c, cells, store.activeSheet, cache) || store.getRaw(r, c);
        if (!t) continue;
        ruler.textContent = t;
        maxW = Math.max(maxW, ruler.offsetWidth + 24);
      }
      cw[c] = Math.min(maxW, 380);
    }
    refresh();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.activeSheet]);

  // Formula bar — stable callback so Spreadsheet (memo'd) doesn't re-render
  const onFbarChange = useCallback((val, newSel) => {
    setFbarVal(val);
    if (newSel) setSelDisplay(newSel);
  }, []);

  function onFbarInput(val) {
    setFbarVal(val);
    spreadsheetRef.current?.setFbarVal(val);
  }

  function onFbarCommit() { spreadsheetRef.current?.commitEdit(); }
  function onFbarCancel() { spreadsheetRef.current?.cancelEdit(); }

  // Sheet management
  function addSheet() {
    const num = sheets.length + 1;
    const id = 'sheet' + num;
    store.addSheet(id);
    setSheets(prev => [...prev, { id, label: 'Sheet ' + num }]);
    store.switchSheet(id);
    refresh();
  }

  function switchSheet(id) {
    store.switchSheet(id);
    setFbarVal('');
    refresh();
  }

  function renameSheet(id, label) {
    setSheets(prev => prev.map(s => s.id === id ? { ...s, label } : s));
  }

  function deleteSheet(id) {
    const remaining = sheets.filter(s => s.id !== id);
    if (!remaining.length) return;
    setSheets(remaining);
    if (store.activeSheet === id) { store.switchSheet(remaining[0].id); }
    refresh();
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100vh', overflow:'hidden', background:'var(--bg-app)' }}>
      <Toolbar
        spreadsheetRef={spreadsheetRef}
        store={store}
        sel={selDisplay}
        onZoomIn={onZoomIn}
        onZoomOut={onZoomOut}
        fontSize={fontSize}     onFontSizeChange={setFontSize}
        lightMode={lightMode}   onLightModeChange={setLightMode}
        onRefresh={refresh}
      />

      <FormulaBar
        value={fbarVal}
        onChange={onFbarInput}
        onCommit={onFbarCommit}
        onCancel={onFbarCancel}
      />

      <Spreadsheet
        ref={spreadsheetRef}
        key={store.activeSheet}
        store={store}
        tick={tick}
        onRefresh={refresh}
        onFbarChange={onFbarChange}
        tooltips={MA_TOOLTIPS}
        fontSize={fontSize}
      />

      <div className="ib-status-bar">
        <span>Cell:&nbsp;<span className="sv">{addr(selDisplay.r, selDisplay.c)}</span></span>
        <span>Sheet:&nbsp;<span className="sv">{sheets.find(s=>s.id===store.activeSheet)?.label ?? store.activeSheet}</span></span>
      </div>

      <SheetTabs
        sheets={sheets}
        activeSheet={store.activeSheet}
        onSwitch={switchSheet}
        onAdd={addSheet}
        onRename={renameSheet}
        onDelete={deleteSheet}
      />
    </div>
  );
}
