/* Edición de una jornada completa en una sola transacción. */
(() => {
  'use strict';

  const columns = ['Estado', 'Actividades', 'Contexto', 'Hecho', 'Hora de inicio', 'Hora de cierre', 'Duración', 'Comentarios'];
  const fields = ['status', 'title', 'context', 'done', 'start', 'end', 'duration', 'comment'];
  const esc = value => window.JUI.esc(value);
  let currentDialog = null;

  function option(value, selected, label = value) {
    return '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(label) + '</option>';
  }

  function durationValue(segments) {
    let minutes = 0;
    for (const part of segments) {
      if (!part.start || !part.end || part.end <= part.start) continue;
      minutes += window.JModel.minutes({segments:[part]});
    }
    return minutes;
  }

  function hourCount(value) {
    return Math.floor(value / 60) + ':' + String(value % 60).padStart(2,'0');
  }

  function cellText(row,col,segment=null) {
    if (col===3) return row.done ? 'Sí' : 'No';
    if (col===6) return hourCount(durationValue(row.segments));
    if (col===4 || col===5) {
      const key=fields[col];
      return segment===null ? row.segments.map(part=>part[key]).join('\n') : row.segments[segment]?.[key] || '';
    }
    return row[fields[col]] || '';
  }

  function exportValue(row,col,segment=null) {
    const text=cellText(row,col,segment);
    // Excel debe importar el texto escrito por el usuario como texto literal.
    if ([1,2,7].includes(col) && (/^[＝＋－＠=+@-]/.test(text.trimStart()) || /^[\t\n\r]/.test(text))) return "'"+text;
    return text;
  }

  function asTSV(lines) {
    return lines.map(row=>row.map(s=>/["\n\r\t]/.test(s) ? '"'+s.replaceAll('"','""')+'"' : s).join('\t')).join('\r\n');
  }

  function cellControl(row, index, col, seg = 0) {
    const field = fields[col];
    const attrs = 'data-col="' + col + '" aria-label="' + columns[col] + ', fila ' + (index + 1) +
      ((col === 4 || col === 5) ? ', tramo ' + (seg + 1) : '') + '"';
    if (col === 0) {
      return '<select ' + attrs + ' data-status="' + esc(row.status) + '">' +
        window.JModel.statuses.map(v => option(v,row.status)).join('') + '</select>';
    }
    if (col === 3) return '<input type="checkbox" ' + attrs + (row.done ? ' checked' : '') + '>';
    if (col === 4 || col === 5) {
      const value = row.segments[seg]?.[field] || '';
      return '<input type="time" step="60" data-seg="' + seg + '" ' + attrs + ' value="' + esc(value) + '">';
    }
    if (col === 6) return '<output data-duration tabindex="-1" ' + attrs + '>' + hourCount(durationValue(row.segments)) + '</output>';
    const hint = col === 1 ? (row.kind === 'space' ? 'Ej. Almuerzo' : 'Escribe una actividad') : col === 2 ? 'Añade contexto' : '';
    return '<textarea readonly rows="2" spellcheck="true" ' + attrs + (hint ? ' placeholder="' + hint + '"' : '') + '></textarea>';
  }

  function rowMarkup(row, index, selected) {
    const segCount = Math.max(1,row.segments.length);
    const cells = columns.map((label,col) => {
      const markup = (col === 4 || col === 5) ?
        Array.from({length:segCount},(_,seg) => cellControl(row,index,col,seg)).join('') : cellControl(row,index,col);
      const badge = col === 1 && row.kind === 'space' ? '<span class="jsheet-space-label">Espacio sin objetivo</span>' : '';
      return '<td class="jsheet-c-' + fields[col] + '">' + badge + markup + '</td>';
    }).join('');
    return '<tr data-index="' + index + '"' + (index === selected ? ' class="jsheet-current"' : '') +
      '><th scope="row"><button type="button" data-act="row" tabindex="-1" title="Seleccionar fila ' +
      (index + 1) + '" aria-pressed="false" aria-label="Seleccionar fila ' + (index+1) + '">' + (index + 1) + '</button>' +
      '<button class="jsheet-between" type="button" data-act="between" tabindex="-1" title="Insertar debajo" aria-label="Insertar actividad debajo de la fila ' +
      (index+1) + '">+</button></th>' + cells + '</tr>';
  }

  function open(ctx, options={}) {
    if (ctx.space?.id || currentDialog?.open || ctx.canEdit?.() === false) return;
    const model = window.JModel;
    const sheet = window.JSheetModel;
    const draft = sheet.createDraft(ctx.state,ctx.date);
    const vacations = window.JSheetVacations.create(ctx.state,ctx.date,()=>{ feedback(); refreshSummary(); });
    const baseline = JSON.stringify(draft.baseline);
    const savedIds = new Set(draft.baseline.map(row=>row.id));
    const requested = options.taskId ? draft.rows.findIndex(row=>row.id===options.taskId) : -1;
    if (requested < 0) draft.rows.push(options.continuation || sheet.newRow(draft));
    let mode = requested < 0 ? 'plan' : 'full';
    try { if (requested < 0 && localStorage.getItem('workhub:sheet-mode') === 'full') mode = 'full'; } catch { /* El modo también funciona sin almacenamiento. */ }
    if (['plan','full'].includes(options.mode)) mode = options.mode;
    const history = sheet.createHistory(draft.rows);
    let commandOrigin = null;
    const trigger = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'jsheet';
    dialog.setAttribute('data-edit-dialog','');
    dialog.setAttribute('aria-labelledby','jsheet-title');
    currentDialog = dialog;
    let selected = requested < 0 ? draft.rows.length-1 : requested;
    let selectedSegment = 0;
    let lastColumn=1;
    let editing = null;
    let selection = null;
    let keepingSelection = false;
    let removal = null;
    let panel = '';
    let pending = '';
    let busy = false;
    let sourceDate = '', pickedDate = '';
    let reuseIds = new Set(), personalReuseIndex = null;
    let reuseTeamId = '', teamView = null, teamLoading = false;
    let reuseTeams = [], reuseError = '', reuseFilter = '', catalogError = false, reuseRequest = 0;
    const ownerId = ctx.user?.id;
    const personalSession = () => Boolean(ownerId && window.JCollab && window.JStore?.activeOwner?.() === ownerId &&
      !ctx.space?.id && ctx.isCurrentSpace?.() !== false);
    const activeRequest = request => request === reuseRequest && dialog.open && panel === 'reuse' && personalSession();
    const commandKey = /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘' : 'Ctrl';

    const icon = (name,size=16) => ctx.icon(name,size);
    const action = (key,text,name='') => '<button type="button" data-act="' + key + '">' + (name ? icon(name) : '') + text + '</button>';
    const dateLabel = model.formatDate(ctx.date,{weekday:'long',day:'numeric',month:'long',year:'numeric'});
    dialog.innerHTML = `
      <div class="jsheet-layout">
        <header class="jsheet-head"><div><h2 id="jsheet-title">Editar actividades</h2><p>${esc(dateLabel)} <span class="jsheet-vacation-badge" data-day-vacation hidden>Vacaciones</span></p></div>
          <div class="jsheet-head-actions"><div class="jsheet-modes" role="group" aria-label="Vista de la hoja">
          <button type="button" data-act="mode-plan">Planificar</button><button type="button" data-act="mode-full">Registro completo</button></div>
          <button class="icon-btn" type="button" data-act="cancel" aria-label="Cerrar edición">${icon('x',19)}</button></div></header>
        <div class="jsheet-tools" role="group" aria-label="Herramientas de la hoja">
          <div class="jsheet-tool-group"><button class="jsheet-add" type="button" data-act="append">${icon('plus')}Añadir fila</button>
            <button type="button" data-act="add-space" title="Registrar el tiempo de almuerzo, pausas u otros espacios sin objetivo">${icon('clock')}Añadir espacio</button>
            <details class="jsheet-menu"><summary>Opciones de fila ${icon('chevron-down',13)}</summary>
              <div>${action('insert-before','Insertar encima')}${action('insert-after','Insertar debajo')}${action('up','Mover arriba')}${action('down','Mover abajo')}${action('remove','Eliminar fila')}${action('copy-sheet','Copiar hoja')}</div>
            </details></div>
          <div class="jsheet-tool-group" role="group" aria-label="Historial de cambios">
            <button type="button" data-act="undo" title="Deshacer (${commandKey} + Z)" disabled>${icon('undo')}Deshacer</button>
            <button type="button" data-act="redo" title="Rehacer (${commandKey} + Mayús + Z)" disabled>${icon('redo')}Rehacer</button></div>
          <div class="jsheet-tool-group jsheet-clock-tools">${action('add-segment','Añadir tramo','plus')}<button type="button" data-act="timer"></button></div>
          <div class="jsheet-tool-group">${action('details','Detalle de fila','layers')}${action('reuse','Reutilizar','list')}${action('vacations','Vacaciones','calendar')}</div>
          <div class="jsheet-tool-group"><button type="button" data-fit-rows aria-pressed="false" title="Ajustar la altura para leer todo el texto">${icon('rows-expand')}Ampliar filas</button></div>
        </div>
        <div class="jsheet-extra" hidden></div>
        <div class="jsheet-guide"><p class="jsheet-tip" id="jsheet-tip" aria-live="polite"></p>
          <div class="jsheet-cell-tools"><button type="button" data-act="edit-cell" title="Editar contenido de la celda seleccionada (F2)">Editar celda</button><details class="jsheet-keys"><summary>Atajos de teclado</summary><dl>
            <div><dt>← ↑ ↓ →</dt><dd>Recorrer celdas</dd></div>
            <div><dt>${commandKey} + flecha</dt><dd>Ir al borde de los datos</dd></div>
            <div><dt>Mayús + flecha</dt><dd>Extender la selección una celda</dd></div>
            <div><dt>${commandKey} + Mayús + flecha</dt><dd>Extender hasta el borde de los datos</dd></div>
            <div><dt>${commandKey} + C</dt><dd>Copiar las celdas seleccionadas</dd></div>
            <div><dt>Un clic o toque</dt><dd>Seleccionar una celda de texto o cambiar el estado, la casilla Hecho y las horas</dd></div>
            <div><dt>Suprimir</dt><dd>Vaciar la celda o las celdas seleccionadas</dd></div>
            <div><dt>Doble clic o doble toque</dt><dd>Editar el texto en el punto elegido</dd></div>
            <div><dt>${commandKey} + Z</dt><dd>Deshacer el último cambio</dd></div>
            <div><dt>${commandKey} + Mayús + Z / Ctrl + Y</dt><dd>Rehacer el cambio</dd></div>
            <div><dt>F2</dt><dd>Alternar entre texto y selección de celda conservando los cambios</dd></div>
            <div><dt>${commandKey} + V en selección</dt><dd>Pegar por filas y columnas</dd></div>
            <div><dt>${commandKey} + V al editar texto</dt><dd>Pegar párrafos en una celda</dd></div>
            <div><dt>Esc al editar</dt><dd>Recuperar su contenido anterior</dd></div>
            <div><dt>Mayús + Espacio</dt><dd>Seleccionar la fila</dd></div>
            <div><dt>${commandKey} + Espacio</dt><dd>Seleccionar la columna</dd></div>
            <div><dt>${commandKey} + signo más</dt><dd>Insertar una fila encima</dd></div>
            <div><dt>${commandKey} + signo menos</dt><dd>Eliminar las filas seleccionadas</dd></div>
            <div><dt>Tab / Mayús + Tab</dt><dd>Siguiente celda / anterior</dd></div>
            <div><dt>Enter / Mayús + Enter</dt><dd>Bajar / subir una fila</dd></div>
            <div><dt>${commandKey} + Enter</dt><dd>Insertar actividad debajo</dd></div>
            <div><dt>${commandKey} + Mayús + Enter</dt><dd>Insertar actividad encima</dd></div>
            <div><dt>Alt + Enter</dt><dd>Salto de línea en el texto</dd></div>
            <div><dt>${commandKey} + S</dt><dd>Guardar jornada</dd></div></dl></details></div></div>
        <div class="jsheet-scroll" tabindex="0" role="region" aria-label="Hoja de horario desplazable" aria-describedby="jsheet-tip">
          <table class="jsheet-table" aria-label="Horario editable"><colgroup><col class="jsheet-col-row">${fields.map(v=>'<col class="jsheet-col-'+v+'">').join('')}</colgroup>
            <thead><tr><th scope="col" aria-label="Fila">N°</th>${columns.map(name=>'<th scope="col">'+name+'</th>').join('')}</tr></thead><tbody></tbody></table>
          <button class="jsheet-bottom-add" data-act="append-bottom" type="button">${icon('plus',14)}Añadir actividad al final</button>
        </div>
        <div class="jsheet-notice" role="status" aria-live="polite" hidden></div>
        <div class="jsheet-alert" role="alert" hidden></div>
        <footer class="jsheet-foot"><div class="jsheet-summary"></div><div class="jsheet-foot-actions">
          <button class="btn ghost" type="button" data-act="cancel">Cancelar</button>
          <button class="btn primary" type="button" data-act="save">${icon('check')}Guardar jornada</button>
        </div></footer>
        <div class="jsheet-confirm" hidden role="alertdialog" aria-labelledby="jsheet-warning" aria-describedby="jsheet-warning-description"><section><h3 id="jsheet-warning"></h3><p id="jsheet-warning-description"></p></section><div>${action('keep','Seguir editando')}${action('discard','Descartar cambios')}</div></div>
      </div>`;
    document.body.appendChild(dialog);
    const $ = selector => dialog.querySelector(selector);
    const tbody = $('tbody');
    const scroll = $('.jsheet-scroll');
    const extra = $('.jsheet-extra');
    const errorBox = $('.jsheet-alert');
    const noticeBox = $('.jsheet-notice');
    const footer = $('.jsheet-foot');
    const confirm = $('.jsheet-confirm');
    const menu = $('.jsheet-menu');
    const btn = name => $('[data-act="' + name + '"]');
    const rowsDirty = () => JSON.stringify(draft.rows.filter(row=>savedIds.has(row.id) || !sheet.isUnused(draft,row))) !== baseline;
    const dirty = () => vacations.changed() || rowsDirty();
    const selectedRow = () => draft.rows[selected];
    const sharingSession = window.JShareFields?.createSession();
    const rowSizing = window.JSheetRowSizing.bind(dialog, index => draft.rows[index]?.id);

    function focusPosition() {
      const position = {id:selectedRow()?.id,index:selected,col:lastColumn,seg:selectedSegment};
      const field = editing?.cell;
      if (field?.tagName === 'TEXTAREA' && field.isConnected) {
        position.caret = [field.selectionStart,field.selectionEnd];
      }
      return position;
    }
    function trackCommand(handler) {
      return event => {
        const previous = commandOrigin;
        commandOrigin = focusPosition();
        try { handler(event); } finally { commandOrigin = previous; }
      };
    }
    function updateHistoryButtons() {
      btn('undo').disabled = !history.canUndo;
      btn('redo').disabled = !history.canRedo;
    }
    function recordChange(mergeKey = null, from = null) {
      const here = focusPosition();
      history.record(draft.rows,from || commandOrigin || here,here,mergeKey);
      updateHistoryButtons();
    }
    function stepHistory(direction) {
      if (pending || busy || !(direction === 'undo' ? history.canUndo : history.canRedo)) return;
      const wasEditing = editing && focusPosition();
      finishEdit();
      const result = direction === 'undo' ? history.undo() : history.redo();
      if (!result) return;
      const {id,index,col,seg} = result.focus;
      draft.rows = result.rows;
      const found = draft.rows.findIndex(row => row.id === id);
      selected = found >= 0 ? found : Math.min(index,draft.rows.length-1);
      lastColumn = Math.min(finalColumn(),Math.max(firstColumn(),col));
      selectedSegment = Math.min(seg,Math.max(0,selectedRow().segments.length-1));
      drawTable({col:lastColumn,seg:selectedSegment});
      if (wasEditing?.id === id && wasEditing.col === col && result.focus.caret) {
        const field = focusCell(selected,lastColumn,selectedSegment);
        if (field?.tagName === 'TEXTAREA') {
          startEdit(field);
          field.setSelectionRange(...result.focus.caret);
        }
      }
      feedback(direction === 'undo' ? 'Cambio deshecho.' : 'Cambio rehecho.');
    }

    function suggestionRow(cell) {
      if (!cell.matches('textarea[data-col="1"]') || pending || busy || ctx.canEdit?.() === false) return;
      const row = draft.rows[Number(cell.closest('tr').dataset.index)];
      if (row && !savedIds.has(row.id) && row.kind !== 'space') return row;
    }

    const suggestionState = () => workingState(draft.rows.filter(row => savedIds.has(row.id)));
    const suggestions = window.JActivitySuggest.bind(dialog,suggestionState,suggestionRow,(cell,details) => {
      const row = suggestionRow(cell);
      Object.assign(row,details);
      cell.value = details.title;
      finishEdit();
      readCell(cell);
      if (panel === 'details') drawPanel();
    },ctx);

    const rowForCell = cell => draft.rows[Number(cell.closest('tr[data-index]').dataset.index)];
    const mentions = window.JMentions.bind(dialog,{
      state:() => ctx.state,
      field:cell => {
        if (busy || pending || ctx.canEdit?.() === false || !cell.matches('textarea[data-col="2"],textarea[data-col="7"]')) return null;
        return rowForCell(cell).kind === 'space' ? null : fields[Number(cell.dataset.col)];
      },
      read:cell => rowForCell(cell).mentions || [],
      write:(cell,refs) => {
        const row = rowForCell(cell);
        if (refs.length) row.mentions = refs;
        else delete row.mentions;
      }
    });

    function finishEdit(cancel=false) {
      if (!editing) return;
      const {cell,original,segments,originalMentions,historyMark} = editing;
      editing=null; dialog.dataset.cellMode='navigate';
      cell.classList.remove('jsheet-editing');
      if (cell.tagName === 'TEXTAREA') cell.readOnly = true;
      suggestions.close();
      mentions.close();
      history.split();
      if (cancel && cell.isConnected) {
        history.reset(historyMark);
        if (cell.type==='checkbox') cell.checked=original;
        else cell.value=original;
        if (originalMentions) {
          const row = rowForCell(cell);
          if (originalMentions.length) row.mentions = originalMentions;
          else delete row.mentions;
        }
        if (segments) {
          const index=Number(cell.closest('[data-index]').dataset.index);
          draft.rows[index].segments=segments;
          cell.closest('tr').querySelector('[data-duration]').textContent=hourCount(durationValue(segments));
          refreshControls(); refreshSummary(); feedback(); updateHistoryButtons();
        } else readCell(cell);
      }
      updateTip();
    }

    const firstColumn=()=>mode==='plan' ? 1 : 0;
    const finalColumn=()=>mode==='plan' ? 2 : columns.length-1;

    function selectedBounds() {
      const anchor=selection?.anchor || {row:selected,col:lastColumn};
      const end=selection?.end || anchor;
      const wholeRow=selection?.kind==='row', wholeColumn=selection?.kind==='column';
      return {
        top:wholeColumn ? 0 : Math.min(anchor.row,end.row),
        bottom:wholeColumn ? selection.lastRow : Math.max(anchor.row,end.row),
        left:wholeRow ? firstColumn() : Math.min(anchor.col,end.col),
        right:wholeRow ? finalColumn() : Math.max(anchor.col,end.col)
      };
    }

    function clearSelection() {
      if (!selection) return;
      for (const td of tbody.querySelectorAll('.jsheet-in-range')) td.classList.remove('jsheet-in-range');
      for (const tr of tbody.querySelectorAll('.jsheet-row-selected')) {
        tr.classList.remove('jsheet-row-selected');
        tr.querySelector('[data-act=row]').setAttribute('aria-pressed','false');
      }
      selection=null;
      dialog.dataset.cellMode=editing ? 'edit' : 'navigate';
      updateTip();
    }

    function setSelection(anchor,end,kind='range') {
      clearSelection();
      selection={anchor,end,kind};
      if (kind==='column') {
        let last=draft.rows.length-1;
        while (last>Math.max(anchor.row,end.row) && sheet.isUnused(draft,draft.rows[last])) last--;
        selection.lastRow=last;
      }
      const {top,bottom,left,right}=selectedBounds();
      for (let r=top;r<=bottom;r++) {
        const tr=tbody.children[r];
        if (kind==='row') {
          tr.classList.add('jsheet-row-selected');
          tr.querySelector('[data-act=row]').setAttribute('aria-pressed','true');
        } else {
          for (let c=left;c<=right;c++) tr.children[c+1].classList.add('jsheet-in-range');
        }
      }
      dialog.dataset.cellMode=kind;
      updateTip();
    }

    function selectBand(kind) {
      const here={row:selected,col:lastColumn};
      setSelection(selection?.anchor || here,selection?.end || here,kind);
    }

    function startEdit(cell,caret='keep') {
      if (cell.matches('output') || editing?.cell===cell) return;
      finishEdit(); clearSelection();
      const row=draft.rows[Number(cell.closest('[data-index]').dataset.index)];
      history.split();
      if (cell.tagName === 'TEXTAREA') cell.readOnly = false;
      editing={cell,replaceSelected:caret==='replace',historyMark:history.mark(),original:cell.type==='checkbox' ? cell.checked : cell.value,
        segments:cell.type==='time' ? row.segments.map(part=>({...part})) : null};
      if (cell.matches('textarea[data-col="2"],textarea[data-col="7"]')) {
        editing.originalMentions = (row.mentions || []).map(ref=>({...ref}));
      }
      cell.classList.add('jsheet-editing'); dialog.dataset.cellMode='edit';
      if (cell.tagName==='TEXTAREA' && caret!=='keep') {
        cell.setSelectionRange(caret==='replace' ? 0 : cell.value.length,cell.value.length);
      }
      updateTip();
    }

    function updateTip() {
      const tip=$('.jsheet-tip');
      const editButton=btn('edit-cell');
      editButton.textContent=editing ? 'Seleccionar celda' : 'Editar celda';
      editButton.title=editing ? 'Conservar el texto y seleccionar esta celda para operar en la hoja (F2)' : 'Editar el contenido de la celda seleccionada (F2)';
      const column=document.activeElement?.dataset?.col;
      const {top,bottom,left,right}=selectedBounds();
      const rows=bottom-top+1, cols=right-left+1;
      const canMention = editing && [2,7].includes(Number(editing.cell.dataset.col)) && rowForCell(editing.cell).kind !== 'space';
      const editHint = canMention ? 'Escribe @ para mencionar a una persona, área o subárea.' : 'Editando texto.';
      const text=selection ? ((selection.kind==='row' && rows===1 ? 'Fila '+(top+1)+' seleccionada' :
        rows+' '+(rows===1?'fila':'filas')+' × '+cols+' '+(cols===1?'columna':'columnas'))+'. '+commandKey+' + C para copiar.') :
        editing ? (editing.cell.tagName==='TEXTAREA' ? editHint+' F2 selecciona la celda. Esc recupera el texto anterior.' : 'Editando la celda. Enter confirma y Esc recupera el valor anterior.') :
        (column==='6') ? 'La duración se calcula a partir de los tramos de la actividad.' :
        ['0','3','4','5'].includes(column) ? 'Un clic permite cambiar el valor. '+commandKey+' + Z deshace el cambio.' :
        'Un clic selecciona. Doble clic, doble toque o F2 para editar. Escribir reemplaza el contenido.';
      if (tip.textContent!==text) tip.textContent=text;
    }

    function feedback(text='',error=false) {
      for (const node of [errorBox,noticeBox]) { node.hidden = true; node.textContent = ''; }
      if (text) {
        const node = error ? errorBox : noticeBox;
        node.textContent = text;
        node.hidden = false;
      }
    }

    function focusCell(index,col=1,seg=0,keepSelection=false) {
      const row = tbody.children[index];
      const selector = '[data-col="' + col + '"]';
      const field = row?.querySelector(selector + '[data-seg="' + seg + '"]') || row?.querySelector(selector);
      if (field) {
        keepingSelection=keepSelection;
        try { field.focus({preventScroll:true}); } finally { keepingSelection=false; }
        // Sólo se mueve el área de la hoja. La cabecera y los números de fila son fijos.
        const box=scroll.getBoundingClientRect(), corner=$('thead th').getBoundingClientRect();
        const top=Math.max(box.top+scroll.clientTop,corner.bottom), left=Math.max(box.left+scroll.clientLeft,corner.right);
        const bottom=box.top+scroll.clientTop+scroll.clientHeight, right=box.left+scroll.clientLeft+scroll.clientWidth;
        if (bottom>top && right>left) {
          const fieldBox=field.getBoundingClientRect(), rowBox=row.getBoundingClientRect(), td=field.closest('td').getBoundingClientRect();
          const target=rowBox.height<=bottom-top ? rowBox : fieldBox;
          if (target.top<top || target.height>bottom-top) scroll.scrollTop+=target.top-top;
          else if (target.bottom>bottom) scroll.scrollTop+=target.bottom-bottom;
          if (td.left<left || td.width>right-left) scroll.scrollLeft+=td.left-left;
          else if (td.right>right) scroll.scrollLeft+=td.right-right;
        }
      }
      return field;
    }

    function refreshSummary() {
      $('[data-day-vacation]').hidden = !vacations.includesDay();
      const named = draft.rows.filter(row=>row.title.trim());
      const spaces = named.filter(row=>row.kind === 'space').length;
      const count = named.length - spaces;
      const total = draft.rows.reduce((sum,row)=>sum+durationValue(row.segments),0);
      const counts = count + (count === 1 ? ' actividad' : ' actividades') +
        (spaces ? ' · ' + spaces + (spaces === 1 ? ' espacio' : ' espacios') : '');
      const text = counts + ' · ' + model.duration(total);
      $('.jsheet-summary').innerHTML = '<b>' + esc(text) + '</b><span>' + (dirty() ? 'Cambios sin guardar' : 'Sin cambios') + '</span>';
    }

    function refreshControls() {
      const row = selectedRow();
      dialog.dataset.mode = mode;
      btn('mode-plan').setAttribute('aria-pressed',String(mode==='plan'));
      btn('mode-full').setAttribute('aria-pressed',String(mode==='full'));
      updateTip();
      const active = row?.segments.some(part => part.start && !part.end);
      const timer = btn('timer');
      timer.hidden = draft.date !== model.today();
      timer.disabled = !row;
      timer.innerHTML = icon(active ? 'pause' : 'play') + (active ? 'Marcar cierre' : 'Marcar inicio');
      timer.title = 'Anota la hora actual de Lima en la fila seleccionada.';
      btn('up').disabled = selected < 1;
      btn('down').disabled = !row || selected >= draft.rows.length - 1;
      for (const key of ['remove','add-segment','details','insert-before','insert-after']) btn(key).disabled = !row;
      btn('vacations').setAttribute('aria-expanded',String(panel === 'vacations'));
      btn('reuse').setAttribute('aria-expanded',String(panel === 'reuse'));
      btn('details').setAttribute('aria-expanded',String(panel === 'details'));
      $('.jsheet-menu summary').title = row ? 'Acciones para la fila ' + (selected + 1) : 'Opciones de fila';
    }

    function drawTable(focus = null) {
      suggestions.close();
      finishEdit(); clearSelection(); dialog.dataset.cellMode='navigate';
      recordChange();
      const left = scroll.scrollLeft, top = scroll.scrollTop;
      tbody.innerHTML = draft.rows.map((row,i)=>rowMarkup(row,i,selected)).join('');
      mentions.prune();
      for (const cell of tbody.querySelectorAll('textarea[data-col]')) {
        const row=draft.rows[Number(cell.closest('tr').dataset.index)];
        cell.value=row[fields[Number(cell.dataset.col)]];
        mentions.refresh(cell);
      }
      rowSizing.draw();
      scroll.scrollLeft = left; scroll.scrollTop = top;
      refreshControls(); refreshSummary();
      if (panel) drawPanel();
      if (focus) focusCell(selected,focus.col,focus.seg);
    }

    function select(index,seg=0) {
      if (!draft.rows[index]) return;
      const old = selected;
      selected = index;
      selectedSegment = Math.min(Math.max(0,seg),Math.max(0,selectedRow().segments.length-1));
      if (index !== old) {
        tbody.querySelector('.jsheet-current')?.classList.remove('jsheet-current');
        tbody.querySelector('[data-index="' + index + '"]')?.classList.add('jsheet-current');
        refreshControls();
        if (panel === 'details') drawPanel();
      } else if (panel === 'details' && extra.querySelector('[data-segment-pick]')) {
        extra.querySelector('[data-segment-pick]').value = String(selectedSegment);
      }
    }

    function detailSelect(name,label,items) {
      const row = selectedRow();
      const value = name === 'kind' ? (row.kind || 'activity') : row[name];
      return '<label>' + label + '<select data-detail="' + name + '">' + items.map(entry=>
        Array.isArray(entry) ? option(entry[0],value,entry[1]) : option(entry,value)
      ).join('') + '</select></label>';
    }

    function workingState(rows = draft.rows) {
      return {...ctx.state,tasks:[...ctx.state.tasks.filter(item=>item.date!==draft.date),...rows]};
    }

    function reuseCard({activity,record,reason,segments,index},goals) {
      const id = 'jsheet-reuse-' + index;
      const timed = segments.length > 0;
      const rowType = activity.kind === 'space' ? 'Espacio' : activity.meeting ? 'Reunión' : '';
      const kind = rowType ? '<span class="jd-space-label">'+rowType+'</span>' : '';
      const title = kind + esc(activity.title);
      const times = segments.map(segment=>{
        const duration = segment.end ? '<span class="jw-time-separator"> | </span><strong>' +
          esc(model.duration(model.minutes({segments:[segment]}))) + '</strong>' : '';
        return '<span class="jsheet-reuse-range">' + esc(segment.start) + ' – ' +
          esc(segment.end || 'sin cierre') + duration + '</span>';
      }).join(' ');
      const source = record ? [model.formatDate(activity.date,{day:'numeric',month:'short'}),record.authorName,goals.get(record.goalId)?.title]
        .filter(Boolean).map(esc).join(' · ') : '';
      const details = (source ? '<span class="jsheet-reuse-origin">' + source + '</span>' : '') + (timed ? '<span class="jsheet-reuse-times jw-range">' + times + '</span>' : '') +
        (activity.context?.trim() ? '<span class="jsheet-reuse-context jw-context">' + window.JMentions.render(activity,'context') + '</span>' : '') +
        (activity.comment?.trim() ? '<span class="jsheet-reuse-comment"><b>Comentario</b> ' + window.JMentions.render(activity,'comment') + '</span>' : '') +
        (reason ? '<span class="jsheet-reuse-reason">' + esc(reason) + '</span>' : '');
      const heading = timed ? '<span class="jw-slot-heading"><span class="jw-name" id="' + id + '-title">' + title + '</span></span>' :
        '<span id="' + id + '-title">' + title + '</span>';
      return '<label class="jsheet-reuse-card"><input type="checkbox" data-reuse-id="' + esc(activity.id) +
        '" aria-labelledby="' + id + '-title"' + (details ? ' aria-describedby="' + id + '-details"' : '') +
        (reason ? ' disabled' : '') + (reuseIds.has(activity.id) ? ' checked' : '') + '>' +
        '<span class="jsheet-reuse-copy ' + (timed ? 'jw-event' : 'jw-plan-task') + '" style="' +
        window.JAgenda.taskPaint(activity,goals) + '">' + heading +
        (details ? '<span class="jsheet-reuse-details" id="' + id + '-details">' + details + '</span>' : '') + '</span></label>';
    }

    function reuseGroup(key,title,items,goals,canJump) {
      const id = 'jsheet-reuse-' + key;
      let jump = '';
      if (canJump) {
        const down = key === 'timed';
        const target = down ? 'untimed' : 'timed';
        const label = down ? 'Sin horario' : 'Con horario';
        const hint = 'Ir a las actividades ' + label.toLowerCase();
        jump = '<button type="button" class="jsheet-reuse-jump" data-act="jump-group" data-reuse-jump="' + target +
          '" aria-controls="jsheet-group-' + target + '" aria-label="' + hint + '" title="' + hint + '">' +
          label + ' <span aria-hidden="true">' + (down ? '↓' : '↑') + '</span></button>';
      }
      return '<section class="jsheet-reuse-group" id="jsheet-group-' + key + '" data-schedule="' + key + '" aria-labelledby="' + id + '">' +
        '<header class="jsheet-reuse-group-head">' + icon(key === 'timed' ? 'clock' : 'list',16) +
        '<h3 id="' + id + '" tabindex="-1">' + title + '</h3><span class="jsheet-reuse-count">' + items.length + '</span>' + jump + '</header>' +
        (items.length ? '<div class="jsheet-reuse-cards">' + items.map(item=>reuseCard(item,goals)).join('') + '</div>' :
          '<p class="jsheet-reuse-empty">Ningún registro ' + title.toLowerCase() + '.</p>') + '</section>';
    }

    function updateReuseSelection() {
      const count = reuseIds.size;
      extra.querySelector('.jsheet-reuse-selection').textContent = count + (count === 1 ? ' seleccionada' : ' seleccionadas');
      btn('copy-rows').disabled = !count;
    }

    const previousDay = model.shiftDate(draft.date,-1);
    function personalSourceDay() {
      if (pickedDate) return pickedDate > previousDay ? previousDay : pickedDate;
      let latest = '';
      for (const task of ctx.state.tasks) {
        if (task.date < draft.date && task.date > latest) latest = task.date;
      }
      return latest || previousDay;
    }

    async function loadReuseSources() {
      personalReuseIndex = null;
      const request = ++reuseRequest;
      reuseFilter = '';
      reuseTeams = []; reuseTeamId = ''; teamView = null; reuseError = ''; catalogError = false; teamLoading = false;
      sourceDate = personalSourceDay();
      drawPanel();
      if (!personalSession()) return;
      try {
        const catalog = await window.JCollab.loadCatalog();
        if (!activeRequest(request) || catalog.userId !== ownerId) return;
        reuseTeams = catalog.teams;
      } catch {
        if (!activeRequest(request)) return;
        catalogError = true;
      }
      drawPanel();
    }

    const readTeamDay = (teamId,day) => window.JCollab.readView(teamId,'agenda',{from:day,to:day});
    async function loadTeamDay(findLatest = false) {
      const request = ++reuseRequest, teamId = reuseTeamId;
      teamLoading = true; teamView = null; reuseError = ''; reuseFilter = ''; reuseIds.clear(); drawPanel();
      try {
        let view = await readTeamDay(teamId,sourceDate);
        if (!activeRequest(request)) return;
        if (findLatest && !sheet.reusableTeamRecords(view,ownerId,[],sourceDate).length) {
          const index = await window.JCollab.readView(teamId,'threads');
          if (!activeRequest(request)) return;
          const previous = sheet.reusableTeamRecords(index,ownerId,[]).find(item => item.activity.date < sourceDate);
          if (previous) {
            sourceDate = previous.activity.date;
            view = await readTeamDay(teamId,sourceDate);
            if (!activeRequest(request)) return;
          }
        }
        teamView = view;
      } catch {
        if (!activeRequest(request)) return;
        reuseError = 'No se pudo consultar el historial de este equipo.';
      }
      teamLoading = false; drawPanel();
    }

    function reuseBody() {
      // Mantener el calendario montado conserva el foco al escribir el año o navegar con el teclado.
      let body = extra.querySelector('[data-reuse-body]');
      if (!body) {
        extra.innerHTML = '<div class="jsheet-extra-head"><div class="jsheet-reuse-filters">' +
          '<label>Origen <select data-reuse-team aria-label="Origen de las actividades"></select></label>' +
          '<label>Jornada de origen <input type="date" data-reuse-date min="0001-01-01" required></label>' +
          '<input type="search" class="jsheet-reuse-search" data-reuse-search aria-label="Buscar en esta jornada" placeholder="Buscar en esta jornada"></div>' +
          action('hide-extra','Cerrar') + '</div><div class="jsheet-reuse-days" data-reuse-days hidden></div><div data-reuse-body></div>';
        body = extra.querySelector('[data-reuse-body]');
      }
      const origin = extra.querySelector('[data-reuse-team]');
      if (origin.length !== reuseTeams.length+1 || reuseTeams.some((team,i) => origin.options[i+1].value !== team.id || origin.options[i+1].text !== team.name)) {
        origin.replaceChildren(new Option('Mi historial',''),...reuseTeams.map(team => new Option(team.name,team.id)));
      }
      origin.value = reuseTeamId;
      origin.parentElement.hidden = !reuseTeams.length;
      const calendar = extra.querySelector('[data-reuse-date]');
      calendar.max = reuseTeamId ? draft.date : previousDay;
      if (calendar.value !== sourceDate) calendar.value = sourceDate;
      const filter = extra.querySelector('[data-reuse-search]');
      filter.hidden = Boolean(reuseTeamId && (!teamView || teamLoading));
      filter.placeholder = reuseTeamId ? 'Buscar en esta jornada' : 'Buscar en mi historial';
      filter.setAttribute('aria-label',filter.placeholder);
      extra.querySelector('[data-reuse-days]').hidden = true;
      if (filter.value !== reuseFilter) filter.value = reuseFilter;
      return body;
    }

    function drawPanel() {
      extra.hidden = !panel;
      if (!panel) { extra.replaceChildren(); return; }
      if (panel === 'vacations') { vacations.render(extra); return; }
      if (panel === 'details') {
        const row = selectedRow();
        if (!row) { panel = ''; drawPanel(); return; }
        const goals = [['','Sin objetivo'],...ctx.state.goals.map(g=>[g.id,g.title])];
        const space = row.kind === 'space';
        const title = row.title.trim() || (space ? 'Nuevo espacio' : 'Nueva actividad');
        const segmentOptions = Array.from({length:Math.max(1,row.segments.length)},(_,i)=>option(String(i),String(selectedSegment),'Tramo ' + (i+1)));
        extra.innerHTML = '<div class="jsheet-extra-head"><strong>Fila ' + (selected+1) + ' · ' + esc(title) +
          '</strong>' + action('hide-extra','Cerrar') + '</div><div class="jsheet-details">' +
          detailSelect('kind','Tipo de fila',[['activity','Actividad'],['space','Espacio sin objetivo']]) +
          (space ? '' : detailSelect('goalId','Objetivo general',goals) + detailSelect('priority','Prioridad',model.priorities) +
          detailSelect('origin','Origen',model.origins) + detailSelect('category','Categoría',model.categoryOptions(ctx.state,row.category).map(category => [category.title, category.title + (category.archived ? ' (archivada)' : '')]))) +
          (space ? '' : '<label class="jsheet-meeting" title="Ocultar en las sugerencias de título. Disponible en Reutilizar."><input type="checkbox" data-detail="meeting"' + (row.meeting ? ' checked' : '') + '>Reunión</label>') +
          '</div><div class="jsheet-segments"><label>Tramo seleccionado <select data-segment-pick>' + segmentOptions +
          '</select></label>' + action('remove-segment','Quitar tramo') + '</div>' +
          (space ? '' : '<div data-share-fields></div>');
        extra.querySelector('[data-act="remove-segment"]').disabled = !row.segments.length;
        if (!space) window.JShareFields?.bind(extra.querySelector('[data-share-fields]'), {
          kind:'activity', sourceId:row.id, share:row.share, session:sharingSession,
          suggestions:()=>ctx.state.goals.find(goal=>goal.id===row.goalId)?.workspaceLinks,
          originalTeamId:draft.baseline.find(original => original.id === row.id)?.share?.teamId,
          onChange:value => { window.JShareFields.applyShare(row,value); recordChange(); refreshSummary(); }
        });
        return;
      }
      const body = reuseBody();
      const retry = catalogError ? '<p role="status">No se pudieron consultar tus equipos. ' + action('reuse-refresh','Reintentar') + '</p>' : '';
      if (reuseTeamId && (teamLoading || !teamView)) {
        body.innerHTML = '<p role="status">' + (teamLoading ? 'Consultando la jornada del equipo…' :
          esc(reuseError) + ' ' + action('reuse-refresh','Reintentar')) + '</p>';
        return;
      }
      const candidates = reuseTeamId ? sheet.reusableTeamRecords(teamView,ownerId,draft.rows,sourceDate) :
        model.reusableActivities(workingState(),sourceDate,draft.date);
      if (!candidates.length) {
        if (reuseTeamId) extra.querySelector('[data-reuse-search]').hidden = true;
        reuseIds.clear();
        const label = model.formatDate(sourceDate,{day:'numeric',month:'long',year:'numeric'});
        const subject = reuseTeamId ? 'No hay actividades de otros integrantes para reutilizar' : 'No tienes actividades registradas';
        body.innerHTML = retry + '<p role="status">' + subject + ' el ' + esc(label) + '. Elige otra jornada.</p>';
        filterReuseCards();
        return;
      }
      const goals = new Map((reuseTeamId ? teamView.goals : ctx.state.goals).map(goal=>[goal.id,goal]));
      const timed = [], untimed = [];
      candidates.forEach((candidate,index)=>{
        const segments = [...candidate.activity.segments].sort((a,b)=>a.start.localeCompare(b.start));
        const group = segments.length ? timed : untimed;
        group.push({...candidate,index,segments});
      });
      if (!reuseTeamId) timed.sort((a,b)=>a.segments[0].start.localeCompare(b.segments[0].start));
      const canJump = timed.length > 0 && untimed.length > 0;
      const available = new Set(candidates.filter(x=>!x.reason).map(x=>x.activity.id));
      reuseIds = new Set([...reuseIds].filter(id=>available.has(id)));
      body.innerHTML = retry + '<div class="jsheet-reuse-rows">' +
        reuseGroup('timed','Con horario',timed,goals,canJump) + reuseGroup('untimed','Sin horario',untimed,goals,canJump) +
        '</div><div class="jsheet-reuse-foot"><span class="jsheet-reuse-selection" role="status"></span>' +
        (reuseTeamId ? '<span class="jsheet-reuse-note">Tu avance se compartirá con ' + esc(teamView.name) + ' al guardar la jornada.</span>' : '') +
        action('copy-rows','Añadir seleccionadas') + '</div>';
      updateReuseSelection();
      filterReuseCards();
    }

    const reuseDayLabel=new Intl.DateTimeFormat('es-PE',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
    function filterReuseCards() {
      const fold = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es');
      const words = fold(reuseFilter).trim().split(/\s+/).filter(Boolean);
      let personalMatches;
      const nav=extra.querySelector('[data-reuse-days]');
      if (!reuseTeamId && words.length) {
        if (!personalReuseIndex) personalReuseIndex=sheet.personalReuseIndex(ctx.state.tasks,draft.date);
        personalMatches=sheet.searchReuseIndex(personalReuseIndex,reuseFilter);
        const dates=[...personalMatches.dates.keys()].filter(day=>day!==sourceDate).sort().reverse();
        nav.hidden=!dates.length;
        if (dates.length) {
          nav.innerHTML='<span>Otras jornadas con coincidencias</span><div role="group" aria-label="Ir a otra jornada de origen">'+dates.map(day=>{
            const count=personalMatches.dates.get(day);
            const date=reuseDayLabel.format(new Date(day+'T12:00:00Z'));
            const name=date+' · '+count+(count===1?' coincidencia':' coincidencias');
            return '<button type="button" data-act="reuse-day" data-source-day="'+esc(day)+'" aria-label="'+esc(name)+'">'+
              esc(date)+' <small>('+count+')</small></button>';
          }).join('')+'</div>';
        }
      } else nav.hidden=true;
      for (const group of extra.querySelectorAll('.jsheet-reuse-group')) {
        const cards = group.querySelectorAll('.jsheet-reuse-card');
        let visible = 0;
        for (const card of cards) {
          if (personalMatches) card.hidden=!personalMatches.ids.has(card.querySelector('[data-reuse-id]').dataset.reuseId);
          else if (words.length) {
            const text=fold(card.textContent);
            card.hidden=!words.every(word=>text.includes(word));
          } else card.hidden=false;
          if (!card.hidden) visible++;
        }
        group.querySelector('.jsheet-reuse-count').textContent = String(visible);
        if (cards.length && !visible) {
          if (!group.querySelector('.jsheet-reuse-empty')) {
            const empty = document.createElement('p'); empty.className='jsheet-reuse-empty';
            empty.textContent = 'Sin coincidencias.'; group.append(empty);
          }
        } else if (cards.length) group.querySelector('.jsheet-reuse-empty')?.remove();
      }
    }

    function readCell(control,event) {
      const tr = control.closest('tr[data-index]');
      if (!tr || !control.hasAttribute('data-col')) return;
      const index = Number(tr.dataset.index), col = Number(control.dataset.col);
      const row = draft.rows[index];
      if (col === 4 || col === 5) {
        const seg = Number(control.dataset.seg);
        while (row.segments.length <= seg) row.segments.push({start:'',end:''});
        row.segments[seg][fields[col]] = control.value;
        tr.querySelector('[data-duration]').textContent = hourCount(durationValue(row.segments));
      } else row[fields[col]] = col === 3 ? control.checked : control.value;
      if (col === 0) control.dataset.status = control.value;
      // Consecutive typing in one cell is one undo step. Pasting, replacing a
      // selection, choosing a mention or changing the edit direction starts another.
      const type = event?.inputType;
      const grouped = editing?.cell === control && control.tagName === 'TEXTAREA' &&
        ['insertText','insertCompositionText','deleteContentBackward','deleteContentForward'].includes(type);
      const now = Date.now();
      if (grouped && now - (editing.lastInput || 0) > 1200) history.split();
      if (grouped) editing.lastInput = now;
      const origin = editing?.cell === control ? editing.beforeInput : null;
      if (editing?.cell === control) delete editing.beforeInput;
      recordChange(grouped ? type : null,origin);
      mentions.refresh(control);
      if (control.tagName === 'TEXTAREA') rowSizing.changed(control);
      if (col === 1 && panel === 'details') {
        const head = extra.querySelector('.jsheet-extra-head strong');
        if (head) head.textContent = 'Fila ' + (index+1) + ' · ' + (row.title.trim() || (row.kind === 'space' ? 'Nuevo espacio' : 'Nueva actividad'));
      }
      refreshControls(); refreshSummary(); feedback();
    }

    function updateField(event) {
      const el = event.target;
      // Text and time are synchronized on input. A textarea may fire change on
      // removal while Undo is redrawing its row, with the discarded DOM value.
      if (el.matches('select[data-col],input[type=checkbox][data-col]')) readCell(el);
      if (el.matches('[data-detail]')) {
        if (el.dataset.detail === 'kind' && el.value === 'space' && selectedRow().share) {
          el.value = 'activity';
          feedback('Selecciona «Solo yo» en Compartir con antes de convertir esta actividad en espacio.',true);
          return;
        }
        if (el.dataset.detail === 'meeting') model.setMeeting(selectedRow(),el.checked);
        else selectedRow()[el.dataset.detail] = el.value;
        if (el.dataset.detail === 'kind') {
          if (el.value === 'space') {
            selectedRow().goalId = '';
            delete selectedRow().share;
            model.setMeeting(selectedRow(),false);
          }
          drawTable();
          extra.querySelector('[data-detail="kind"]').focus();
        }
        if (el.dataset.detail==='goalId') {
          const links=ctx.state.goals.find(goal=>goal.id===el.value)?.workspaceLinks;
          const linkedGoal=links?.[selectedRow().share?.teamId];
          if (linkedGoal) selectedRow().share=window.JShareFields.changeGoal(selectedRow().share,linkedGoal);
          drawTable();
          extra.querySelector('[data-detail="goalId"]')?.focus();
        }
        recordChange(); refreshSummary(); feedback();
      } else if (el.matches('[data-segment-pick]')) selectedSegment = Number(el.value);
      else if (el.matches('[data-reuse-team]')) {
        reuseTeamId = el.value; reuseIds.clear(); reuseRequest++;
        sourceDate = reuseTeamId ? pickedDate || draft.date : personalSourceDay();
        teamView = null; teamLoading = false; reuseFilter = '';
        if (reuseTeamId) void loadTeamDay(!pickedDate);
        else drawPanel();
      }
      else if (el.matches('[data-reuse-date]')) {
        if (!model.isDate(el.value) || !el.validity.valid) { el.value = sourceDate; return; }
        pickedDate = el.value;
        if (sourceDate === pickedDate) return;
        sourceDate = pickedDate;
        reuseIds.clear();
        if (reuseTeamId) void loadTeamDay();
        else drawPanel();
      }
      else if (el.matches('[data-reuse-id]')) {
        if (el.checked) reuseIds.add(el.dataset.reuseId); else reuseIds.delete(el.dataset.reuseId);
        updateReuseSelection();
      }
    }

    function newAt(index) {
      sheet.insertRow(draft,index);
      selected = index; selectedSegment = 0;
      drawTable({col:1}); feedback();
    }

    function appendActivity() {
      const last = draft.rows.length-1;
      if (draft.rows[last].kind !== 'space' && sheet.isUnused(draft,draft.rows[last])) { focusCell(last,1); return; }
      newAt(draft.rows.length);
    }

    function addSpace() {
      finishEdit();
      if (sheet.isUnused(draft,selectedRow())) { selectedRow().kind='space'; delete selectedRow().share; }
      else {
        selected++;
        sheet.insertRow(draft,selected,{kind:'space'});
      }
      selectedSegment = 0;
      mode = 'full';
      panel = '';
      drawPanel();
      drawTable({col:1});
      feedback('Escribe el nombre del espacio y registra sus horas de inicio y cierre.');
    }

    function insertPlan(rows,position) {
      const count = sheet.insertPlan(draft,position,rows);
      if (!count) return;
      selected=position; selectedSegment=0;
      drawPanel(); drawTable({col:1});
      feedback(count===1 ? 'Una actividad insertada.' : count+' actividades insertadas en el orden de Excel.');
    }

    function showConfirm(kind) {
      pending = kind;
      confirm.hidden = false; footer.hidden = true;
      const remove = kind === 'remove', segment = kind === 'remove-segment';
      removal=remove ? selectedBounds() : null;
      const several=remove && removal.bottom>removal.top;
      confirm.dataset.kind=kind;
      const actionName=remove ? several ? 'Eliminar '+(removal.bottom-removal.top+1)+' filas' : 'Eliminar fila' : segment ? 'Quitar tramo' : 'Descartar cambios';
      confirm.querySelector('h3').textContent = kind==='discard' ? 'Descartar la edición' : actionName;
      const title=selectedRow()?.title.trim() || 'Fila sin nombre';
      confirm.querySelector('p').textContent = several ? '¿Quitar todas las filas de la '+(removal.top+1)+' a la '+(removal.bottom+1)+', incluidos sus tramos? El cambio se aplicará al guardar la jornada.' :
        remove ? '¿Quitar «'+title+'» (fila ' + (selected+1) + ') y sus tramos? El cambio se aplicará al guardar la jornada.' :
        segment ? '¿Quitar el tramo ' + (selectedSegment+1) + ' de la fila ' + (selected+1) + '?' : 'Tienes cambios sin guardar. ¿Descartar la edición de esta jornada?';
      btn('discard').textContent = actionName;
      btn('keep').textContent = several ? 'Conservar filas' : remove ? 'Conservar fila' : 'Seguir editando';
      for (const node of [$('.jsheet-head'),$('.jsheet-tools'),$('.jsheet-guide'),extra,scroll]) node.inert = true;
      btn('keep').focus();
    }

    function hideConfirm() {
      pending = ''; removal=null;
      confirm.hidden = true; footer.hidden = false;
      for (const node of [$('.jsheet-head'),$('.jsheet-tools'),$('.jsheet-guide'),extra,scroll]) node.inert = false;
    }

    function requestClose() {
      if (busy || pending) return;
      if (dirty()) showConfirm('discard');
      else dialog.close();
    }

    function timerAction() {
      if (draft.date !== model.today()) return;
      const row = selectedRow();
      if (!row.title.trim()) { feedback('Escribe el nombre de la actividad antes de registrar el inicio.',true); focusCell(selected,1); return; }
      const now = model.timeNow();
      const current = row.segments.find(part=>part.start && !part.end);
      if (current) {
        if (current.start > now) { feedback('La hora de inicio es posterior a la hora actual.',true); return; }
        if (current.start === now) row.segments.splice(row.segments.indexOf(current),1);
        else current.end = now;
      } else {
        const working = workingState();
        const openTask = working.tasks.find(t=>t.segments.some(part=>part.start && !part.end));
        if (openTask) { feedback('Primero cierra el tramo abierto de «' + openTask.title + '» del ' + openTask.date + '.',true); return; }
        if (working.tasks.some(t=>t.date===draft.date && t.segments.some(part=>part.end>now))) {
          feedback('Hay tramos registrados después de la hora actual. Revisa las horas de la jornada.',true); return;
        }
        const last = row.segments.at(-1);
        if (last && !last.start && !last.end) last.start = now;
        else row.segments.push({start:now,end:''});
        row.status = 'En proceso';
      }
      drawTable();
      feedback(current ? 'Cierre marcado en la hoja.' : 'Inicio marcado a las ' + now + '.');
    }

    async function save() {
      if (busy || pending) return;
      if (!dirty()) { dialog.close(); return; }
      feedback();
      const updateRows = rowsDirty();
      function apply(state) {
        try { vacations.apply(state); }
        catch (error) {
          panel='vacations';drawPanel();refreshControls();
          (extra.querySelector('input:invalid') || extra.querySelector('[data-vacation-date]'))?.focus();
          throw error;
        }
        if (updateRows) sheet.applyDay(state,draft);
      }
      try {
        apply({...ctx.state,tasks:[...ctx.state.tasks]});
      } catch (err) {
        if (Number.isInteger(err.rowIndex) && draft.rows[err.rowIndex]) {
          select(err.rowIndex,err.segmentIndex || 0);
          const col = fields.indexOf(err.field);
          if (mode==='plan' && col>=0 && ![1,2].includes(col)) { mode='full'; refreshControls(); }
          focusCell(selected, col < 0 ? 1 : col,selectedSegment);
        }
        feedback(err.message || 'Revisa los datos de la jornada.',true);
        return;
      }
      busy = true;
      const layout = $('.jsheet-layout');
      layout.inert = true;
      dialog.setAttribute('aria-busy','true');
      btn('save').textContent='Guardando…';
      try {
        if (updateRows) await window.JShareFields?.verifyRelease(draft.baseline,draft.rows,'activity',sharingSession);
        if (!await ctx.mutate(apply)) {
          feedback(updateRows ? 'No se pudo confirmar el guardado. Tus cambios siguen en la hoja. Recargar la página descartará este borrador. Puedes usar «Opciones de fila → Copiar hoja» para conservar las filas en Excel.' :
            'No se pudo guardar el período de vacaciones. Tus fechas siguen en la hoja para que puedas intentarlo otra vez.',true);
          return;
        }
        dialog.close();
        ctx.toast('Jornada guardada.');
      } catch (err) {
        feedback(err.message || 'No se guardó la jornada. Tus cambios siguen en la hoja.',true);
      } finally {
        busy = false; layout.inert = false; dialog.removeAttribute('aria-busy');
        if (dialog.open) { btn('save').innerHTML=icon('check')+'Guardar jornada'; btn('save').focus({preventScroll:true}); }
      }
    }

    function clipboardRowType(row) {
      if (row.kind === 'space') return 'Espacio sin objetivo';
      return row.meeting ? 'Reunión' : 'Actividad';
    }

    function sheetTSV() {
      const includeKind = draft.rows.some(row => (row.kind === 'space' || row.meeting) && !sheet.isUnused(draft,row));
      const lines = [includeKind ? [...columns,'Tipo de fila'] : columns];
      for (const row of draft.rows) {
        if (!row.title && !row.context && !row.comment && !row.segments.some(s=>s.start || s.end)) continue;
        const values = columns.map((_,col)=>exportValue(row,col));
        if (includeKind) values.push(clipboardRowType(row));
        lines.push(values);
      }
      return asTSV(lines);
    }

    function copySelection(event) {
      if (pending || busy || editing || !event.clipboardData) return;
      // Al copiar desde una casilla o un resultado, algunos navegadores envían copy al documento.
      const origin=event.target===document.body || event.target===document ? document.activeElement : event.target;
      const cell=origin?.closest?.('[data-col]');
      if (!cell || !tbody.contains(cell)) return;
      const {top,bottom,left,right}=selectedBounds();
      const lines=[];
      for (let r=top;r<=bottom;r++) {
        const line=[];
        for (let c=left;c<=right;c++) line.push(exportValue(draft.rows[r],c,selection ? null : selectedSegment));
        lines.push(line);
      }
      event.clipboardData.setData('text/plain',asTSV(lines));
      if (left === 0 && right === fields.length-1) {
        const rowKinds = draft.rows.slice(top,bottom+1).map(clipboardRowType);
        event.clipboardData.setData('application/x-workhub-row-kinds',JSON.stringify(rowKinds));
      }
      const cells=lines.map(row=>'<tr>'+row.map(s=>'<td style="border:1px solid #c8d4d8;padding:3px 6px;vertical-align:top">'+
        esc(s).replace(/\r\n?|\n/g,'<br style="mso-data-placement:same-cell">')+'</td>').join('')+'</tr>').join('');
      event.clipboardData.setData('text/html','<table style="border-collapse:collapse"><tbody>'+cells+'</tbody></table>');
      event.preventDefault();
    }

    function paste(event) {
      const cell=event.target.closest('[data-col]');
      if (!cell || pending || busy || editing?.cell===cell) return;
      const data=event.clipboardData;
      if (!data) return;
      const col=Number(cell.dataset.col), index=Number(cell.closest('[data-index]').dataset.index);
      const seg=Number(cell.dataset.seg || 0);
      try {
        const raw=data.getData('text/plain');
        let matrix;
        if (raw) {
          try { matrix=sheet.parseTSV(raw); }
          catch (error) { if (/[\t\r\n]/.test(raw)) throw error; matrix=[[raw]]; }
        } else {
          const html=data.getData('text/html');
          if (!html) return;
          const fragment=document.createElement('template');
          fragment.innerHTML=html;
          const table=fragment.content.querySelector('table');
          if (!table) return;
          for (const lineBreak of table.querySelectorAll('br')) lineBreak.replaceWith(document.createTextNode('\n'));
          matrix=[...table.querySelectorAll('tr')].filter(tr=>tr.closest('table')===table).map(tr=>
            [...tr.children].filter(node=>node.matches('td,th')).map(node=>node.textContent));
        }
        if (!matrix.length) return;
        const rowKinds = data.getData('application/x-workhub-row-kinds');
        if (rowKinds && matrix.every(row => row.length === fields.length)) {
          let kinds;
          try { kinds = JSON.parse(rowKinds); } catch { /* Se puede pegar el texto sin metadatos. */ }
          if (Array.isArray(kinds) && kinds.length === matrix.length &&
              kinds.every(kind => ['Actividad','Reunión','Espacio sin objetivo'].includes(kind))) {
            matrix = [[...columns,'Tipo de fila'],...matrix.map((row,i) => [...row,kinds[i]])];
          }
        }
        event.preventDefault();
        if (col===6) { feedback('La duración se calcula con las horas de los tramos.'); return; }
        const first=matrix[0];
        const planHeader=/^actividad(?:es)?$/i.test(first[0].trim());
        const hasPlanHeader=planHeader && /^contexto$/i.test(first[1]?.trim()||'');
        const fullHeader=[8,9].includes(first.length) && /^estado$/i.test(first[0].trim());
        const isPlan=hasPlanHeader || (col===1 && (matrix.length>1 || first.length>1) &&
          matrix.every(line=>line.length<=(mode==='plan'?3:2)));
        if (isPlan) {
          const rows=sheet.readPlan(matrix);
          if (!rows.length) { feedback('El bloque pegado no contiene actividades.'); return; }
          select(index,seg);
          insertPlan(rows,sheet.isUnused(draft,selectedRow()) ? index : index+1); return;
        }
        if (fullHeader && mode==='plan') { mode='full'; refreshControls(); }
        if (mode==='plan' && col===2 && matrix.some(line=>line.length>1)) {
          throw new Error('Selecciona Actividad para insertar un plan o Registro completo para pegar más columnas.');
        }
        const vertical=[2,7].includes(col) && matrix.length>1 && matrix.every(line=>line.length===1);
        const count=vertical ? sheet.pasteTextColumn(draft,index,col,matrix) : sheet.paste(draft,index,col,matrix,seg);
        selected=index; selectedSegment=seg; drawTable({col,seg});
        feedback(count===1?'Una fila pegada en la hoja.':count+' filas pegadas en la hoja.');
      } catch (err) { event.preventDefault(); feedback(err.message || 'No se pudo pegar el contenido.',true); }
    }

    function activate(event) {
      const button = event.target.closest('[data-act]');
      if (!button || busy) return;
      const key = button.dataset.act;
      if (pending && key !== 'keep' && key !== 'discard') return;
      if (menu.open) menu.open = false;
      if (key === 'undo' || key === 'redo') { stepHistory(key); return; }
      if (key === 'save') { save(); return; }
      if (key === 'cancel') { requestClose(); return; }
      if (key === 'jump-group') {
        const group = document.getElementById(button.getAttribute('aria-controls'));
        const list = group.parentElement;
        const scroller = window.getComputedStyle(list).overflowY === 'visible' ? extra : list;
        scroller.scrollTop += group.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop;
        group.querySelector('h3').focus({preventScroll:true});
        return;
      }
      if (key === 'edit-cell') {
        const cell=focusCell(selected,lastColumn,selectedSegment);
        if (editing) finishEdit();
        else if (cell) startEdit(cell,'end');
        return;
      }
      if (key === 'mode-plan' || key === 'mode-full') {
        clearSelection();
        mode=key==='mode-full' ? 'full' : 'plan';
        try { localStorage.setItem('workhub:sheet-mode',mode); } catch { /* Mantener el modo en esta hoja. */ }
        refreshControls(); focusCell(selected); return;
      }
      if (key === 'keep') { hideConfirm(); focusCell(selected,lastColumn,selectedSegment,true); return; }
      if (key === 'discard') {
        const operation = pending, rows=removal; hideConfirm();
        if (operation === 'discard') { dialog.close(); return; }
        if (operation === 'remove-segment') {
          selectedRow().segments.splice(selectedSegment,1); selectedSegment = 0;
        } else {
          draft.rows.splice(rows.top,rows.bottom-rows.top+1);
          if (!draft.rows.length) draft.rows.push(sheet.newRow(draft));
          selected = Math.min(rows.top,draft.rows.length-1); selectedSegment = 0;
        }
        drawTable({col:lastColumn}); feedback(); return;
      }
      if (key === 'append' || key === 'append-bottom') { appendActivity(); return; }
      if (key === 'add-space') { addSpace(); return; }
      if (key === 'between') { newAt(Number(button.closest('[data-index]').dataset.index)+1); return; }
      if (key === 'insert-before' || key === 'insert-after') { newAt(selected+(key==='insert-after'?1:0)); return; }
      if (key === 'remove' || key === 'remove-segment') { showConfirm(key); return; }
      if (key === 'up' || key === 'down') {
        const to = selected+(key==='up'?-1:1);
        if (to<0 || to>=draft.rows.length) return;
        if (!sheet.moveRow(draft,selectedRow().id,to-selected)) return;
        selected=to;
        drawTable({col:1}); feedback(); return;
      }
      if (key === 'row') {
        const rowIndex=Number(button.closest('[data-index]').dataset.index);
        clearSelection(); focusCell(rowIndex); selectBand('row'); return;
      }
      if (key === 'details' || key === 'reuse' || key === 'vacations' || key === 'hide-extra') {
        const previousPanel=panel;
        panel = key === 'hide-extra' || panel === key ? '' : key;
        reuseRequest++;
        if (panel === 'reuse') { reuseIds.clear(); void loadReuseSources(); }
        else { teamView = null; reuseTeams = []; drawPanel(); }
        refreshControls();
        if (panel==='vacations') (extra.querySelector('[data-vacation-date]') || extra.querySelector('[data-vacation-add]')).focus();
        else if (key==='hide-extra' && previousPanel==='vacations') btn('vacations').focus();
        else if (key==='hide-extra') focusCell(selected);
        return;
      }
      if (key === 'reuse-day') {
        const day=button.dataset.sourceDay;
        if (reuseTeamId || !model.isDate(day) || day>=draft.date) return;
        sourceDate=day; pickedDate=day; reuseIds.clear();
        drawPanel();
        extra.querySelector('[data-reuse-date]').focus({preventScroll:true});
        return;
      }
      if (key === 'reuse-refresh') {
        if (reuseTeamId) void loadTeamDay();
        else void loadReuseSources();
        return;
      }
      if (key === 'add-segment') {
        const row = selectedRow();
        if (!row.segments.length) row.segments.push({start:'',end:''});
        else if (row.segments.at(-1).start || row.segments.at(-1).end) row.segments.push({start:'',end:''});
        selectedSegment = row.segments.length-1;
        drawTable({col:4,seg:selectedSegment}); feedback(); return;
      }
      if (key === 'timer') { timerAction(); return; }
      if (key === 'copy-sheet') {
        const text = sheetTSV();
        const copy = async () => {
          if (window.navigator.clipboard?.writeText) {
            try { await window.navigator.clipboard.writeText(text); feedback('Hoja copiada para Excel.'); return; }
            catch { /* Copia por selección al abrir archivos locales. */ }
          }
          const area = document.createElement('textarea');
          area.value = text; area.className = 'jsheet-copy'; dialog.appendChild(area); area.select();
          let success = false;
          try { success = document.execCommand('copy'); } catch { success = false; }
          area.remove();
          feedback(success ? 'Hoja copiada para Excel.' : 'El navegador no permitió copiar la hoja.',!success);
        };
        copy(); return;
      }
      if (key === 'copy-rows') {
        if (reuseTeamId) { void addTeamRows(); return; }
        const working = workingState(), before = working.tasks.length;
        model.reuseActivities(working,sourceDate,draft.date,reuseIds);
        finishReuse(working.tasks.slice(before));
      }
    }

    function finishReuse(copies) {
      if (copies.length) {
        if (sheet.isUnused(draft,draft.rows.at(-1))) draft.rows.pop();
        selected = draft.rows.length;
        draft.rows.push(...copies); selectedSegment=0;
      }
      reuseRequest++; teamView = null; reuseIds.clear(); panel=''; drawPanel(); drawTable({col:1});
      feedback(copies.length + (copies.length===1?' fila añadida.':' filas añadidas.'));
    }

    async function addTeamRows() {
      if (!teamView || teamLoading || !reuseIds.size || !personalSession()) return;
      const request = ++reuseRequest, previous = teamView, teamId = reuseTeamId;
      const chosen = new Set(reuseIds);
      teamLoading = true; drawPanel();
      try {
        const fresh = await readTeamDay(teamId,sourceDate);
        if (!activeRequest(request)) return;
        teamLoading = false; teamView = fresh;
        if (pending || busy || ctx.canEdit?.() === false) { drawPanel(); return; }
        const candidates = sheet.reusableTeamRecords(fresh,ownerId,draft.rows,sourceDate).filter(item => chosen.has(item.record.id) && !item.reason);
        const versions = new Map(previous.records.map(record => [record.id,record.version]));
        if (candidates.length !== chosen.size || candidates.some(({record}) => record.version !== versions.get(record.id))) {
          reuseIds.clear(); drawPanel();
          feedback('El historial cambió. Revisa las actividades del equipo y vuelve a seleccionar.',true);
          return;
        }
        finishReuse(candidates.map(({record}) => sheet.continueTeamRecord(ctx.state,draft.date,teamId,record)));
      } catch {
        if (!activeRequest(request)) return;
        teamLoading = false; teamView = null; reuseIds.clear();
        reuseError = 'No se pudo comprobar el acceso a las actividades del equipo.'; drawPanel();
      }
    }

    function tabOrder(index) {
      if (mode==='plan') return [[1,0],[2,0]];
      const sequence=[[0,0],[1,0],[2,0],[3,0]];
      const count=Math.max(1,draft.rows[index].segments.length);
      for (let i=0;i<count;i++) sequence.push([4,i],[5,i]);
      sequence.push([7,0]);
      return sequence;
    }

    function moveTab(event,row,col,seg) {
      const order=tabOrder(row), direction=event.shiftKey?-1:1;
      const position=col===6 ? order.length-1 : order.findIndex(([c,i])=>c===col && i===seg);
      const relative=col===6 && direction>0 ? order.length-1 : position+direction;
      if (relative<0 && row===0) return;
      event.preventDefault();
      if (relative>=0 && relative<order.length) { focusCell(row,...order[relative]); return; }
      const next=row+direction;
      if (next===draft.rows.length) {
        if (sheet.isUnused(draft,draft.rows[row])) { btn('append-bottom').focus(); return; }
        newAt(next);
      }
      const nextOrder=tabOrder(next);
      focusCell(next,...(direction>0?nextOrder[0]:nextOrder.at(-1)));
    }

    function moveVertical(row,col,seg,step,extend) {
      const timed=col===4 || col===5;
      const count=Math.max(1,draft.rows[row].segments.length);
      if (timed && seg+step>=0 && seg+step<count) { focusCell(row,col,seg+step); return; }
      const next=row+step;
      if (next<0) return;
      if (next>=draft.rows.length) {
        if (extend) { sheet.insertRow(draft,next); selected=next; selectedSegment=0; drawTable({col}); }
        return;
      }
      const last=timed && step<0 ? Math.max(0,draft.rows[next].segments.length-1) : 0;
      focusCell(next,col,last);
    }

    function moveAcrossData(key,row,col,seg,jump,extend) {
      const vertical=key==='ArrowDown' || key==='ArrowUp';
      const step=key==='ArrowDown' || key==='ArrowRight' ? 1 : -1;
      if (!jump && !extend && vertical) {
        clearSelection(); moveVertical(row,col,seg,step,false); return;
      }
      const start=vertical ? row : col;
      const limit=vertical ? (step>0 ? draft.rows.length-1 : 0) : (step>0 ? finalColumn() : firstColumn());
      const filled=pos=>{
        const r=vertical ? pos : row, c=vertical ? col : pos;
        const item=draft.rows[r];
        // La fila de captura vacía tiene valores predeterminados que no forman parte de los datos.
        if ([0,3,6].includes(c) && !item.title && sheet.isUnused(draft,item)) return false;
        return Boolean(cellText(item,c).trim());
      };
      let pos=start;
      if (pos!==limit) {
        pos+=step;
        if (jump) {
          if (filled(start) && filled(pos)) {
            while (pos!==limit && filled(pos+step)) pos+=step;
          } else {
            while (pos!==limit && !filled(pos)) pos+=step;
          }
        }
      }
      const end={row:vertical ? pos : row,col:vertical ? col : pos};
      if (extend) {
        const kind=(vertical && selection?.kind==='row') || (!vertical && selection?.kind==='column') ? selection.kind : 'range';
        setSelection(selection?.anchor || {row,col},end,kind);
      } else clearSelection();
      focusCell(end.row,end.col,seg,extend);
    }

    function clearSelectedCells() {
      const range = selection;
      const bounds = selectedBounds();
      if (bounds.left === 6 && bounds.right === 6) {
        feedback('La duración se calcula con las horas de los tramos.');
        return;
      }
      finishEdit();
      sheet.clearCells(draft,bounds,range ? null : selectedSegment);
      drawTable({col:lastColumn,seg:selectedSegment});
      if (range) setSelection(range.anchor,range.end,range.kind);
    }

    function keyboard(event) {
      const key=event.key, command=event.ctrlKey || event.metaKey;
      const removeShortcut=command && !event.altKey && (key==='-' || key==='Subtract' || event.code==='NumpadSubtract');
      if (pending && removeShortcut) { event.preventDefault(); return; }
      if (event.target.closest('.jsheet-vacations')) {
        if (command && key.toLowerCase()==='s') { event.preventDefault(); save(); }
        return;
      }
      if (event.isComposing || event.keyCode===229) {
        // An IME can start with a Process key while the selected cell is read-only.
        const field = event.target.closest('textarea[data-col]');
        if (field && !editing && !pending && !busy) startEdit(field,'replace');
        return;
      }
      if (!pending && !busy && command && !event.altKey &&
          !event.target.closest('.jsheet-confirm')) {
        const character = key.toLowerCase();
        if (character === 'z' || (character === 'y' && !event.shiftKey)) {
          event.preventDefault();
          stepHistory(character === 'z' && !event.shiftKey ? 'undo' : 'redo');
          return;
        }
      }
      if (event.target.closest('.jsheet-extra,.jsheet-menu,.jsheet-keys,.jsheet-confirm')) return;
      if (command && key.toLowerCase()==='s' && !event.altKey) { event.preventDefault(); finishEdit(); save(); return; }
      const cell=event.target.closest('[data-col]');
      if (!cell || pending || busy) return;
      const row=Number(cell.closest('[data-index]').dataset.index);
      const col=Number(cell.dataset.col), seg=Number(cell.dataset.seg || 0);
      const clearKey = key==='Delete' || (commandKey==='⌘' && key==='Backspace');
      if (clearKey && !command && !event.altKey && !event.shiftKey &&
          !(editing?.cell === cell && cell.tagName === 'TEXTAREA')) {
        event.preventDefault();
        clearSelectedCells();
        return;
      }
      if (key==='F2') {
        event.preventDefault();
        if (editing) finishEdit();
        else startEdit(cell,'end');
        if (cell.matches('output')) feedback('La duración se calcula con las horas de los tramos.');
        return;
      }
      if (key==='Escape' && (editing || selection)) {
        event.preventDefault(); event.stopPropagation(); finishEdit(true); clearSelection(); return;
      }
      if (event.altKey && key==='Enter' && !command && cell.tagName==='TEXTAREA') {
        event.preventDefault(); startEdit(cell,'end');
        if (cell.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertLineBreak'}))) {
          cell.setRangeText('\n',cell.selectionStart,cell.selectionEnd,'end');
          cell.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertLineBreak'}));
        }
        return;
      }
      if (key==='Enter' && command && !event.altKey) {
        event.preventDefault(); finishEdit(); newAt(row+(event.shiftKey?0:1)); return;
      }
      if (!editing && !event.altKey && command && (key==='+' || event.code==='NumpadAdd' || (event.shiftKey && (key==='=' || event.code==='Equal')))) {
        event.preventDefault(); newAt(row); return;
      }
      if (!editing && removeShortcut) { event.preventDefault(); showConfirm('remove'); return; }
      if (!editing && event.shiftKey && !command && !event.altKey && (key===' ' || event.code==='Space')) {
        event.preventDefault(); selectBand('row'); return;
      }
      if (!editing && command && !event.shiftKey && !event.altKey && (key===' ' || event.code==='Space')) {
        event.preventDefault(); selectBand('column'); return;
      }
      if (key==='Tab' && !command && !event.altKey) { finishEdit(); clearSelection(); moveTab(event,row,col,seg); return; }
      if (key==='Enter' && !command && !event.altKey) {
        event.preventDefault(); finishEdit(); clearSelection(); moveVertical(row,col,seg,event.shiftKey?-1:1,true); return;
      }
      if (editing || event.altKey) {
        if (key.startsWith('Arrow') || ['Home','End','PageUp','PageDown'].includes(key) || (command && key.toLowerCase() === 'a')) history.split();
        return;
      }
      if (['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(key)) {
        event.preventDefault(); moveAcrossData(key,row,col,seg,command,event.shiftKey); return;
      }
      if (command) return;
      if (Array.from(key).length===1 || key==='Dead') {
        if (cell.tagName==='TEXTAREA') startEdit(cell,'replace');
        else if (cell.type==='time' || cell.tagName==='SELECT') startEdit(cell);
        else if (cell.type==='checkbox' && key===' ') clearSelection();
      }
    }

    dialog.addEventListener('focusin',event=>{
      const cell=event.target.closest('[data-col]');
      if (editing && editing.cell!==cell && !event.target.closest('[data-act="edit-cell"]')) finishEdit();
      if (cell) {
        lastColumn=Number(cell.dataset.col);
        btn('edit-cell').disabled=lastColumn===6;
        if (!keepingSelection) clearSelection();
        select(Number(cell.closest('[data-index]').dataset.index),Number(cell.dataset.seg || 0));
        updateTip();
      }
    });
    // Keep native focus and the resize grip on a single click. The read-only
    // textarea tracks its insertion position without showing a caret or keyboard.
    const cellAt = target => target.closest('[data-col]') || target.closest('td')?.querySelector('[data-col]');
    const fieldAt = target => {
      const field = cellAt(target);
      return field?.tagName === 'TEXTAREA' ? field : null;
    };
    const openTextAt = (field,target) => {
      if (!field || editing?.cell === field) return;
      field.focus({preventScroll:true});
      startEdit(field,field === target ? 'keep' : 'end');
      if (field.selectionStart !== field.selectionEnd) field.setSelectionRange(field.selectionEnd,field.selectionEnd);
    };
    dialog.addEventListener('mousedown',event=>{
      const field = fieldAt(event.target);
      if (field && !pending && !busy && event.button === 0 && event.detail === 2 && editing?.cell !== field) {
        // A native double click highlights a word. Keep the precise insertion point
        // selected by the first click instead, so the first typed letter inserts.
        event.preventDefault();
        openTextAt(field,event.target);
      }
    });
    dialog.addEventListener('dblclick',event=>{
      if (pending || busy) return;
      const field = fieldAt(event.target);
      if (field) openTextAt(field,event.target);
    });
    let lastTap = null;
    dialog.addEventListener('pointerdown',event=>{
      const cell = cellAt(event.target);
      if (!cell || pending || busy) return;
      clearSelection();
      if (editing?.cell === cell) history.split();
      else if (event.button === 0 && (cell.tagName === 'SELECT' || cell.type === 'time')) {
        // Dejar que el navegador abra el selector y coloque el foco en la parte de la hora pulsada.
        startEdit(cell);
      }
    });
    dialog.addEventListener('click',event=>{
      const cell = cellAt(event.target);
      if (!cell || pending || busy) { lastTap = null; return; }
      if (document.activeElement !== cell) cell.focus({preventScroll:true});
      // iOS may report a pair of taps as two independent clicks.
      const touch = event.pointerType === 'touch' && event.detail;
      const twice = event.detail === 2 || (touch && lastTap?.cell === cell &&
        event.timeStamp-lastTap.time < 480 && Math.hypot(event.clientX-lastTap.x,event.clientY-lastTap.y) < 18);
      lastTap = touch && !twice ? {cell,time:event.timeStamp,x:event.clientX,y:event.clientY} : null;
      if (cell.tagName === 'TEXTAREA') {
        if (twice) openTextAt(cell,event.target);
        return;
      }
      if (cell.type === 'checkbox') {
        // Al pulsar el espacio libre de la celda, ejecutar una sola activación nativa.
        if (event.target !== cell) cell.click();
        return;
      }
      if (cell.tagName === 'SELECT' || cell.type === 'time') {
        startEdit(cell);
        if (event.target !== cell && cell.showPicker) {
          try { cell.showPicker(); } catch { /* El control sigue disponible con el teclado. */ }
        }
      }
    });
    dialog.addEventListener('beforeinput',event=>{
      const cell=event.target.closest('textarea[data-col]');
      if (!cell || pending || busy) return;
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        if (event.cancelable) { event.preventDefault(); stepHistory(event.inputType === 'historyUndo' ? 'undo' : 'redo'); }
        return;
      }
      if (editing || event.isComposing) {
        if (editing?.cell === cell) {
          editing.beforeInput = focusPosition();
          if (editing.replaceSelected) {
            delete editing.beforeInput.caret;
            editing.replaceSelected = false;
          }
        }
        if (cell.selectionStart !== cell.selectionEnd) history.split();
        return;
      }
      if (event.inputType==='insertText' || event.inputType==='insertReplacementText') startEdit(cell,'replace');
    });
    dialog.addEventListener('compositionstart',event=>{
      const cell=event.target.closest('textarea[data-col]');
      if (cell && !editing && !pending && !busy) startEdit(cell);
    });
    dialog.addEventListener('click',trackCommand(activate));
    dialog.addEventListener('input',event=>{
      if (event.target.matches('[data-reuse-search]')) { reuseFilter = event.target.value; filterReuseCards(); }
      if (event.target.matches('textarea[data-col],input[type=time][data-col]')) readCell(event.target,event);
    });
    dialog.addEventListener('change',trackCommand(updateField));
    dialog.addEventListener('paste',trackCommand(paste));
    document.addEventListener('copy',copySelection);
    dialog.addEventListener('keydown',trackCommand(keyboard));
    dialog.addEventListener('cancel',event=>{
      event.preventDefault();
      if (busy) return;
      if (pending) { hideConfirm(); focusCell(selected,lastColumn,selectedSegment,true); }
      else if (menu.open) menu.open=false;
      else if ($('.jsheet-keys').open) $('.jsheet-keys').open=false;
      else requestClose();
    });
    const warnBeforeReload = event => {
      if (!dialog.open || !dirty()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    function teamAccessChanged(event) {
      if (panel !== 'reuse' || !dialog.open || busy || pending) return;
      if (!reuseTeamId || !event.detail?.teamId || event.detail.teamId === reuseTeamId) {
        reuseIds.clear(); void loadReuseSources();
      }
    }
    window.addEventListener('workance:teams-changed',teamAccessChanged);
    window.addEventListener('beforeunload',warnBeforeReload);
    dialog.addEventListener('close',()=>{
      document.removeEventListener('copy',copySelection);
      window.removeEventListener('beforeunload',warnBeforeReload);
      window.removeEventListener('workance:teams-changed',teamAccessChanged);
      currentDialog=null; dialog.remove();
      const returnTo = options.returnFocus?.() || (trigger?.isConnected ? trigger : document.querySelector('.jd-view [data-edit-day]'));
      returnTo?.focus({preventScroll:true});
    },{once:true});
    drawTable();
    dialog.showModal();
    focusCell(selected,1);
  }

  window.JSheet = {open};
})();
