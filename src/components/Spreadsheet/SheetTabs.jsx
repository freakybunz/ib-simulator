import React, { useRef, useState } from 'react';
import styles from './SheetTabs.module.css';

export default function SheetTabs({ sheets, activeSheet, onSwitch, onAdd, onRename, onDelete }) {
  const [renamingId, setRenamingId] = useState(null);
  const [renameVal, setRenameVal]   = useState('');
  const [tabCtx, setTabCtx]         = useState(null); // { x, y, id }
  const inputRef = useRef(null);

  function startRename(id, currentLabel) {
    setRenamingId(id);
    setRenameVal(currentLabel);
    setTimeout(() => { inputRef.current?.select(); }, 10);
  }

  function commitRename() {
    if (renamingId && renameVal.trim()) onRename(renamingId, renameVal.trim());
    setRenamingId(null);
  }

  function onTabCtx(e, id) {
    e.preventDefault();
    setTabCtx({ x: e.clientX, y: e.clientY - 80, id });
  }

  return (
    <div className={styles.root}>
      {sheets.map(({ id, label }) => (
        <div
          key={id}
          className={`${styles.tab} ${id === activeSheet ? styles.active : ''}`}
          onClick={() => onSwitch(id)}
          onDoubleClick={() => startRename(id, label)}
          onContextMenu={e => onTabCtx(e, id)}
        >
          {renamingId === id ? (
            <input
              ref={inputRef}
              className={styles.renameInput}
              value={renameVal}
              onChange={e => setRenameVal(e.target.value)}
              onKeyDown={e => { if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();commitRename();} if(e.key==='Escape')setRenamingId(null); }}
              onBlur={commitRename}
              onClick={e => e.stopPropagation()}
            />
          ) : label}
        </div>
      ))}
      <div className={styles.addBtn} onClick={onAdd} title="Add sheet">+</div>

      {/* Tab context menu */}
      {tabCtx && <>
        <div className={styles.ctxBack} onClick={()=>setTabCtx(null)}/>
        <div className={styles.ctxMenu} style={{left:tabCtx.x,top:tabCtx.y}}>
          <div className={styles.ctxItem} onClick={()=>{ const s=sheets.find(s=>s.id===tabCtx.id); if(s)startRename(s.id,s.label); setTabCtx(null); }}>Rename</div>
          {sheets.length > 1 && (
            <div className={`${styles.ctxItem} ${styles.danger}`} onClick={()=>{ onDelete(tabCtx.id); setTabCtx(null); }}>Delete Sheet</div>
          )}
        </div>
      </>}
    </div>
  );
}
