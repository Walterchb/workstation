/* Los períodos se editan en el mismo borrador que la jornada. */
(() => {
  'use strict';
  function create(state,date,onChange) {
    const model=window.JModel, esc=window.JUI.esc;
    const baseline=(state.vacations || []).map(period=>({...period}));
    const draft={vacations:baseline.map(period=>({...period}))};
    const encoded=JSON.stringify(baseline);
    const autoEnd=new Set();
    const changed=()=>JSON.stringify(draft.vacations)!==encoded;

    function render(host) {
      host.innerHTML='<section class="jsheet-vacations" aria-labelledby="jsheet-vacations-title">'+
        '<div class="jsheet-extra-head"><h3 id="jsheet-vacations-title">Períodos de vacaciones</h3>'+
        '<button type="button" data-act="hide-extra" aria-label="Cerrar períodos de vacaciones">Cerrar</button></div>'+
        '<p class="jsheet-vacation-help">Ambos días están incluidos. Los cambios se aplican con «Guardar jornada».</p>'+
        '<div class="jsheet-vacation-list">'+draft.vacations.map((period,index)=>
          '<div class="jsheet-vacation-row" data-vacation-index="'+index+'" role="group" aria-label="Período '+(index+1)+'">'+
            '<label>Desde<input type="date" required min="0001-01-01" max="9999-12-31" data-vacation-date="from" value="'+esc(period.from)+'"></label>'+
            '<label>Hasta<input type="date" required min="'+esc(period.from || '0001-01-01')+'" max="9999-12-31" data-vacation-date="to" value="'+esc(period.to)+'"></label>'+
            '<button type="button" data-vacation-remove aria-label="Quitar período '+(index+1)+'">Quitar</button></div>'
        ).join('')+'</div><button type="button" data-vacation-add>'+window.JUI.icon('plus',14)+'Añadir período</button></section>';

      const add=host.querySelector('[data-vacation-add]');
      add.onclick=()=>{
        const covered=model.vacationAt(draft,date);
        const start=covered?'':date;
        const period={id:model.id(),from:start,to:start};
        draft.vacations.push(period);autoEnd.add(period.id);
        render(host);onChange();
        host.querySelector('.jsheet-vacation-row:last-child [data-vacation-date="from"]').focus();
      };
      for (const row of host.querySelectorAll('[data-vacation-index]')) {
        const index=Number(row.dataset.vacationIndex), period=draft.vacations[index];
        const from=row.querySelector('[data-vacation-date="from"]'), to=row.querySelector('[data-vacation-date="to"]');
        for (const control of [from,to]) {
          const update=()=>{
            const key=control.dataset.vacationDate;
            if (period[key]===control.value) return;
            period[key]=control.value;
            if (key==='from') {
              to.min=period.from || '0001-01-01';
              if (autoEnd.has(period.id)) to.value=period.to=period.from;
            } else autoEnd.delete(period.id);
            onChange();
          };
          control.oninput=update;
          control.onchange=update;
        }
        row.querySelector('[data-vacation-remove]').onclick=()=>{
          draft.vacations.splice(index,1);autoEnd.delete(period.id);
          render(host);onChange();
          const next=host.querySelectorAll('[data-vacation-date="from"]');
          (next[Math.min(index,next.length-1)] || host.querySelector('[data-vacation-add]')).focus();
        };
      }
    }
    return {render,changed,includesDay:()=>Boolean(model.vacationAt(draft,date)),
      apply(state) { if (changed()) model.applyVacationChanges(state,baseline,draft.vacations); }};
  }
  window.JSheetVacations={create};
})();
