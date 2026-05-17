import React, { useState } from 'react';
import { addr, getCellDisplay } from '../../engine/formulaEngine';
import styles from './Toolbar.module.css';

const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24];

export default function Toolbar({
  spreadsheetRef,
  store,
  sel,
  onZoomIn,
  onZoomOut,
  fontSize, onFontSizeChange,
  lightMode, onLightModeChange,
  onRefresh,
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);

  function doAutoSum() {
    const { r, c } = sel;
    let start = r - 1;
    while (start >= 0) {
      const d = getCellDisplay(start, c, store.cells(), store.activeSheet, store.cache());
      if (!d || isNaN(parseFloat(d))) break;
      start--;
    }
    start++;
    if (start < r) spreadsheetRef.current?.setFbarVal(`=SUM(${addr(start,c)}:${addr(r-1,c)})`);
  }

  function doClear() {
    store.clearCell(sel.r, sel.c);
    onRefresh();
  }

  // Local tick forces Toolbar to re-read format from store without re-rendering Spreadsheet.
  const [fmtTick, setFmtTick] = useState(0);

  function doFormat(fmt) {
    store.setFormat(sel.r, sel.c, fmt);
    // Update the single cell's DOM instantly — no full table re-render.
    spreadsheetRef.current?.refreshCell(sel.r, sel.c);
    // Re-render just the toolbar so the active-button indicator updates.
    setFmtTick(t => t + 1);
  }

  // Read current format (fmtTick makes sure we re-read after doFormat)
  // eslint-disable-next-line no-unused-expressions
  fmtTick; // dependency
  const fmt = store.getCell(sel.r, sel.c)?.format ?? 'general';

  return (
    <div className={styles.root}>
      <span className={styles.logo}>IB Simulator</span>
      <span className={styles.sep}/>

      <span className={styles.cellAddr}>{addr(sel.r, sel.c)}</span>
      <span className={styles.sep}/>

      <button className={styles.btn} onClick={doAutoSum}>Σ AutoSum</button>
      <button className={styles.btn} onClick={doClear}>Clear</button>
      <span className={styles.sep}/>

      <button className={`${styles.btn} ${fmt==='number'  ?styles.active:''}`} onClick={()=>doFormat('number')}>123</button>
      <button className={`${styles.btn} ${fmt==='percent' ?styles.active:''}`} onClick={()=>doFormat('percent')}>%</button>
      <button className={`${styles.btn} ${fmt==='currency'?styles.active:''}`} onClick={()=>doFormat('currency')}>$</button>
      <span className={styles.sep}/>

      <span className={styles.label}>Size</span>
      <select className={styles.select} value={fontSize} onChange={e=>onFontSizeChange(+e.target.value)}>
        {FONT_SIZES.map(s=><option key={s} value={s}>{s}</option>)}
      </select>
      <span className={styles.sep}/>

      <button className={styles.zoomBtn} onClick={onZoomOut}>−</button>
      <span className={styles.zoomLabel} id="ib-zoom-label">100%</span>
      <button className={styles.zoomBtn} onClick={onZoomIn}>+</button>
      <span className={styles.sep}/>

      <div className={styles.settingsWrap}>
        <button className={styles.btn} onClick={()=>setSettingsOpen(o=>!o)}>⚙</button>
        {settingsOpen && <>
          <div className={styles.settingsBack} onClick={()=>setSettingsOpen(false)}/>
          <div className={styles.settingsPopup}>
            <div className={styles.settingsTitle}>Settings</div>
            <div className={styles.settingRow}>
              <span>Light mode</span>
              <label className={styles.toggle}>
                <input type="checkbox" checked={lightMode} onChange={e=>{ onLightModeChange(e.target.checked); setSettingsOpen(false); }}/>
                <span className={styles.track}/>
                <span className={styles.thumb}/>
              </label>
            </div>
          </div>
        </>}
      </div>
    </div>
  );
}

export function FormulaBar({ value, onChange, onCommit, onCancel }) {
  return (
    <div className={styles.fbar}>
      <span className={styles.fbarFx}>fx</span>
      <input
        className={styles.fbarInput}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key==='Enter')  { e.preventDefault(); onCommit(); }
          if (e.key==='Escape') { e.preventDefault(); onCancel(); }
        }}
        placeholder="Select a cell or type a formula..."
      />
    </div>
  );
}
