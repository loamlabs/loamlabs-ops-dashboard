import { BERD_KEY } from '../lib/berd-decision';
import { BerdCell } from './BerdDecisionDialog';
import React, { useState, useEffect, useRef } from 'react';
import { 
  ChevronRight, ChevronDown, CheckCircle, AlertTriangle, 
  Trash2, Edit, Save, Plus, ArrowLeft, ArrowRight, Copy,
  Database, ShieldAlert, Loader2, X, Layers
} from 'lucide-react';

const EditableCell = React.memo(({ 
  rowId, 
  colKey, 
  value, 
  isDropdown, 
  options, 
  isFocused, 
  isSelected,
  isEditing, 
  onFocus, 
  onBlur, 
  onChange, 
  onKeyDown, 
  onPaste,
  onDoubleClick,
  hasMismatch = false
}) => {
  const inputRef = useRef(null);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      if (inputRef.current.select && !isDropdown) inputRef.current.select();
    }
  }, [isEditing, isDropdown]);

  const getDisplayValue = () => {
    if (value === null || value === undefined) return '';
    return String(value);
  };

  if (isEditing) {
    if (isDropdown) {
      return (
        <select 
          ref={inputRef}
          value={getDisplayValue()}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          className="w-full h-full bg-blue-50 border-none outline-none text-[11px] font-bold text-blue-700 p-0 m-0 cursor-pointer"
        >
          <option value="">-- Select --</option>
          {options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
        </select>
      );
    }
    return (
      <input 
        ref={inputRef}
        type="text"
        value={getDisplayValue()}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        className="w-full h-full bg-blue-50 border-none outline-none text-[11px] font-bold text-blue-700 px-4 m-0"
      />
    );
  }

  const cellClasses = `
    w-full h-full min-h-[2.5rem] flex items-center px-4 cursor-cell transition-all 
    ${isFocused ? 'ring-2 ring-inset ring-blue-500 z-20 bg-white' : ''} 
    ${isSelected && !isFocused ? 'bg-blue-100/50 z-10' : ''}
    ${!isSelected && !isFocused ? (hasMismatch ? 'bg-orange-50/80 hover:bg-orange-100/80' : 'group-hover:bg-zinc-50') : ''}
    ${hasMismatch ? 'border-b-2 border-orange-400' : ''}
  `.trim();

  return (
    <div 
      onClick={onFocus}
      onDoubleClick={onDoubleClick}
      onPaste={onPaste}
      className={cellClasses}
    >
      <span className={`truncate text-[11px] flex items-center gap-2 ${isSelected || isFocused ? 'font-medium text-blue-900' : (hasMismatch ? 'text-orange-700 font-bold' : '')}`}>
        {hasMismatch && <ShieldAlert size={10} className="text-orange-500 animate-pulse" />}
        {getDisplayValue() || (isFocused ? '' : '(empty)')}
      </span>
    </div>
  );
});

const FIRST_ROWS = 100;   // rows built in the first step
const MORE_ROWS = 100;    // rows added per following step

// The tab used to build every row (1,600 hub rows = about 260,000 page elements) before it showed anything. Now the first rows are built at once and the rest follow in small
// steps right behind, so the grid appears at once and is complete a moment later. Only the BUILDING is staged: the list, selection, filters, Select all, edits, paste and saves
// all work on the whole list as before. The steps live in this small component, so the grid itself does not re-render on each step; rows already built are kept as they are
// (the same elements, so React skips them) until the grid re-renders for a real reason (a new list, a selection, an edit...), and then every row is rebuilt as before.
function StagedRows({ tab, rows, renderRow }) {
  const [state, setState] = useState({ tab, n: FIRST_ROWS });
  const limit = state.tab === tab ? state.n : FIRST_ROWS;   // a different sub-tab starts small again
  const cache = useRef({ renderRow: null, rows: null, chunks: [] });
  if (cache.current.renderRow !== renderRow || cache.current.rows !== rows) cache.current = { renderRow, rows, chunks: [] };
  useEffect(() => {
    if (limit >= rows.length) return undefined;
    const timer = setTimeout(() => setState({ tab, n: limit + MORE_ROWS }), 30);
    return () => clearTimeout(timer);
  }, [limit, rows.length, tab]);
  const shown = Math.min(limit, rows.length);
  const out = [];
  let k = 0;
  for (let start = 0; start < shown; k += 1) {
    const end = Math.min(k === 0 ? FIRST_ROWS : start + MORE_ROWS, shown);
    const cached = cache.current.chunks[k];
    if (cached && cached.end === end) out.push(...cached.elements);
    else {
      const elements = [];
      for (let i = start; i < end; i += 1) elements.push(renderRow(rows[i], i));
      cache.current.chunks[k] = { end, elements };
      out.push(...elements);
    }
    start = end;
  }
  return <>{out}</>;
}

