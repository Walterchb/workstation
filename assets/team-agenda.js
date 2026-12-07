/* Horario compartido. Cada integrante conserva su columna y todos usan el mismo reloj. */
(() => {
  'use strict';
  const names = new Intl.Collator('es-PE', {sensitivity:'base'});
  const esc = value => window.JUI.esc(String(value ?? ''));
  function compareMembers(a,b) {
    return names.compare(a.name,b.name) || a.id.localeCompare(b.id);
  }
  function byMember(tasks) {
    const members = new Map();
    for (const task of tasks) {
      const id = task.workspaceAuthorId || '';
      if (!members.has(id)) members.set(id,{id,name:task.workspaceAuthor || 'Integrante',tasks:[]});
      members.get(id).tasks.push(task);
    }
    return [...members.values()].sort(compareMembers);
  }

  // Los registros sin cierre de días anteriores son marcas de inicio. Reserva un
  // espacio visual para la marca sin atribuirle una duración en el registro.
  const visualEnd = entry => Math.max(entry.start+.25,entry.end);
  function compareEntries(a,b) {
    return a.start-b.start || b.end-a.end || names.compare(a.task.title,b.task.title) ||
      a.task.id.localeCompare(b.task.id) || a.index-b.index;
  }
  function layout(tasks,entries,compact) {
    const members = byMember(tasks);
    const grouped = new Map(members.map(member=>[member.id,[]]));
    const low = entries.reduce((min,e)=>Math.min(min,Math.floor(e.start/60)*60),8*60);
    const high = entries.reduce((max,e)=>Math.max(max,Math.ceil(visualEnd(e)/60)*60),low+60);
    const times = new Set(), ticks = [];
    for (let t=low;t<=high;t+=60) { times.add(t);ticks.push(t); }
    for (const entry of entries) {
      const end = visualEnd(entry);
      times.add(entry.start);times.add(end);
      grouped.get(entry.task.workspaceAuthorId || '').push(entry);
    }

    // Todos comparten las mismas líneas horarias. El navegador puede ampliar
    // cada intervalo al envolver el texto, incluso después de cambiar de ancho.
    const boundaries = [...times].sort((a,b)=>a-b);
    const lineAt = new Map(boundaries.map((time,i)=>[time,i+1]));
    const hourHeight = compact ? 44 : 64;
    const rows = boundaries.slice(1).map((time,i)=>{
      const pixels = (time-boundaries[i])*hourHeight/60;
      return 'minmax('+pixels.toFixed(3)+'px,auto)';
    }).join(' ');

    for (const member of members) {
      const ends = [];
      member.slots = grouped.get(member.id).sort(compareEntries).map(entry=>{
        let lane = ends.findIndex(end=>end<=entry.start);
        if (lane<0) lane=ends.length;
        const end = visualEnd(entry);
        ends[lane]=end;
        return {entry,lane,startLine:lineAt.get(entry.start),endLine:lineAt.get(end)};
      });
      member.lanes = Math.max(1,ends.length);
      member.unplaced = member.tasks.filter(task=>!task.segments.length);
    }
    return {members,ticks:ticks.map(time=>({time,line:lineAt.get(time)})),rows};
  }

  function renderDay(tasks,entries,{filtered,density,hourLabel,paint,groupFor,goals,entryRange}) {
    if (!tasks.length) return '<p class="wta-empty">'+(filtered?'Ninguna actividad coincide con los filtros de este día.':'Aún no hay actividades compartidas para este día.')+'</p>';
    const {members,ticks,rows} = layout(tasks,entries,density==='compact');
    const columns = ['3.4rem',...members.map(member=>'minmax('+member.lanes*9.5+'rem,'+member.lanes+'fr)')].join(' ');
    const header = members.map(member=>'<h3 class="wta-member-name" data-member-id="'+esc(member.id)+'">'+esc(member.name)+'</h3>').join('');
    const tickLabels = ticks.map((tick,index)=>{
      const last = index===ticks.length-1;
      return '<span class="wta-tick'+(last?' wta-last':'')+'" style="grid-row:'+(last?tick.line-1:tick.line)+'"><time>'+hourLabel(tick.time)+'</time></span>';
    }).join('');
    const rules = ticks.slice(0,-1).map(tick=>'<i aria-hidden="true" class="wta-rule" style="grid-row:'+tick.line+'"></i>').join('');
    function slotButton({entry,lane,startLine,endLine},member) {
      const task = entry.task;
      const range = entryRange(entry);
      const sequence = entry.count>1 ? ' · '+entry.index+'/'+entry.count : '';
      const label = [task.title,member.name,range,entry.count>1?'Tramo '+entry.index+' de '+entry.count:'',entry.goal?.title,task.context].filter(Boolean).join(' · ');
      const style = 'grid-row:'+startLine+'/'+endLine+';grid-column:'+(lane+1)+';'+paint(entry.goal);
      return '<button type="button" class="wta-slot'+(entry.segment.end?'':' wta-open')+'" data-jd-detail data-id="'+esc(task.id)+'" data-place="grid" data-segment="'+entry.index+
        '" data-start-minute="'+entry.start+'" data-end-minute="'+entry.end+'" style="'+style+'" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+
        '<strong>'+esc(task.title)+'</strong><small>'+esc(range+sequence)+'</small>'+
        (task.context?'<span class="wta-context">'+window.JMentions.render(task,'context',{inButton:true})+'</span>':'')+'</button>';
    }
    const body = entries.length ? '<div class="wta-day-grid" style="grid-template-rows:'+rows+'"><div class="wta-clock">'+tickLabels+'</div>'+
      members.map(member=>'<div class="wta-day-member" style="--wta-lanes:'+member.lanes+'" role="group" aria-label="'+esc(member.name)+'" data-member-id="'+esc(member.id)+'">'+
        rules+member.slots.map(slot=>slotButton(slot,member)).join('')+'</div>').join('')+'</div>' : '';
    const plans = members.some(member=>member.unplaced.length) ? '<div class="wta-day-plans"><span class="wta-corner">Sin horario</span>'+
      members.map(member=>'<div class="wta-unscheduled" data-member-id="'+esc(member.id)+'" role="group" aria-label="Sin horario, '+esc(member.name)+'">'+
        member.unplaced.map(task=>'<button type="button" class="wta-plan" style="'+paint(groupFor(task,goals))+'" data-jd-detail data-id="'+esc(task.id)+
          '" data-segment="0" data-place="plan" aria-label="'+esc(task.title+' · '+member.name+' · Sin horario')+'">'+esc(task.title)+'</button>').join('')+'</div>').join('')+'</div>' : '';
    return '<section class="wta-day" aria-label="Horario por integrante"><div class="wta-board" tabindex="0" role="region" aria-label="Comparar horarios por integrante"><div class="wta-columns" style="--wta-columns:'+columns+
      ';min-width:'+ (3.4+members.reduce((sum,m)=>sum+m.lanes*9.5,0))+'rem"><div class="wta-day-head"><span class="wta-corner">'+(entries.length?'Hora':'')+'</span>'+
      header+'</div>'+body+plans+'</div></div></section>';
  }
  function readonlyFields(task,description=task.title) {
    const status = esc(task.status || '—');
    return {
      status:'<span class="jd-status-readonly" data-status="'+status+'">'+status+'</span>',
      done:'<span class="jd-done jd-done-readonly" role="checkbox" aria-readonly="true" aria-checked="'+Boolean(task.done)+'" aria-label="Hecho: '+esc(description)+'"></span>'
    };
  }
  function renderList(tasks,entries,{activityRow,columnTitles,groupFor,goals,filtered}) {
    const members = byMember(tasks);
    const assigned = new Map(members.map(member=>[member.id,[]]));
    for (const entry of entries) assigned.get(entry.task.workspaceAuthorId || '').push(entry);
    const groups = members.map(member=>{
      const scheduled = assigned.get(member.id).sort(compareEntries);
      const unplaced = member.tasks.filter(task=>!task.segments.length);
      return '<section class="wta-list-group" data-member-id="'+esc(member.id)+'"><h3>'+esc(member.name)+'<small>'+member.tasks.length+
        (member.tasks.length===1?' registro':' registros')+'</small></h3><ol class="jd-readable-list">'+
        scheduled.map(entry=>activityRow(entry.task,entry,entry.goal,false)).join('')+
        unplaced.map(task=>activityRow(task,null,groupFor(task,goals),false)).join('')+'</ol></section>';
    }).join('');
    return '<section class="jd-list-view" aria-label="Lista por integrante"><div class="jd-list-scroll" role="region" tabindex="0" aria-label="Registros por integrante y hora"><div class="jd-list-canvas"><div class="jd-list-head" aria-hidden="true">'+columnTitles()+'</div>'+
      (groups || '<p class="jd-list-empty">'+(filtered?'Ninguna actividad coincide con los filtros de este día.':'Aún no hay actividades compartidas para este día.')+'</p>')+'</div></div></section>';
  }
  window.JTeamAgenda=Object.freeze({byMember,compareMembers,layout,renderDay,renderList,readonlyFields});
})();
