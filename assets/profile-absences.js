/* Ausencias del perfil. Los cambios se confirman con Guardar perfil. */
(() => {
  'use strict';
  const model=window.JModel;
  const {esc,icon}=window.JUI;
  const kinds=[['vacation','Vacaciones'],['leave','Licencia'],['half','Medio día libre']];
  const dateText=date=>model.isDate(date) ? model.formatDate(date,{day:'numeric',month:'short',year:'numeric'}) : '';
  function bind(host,ctx,onChange) {
    const baseline=(ctx.state.vacations || []).map(period=>({...period}));
    const draft=baseline.map(period=>({...period}));
    const snapshot=JSON.stringify(baseline);
    let editing='', enabled=null;
    function rowHTML(period) {
      const id=esc(period.id), isHalf=period.kind==='half';
      const from=dateText(period.from), end=period.from===period.to?'':dateText(period.to);
      const label=esc(model.absenceLabel(period));
      if (enabled && editing===period.id) {
        const options=kinds.map(([key,name])=>'<option value="'+key+'"'+(key===(period.kind || 'vacation')?' selected':'')+'>'+name+'</option>').join('');
        return '<li class="jprofile-absence-form" data-absence-editing="'+id+'"><label>Tipo de ausencia<select data-absence-kind>'+options+'</select></label>'+
          '<label>'+(isHalf?'Fecha':'Desde')+'<input type="date" data-absence-from required min="0001-01-01" max="9999-12-31" value="'+esc(period.from)+'"></label>'+
          (isHalf?'<label>Franja<select data-absence-slot><option value="am">Mañana</option><option value="pm"'+(period.slot==='pm'?' selected':'')+'>Tarde</option></select></label>':
            '<label>Hasta<input type="date" data-absence-to required min="'+esc(period.from || '0001-01-01')+'" max="9999-12-31" value="'+esc(period.to)+'"></label>')+
          '<button type="button" class="jprofile-absence-remove" data-absence-remove="'+id+'">Quitar</button></li>';
      }
      return '<li class="jprofile-absence-row"><div><strong>'+label+'</strong><span>'+esc([from,end].filter(Boolean).join(' – '))+'</span></div>'+
        (enabled?'<button class="icon-btn" type="button" data-absence-edit="'+id+'" aria-label="'+esc('Editar '+model.absenceLabel(period)+' '+from)+'">'+icon('pencil',15)+'</button>':'')+'</li>';
    }
    function render() {
      const list=draft.slice().sort((a,b)=>b.from.localeCompare(a.from) || String(a.slot || '').localeCompare(b.slot || ''));
      host.innerHTML='<div class="jprofile-absence-head"><p>Tus equipos pueden consultar el tipo de ausencia y sus fechas.</p>'+
        (enabled?'<button type="button" class="btn" data-absence-add>'+icon('plus',15)+' Añadir ausencia</button>':'')+'</div>'+
        (list.length?'<ul class="jprofile-absence-list">'+list.map(rowHTML).join('')+'</ul>':'<p class="jprofile-absence-empty">Aún no tienes ausencias registradas.</p>');
    }
    function focusControl(selector) { host.querySelector(selector)?.focus({preventScroll:false}); }
    host.addEventListener('click',event=>{
      if (!ctx.canEdit()) return;
      const button=event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-absence-add')) {
        const from=model.today();
        const period={id:model.id(),kind:'vacation',from,to:from};
        draft.push(period);editing=period.id;
      } else if (button.hasAttribute('data-absence-edit')) {
        editing=button.dataset.absenceEdit;
      } else if (button.hasAttribute('data-absence-remove')) {
        const index=draft.findIndex(period=>period.id===button.dataset.absenceRemove);
        if (index<0) return;
        draft.splice(index,1);editing='';
      } else return;
      render();onChange();focusControl(editing?'[data-absence-kind]':'[data-absence-add]');
    });
    // Reutilizar el mismo input de fecha mientras se escribe conserva el foco y la selección.
    function read(event) {
      if (!ctx.canEdit()) return;
      const field=event.target, period=draft.find(item=>item.id===editing);
      if (!period) return;
      if (field.hasAttribute('data-absence-kind')) {
        if (period.kind===field.value) return;
        period.kind=field.value;
        if (period.kind==='half') {period.to=period.from;period.slot='am';}
        else delete period.slot;
        render();focusControl('[data-absence-kind]');
      } else if (field.hasAttribute('data-absence-slot')) {
        period.slot=field.value;
      } else if (field.hasAttribute('data-absence-from')) {
        const single=period.from===period.to;
        period.from=field.value;
        const to=host.querySelector('[data-absence-to]');
        if (period.kind==='half' || single) {
          period.to=period.from;
          if (to) to.value=period.to;
        }
        if (to) to.min=period.from || '0001-01-01';
      } else if (field.hasAttribute('data-absence-to')) {
        period.to=field.value;
      } else return;
      onChange();
    }
    host.addEventListener('input',read);
    host.addEventListener('change',read);
    return {
      changed:()=>JSON.stringify(draft)!==snapshot,
      setEditable(allowed) {
        if (allowed===enabled) return;
        enabled=allowed;render();
      },
      apply(state) {return model.applyVacationChanges(state,baseline,draft);}
    };
  }
  window.JProfileAbsences={bind};
})();
