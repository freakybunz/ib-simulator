// Formula engine — parses and evaluates Excel-style formulas.
// Pure JS, no dependencies. Used by cellStore to compute cell values.

export const COLS = 52; // A–Z, AA–AZ
export const ROWS = 200;

// ── Address utilities ─────────────────────────────────────────────────────

export function colLetter(c) {
  if (c < 26) return String.fromCharCode(65 + c);
  return 'A' + String.fromCharCode(65 + (c - 26));
}

export function addr(r, c) {
  return colLetter(c) + (r + 1);
}

export function parseAddr(a) {
  const clean = a.replace(/\$/g, '');
  const m = clean.match(/^([A-Z]{1,2})(\d+)$/);
  if (!m) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: parseInt(m[2]) - 1, c: c - 1 };
}

// ── Eval cache (per-sheet, cleared on any cell change) ────────────────────

const evalCaches = {}; // sheetId -> { addr: value }

export function getEvalCache(sheetId) {
  if (!evalCaches[sheetId]) evalCaches[sheetId] = {};
  return evalCaches[sheetId];
}

export function clearEvalCache(sheetId) {
  evalCaches[sheetId] = {};
}

// ── Main evaluation ───────────────────────────────────────────────────────

export function evalSheet(cells, sheetId) {
  clearEvalCache(sheetId);
  const cache = getEvalCache(sheetId);
  for (const a in cells) {
    const raw = cells[a].raw;
    if (raw && raw.startsWith('=')) evalCell(a, cells, sheetId, cache, []);
  }
}

export function evalCell(a, cells, sheetId, cache, stack) {
  if (cache[a] !== undefined) return cache[a];
  if (stack.includes(a)) { cache[a] = '#CIRC'; return '#CIRC'; }
  const cd = cells[a];
  if (!cd || !cd.raw) { cache[a] = ''; return ''; }
  if (!cd.raw.startsWith('=')) {
    const n = parseFloat(cd.raw);
    cache[a] = isNaN(n) ? cd.raw : n;
    return cache[a];
  }
  const result = evalFormula(cd.raw.slice(1), cells, sheetId, cache, [...stack, a]);
  cache[a] = result;
  return result;
}

function evalFormula(expr, cells, sheetId, cache, stack) {
  expr = expr.trim();
  const up = expr.toUpperCase();
  if (up.startsWith('SUM('))     return fnReduce(expr.slice(4,-1), cells, sheetId, cache, stack, v => v.reduce((a,b)=>a+b,0));
  if (up.startsWith('AVERAGE(')) return fnReduce(expr.slice(8,-1), cells, sheetId, cache, stack, v => v.length ? v.reduce((a,b)=>a+b,0)/v.length : 0);
  if (up.startsWith('MIN('))     return fnReduce(expr.slice(4,-1), cells, sheetId, cache, stack, v => v.length ? Math.min(...v) : 0);
  if (up.startsWith('MAX('))     return fnReduce(expr.slice(4,-1), cells, sheetId, cache, stack, v => v.length ? Math.max(...v) : 0);
  if (up.startsWith('COUNT('))   return fnReduce(expr.slice(6,-1), cells, sheetId, cache, stack, v => v.length);
  if (up.startsWith('ABS('))     { const v = evalFormula(expr.slice(4,-1), cells, sheetId, cache, stack); return typeof v==='number' ? Math.abs(v) : v; }
  if (up.startsWith('ROUND('))   {
    const parts = topSplit(expr.slice(6,-1));
    const v = evalFormula(parts[0], cells, sheetId, cache, stack);
    const d = parts[1] ? evalFormula(parts[1], cells, sheetId, cache, stack) : 0;
    return typeof v==='number' ? +v.toFixed(Math.max(0,d)) : v;
  }
  if (up.startsWith('IF(')) return evalIF(expr.slice(3,-1), cells, sheetId, cache, stack);
  return evalArith(expr, cells, sheetId, cache, stack);
}

function fnReduce(inner, cells, sheetId, cache, stack, reducer) {
  return reducer(resolveRange(inner, cells, sheetId, cache, stack));
}