const ComponentLibraryGrid = React.memo(({
  componentTab,
  finalFilteredList,
  selectedComponents,
  setSelectedComponents,
  gridUnsavedChanges,
  handleGridEdit,
  handleGridPaste,
  componentColumnWidths,
  startResizing,
  handleDragStart,
  handleDragOver,
  handleDrop,
  formatColumnTitle,
  getComponentUniqueId,
  getComponentValidation,
  toggleComponentSelection,
  DROPDOWN_OPTIONS,
  handleEditComponent,
  saveComponentChanges,
  componentData,
  focusedCell,
  setFocusedCell,
  selectedCells,
  setSelectedCells,
  editingCell,
  setEditingCell,
  onCopy,
  onPaste,
  componentSaving,
  handleRemoveAddedRow,
  handleDeleteComponent,
  handleDuplicateComponent,
  componentColumnOrder,
  syncMismatches = {},
  onBerdEdit = () => {}
}) => {
   const [startWidth, setStartWidth] = useState(0);
   const [pivotCell, setPivotCell] = useState(null);
   const scrollRef = useRef(null);


   // a shift-click anchor that points at a row that is gone (after a save or a new filter) must not linger
   useEffect(() => {
     if (pivotCell && !finalFilteredList.some(r => r && (r._rid || getComponentUniqueId(r)) === pivotCell.rowId)) setPivotCell(null);
   }, [finalFilteredList, pivotCell, getComponentUniqueId]);
   const tableRef = useRef(null);
 
   // --- AUTO-SCROLL LOGIC ---
   useEffect(() => {
     if (!focusedCell || !scrollRef.current) return;
     
     const cellElement = scrollRef.current.querySelector(`[data-cell-id="${focusedCell.rowId}|${focusedCell.colKey}"]`);
     if (!cellElement) return;

     const containerRect = scrollRef.current.getBoundingClientRect();
     const cellRect = cellElement.getBoundingClientRect();
     
     // Sticky columns total width: Checkbox(48) + Actions(100) + Vendor(150) + Name(resizable)
     const stickyLimit = containerRect.left + 48 + 100 + 150 + (componentColumnWidths[componentTab + '_name'] || 300);
     
     const BUFF = 40;
     const isTooFarLeft = cellRect.left < stickyLimit;
     const isTooFarRight = cellRect.right > containerRect.right - BUFF;

     if (isTooFarLeft) {
       scrollRef.current.scrollLeft -= (stickyLimit - cellRect.left + BUFF);
     } else if (isTooFarRight) {
       scrollRef.current.scrollLeft += (cellRect.right - containerRect.right + BUFF + 20);
     }
   }, [focusedCell, componentTab, componentColumnWidths]);

   const getBiologicalCols = () => {
     const rawData = componentData[componentTab] || [];
     
     // NUCLEAR BAN LIST - Everything is normalized to lowercase alphanumeric for comparison
      const BAN_LIST = [
         'Name', 'name', 'title', 'Title', 'Vendor', 'vendor', 'Brand', 'brand', 'Tags', 'tags', 
         'id', 'ID', 
         '_rid', '_isNew', '_rawIdx', '_editIdx', '_internal_database_id', 
         'RIM SIZE', 'RIM ERD', 'WEIGHT G (V)', 'Weight (V)', 'rim_size', 'rim_erd', 'weight_g', 
         'Weight G (p)', 'Weight G (v)', 'Weight G (P)', 'Weight G (V)',
         'Wheel Spec Position', 'wheel_spec_position', 'Wheel Spec Rim Size', 'wheel_spec_rim_size'
      ].map(k => k.toLowerCase().replace(/[^a-z0-9]/g, ''));

     const allKeys = new Set();
     const blockedKeys = [];

     rawData.forEach(row => {
       Object.keys(row).forEach(k => {
         const normK = k.toLowerCase().replace(/[^a-z0-9]/g, '');
         if (!BAN_LIST.includes(normK)) {
           allKeys.add(k);
         } else {
           if (!blockedKeys.includes(k)) blockedKeys.push(k);
         }
       });
     });
     
     let specCols = Array.from(allKeys);

     // Secondary Nuclear Filter: Final pass on the array
     specCols = specCols.filter(k => {
        const normK = k.toLowerCase().replace(/[^a-z0-9]/g, '');
        return !BAN_LIST.includes(normK);
     });


     
     // the Berd decision column is always there on the Hubs tab, even before any row holds a value (it is edited only through its dialog)
     if (componentTab === 'hubs' && !specCols.includes(BERD_KEY)) {
       const at = specCols.findIndex(k => /hub_type/i.test(k));
       specCols.splice(at >= 0 ? at + 1 : specCols.length, 0, BERD_KEY);
     }

     const order = componentColumnOrder?.[componentTab];
     if (order && Array.isArray(order)) {
       specCols.sort((a, b) => {
         const aIdx = order.indexOf(a);
         const bIdx = order.indexOf(b);
         if (aIdx === -1 && bIdx === -1) return 0;
         if (aIdx === -1) return 1;
         if (bIdx === -1) return -1;
         return aIdx - bIdx;
       });
     }
     
     return ['Vendor', 'Name', ...specCols];
   };

  const getRectangularRange = (startCell, endCell) => {
    if (!startCell || !endCell) return [];
    const allCols = getBiologicalCols();
    const startRowIdx = finalFilteredList.findIndex(r => (r._rid || getComponentUniqueId(r)) === startCell.rowId);
    const endRowIdx = finalFilteredList.findIndex(r => (r._rid || getComponentUniqueId(r)) === endCell.rowId);
    const startColIdx = allCols.indexOf(startCell.colKey);
    const endColIdx = allCols.indexOf(endCell.colKey);

    if (startRowIdx === -1 || endRowIdx === -1 || startColIdx === -1 || endColIdx === -1) return [];

    const minRow = Math.min(startRowIdx, endRowIdx);
    const maxRow = Math.max(startRowIdx, endRowIdx);
    const minCol = Math.min(startColIdx, endColIdx);
    const maxCol = Math.max(startColIdx, endColIdx);

    const range = [];
    for (let r = minRow; r <= maxRow; r++) {
      const rowId = finalFilteredList[r]._rid || getComponentUniqueId(finalFilteredList[r]);
      for (let c = minCol; c <= maxCol; c++) {
        range.push(`${rowId}|${allCols[c]}`);
      }
    }
    return range;
  };

  const handleCellClick = (rowId, colKey, e) => {
    const cellId = `${rowId}|${colKey}`;
    const isMeta = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;

    if (isShift && focusedCell) {
      const range = getRectangularRange(pivotCell || focusedCell, { rowId, colKey });
      setSelectedCells(range);
      if (!pivotCell) setPivotCell(focusedCell);
    } else if (isMeta) {
      setSelectedCells(prev => prev.includes(cellId) ? prev.filter(c => c !== cellId) : [...prev, cellId]);
      setFocusedCell({ rowId, colKey });
      setPivotCell({ rowId, colKey });
    } else {
      setSelectedCells([cellId]);
      setFocusedCell({ rowId, colKey });
      setPivotCell({ rowId, colKey });
      
      // Feature Upgrade: If it's a dropdown column, start editing immediately on click
      const options = DROPDOWN_OPTIONS[colKey] || DROPDOWN_OPTIONS[formatColumnTitle(colKey)];
      if (options) {
        setEditingCell({ rowId, colKey });
      }
    }
  };

   const navigateGrid = (direction, shiftKey = false) => {
     if (!focusedCell) return;
     
     const { rowId, colKey } = focusedCell;
     const rowIndex = finalFilteredList.findIndex(r => (r._rid || getComponentUniqueId(r)) === rowId);
     const allCols = getBiologicalCols();
     const colIndex = allCols.indexOf(colKey);
     
     if (rowIndex === -1 || colIndex === -1) return;
 
     let newRowIdx = rowIndex;
     let newColIdx = colIndex;
 
     switch (direction) {
       case 'ArrowUp': newRowIdx = Math.max(0, rowIndex - 1); break;
       case 'ArrowDown': newRowIdx = Math.min(finalFilteredList.length - 1, rowIndex + 1); break;
       case 'ArrowLeft': newColIdx = Math.max(0, colIndex - 1); break;
       case 'ArrowRight': newColIdx = Math.min(allCols.length - 1, colIndex + 1); break;
       case 'Tab': 
         newColIdx = colIndex + 1;
         if (newColIdx >= allCols.length) {
           newColIdx = 0;
           newRowIdx = Math.min(finalFilteredList.length - 1, rowIndex + 1);
         }
         break;
       case 'Enter':
         newRowIdx = Math.min(finalFilteredList.length - 1, rowIndex + 1);
         break;
     }
 
     const nextRow = finalFilteredList[newRowIdx];
     if (nextRow) {
       const nextRowId = nextRow._rid || getComponentUniqueId(nextRow);
       const nextColKey = allCols[newColIdx];
       const nextCellId = `${nextRowId}|${nextColKey}`;
       
       setFocusedCell({ rowId: nextRowId, colKey: nextColKey });
       
       if (shiftKey && (pivotCell || focusedCell)) {
          const range = getRectangularRange(pivotCell || focusedCell, { rowId: nextRowId, colKey: nextColKey });
          setSelectedCells(range);
          if (!pivotCell) setPivotCell(focusedCell);
       } else {
          setPivotCell({ rowId: nextRowId, colKey: nextColKey });
          setSelectedCells([nextCellId]);
       }
     }
   };

  const getCellValue = (rowId, colKey) => {
    const row = finalFilteredList.find(r => (r._rid || getComponentUniqueId(r)) === rowId);
    if (!row) return '';
    const unsaved = (gridUnsavedChanges[componentTab] || {})[rowId] || {};
    let val = unsaved[colKey];
    
    // If no unsaved edit, check row with smart fallbacks for aliased keys
    if (val === undefined) {
      if (colKey === 'Name') {
        val = row.Name || row.name || row.title || row.Title || '';
      } else if (colKey === 'Vendor') {
        val = row.Vendor || row.vendor || row.Brand || row.brand || '';
      } else {
        val = row[colKey];
      }
    }
    
    return val === null || val === undefined ? '' : String(val);
  };

  const handleKeyDown = (e) => {
    const isMeta = e.ctrlKey || e.metaKey;
    
    if (isMeta && e.key === 'c') {
       if (selectedCells.length > 0) {
          const allCols = getBiologicalCols();
          const parsed = selectedCells.map(c => {
            const [rowId, colKey] = c.split('|');
            const rowIdx = finalFilteredList.findIndex(r => (r._rid || getComponentUniqueId(r)) === rowId);
            const colIdx = allCols.indexOf(colKey);
            return { rowId, colKey, rowIdx, colIdx };
          }).filter(c => c.rowIdx !== -1 && c.colIdx !== -1);

          if (parsed.length === 0) return;

          const minRow = Math.min(...parsed.map(p => p.rowIdx));
          const maxRow = Math.max(...parsed.map(p => p.rowIdx));
          const minCol = Math.min(...parsed.map(p => p.colIdx));
          const maxCol = Math.max(...parsed.map(p => p.colIdx));

          let tsvRows = [];
          for (let r = minRow; r <= maxRow; r++) {
            let rowVals = [];
            const rid = finalFilteredList[r]._rid || getComponentUniqueId(finalFilteredList[r]);
            for (let c = minCol; c <= maxCol; c++) {
               rowVals.push(getCellValue(rid, allCols[c]));
            }
            tsvRows.push(rowVals.join('\t'));
          }
          onCopy(tsvRows.join('\n'));
       }
       return;
    }


    if (editingCell) {
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        setEditingCell(null);
        setTimeout(() => navigateGrid(e.key, e.shiftKey), 50);
      }
      return;
    }

    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      navigateGrid(e.key, e.shiftKey);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      navigateGrid('Tab', e.shiftKey);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (focusedCell) setEditingCell(focusedCell);
    } else if (e.key === ' ' || e.key === 'F2') {
      e.preventDefault();
      if (focusedCell) setEditingCell(focusedCell);
    } else if (e.key === 'Escape') {
      setFocusedCell(null);
      setEditingCell(null);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (focusedCell) setEditingCell(focusedCell);
    }
  };

  const biologicalCols = getBiologicalCols();

  return (
    <div 
      className="bg-white rounded-[2rem] border border-zinc-200 shadow-sm overflow-hidden outline-none relative"
      onKeyDown={handleKeyDown}
      tabIndex={0}
    >
      <div 
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onPaste={(e) => {
          if (focusedCell) {
            handleGridPaste(e, focusedCell.rowId, focusedCell.colKey);
          }
        }}
        className="overflow-x-auto overflow-y-auto max-h-[650px] relative scrollbar-thin rounded-2xl border border-zinc-100 shadow-inner"
      >
        <table 
          className="min-w-full text-left text-sm whitespace-nowrap select-none border-separate border-spacing-0" 
          ref={tableRef}
        >
          <thead className="bg-zinc-50 sticky top-0 z-[100] shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <tr>
              <th 
                style={{ position: 'sticky', top: 0, left: 0, zIndex: 110 }}
                className="p-4 px-6 w-12 bg-zinc-50 border-r border-b border-zinc-100 shadow-sm"
              >
                <input 
                  type="checkbox" 
                  checked={selectedComponents.length === finalFilteredList.length && finalFilteredList.length > 0} 
                  onChange={(e) => {
                    if (e.target.checked) setSelectedComponents(finalFilteredList.map((v) => v._rid || getComponentUniqueId(v)));
                    else setSelectedComponents([]);
                  }} 
                  className="w-4 h-4 rounded border-zinc-300 accent-blue-600 cursor-pointer" 
                />
              </th>

              <th 
                style={{ width: 100, minWidth: 100, position: 'sticky', top: 0, left: '48px', zIndex: 110 }}
                className="p-4 px-6 font-black text-[10px] uppercase text-zinc-400 tracking-widest bg-zinc-50 border-r border-b border-zinc-100 shadow-sm"
              >
                Actions
              </th>
              
              <th 
                style={{ width: 150, minWidth: 150, position: 'sticky', top: 0, left: '148px', zIndex: 110 }}
                className="p-4 px-6 font-black text-[10px] uppercase text-zinc-400 tracking-widest bg-zinc-50 border-r border-b border-zinc-100 group/h relative shadow-sm"
              >
                Vendor
              </th>
 
              <th 
                style={{ width: componentColumnWidths[componentTab + '_name'] || 300, minWidth: componentColumnWidths[componentTab + '_name'] || 300, position: 'sticky', top: 0, left: '298px', zIndex: 110 }}
                className="p-4 px-6 font-black text-[10px] uppercase text-zinc-400 tracking-widest bg-zinc-50 border-r border-b border-zinc-100 group/h relative shadow-sm"
              >
                Name
                <div onMouseDown={(e) => startResizing(e, componentTab + '_name')} className="absolute right-0 top-0 h-full w-1 cursor-col-resize hover:bg-black/20 transition-colors z-30" />
              </th>

              {biologicalCols.slice(2).map(col => (
                <th 
                  key={col} 
                  draggable="true"
                  onDragStart={() => handleDragStart(col)}
                  onDragOver={(e) => handleDragOver(e)}
                  onDrop={() => handleDrop(col)}
                  style={{ 
                    position: 'sticky',
                    top: 0,
                    width: componentColumnWidths[componentTab + '_' + col] || 150, 
                    minWidth: componentColumnWidths[componentTab + '_' + col] || 150,
                    zIndex: 100
                  }}
                  className="p-4 font-black text-[10px] uppercase text-zinc-400 tracking-widest hover:bg-zinc-100 transition-colors relative group/h border-r border-b border-zinc-50 bg-zinc-50 cursor-grab active:cursor-grabbing"
                >
                  <div className="flex items-center gap-2">
                    <Layers size={10} className="text-zinc-300 opacity-0 group-hover/h:opacity-100 transition-opacity" />
                    {formatColumnTitle(col)}
                  </div>
                  <div onMouseDown={(e) => startResizing(e, componentTab + '_' + col)} className="absolute right-0 top-0 h-full w-1 cursor-col-resize hover:bg-black/20 transition-colors z-30 opacity-0 group-hover/h:opacity-100" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            <StagedRows tab={componentTab} rows={finalFilteredList} renderRow={(row, i) => {
              if (!row) return null;
              const rowId = row._rid || getComponentUniqueId(row);
              const isSelected = selectedComponents.includes(rowId);
              const validation = getComponentValidation(row, componentTab);
              const { isValid } = validation;
              const reactKey = "row_" + componentTab + "_" + rowId;
              const unsaved = (gridUnsavedChanges[componentTab] || {})[rowId] || {};
              
              return (
                <tr key={reactKey} className={(isValid ? 'odd:bg-white even:bg-zinc-100/30' : 'bg-red-50 hover:bg-red-100/50') + ' transition-colors group border-b border-zinc-100 last:border-0 ' + (isSelected ? 'ring-2 ring-inset ring-blue-400 bg-blue-50' : '')}>
                  <td className="p-4 px-6 w-12 border-r border-zinc-100 sticky left-0 z-80 bg-zinc-50">
                    <input type="checkbox" checked={isSelected} onChange={(e) => toggleComponentSelection(rowId, e.nativeEvent, finalFilteredList)} className="w-4 h-4 rounded border-zinc-300 accent-blue-600 cursor-pointer" />
                  </td>

                  <td className="p-4 px-6 sticky left-[48px] z-80 bg-zinc-50 border-r border-zinc-100 text-right" onClick={e => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-2">
                       <button onClick={() => { handleEditComponent(row, i); }} title="Advanced Edit" className="p-2 bg-zinc-100 hover:bg-black hover:text-white text-zinc-400 rounded-lg transition-all"><Edit size={12} /></button>
                       <button onClick={() => handleDuplicateComponent(row)} title="Duplicate Component" className="p-2 bg-zinc-100 hover:bg-emerald-500 hover:text-white text-zinc-400 rounded-lg transition-all"><Copy size={12} /></button>
                       <button onClick={() => handleDeleteComponent(row)} title="Trash Component" className="p-2 bg-zinc-100 hover:bg-red-500 hover:text-white text-zinc-400 rounded-lg transition-all"><Trash2 size={12} /></button>
                    </div>
                  </td>

                  <td 
                    style={{ position: 'sticky', left: '148px', zIndex: 80 }}
                    className={"p-0 border-r border-zinc-100 " + (isValid ? (i % 2 === 0 ? 'bg-white' : 'bg-zinc-50') : 'bg-red-50') + " group-hover:bg-zinc-100 transition-colors shadow-[2px_0_5px_rgba(0,0,0,0.02)]"}
                    onClick={(e) => handleCellClick(rowId, 'Vendor', e)}
                    data-cell-id={`${rowId}|Vendor`}
                  >
                    <EditableCell 
                      rowId={rowId}
                      colKey="Vendor"
                      value={unsaved['Vendor'] !== undefined ? unsaved['Vendor'] : (row.Vendor || row.vendor || row.Brand || row.brand || row.brand_name || '')}
                      isFocused={focusedCell?.rowId === rowId && focusedCell?.colKey === 'Vendor'}
                      isSelected={selectedCells.includes(`${rowId}|Vendor`)}
                      isEditing={editingCell?.rowId === rowId && editingCell?.colKey === 'Vendor'}
                      onFocus={() => handleCellClick(rowId, 'Vendor', {})}
                      onBlur={() => setEditingCell(null)}
                      onChange={(val) => handleGridEdit(rowId, 'Vendor', val)}
                      onDoubleClick={() => setEditingCell({ rowId, colKey: 'Vendor' })}
                      onPaste={(e) => handleGridPaste(e, rowId, 'Vendor', biologicalCols)}
                    />
                  </td>

                  <td 
                    style={{ width: componentColumnWidths[componentTab + '_name'] || 300, minWidth: componentColumnWidths[componentTab + '_name'] || 300, position: 'sticky', left: '298px', zIndex: 80 }}
                    className={"p-0 border-r border-zinc-100 " + (isValid ? (i % 2 === 0 ? 'bg-white' : 'bg-zinc-50') : 'bg-red-50') + " group-hover:bg-zinc-100 transition-colors shadow-[2px_0_5px_rgba(0,0,0,0.05)] relative"}
                    onClick={(e) => handleCellClick(rowId, 'Name', e)}
                    data-cell-id={`${rowId}|Name`}
                  >
                    <div className="flex items-center justify-between">
                        <div className="flex-grow">
                            <EditableCell 
                              rowId={rowId}
                              colKey="Name"
                              value={unsaved['Name'] !== undefined ? unsaved['Name'] : (row.Name || row.name || row.title || row.Title || '')}
                              isFocused={focusedCell?.rowId === rowId && focusedCell?.colKey === 'Name'}
                              isSelected={selectedCells.includes(`${rowId}|Name`)}
                              isEditing={editingCell?.rowId === rowId && editingCell?.colKey === 'Name'}
                              onFocus={() => handleCellClick(rowId, 'Name', {})}
                              onBlur={() => setEditingCell(null)}
                              onChange={(val) => handleGridEdit(rowId, 'Name', val)}
                              onDoubleClick={() => setEditingCell({ rowId, colKey: 'Name' })}
                              onPaste={(e) => handleGridPaste(e, rowId, 'Name', biologicalCols)}
                            />
                        </div>
                        {String(unsaved['Status'] !== undefined ? unsaved['Status'] : (row.Status || '')).toLowerCase() === 'retired' && (<span className="ml-2 mr-2 px-2 py-0.5 rounded-md bg-zinc-200 text-zinc-600 text-[8px] font-black uppercase tracking-widest whitespace-nowrap">Retired</span>)}
                        {!isValid && (
                          <div 
                            className="flex-shrink-0 ml-2 animate-pulse cursor-help" 
                            title={`DATA REQUIRED: ${validation.missingFields.join(', ')}`}
                          >
                            <div className="bg-red-500 text-white rounded-full p-1.5 shadow-lg border border-red-400">
                                <ShieldAlert size={10} />
                            </div>
                          </div>
                        )}
                        {syncMismatches[rowId] && syncMismatches[rowId].length > 0 && (
                          <div 
                            className="flex-shrink-0 ml-1 cursor-help" 
                            title={`SYNC MISMATCH: ${syncMismatches[rowId].join(', ')}`}
                          >
                            <div className="bg-orange-500 text-white rounded-full p-1.5 shadow-lg border border-orange-400">
                                <ShieldAlert size={10} />
                            </div>
                          </div>
                        )}
                    </div>
                  </td>

                  {biologicalCols.slice(2).map(col => {
                    const val = unsaved[col] !== undefined ? unsaved[col] : row[col];
                    const options = DROPDOWN_OPTIONS[col] || DROPDOWN_OPTIONS[formatColumnTitle(col)];
                    if (col === BERD_KEY) {
                      return (
                        <td key={col} className="p-0 border-r border-zinc-50" data-cell-id={`${rowId}|${col}`}>
                          <BerdCell value={row[BERD_KEY]} linked={!!(row.shopify_variant_id || row['Variant ID'])} onEdit={() => onBerdEdit(row)} />
                        </td>
                      );
                    }
                    
                    return (
                     <td 
                       key={col} 
                       className="p-0 border-r border-zinc-50" 
                       onClick={(e) => handleCellClick(rowId, col, e)}
                       data-cell-id={`${rowId}|${col}`}
                     >
                        <EditableCell 
                          rowId={rowId}
                          colKey={col}
                          value={val}
                          isDropdown={!!options}
                          options={options || []}
                          isFocused={focusedCell?.rowId === rowId && focusedCell?.colKey === col}
                          isSelected={selectedCells.includes(`${rowId}|${col}`)}
                          isEditing={editingCell?.rowId === rowId && editingCell?.colKey === col}
                          onFocus={() => handleCellClick(rowId, col, {})}
                          onBlur={() => setEditingCell(null)}
                          onChange={(newVal) => handleGridEdit(rowId, col, newVal)}
                          onDoubleClick={() => setEditingCell({ rowId, colKey: col })}
                          onPaste={(e) => handleGridPaste(e, rowId, col, biologicalCols)}
                          hasMismatch={syncMismatches[rowId]?.includes(col)}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            }} />
          </tbody>
        </table>
      </div>
    </div>
  );
});

export default ComponentLibraryGrid;

