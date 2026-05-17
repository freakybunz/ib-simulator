import React, {
  forwardRef, memo, useCallback, useEffect, useImperativeHandle,
  useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import {
  addr, colLetter, getCellDisplay, isNumericCell,
  checkWarn, COLS, ROWS,
} from '../../engine/formulaEngine';
import styles from './Spreadsheet.module.css';

// Wrapped in memo so it only re-renders when its OWN props change,
// not when App re-renders due to fbarVal / sel display state.
const Spreadsheet = memo(forwardRef(function Spreadsheet(
  { store, tick, onRefresh, onFbarChange, tooltips = {}, fontSize = 11 },
  ref
) {
  const wrapRef    = useRef(null);
  const tableRef   = useRef(null);
  const selBoxRef  = useRef(null);
  const rangeOvRef = useRef(null);
  const fillHRef   = useRef(null);
  const fillOvRef  = useRef(null);
  const inputRef   = useRef(null);

  // All selection lives in refs — zero re-renders for navigation.
  const selRef      = useRef({ r: 2, c: 1 });
  const rangeRef    = useRef(null);
  const prevRect    = useRef(null);   // last sel-box screen rect for zip animation
  const editCellRef = useRef(null);   // sync ref so fbar always knows current edit cell

  // editState IS React state so the input overlay mounts/unmounts.
  const [editState, setEditState] = useState(null);

  // Drag selection
  const isDragging  = useRef(false);
  const dragLast    = useRef(null);

  // Fill drag
  const fillDrag    = useRef(null);

  // Tooltip
  const tipTimer    = useRef(null);
  const [tip, setTip] = useState(null);

  // ── Expose imperative API ────────────────────────────────────────────────

  useImperativeHandle(ref, () => ({
    setFbarVal(v) {
      const ec  = editCellRef.current;
      const sel = selRef.current;
      if (ec && ec.r === sel.r && ec.c === sel.c) {
        setEditState(es => es ? { ...es, val: v } : null);
      } else {
        openEdit(sel.r, sel.c, v);
      }
    },
    commitEdit() { doCommit(); },
    cancelEdit()  { doCancel(); },

    // Called after zoom changes so the sel-box snaps to the new screen position.
    repositionOverlays() {
      const { r, c } = selRef.current;
      zipToCell(r, c, false);
      updateRangeOverlay();
    },

    // Update a single cell's DOM display without re-rendering the whole table.
    refreshCell(r, c) {
      const td = cellTd(r, c);
      if (!td) return;
      const cells = store.cells();
      const cache = store.cache();
      const cd    = store.getCell(r, c);
      const raw   = cd?.raw ?? '';
      const disp  = getCellDisplay(r, c, cells, store.activeSheet, cache);
      const isNum = isNumericCell(r, c, cells, store.activeSheet, cache);
      let span = td.querySelector('span');
      if (raw !== '') {
        if (!span) {
          span = document.createElement('span');
          td.appendChild(span);
        }
        span.className = styles.cellDisplay + (isNum ? ' ' + styles.numCell : '');
        span.textContent = disp || raw;
      } else {
        span?.remove();
      }
    },
  }));

  // ── DOM helpers ──────────────────────────────────────────────────────────

  function cellTd(r, c) {
    return tableRef.current?.querySelector(`td[data-row="${r}"][data-col="${c}"]`);
  }

  // ── Notify formula bar ───────────────────────────────────────────────────

  function notifyFbar(r, c, val) {
    const v = val !== undefined ? val : store.getRaw(r, c);
    onFbarChange?.(v, { r, c });
  }

  // Sync fbar when edit value changes while typing (useLayoutEffect = before paint)
  useLayoutEffect(() => {
    if (editState) onFbarChange?.(editState.val, { r: editState.r, c: editState.c });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editState?.val]);

  // ── Selection — direct DOM, no re-render ────────────────────────────────

  function clearDomSel() {
    tableRef.current?.querySelector(`.${styles.selected}`)?.classList.remove(styles.selected);
    tableRef.current?.querySelector(`.${styles.selCol}`)?.classList.remove(styles.selCol);
    tableRef.current?.querySelector(`.${styles.selRow}`)?.classList.remove(styles.selRow);
  }

  function applyDomSel(r, c) {
    clearDomSel();
    cellTd(r, c)?.classList.add(styles.selected);
    tableRef.current?.querySelector(`th[data-col="${c}"]`)?.classList.add(styles.selCol);
    tableRef.current?.querySelector(`td[data-rownum="${r}"]`)?.classList.add(styles.selRow);
  }

  // ── Sel-box ZIP animation ────────────────────────────────────────────────
  // Called synchronously (no setTimeout) so it always runs against fresh DOM.

  function zipToCell(r, c, animate) {
    const td = cellTd(r, c);
    if (!td || !selBoxRef.current) return;

    // Check if the cell is already fully visible inside the scroll container.
    // If it needs scrolling, skip the animation — animating while the viewport
    // shifts looks jittery and wrong.
    const vp = wrapRef.current;
    if (vp) {
      const vpR  = vp.getBoundingClientRect();
      const tdR  = td.getBoundingClientRect();
      const needsScroll =
        tdR.top    < vpR.top    || tdR.bottom > vpR.bottom ||
        tdR.left   < vpR.left   || tdR.right  > vpR.right;
      if (needsScroll) {
        td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        animate = false; // snap only — no animation across a scroll jump
      }
    }

    const rect = td.getBoundingClientRect();
    const nx = rect.left + 1, ny = rect.top + 1, nw = rect.width - 2, nh = rect.height - 2;
    const sb = selBoxRef.current;

    if (animate && prevRect.current) {
      const p = prevRect.current;
      // Snap sel-box to the OLD position instantly
      sb.style.transition = 'none';
      sb.style.left   = p.x + 'px'; sb.style.top    = p.y + 'px';
      sb.style.width  = p.w + 'px'; sb.style.height = p.h + 'px';
      sb.style.display = 'block';
      void sb.offsetWidth; // force reflow so the snap commits before we add transition
      // Shoot to the NEW position — fast ease-out, no overshoot
      sb.style.transition = 'left 0.08s ease-out, top 0.08s ease-out';
    } else {
      sb.style.transition = 'none';
      sb.style.display    = 'block';
    }

    sb.style.left   = nx + 'px'; sb.style.top    = ny + 'px';
    sb.style.width  = nw + 'px'; sb.style.height = nh + 'px';
    prevRect.current = { x: nx, y: ny, w: nw, h: nh };

    if (fillHRef.current) {
      fillHRef.current.style.display = 'block';
      fillHRef.current.style.left = (rect.right  - 4) + 'px';
      fillHRef.current.style.top  = (rect.bottom - 4) + 'px';
    }
  }

  // ── Range overlay ────────────────────────────────────────────────────────

  function updateRangeOverlay() {
    const re = rangeRef.current;
    const ov = rangeOvRef.current;
    if (!ov) return;
    if (!re) { ov.style.display = 'none'; return; }
    const { r, c } = selRef.current;
    const r0=Math.min(r,re.r), r1=Math.max(r,re.r), c0=Math.min(c,re.c), c1=Math.max(c,re.c);
    const startTd = cellTd(r0, c0), endTd = cellTd(r1, c1);
    if (!startTd || !endTd) { ov.style.display = 'none'; return; }
    const sr = startTd.getBoundingClientRect(), er = endTd.getBoundingClientRect();
    ov.style.display = 'block';
    ov.style.left   = sr.left + 'px';
    ov.style.top    = sr.top  + 'px';
    ov.style.width  = (er.right  - sr.left) + 'px';
    ov.style.height = (er.bottom - sr.top)  + 'px';
  }

  // ── Scroll sync ──────────────────────────────────────────────────────────

  useEffect(() => {
    const vp = wrapRef.current;
    if (!vp) return;
    const onScroll = () => {
      // Update positions without animation
      const { r, c } = selRef.current;
      const td = cellTd(r, c);
      if (td && selBoxRef.current) {
        const rect = td.getBoundingClientRect();
        const nx=rect.left+1, ny=rect.top+1, nw=rect.width-2, nh=rect.height-2;
        const sb = selBoxRef.current;
        sb.style.transition = 'none';
        sb.style.left=nx+'px'; sb.style.top=ny+'px';
        sb.style.width=nw+'px'; sb.style.height=nh+'px';
        prevRect.current = { x:nx, y:ny, w:nw, h:nh };
        if (fillHRef.current) {
          fillHRef.current.style.left = (rect.right-4)+'px';
          fillHRef.current.style.top  = (rect.bottom-4)+'px';
        }
      }
      updateRangeOverlay();
    };
    vp.addEventListener('scroll', onScroll);
    return () => vp.removeEventListener('scroll', onScroll);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-apply DOM selection after table re-renders (data change via tick).
  // useLayoutEffect runs BEFORE the browser paints, so the sel-box is in the
  // right place the instant the new cells appear — no one-frame jitter.
  useLayoutEffect(() => {
    const { r, c } = selRef.current;
    applyDomSel(r, c);
    updateRangeOverlay();
    zipToCell(r, c, false); // no animation on data-driven re-renders
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  // ── Navigation ───────────────────────────────────────────────────────────

  function selectCell(r, c, animate = true) {
    const nr = Math.max(0, Math.min(ROWS-1, r));
    const nc = Math.max(0, Math.min(COLS-1, c));
    selRef.current = { r: nr, c: nc };
    rangeRef.current = null;
    if (rangeOvRef.current) rangeOvRef.current.style.display = 'none';
    applyDomSel(nr, nc);
    zipToCell(nr, nc, animate);   // synchronous ZIP
    notifyFbar(nr, nc);
  }

  function extendRange(r, c) {
    const nr = Math.max(0, Math.min(ROWS-1, r));
    const nc = Math.max(0, Math.min(COLS-1, c));
    rangeRef.current = { r: nr, c: nc };
    cellTd(nr, nc)?.scrollIntoView({ block:'nearest', inline:'nearest' });
    updateRangeOverlay();
  }

  function moveBy(dr, dc, shift = false) {
    const { r, c } = selRef.current;
    if (shift) extendRange(r+dr, c+dc);
    else selectCell(r+dr, c+dc);
  }

  function moveTab(dir) {
    const { r, c } = selRef.current;
    if (dir > 0) { if (c>=COLS-1) selectCell(r+1, 1); else selectCell(r, c+1); }
    else          { if (c<=1)      selectCell(r-1, COLS-1); else selectCell(r, c-1); }
  }

  function selectCol(c) {
    selRef.current = { r: 0, c };
    rangeRef.current = { r: ROWS-1, c };
    applyDomSel(0, c);
    zipToCell(0, c, true);
    updateRangeOverlay();
    notifyFbar(0, c);
  }

  function selectRow(r) {
    selRef.current = { r, c: 0 };
    rangeRef.current = { r, c: COLS-1 };
    applyDomSel(r, 0);
    zipToCell(r, 0, true);
    updateRangeOverlay();
    notifyFbar(r, 0);
  }

  // ── Editing ──────────────────────────────────────────────────────────────

  function openEdit(r, c, initVal) {
    const original = store.getRaw(r, c);
    const val = initVal !== undefined ? initVal : original;
    selRef.current = { r, c };
    rangeRef.current = null;
    if (rangeOvRef.current) rangeOvRef.current.style.display = 'none';
    applyDomSel(r, c);
    editCellRef.current = { r, c };
    setEditState({ r, c, val, original });
    setTimeout(() => {
      inputRef.current?.focus();
      const len = inputRef.current?.value?.length ?? 0;
      inputRef.current?.setSelectionRange(len, len);
    }, 10);
  }

  function doCommit(overrideVal) {
    setEditState(es => {
      if (!es) return null;
      const v = overrideVal !== undefined ? overrideVal : es.val;
      store.setCell(es.r, es.c, v);
      editCellRef.current = null;
      onRefresh();
      return null;
    });
  }

  function doCancel() {
    editCellRef.current = null;
    setEditState(null);
  }

  // Compute edit input position from the cell's screen rect
  const editStyle = useMemo(() => {
    if (!editState) return null;
    const td = cellTd(editState.r, editState.c);
    if (!td) return null;
    const r = td.getBoundingClientRect();
    return { position:'fixed', left:r.left+2+'px', top:r.top+1+'px', width:(r.width-4)+'px', height:(r.height-2)+'px', zIndex:300 };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editState?.r, editState?.c]);

  // ── Mouse events ─────────────────────────────────────────────────────────

  function onTableMouseDown(e) {
    if (e.button !== 0) return;
    const td = e.target.closest('td[data-row]');
    if (!td) return;
    const r = +td.dataset.row, c = +td.dataset.col;
    e.preventDefault();

    if (editState) {
      // Formula building while typing = ?
      if (editState.val?.startsWith('=') && (r !== editState.r || c !== editState.c)) {
        const inp = inputRef.current;
        if (inp) {
          const ref = addr(r, c), s = inp.selectionStart, en = inp.selectionEnd;
          const nv = editState.val.slice(0,s) + ref + editState.val.slice(en);
          setEditState(es => es ? { ...es, val: nv } : null);
          setTimeout(() => { inp.focus(); inp.setSelectionRange(s+ref.length, s+ref.length); }, 10);
        }
        return;
      }
      doCommit();
    }

    if (e.shiftKey) {
      extendRange(r, c);
      return;
    }

    // Start drag-select
    selectCell(r, c);
    isDragging.current = true;
    dragLast.current = { r, c };

    const onMove = (ev) => {
      if (!isDragging.current) return;
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = el?.closest('td[data-row]');
      if (!target) return;
      const dr = +target.dataset.row, dc = +target.dataset.col;
      const last = dragLast.current;
      if (last && last.r === dr && last.c === dc) return;
      dragLast.current = { r: dr, c: dc };
      extendRange(dr, dc);
    };
    const onUp = () => {
      isDragging.current = false;
      dragLast.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function onTableDblClick(e) {
    const td = e.target.closest('td[data-row]');
    if (!td) return;
    openEdit(+td.dataset.row, +td.dataset.col, store.getRaw(+td.dataset.row, +td.dataset.col));
  }

  function onTableCtx(e) {
    const td = e.target.closest('td[data-row]');
    if (!td) return;
    e.preventDefault();
    const r = +td.dataset.row, c = +td.dataset.col;
    selRef.current = { r, c }; applyDomSel(r, c);
    showCtx(e.clientX, e.clientY, r, c);
  }

  // ── Tooltip ──────────────────────────────────────────────────────────────

  function onCellMouseOver(e) {
    const td = e.target.closest('td[data-row]');
    if (!td) { clearTimeout(tipTimer.current); setTip(null); return; }
    const r = +td.dataset.row, c = +td.dataset.col;
    if (c === 0) { clearTimeout(tipTimer.current); setTip(null); return; }
    const label = store.getRaw(r, 0);
    let found = null;
    for (const key in tooltips) { if (label.includes(key)) { found = tooltips[key]; break; } }
    if (!found) { clearTimeout(tipTimer.current); setTip(null); return; }
    clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => {
      const rect = td.getBoundingClientRect();
      let x = rect.left, y = rect.bottom + 8;
      if (x + 310 > window.innerWidth)  x = window.innerWidth  - 315;
      if (y + 100 > window.innerHeight) y = rect.top - 108;
      setTip({ x, y, ...found });
    }, 600);
  }

  function onTableLeave() { clearTimeout(tipTimer.current); setTip(null); }

  // ── Column resize ────────────────────────────────────────────────────────

  function onResizeDown(e, ci) {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX, startW = store.colWidths()[ci];
    const onMove = (ev) => {
      const nw = Math.max(28, startW + (ev.clientX - startX));
      store.colWidths()[ci] = nw;
      tableRef.current?.querySelectorAll(`[data-col="${ci}"]`).forEach(el => {
        el.style.width = el.style.minWidth = el.style.maxWidth = nw + 'px';
      });
      // Reposition sel-box if selected col resized
      const { r, c } = selRef.current;
      if (c === ci) zipToCell(r, c, false);
    };
    const onUp = () => { window.removeEventListener('mousemove',onMove); window.removeEventListener('mouseup',onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function onResizeDbl(e, ci) {
    e.preventDefault(); e.stopPropagation();
    const ruler = document.getElementById('ib-ruler');
    if (!ruler) return;
    ruler.style.font = `${fontSize}px Calibri,Arial,sans-serif`;
    let maxW = 50;
    const cells = store.cells(), cache = store.cache();
    for (let r = 0; r < ROWS; r++) {
      const t = getCellDisplay(r,ci,cells,store.activeSheet,cache) || store.getRaw(r,ci);
      if (!t) continue;
      ruler.textContent = t; maxW = Math.max(maxW, ruler.offsetWidth + 20);
    }
    store.colWidths()[ci] = Math.min(maxW, 500);
    onRefresh();
  }

  // ── Fill handle ──────────────────────────────────────────────────────────

  function onFillDown(e) {
    e.preventDefault(); e.stopPropagation();
    fillDrag.current = { srcRow: selRef.current.r, srcCol: selRef.current.c };
    const onMove = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const td = el?.closest('td[data-row]');
      if (!td) return;
      fillDrag.current.endRow = +td.dataset.row;
      fillDrag.current.endCol = +td.dataset.col;
      const src = cellTd(fillDrag.current.srcRow, fillDrag.current.srcCol);
      if (src && fillOvRef.current) {
        const sr=src.getBoundingClientRect(), er=td.getBoundingClientRect();
        const ov=fillOvRef.current;
        ov.style.display='block';
        ov.style.left  =Math.min(sr.left,er.left)+'px';   ov.style.top   =Math.min(sr.top,er.top)+'px';
        ov.style.width =(Math.max(sr.right,er.right)-Math.min(sr.left,er.left))+'px';
        ov.style.height=(Math.max(sr.bottom,er.bottom)-Math.min(sr.top,er.top))+'px';
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove',onMove); window.removeEventListener('mouseup',onUp);
      if (fillOvRef.current) fillOvRef.current.style.display='none';
      const fd = fillDrag.current; fillDrag.current = null;
      if (!fd||fd.endRow===undefined||(fd.endRow===fd.srcRow&&fd.endCol===fd.srcCol)) return;
      const dr=Math.abs(fd.endRow-fd.srcRow), dc=Math.abs(fd.endCol-fd.srcCol);
      store.fillRange(fd.srcRow,fd.srcCol,fd.endRow,fd.endCol,dr>=dc);
      onRefresh();
    };
    window.addEventListener('mousemove',onMove);
    window.addEventListener('mouseup',onUp);
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────

  useEffect(() => {
    const handler = (e) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl) {
        if (e.key==='z'){e.preventDefault();store.undo();onRefresh();return;}
        if (e.key==='c'){e.preventDefault();store.copy(selRef.current.r,selRef.current.c);onRefresh();return;}
        if (e.key==='x'){e.preventDefault();store.cut(selRef.current.r,selRef.current.c);onRefresh();return;}
        if (e.key==='v'){e.preventDefault();store.paste(selRef.current.r,selRef.current.c);onRefresh();return;}
      }
      if (editState) return;
      const k = e.key;
      if (k==='ArrowUp')    {e.preventDefault();moveBy(-1, 0,e.shiftKey);return;}
      if (k==='ArrowDown')  {e.preventDefault();moveBy( 1, 0,e.shiftKey);return;}
      if (k==='ArrowLeft')  {e.preventDefault();moveBy( 0,-1,e.shiftKey);return;}
      if (k==='ArrowRight') {e.preventDefault();moveBy( 0, 1,e.shiftKey);return;}
      if (k==='Tab')        {e.preventDefault();moveTab(e.shiftKey?-1:1);return;}
      if (k==='Enter')      {e.preventDefault();moveBy(e.shiftKey?-1:1,0);return;}
      if (k==='F2')         {e.preventDefault();openEdit(selRef.current.r,selRef.current.c);return;}
      if (k==='Escape')     {rangeRef.current=null;if(rangeOvRef.current)rangeOvRef.current.style.display='none';return;}
      if (k==='Delete'||k==='Backspace') {
        e.preventDefault();
        const re=rangeRef.current, {r,c}=selRef.current;
        if (re) { const r0=Math.min(r,re.r),r1=Math.max(r,re.r),c0=Math.min(c,re.c),c1=Math.max(c,re.c); for(let rr=r0;rr<=r1;rr++) for(let cc=c0;cc<=c1;cc++) store.clearCell(rr,cc); }
        else store.clearCell(r,c);
        onRefresh(); return;
      }
      if (k.length===1&&!ctrl&&!e.altKey){e.preventDefault();openEdit(selRef.current.r,selRef.current.c,k);return;}
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editState, store]);

  // ── Context menu ─────────────────────────────────────────────────────────

  const [ctx, setCtx] = useState(null);
  function showCtx(x, y, r, c) { setCtx({x:Math.min(x,window.innerWidth-200),y:Math.min(y,window.innerHeight-340),r,c}); }
  function runCtx(action) {
    if (!ctx) return; const {r,c}=ctx; setCtx(null);
    switch(action) {
      case 'cut':  store.cut(r,c); break; case 'copy': store.copy(r,c); break;
      case 'paste':store.paste(r,c); break; case 'clear':store.clearCell(r,c); break;
      case 'insert-row-above':store.insertRow(r);break; case 'insert-row-below':store.insertRow(r+1);break;
      case 'delete-row':store.deleteRow(r);break; case 'insert-col-left':store.insertCol(c);break;
      case 'insert-col-right':store.insertCol(c+1);break; case 'delete-col':store.deleteCol(c);break;
      default:break;
    }
    onRefresh();
  }

  // ── Table render (only when cell data or font size changes) ──────────────

  const cells = store.cells();
  const cache = store.cache();
  const cw    = store.colWidths();

  const tableNode = useMemo(() => {
    const headerRow = (
      <tr>
        <th className={`${styles.colHeader} ${styles.cornerCell}`}
            style={{width:46,minWidth:46,position:'sticky',left:0,zIndex:5}} />
        {Array.from({length:COLS}, (_,c) => (
          <th key={c} data-col={c} className={styles.colHeader}
              style={{width:cw[c],minWidth:cw[c],position:c===0?'sticky':undefined,left:c===0?46:undefined,zIndex:c===0?5:undefined}}
              onClick={e=>{ if(!e.target.classList.contains(styles.resizeHandle)) selectCol(c); }}
              onContextMenu={e=>{e.preventDefault();showCtx(e.clientX,e.clientY,selRef.current.r,c);}}>
            {colLetter(c)}
            <div className={styles.resizeHandle}
                 onMouseDown={e=>onResizeDown(e,c)}
                 onDoubleClick={e=>onResizeDbl(e,c)} />
          </th>
        ))}
      </tr>
    );

    const bodyRows = Array.from({length:ROWS}, (_,r) => (
      <tr key={r}>
        <td data-rownum={r} className={styles.rowNum}
            style={{position:'sticky',left:0,zIndex:3}}
            onClick={()=>selectRow(r)}
            onContextMenu={e=>{e.preventDefault();showCtx(e.clientX,e.clientY,r,selRef.current.c);}}>
          {r+1}
        </td>
        {Array.from({length:COLS}, (__,c) => {
          const cd   = cells[addr(r,c)];
          const raw  = cd?.raw ?? '';
          const disp = getCellDisplay(r,c,cells,store.activeSheet,cache);
          const isSection  = raw!==''&&!raw.startsWith('=')&&raw===raw.toUpperCase()&&raw.includes(' ');
          const isLabel    = c===0 && !isSection;
          const isYearHdr  = r===0 && raw!=='' && !isSection; // Year 1, Year 2, Comps headers
          const isNum      = !isLabel && !isSection && isNumericCell(r,c,cells,store.activeSheet,cache);

          const cls = [styles.cell];
          if (c===0)       cls.push(styles.frozenCol);
          if (isSection)   cls.push(styles.sectionHeader);
          else if(isLabel) cls.push(styles.labelCell);
          if (isYearHdr)   cls.push(styles.yearHeader);

          return (
            <td key={c} data-row={r} data-col={c} className={cls.join(' ')}
                style={{width:cw[c],minWidth:cw[c],maxWidth:cw[c],
                        position:c===0?'sticky':undefined,left:c===0?46:undefined,zIndex:c===0?2:undefined}}>
              {raw!=='' && (
                <span className={`${styles.cellDisplay}${isNum?' '+styles.numCell:''}`}>
                  {disp||raw}
                </span>
              )}
            </td>
          );
        })}
      </tr>
    ));

    return (
      <table ref={tableRef} className={styles.table} style={{fontSize:fontSize+'px'}}
             onMouseDown={onTableMouseDown} onDoubleClick={onTableDblClick}
             onContextMenu={onTableCtx} onMouseOver={onCellMouseOver} onMouseLeave={onTableLeave}>
        <thead className={styles.thead}>{headerRow}</thead>
        <tbody>{bodyRows}</tbody>
      </table>
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, cw.join(','), fontSize]);

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className={styles.root}>
      <div className={styles.gridWrap} ref={wrapRef}>
        <div className="ib-grid-inner" style={{transformOrigin:'top left',display:'inline-block',minWidth:'100%'}}>
          {tableNode}
        </div>
      </div>

      <div ref={selBoxRef}  className={styles.selBox}      style={{display:'none'}} />
      <div ref={rangeOvRef} className={styles.rangeOverlay} style={{display:'none'}} />
      <div ref={fillHRef}   className={styles.fillHandle}   style={{display:'none'}} onMouseDown={onFillDown} />
      <div ref={fillOvRef}  className={styles.fillOverlay}  style={{display:'none'}} />

      {/* Edit input overlay */}
      {editState && editStyle && (
        <input ref={inputRef} className={styles.editInput} style={editStyle}
               value={editState.val}
               onChange={e => setEditState(es => es ? {...es,val:e.target.value} : null)}
               onKeyDown={e => {
                 if(e.key==='Enter') {e.preventDefault();doCommit();moveBy(e.shiftKey?-1:1,0);}
                 if(e.key==='Tab')   {e.preventDefault();doCommit();moveTab(e.shiftKey?-1:1);}
                 if(e.key==='Escape'){e.preventDefault();doCancel();}
               }} />
      )}

      {/* Context menu */}
      {ctx && <>
        <div className={styles.ctxBack} onClick={()=>setCtx(null)} />
        <div className={styles.ctxMenu} style={{left:ctx.x,top:ctx.y}}>
          {[['cut','Cut','Ctrl+X'],['copy','Copy','Ctrl+C'],['paste','Paste','Ctrl+V'],null,
            ['insert-row-above','Insert Row Above'],['insert-row-below','Insert Row Below'],['delete-row','Delete Row'],null,
            ['insert-col-left','Insert Col Left'],['insert-col-right','Insert Col Right'],['delete-col','Delete Col'],null,
            ['clear','Clear Contents','Del'],
          ].map((item,i) => item===null
            ? <div key={i} className={styles.ctxSep}/>
            : <div key={item[0]} className={styles.ctxItem} onClick={()=>runCtx(item[0])}>
                <span>{item[1]}</span>{item[2]&&<span className={styles.ctxShort}>{item[2]}</span>}
              </div>
          )}
        </div>
      </>}

      {tip && (
        <div className={styles.tooltip} style={{left:tip.x,top:tip.y}}>
          <div className={styles.tipTitle}>{tip.title}</div>
          <div className={styles.tipBody}>{tip.body}</div>
          {tip.formula && <div className={styles.tipFormula}>{tip.formula}</div>}
        </div>
      )}

      <span id="ib-ruler" style={{position:'fixed',visibility:'hidden',whiteSpace:'nowrap',top:'-999px',padding:'0 14px'}} />
    </div>
  );
}));

export default Spreadsheet;