function resolveRange(inner, cells, sheetId, cache, stack) {
  const vals = [];
  for (const part of inner.split(',').map(s => s.trim())) {
    if (part.includes(':')) {
      const [s, e] = part.split(':').map(x => parseAddr(x.trim()));
      if (!s || !e) continue;
      for (let r = Math.min(s.r,e.r); r <= Math.max(s.r,e.r); r++)
        for (let c = Math.min(s.c,e.c); c <= Math.max(s.c,e.c); c++) {
          const v = evalCell(addr(r,c), cells, sheetId, cache, stack);
          if (typeof v === 'number') vals.push(v);
        }
    } else {
      const pa = parseAddr(part);
      if (pa) { const v = evalCell(addr(pa.r,pa.c), cells, sheetId, cache, stack); if (typeof v==='number') vals.push(v); }
    }
  }
  return vals;
}

function evalIF(inner, cells, sheetId, cache, stack) {
  const parts = topSplit(inner);
  const cond = evalFormula(parts[0], cells, sheetId, cache, stack);
  return cond ? evalFormula(parts[1]||'0', cells, sheetId, cache, stack)
              : evalFormula(parts[2]!==undefined ? parts[2] : '0', cells, sheetId, cache, stack);
}

function topSplit(s) {
  const r = []; let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i]==='(') depth++; else if (s[i]===')') depth--;
    else if (s[i]===',' && depth===0) { r.push(s.slice(start,i).trim()); start=i+1; }
  }
  r.push(s.slice(start).trim());
  return r;
}

function evalArith(expr, cells, sheetId, cache, stack) {
  const sub = expr.replace(/\$?([A-Z]{1,2})\$?(\d+)/g, (_, col, row) => {
    const v = evalCell((col+row).toUpperCase(), cells, sheetId, cache, stack);
    if (typeof v === 'number') return v;
    return (v===''||v==null) ? '0' : `"${v}"`;
  });
  try { return parseTokens(tokenize(sub), {pos:0}); } catch { return '#ERR'; }
}

// ── Safe expression parser ────────────────────────────────────────────────

function tokenize(s) {
  const t=[]; let i=0;
  while (i<s.length) {
    if (/\s/.test(s[i])) { i++; continue; }
    if (/[\d.]/.test(s[i])) { let n=''; while(i<s.length&&/[\d.]/.test(s[i])) n+=s[i++]; t.push({tp:'n',v:parseFloat(n)}); }
    else if (s[i]==='"') { let str=''; i++; while(i<s.length&&s[i]!=='"') str+=s[i++]; i++; t.push({tp:'s',v:str}); }
    else if ('+-*/()^'.includes(s[i])) { t.push({tp:'o',v:s[i++]}); }
    else if (/[<>=!]/.test(s[i])) { let op=s[i++]; if(i<s.length&&/[=<>]/.test(s[i])) op+=s[i++]; t.push({tp:'o',v:op}); }
    else if (/[A-Za-z_]/.test(s[i])) { let w=''; while(i<s.length&&/\w/.test(s[i])) w+=s[i++]; t.push({tp:'w',v:w}); }
    else i++;
  }
  return t;
}

function parseTokens(t,s) { return parseCmp(t,s); }
function parseCmp(t,s) {
  let l=parseAS(t,s); const tk=t[s.pos];
  if (tk&&tk.tp==='o'&&['<','<=','>','>=','=','==','<>','!='].includes(tk.v)) {
    s.pos++; const r=parseAS(t,s);
    return {'<':l<r,'<=':l<=r,'>':l>r,'>=':l>=r,'=':l==r,'==':l==r,'<>':l!=r,'!=':l!=r}[tk.v]?1:0;
  }
  return l;
}
function parseAS(t,s) {
  let l=parseMD(t,s);
  while(true){const tk=t[s.pos]; if(!tk||tk.tp!=='o'||(tk.v!=='+'&&tk.v!=='-'))break; s.pos++; const r=parseMD(t,s); l=tk.v==='+'?l+r:l-r;}
  return l;
}
function parseMD(t,s) {
  let l=parsePow(t,s);
  while(true){const tk=t[s.pos]; if(!tk||tk.tp!=='o'||(tk.v!=='*'&&tk.v!=='/'))break; s.pos++; const r=parsePow(t,s); l=tk.v==='/'?(r===0?'#DIV/0':l/r):l*r;}
  return l;
}
function parsePow(t,s) {
  let l=parseU(t,s); const tk=t[s.pos];
  if(tk&&tk.tp==='o'&&tk.v==='^'){s.pos++;const r=parseU(t,s);return Math.pow(l,r);}
  return l;
}
function parseU(t,s) {
  const tk=t[s.pos];
  if(tk&&tk.tp==='o'&&tk.v==='-'){s.pos++;return -parseAtom(t,s);}
  if(tk&&tk.tp==='o'&&tk.v==='+'){s.pos++;return parseAtom(t,s);}
  return parseAtom(t,s);
}
function parseAtom(t,s) {
  const tk=t[s.pos];
  if(!tk)return 0;
  if(tk.tp==='n'||tk.tp==='s'||tk.tp==='w'){s.pos++;return tk.v;}
  if(tk.tp==='o'&&tk.v==='('){s.pos++;const v=parseTokens(t,s);if(t[s.pos]&&t[s.pos].v===')')s.pos++;return v;}
  return 0;
}

