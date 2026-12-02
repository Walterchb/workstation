/* La altura pertenece a la vista. El ajuste automático deja intacto el tamaño arrastrado por la persona. */
(() => {
  'use strict';

  function bind(dialog, rowId) {
    const table = dialog.querySelector('.jsheet-table');
    const scroll = dialog.querySelector('.jsheet-scroll');
    const button = dialog.querySelector('[data-fit-rows]');
    const cells = () => table.tBodies[0].querySelectorAll('textarea[data-col]');
    const manual = new Map();
    const cellKeys = new WeakMap();
    const dirty = new Set();
    let expanded = false, frame = 0, measureAll = false;

    // Cada copia comparte la tipografía, padding y ancho exactos de su columna. Se mide fuera del flujo
    // para no colapsar la hoja ni desplazar el cursor al acortar un párrafo.
    function fit(controls) {
      const sizes = [];
      for (const cell of controls) {
        const width = cell.getBoundingClientRect().width;
        if (width) sizes.push({cell, width});
      }
      for (const entry of sizes) {
        const probe = document.createElement('textarea');
        probe.className = 'jsheet-height-probe';
        probe.tabIndex = -1;
        probe.setAttribute('aria-hidden','true');
        probe.style.width = entry.width + 'px';
        probe.value = entry.cell.value;
        entry.cell.parentElement.appendChild(probe);
        entry.probe = probe;
      }
      for (const entry of sizes) {
        const probe = entry.probe;
        entry.height = probe.scrollHeight + probe.offsetHeight - probe.clientHeight;
      }
      for (const {cell,probe,height} of sizes) {
        probe.remove();
        cell.style.setProperty('--jsheet-content-height',height+'px');
      }
      // El control real puede reservar un ancho distinto para el tirador o la barra del sistema.
      // Comprueba el texto ya renderizado, también con tamaños de columna fraccionarios.
      const clipped = [];
      for (const {cell} of sizes) {
        const missing = cell.scrollHeight - cell.clientHeight;
        if (missing > 0) clipped.push([cell,cell.offsetHeight + missing]);
      }
      for (const [cell,height] of clipped) cell.style.setProperty('--jsheet-content-height',height+'px');
    }

    function schedule(cell) {
      if (!expanded) return;
      if (cell) dirty.add(cell);
      else measureAll = true;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (expanded && dialog.open) fit(measureAll ? cells() : dirty);
        dirty.clear();
        measureAll = false;
      });
    }

    // El navegador escribe el height inline al arrastrar el tirador nativo de un textarea.
    // Se vincula a la actividad y columna, incluso si se vuelve a dibujar o se mueve la fila.
    const styles = new MutationObserver(records => {
      for (const {target} of records) {
        const key = cellKeys.get(target);
        if (key && target.style.height) manual.set(key,target.style.height);
      }
    });
    styles.observe(table.tBodies[0],{subtree:true,attributes:true,attributeFilter:['style']});

    function draw() {
      dirty.clear();
      const controls = cells();
      for (const cell of controls) {
        const key = rowId(Number(cell.closest('tr').dataset.index)) + '/' + cell.dataset.col;
        cellKeys.set(cell,key);
        if (manual.has(key)) cell.style.height = manual.get(key);
      }
      if (expanded && dialog.open) fit(controls);
    }

    button.addEventListener('click',() => {
      const headerBottom = table.tHead.getBoundingClientRect().bottom;
      const anchor = scroll.scrollTop > 0 && Array.from(table.tBodies[0].rows)
        .find(row => row.getBoundingClientRect().bottom > headerBottom);
      const offset = anchor ? Math.max(0,headerBottom - anchor.getBoundingClientRect().top) : 0;
      expanded = !expanded;
      dialog.toggleAttribute('data-fit-content',expanded);
      if (expanded) fit(cells());
      button.setAttribute('aria-pressed',String(expanded));
      button.title = expanded ? 'Recuperar las alturas compactas o ajustadas manualmente' : 'Ajustar la altura para leer todo el texto';
      button.innerHTML = window.JUI.icon(expanded ? 'rows-compact' : 'rows-expand',16) + (expanded ? 'Compactar filas' : 'Ampliar filas');
      if (anchor) {
        const box = anchor.getBoundingClientRect();
        scroll.scrollTop += box.top + Math.min(offset,box.height-1) - headerBottom;
      }
    });

    // El ancho de las columnas cambia con la ventana, la barra de desplazamiento y la vista Planificar.
    const columns = new ResizeObserver(() => schedule());
    for (const col of [2,3,8]) columns.observe(table.tHead.rows[0].cells[col]);
    const reflow = () => schedule();
    window.addEventListener('resize',reflow);
    document.fonts?.addEventListener('loadingdone',reflow);
    dialog.addEventListener('close',() => {
      cancelAnimationFrame(frame);
      columns.disconnect();
      styles.disconnect();
      window.removeEventListener('resize',reflow);
      document.fonts?.removeEventListener('loadingdone',reflow);
    },{once:true});
    return {draw, changed:schedule};
  }

  window.JSheetRowSizing = {bind};
})();
