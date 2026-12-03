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
    const ending = new Map();
    for (let t=low;t<=high;t+=60) { times.add(t);ticks.push(t); }
    for (const entry of entries) {
      const end = visualEnd(entry);
      times.add(entry.start);times.add(end);
      if (!ending.has(end)) ending.set(end,[]);
      ending.get(end).push(entry.start);
      grouped.get(entry.task.workspaceAuthorId || '').push(entry);
    }

    // Une sola escala elástica evita que tramos de un minuto se tapen entre sí.
    const y = new Map();
    const minHeight = compact ? 30 : 38;
    const hourHeight = compact ? 44 : 64;
    let previous = low, top = 0;
    for (const time of [...times].sort((a,b)=>a-b)) {
      top += (time-previous)*hourHeight/60;
      for (const start of ending.get(time) || []) top = Math.max(top,y.get(start)+minHeight);
      y.set(time,top);previous=time;
    }

    for (const member of members) {
      const ends = [];
      member.slots = grouped.get(member.id).sort(compareEntries).map(entry=>{
        let lane = ends.findIndex(end=>end<=entry.start);
        if (lane<0) lane=ends.length;
        const end = visualEnd(entry);
        ends[lane]=end;
        return {entry,lane,top:y.get(entry.start),height:y.get(end)-y.get(entry.start)};
      });
      member.lanes = Math.max(1,ends.length);
      member.unplaced = member.tasks.filter(task=>!task.segments.length);
    }
    return {members,ticks:ticks.map(time=>({time,top:y.get(time)})),height:y.get(high)};
  }

  function renderDay(tasks,entries,{filtered,density,hourLabel,paint,groupFor,goals,entryRange}) {
    if (!tasks.length) return '<p class="wta-empty">'+(filtered?'Ninguna actividad coincide con los filtros de este día.':'Aún no hay actividades compartidas para este día.')+'</p>';
    const {members,ticks,height} = layout(tasks,entries,density==='compact');
    const columns = ['3.4rem',...members.map(member=>'minmax('+member.lanes*9.5+'rem,'+member.lanes+'fr)')].join(' ');
    const header = members.map(member=>'<h3 class="wta-member-name" data-member-id="'+esc(member.id)+'">'+esc(member.name)+'</h3>').join('');
    const tickLabels = ticks.map((tick,index)=>'<time class="wta-tick'+(index===ticks.length-1?' wta-last':'')+'" style="top:'+tick.top+'px">'+hourLabel(tick.time)+'</time>').join('');
    const rules = ticks.slice(0,-1).map(tick=>'<i aria-hidden="true" class="wta-rule" style="top:'+tick.top+'px"></i>').join('');
    function slotButton({entry,lane,top,height},member) {
      const task = entry.task;
      const range = entryRange(entry);
      const sequence = entry.count>1 ? ' · '+entry.index+'/'+entry.count : '';
      const label = [task.title,member.name,range,entry.count>1?'Tramo '+entry.index+' de '+entry.count:'',entry.goal?.title,task.context].filter(Boolean).join(' · ');
      const style = 'top:'+top+'px;height:'+height+'px;left:'+100*lane/member.lanes+'%;width:'+100/member.lanes+'%;'+paint(entry.goal);
      return '<button type="button" class="wta-slot'+(entry.segment.end?'':' wta-open')+'" data-jd-detail data-id="'+esc(task.id)+'" data-place="grid" data-segment="'+entry.index+
        '" data-start-minute="'+entry.start+'" data-end-minute="'+entry.end+'" style="'+style+'" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+
        '<strong>'+esc(task.title)+'</strong><small>'+esc(range+sequence)+'</small>'+
        (task.context?'<span class="wta-context">'+window.JMentions.render(task,'context')+'</span>':'')+'</button>';
    }
    const body = entries.length ? '<div class="wta-day-grid" style="height:'+height+'px"><div class="wta-clock">'+tickLabels+'</div>'+
      members.map(member=>'<div class="wta-day-member" role="group" aria-label="'+esc(member.name)+'" data-member-id="'+esc(member.id)+'">'+
        rules+member.slots.map(slot=>slotButton(slot,member)).join('')+'</div>').join('')+'</div>' : '';
    const plans = members.some(member=>member.unplaced.length) ? '<div class="wta-day-plans"><span class="wta-corner">Sin horario</span>'+
      members.map(member=>'<div class="wta-unscheduled" data-member-id="'+esc(member.id)+'" role="group" aria-label="Sin horario, '+esc(member.name)+'">'+
        member.unplaced.map(task=>'<button type="button" class="wta-plan" style="'+paint(groupFor(task,goals))+'" data-jd-detail data-id="'+esc(task.id)+
          '" data-segment="0" data-place="plan" aria-label="'+esc(task.title+' · '+member.name+' · Sin horario')+'">'+esc(task.title)+'</button>').join('')+'</div>').join('')+'</div>' : '';
    return '<section class="wta-day" aria-label="Horario por integrante"><div class="wta-board" tabindex="0" role="region" aria-label="Comparar horarios por integrante"><div class="wta-columns" style="--wta-columns:'+columns+
      ';min-width:'+ (3.4+members.reduce((sum,m)=>sum+m.lanes*9.5,0))+'rem"><div class="wta-day-head"><span class="wta-corner">'+(entries.length?'Hora':'')+'</span>'+
      header+'</div>'+body+plans+'</div></div></section>';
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
  window.JTeamAgenda=Object.freeze({byMember,compareMembers,layout,renderDay,renderList});
})();