// ── Display value ─────────────────────────────────────────────────────────

export function getCellDisplay(r, c, cells, sheetId, cache) {
  const cd = cells[addr(r,c)];
  if (!cd || !cd.raw) return '';
  if (!cd.raw.startsWith('=')) {
    const n = parseFloat(cd.raw);
    return (!isNaN(n) && cd.raw.trim()!=='') ? formatVal(n, cd.format) : cd.raw;
  }
  const v = cache[addr(r,c)];
  if (v===undefined||v==='') return '';
  return typeof v==='number' ? formatVal(v, cd.format) : String(v);
}

export function formatVal(n, fmt) {
  if (fmt==='percent')  return (n*100).toFixed(1)+'%';
  if (fmt==='currency') return n<0 ? '($'+Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1})+')' : '$'+n.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1});
  if (fmt==='number')   return n.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1});
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}

export function isNumericCell(r, c, cells, sheetId, cache) {
  const cd = cells[addr(r,c)];
  if (!cd||!cd.raw) return false;
  if (cd.raw.startsWith('=')) return typeof cache[addr(r,c)] === 'number';
  const n = parseFloat(cd.raw);
  return !isNaN(n) && cd.raw.trim()!=='';
}

// ── Relative formula adjustment (for fill handle / paste) ─────────────────

export function adjustFormula(formula, dr, dc) {
  return formula.replace(/(\$?)([A-Z]{1,2})(\$?)(\d+)/g, (m, ca, col, ra, row) => {
    let nc = col;
    if (!ca) {
      const ci = col.length===1 ? col.charCodeAt(0)-65 : 26+(col.charCodeAt(1)-65);
      nc = colLetter(Math.max(0, Math.min(COLS-1, ci+dc)));
    }
    const nr = ra ? row : String(Math.max(1, parseInt(row)+dr));
    return ca+nc+ra+nr;
  });
}

// ── Range warnings ────────────────────────────────────────────────────────

const RANGE_CHECKS = {
  'WACC':             {min:0.06,max:0.18,msg:'WACC outside typical 6–18%. Check cost of equity and capital structure.'},
  'Terminal Growth':  {min:0.01,max:0.04,msg:'Terminal growth outside typical 1–4%. Drives terminal value significantly.'},
  'EBITDA Margin':    {min:0.05,max:0.60,msg:'EBITDA margin outside typical range. Verify against reported financials.'},
  'Revenue Growth':   {min:-0.20,max:0.50,msg:'Revenue growth assumption looks extreme.'},
  'EV/EBITDA':        {min:5,max:25,msg:'EV/EBITDA outside typical 5–25x range.'},
  'Leverage Ratio':   {min:0,max:8,msg:'Leverage above 8x Debt/EBITDA is unusual.'},
  'Coverage Ratio':   {min:1.0,max:20,msg:'Coverage below 1x: EBITDA does not cover interest.'},
};

export function checkWarn(labelText, numVal) {
  for (const k in RANGE_CHECKS) {
    if (labelText.includes(k)) {
      const {min,max,msg} = RANGE_CHECKS[k];
      if (numVal<min||numVal>max) return msg;
    }
  }
  return null;
}
