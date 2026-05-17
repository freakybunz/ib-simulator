// cellStore — manages sheet data, undo stack, clipboard.
// Returns a plain object (not React state) so it can be mutated directly.
// Components call refresh() after mutations to trigger a React re-render.

import { addr, parseAddr, COLS, adjustFormula, evalSheet, getEvalCache } from './formulaEngine';

const DEFAULT_COL_WIDTH = 108;
const LABEL_COL_WIDTH   = 200;

export function createSheet(id) {
  const colWidths = Array.from({length: COLS}, (_, i) => i === 0 ? LABEL_COL_WIDTH : DEFAULT_COL_WIDTH);
  return { id, cells: {}, colWidths };
}

export function createStore(initialSheets = ['model']) {
  const sheets = {};
  for (const id of initialSheets) sheets[id] = createSheet(id);

  return {
    sheets,
    activeSheet: initialSheets[0],
    undoStack: [],   // [[ {a, raw, format, wrap} ]]
    clipboard: null, // { raw, format, srcRow, srcCol, type }

    // ── Accessors ───────────────────────────────────────────────────────

    sheet()    { return this.sheets[this.activeSheet]; },
    cells()    { return this.sheet().cells; },
    cache()    { return getEvalCache(this.activeSheet); },
    colWidths(){ return this.sheet().colWidths; },

    getCell(r, c) {
      return this.cells()[addr(r,c)] || null;
    },
    getRaw(r, c) {
      const cd = this.getCell(r,c);
      return cd ? cd.raw : '';
    },

    // ── Mutations (all push undo) ────────────────────────────────────────

    setCell(r, c, raw, format, noUndo = false) {
      const a = addr(r,c);
      const old = this.cells()[a];
      if (!noUndo) this._pushUndo([{a, raw: old?.raw ?? null, format: old?.format ?? 'general', wrap: old?.wrap ?? false}]);
      if (!raw && !old?.wrap) {
        delete this.cells()[a];
      } else {
        if (!this.cells()[a]) this.cells()[a] = {};
        if (raw !== undefined) this.cells()[a].raw = raw;
        if (format !== undefined) this.cells()[a].format = format;
        if (!this.cells()[a].format) this.cells()[a].format = 'general';
      }
      this._recompute();
    },

    setFormat(r, c, format) {
      const a = addr(r,c);
      const old = this.cells()[a];
      this._pushUndo([{a, raw:old?.raw??null, format:old?.format??'general', wrap:old?.wrap??false}]);
      if (!this.cells()[a]) this.cells()[a] = { raw: '', format: 'general' };
      this.cells()[a].format = format;
      // Clean up if cell is still empty (just track the format preference)
      this._recompute();
    },

    setWrap(r, c, wrap) {
      const a = addr(r,c);
      const old = this.cells()[a];
      this._pushUndo([{a, raw:old?.raw??null, format:old?.format??'general', wrap:old?.wrap??false}]);
      if (!this.cells()[a]) this.cells()[a] = { raw: '', format: 'general' };
      this.cells()[a].wrap = wrap;
      this._recompute();
    },

    clearCell(r, c) {
      const a = addr(r,c);
      const old = this.cells()[a];
      this._pushUndo([{a, raw:old?.raw??null, format:old?.format??'general', wrap:old?.wrap??false}]);
      delete this.cells()[a];
      this._recompute();
    },

    // ── Fill handle ──────────────────────────────────────────────────────

    fillRange(srcRow, srcCol, dstRow, dstCol, byRow) {
      const srcA = addr(srcRow, srcCol);
      const srcCd = this.cells()[srcA];
      const srcRaw = srcCd?.raw ?? '';
      const srcFmt = srcCd?.format ?? 'general';
      const snap = [];

      if (byRow) {
        const step = dstRow > srcRow ? 1 : -1;
        for (let r = srcRow+step; r !== dstRow+step; r += step) {
          const a = addr(r, srcCol);
          const old = this.cells()[a];
          snap.push({a, raw:old?.raw??null, format:old?.format??'general', wrap:old?.wrap??false});
          const newRaw = srcRaw.startsWith('=') ? adjustFormula(srcRaw, r-srcRow, 0) : srcRaw;
          this.cells()[a] = {raw:newRaw, format:srcFmt};
        }
      } else {
        const step = dstCol > srcCol ? 1 : -1;
        for (let c = srcCol+step; c !== dstCol+step; c += step) {
          const a = addr(srcRow, c);
          const old = this.cells()[a];
          snap.push({a, raw:old?.raw??null, format:old?.format??'general', wrap:old?.wrap??false});
          const newRaw = srcRaw.startsWith('=') ? adjustFormula(srcRaw, 0, c-srcCol) : srcRaw;
          this.cells()[a] = {raw:newRaw, format:srcFmt};
        }
      }

      this._pushUndo(snap);
      this._recompute();
    },

    // ── Row / col insert & delete ────────────────────────────────────────

    insertRow(at) { this._shiftRows(at, 1); },
    deleteRow(at) { this._shiftRows(at, -1); },
    insertCol(at) { this._shiftCols(at, 1); },
    deleteCol(at) { this._shiftCols(at, -1); },

    _shiftRows(at, dir) {
      const snap = [];
      const newCells = {};
      for (const [a, cd] of Object.entries(this.cells())) {
        const pa = parseAddr(a); if (!pa) continue;
        snap.push({a, raw:cd.raw, format:cd.format, wrap:cd.wrap});
        if (dir > 0) {
          if (pa.r >= at) newCells[addr(pa.r+1,pa.c)] = cd; else newCells[a] = cd;
        } else {
          if (pa.r < at) newCells[a] = cd;
          else if (pa.r > at) newCells[addr(pa.r-1,pa.c)] = cd;
        }
      }
      this._pushUndo(snap);
      this.sheet().cells = newCells;
      this._recompute();
    },

    _shiftCols(at, dir) {
      const snap = [];
      const newCells = {};
      const cw = this.colWidths();
      for (const [a, cd] of Object.entries(this.cells())) {
        const pa = parseAddr(a); if (!pa) continue;
        snap.push({a, raw:cd.raw, format:cd.format, wrap:cd.wrap});
        if (dir > 0) {
          if (pa.c >= at) newCells[addr(pa.r,pa.c+1)] = cd; else newCells[a] = cd;
        } else {
          if (pa.c < at) newCells[a] = cd;
          else if (pa.c > at) newCells[addr(pa.r,pa.c-1)] = cd;
        }
      }
      if (dir > 0) {
        for (let c = Math.min(COLS-1,cw.length-1); c >= at; c--) cw[c+1]=cw[c];
        cw[at] = DEFAULT_COL_WIDTH;
      } else {
        for (let c = at; c < COLS-1; c++) cw[c]=cw[c+1];
      }
      this._pushUndo(snap);
      this.sheet().cells = newCells;
      this._recompute();
    },

    // ── Undo ─────────────────────────────────────────────────────────────

    _pushUndo(snap) {
      this.undoStack.push(snap);
      if (this.undoStack.length > 100) this.undoStack.shift();
    },

    undo() {
      if (!this.undoStack.length) return;
      const snap = this.undoStack.pop();
      for (const {a, raw, format, wrap} of snap) {
        if (raw === null && !wrap) delete this.cells()[a];
        else this.cells()[a] = {raw: raw||'', format: format||'general', wrap: !!wrap};
      }
      this._recompute();
    },

    // ── Clipboard ────────────────────────────────────────────────────────

    copy(r, c) {
      const cd = this.getCell(r,c);
      this.clipboard = {raw:cd?.raw??'', format:cd?.format??'general', srcRow:r, srcCol:c, type:'copy'};
    },

    cut(r, c) {
      this.copy(r,c);
      this.clipboard.type = 'cut';
    },

    paste(r, c) {
      if (!this.clipboard) return;
      const {raw, format, srcRow, srcCol, type} = this.clipboard;
      const dr = r-srcRow, dc = c-srcCol;
      let newRaw = raw;
      if (raw && raw.startsWith('=')) newRaw = adjustFormula(raw, dr, dc);
      this.setCell(r, c, newRaw, format);
      if (type === 'cut') {
        this.clearCell(srcRow, srcCol);
        this.clipboard = null;
      }
    },

    // ── Sheet switching ───────────────────────────────────────────────────

    switchSheet(id) {
      this.activeSheet = id;
      this._recompute();
    },

    addSheet(id) {
      if (!this.sheets[id]) this.sheets[id] = createSheet(id);
    },

    // ── Layout load ──────────────────────────────────────────────────────

    loadLayout(sheetId, layout) {
      if (!this.sheets[sheetId]) this.sheets[sheetId] = createSheet(sheetId);
      const sh = this.sheets[sheetId];
      for (let r = 0; r < layout.length; r++) {
        for (let c = 0; c < layout[r].length; c++) {
          const v = layout[r][c];
          if (v != null && v !== '') sh.cells[addr(r,c)] = {raw:v, format:'general'};
        }
      }
    },

    // ── Internal ─────────────────────────────────────────────────────────

    _recompute() {
      evalSheet(this.cells(), this.activeSheet);
    },
  };
}
