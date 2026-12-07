/* Semana laboral: eje horario personal y semana compartida por integrante y fecha. */
(() => {
  'use strict';
  const model = window.JModel;
  const {esc} = window.JUI;
  const dayStart = 8 * 60;
  const baseHour = 42;
  const maxHour = 96;
  const viewPositions = new Map();

  function range(date) {
    const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
    const start = model.shiftDate(date,-((weekday+6)%7));
    return {start,end:model.shiftDate(start,6)};
  }

  function days(state,date) {
    const {start} = range(date);
    const occupied = new Set(state.tasks.map(task=>task.date));
    return Array.from({length:7},(_,i)=>model.shiftDate(start,i)).filter((day,i)=>i<5 || occupied.has(day) || model.vacationAt(state,day));
  }

  function hour(value) {
    return String(Math.floor(value/60)).padStart(2,'0') + ':' + String(value%60).padStart(2,'0');
  }

  function totalTime(minutes) {
    return Math.floor(minutes/60) + ':' + String(minutes%60).padStart(2,'0');
  }

  function civilLabel(date) {
    return model.formatDate(date,{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  }

  function segmentTime(entry) {
    const range = entry.segment.start + ' – ' + (entry.segment.end || (entry.live ? 'ahora' : 'sin cierre'));
    if (!entry.segment.end && !entry.live) return {range,duration:'',description:range};
    const minutes = entry.end - entry.start;
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    const parts = [];
    if (hours) parts.push(hours + 'h');
    if (remainder || !hours) parts.push(remainder + 'm');
    const description = range + (entry.live ? ', tiempo transcurrido ' : ', duración ') + model.duration(minutes);
    return {range,duration:parts.join(' '),description};
  }

  function timeMarkup(time) {
    return esc(time.range) + (time.duration ? '<span class="jw-time-separator"> | </span><strong>' + time.duration + '</strong>' : '');
  }

  function entryName(entry,day,time) {
    const pieces = [entry.task.title, civilLabel(day), time.description];
    if (entry.count>1) pieces.push('tramo ' + entry.index + ' de ' + entry.count);
    if (entry.goal) pieces.push(entry.goal.title);
    return pieces.join(' · ');
  }

  function identity(id,seg) {
    return 'data-week-detail data-id="' + esc(id) + '" data-segment="' + seg + '" data-place="week"';
  }

  function gather(ctx) {
    const week = range(ctx.date);
    const team = Boolean(ctx.space?.id);
    const visible = days(team ? {tasks:ctx.state.tasks} : ctx.state,ctx.date);
    const goals = new Map(ctx.state.goals.map(g=>[g.id,g]));
    const grouped = new Map(visible.map(day=>[day,[]]));
    for (const task of ctx.visibleWeekTasks || ctx.state.tasks) grouped.get(task.date)?.push(task);
    const columns = visible.map(date=>{
      const tasks = grouped.get(date);
      return {
        date,tasks,absences:team ? [] : model.absencesAt(ctx.state,date),
        unplaced:tasks.filter(t=>!t.segments.length),
        minutes:tasks.reduce((sum,t)=>sum+model.minutes(t),0)
      };
    });
    return {week,columns,goals};
  }

  function totals(columns,team=false) {
    const tasks = columns.flatMap(d=>d.tasks);
    const minutes = columns.reduce((acc,d)=>acc+d.minutes,0);
    const activities = tasks.filter(t=>t.kind!=='space');
    const spaces = tasks.filter(t=>t.kind==='space');
    const planned = activities.filter(t=>t.origin==='Planificada');
    const completed = planned.filter(t=>t.done).length;
    const planText = planned.length ? Math.round(completed*100/planned.length) + '%' : '—';
    const timeLabel = team ? '<dt title="Suma del tiempo registrado por los integrantes visibles">Tiempo del equipo</dt>' : '<dt>Tiempo registrado</dt>';
    return '<dl class="jw-totals">' +
      '<div>' + timeLabel + '<dd>' + esc(model.duration(minutes)) + '</dd></div>' +
      (spaces.length ? '<div><dt>Tiempo en espacios</dt><dd>' + esc(model.duration(spaces.reduce((n,t)=>n+model.minutes(t),0))) + '</dd></div>' : '') +
      '<div><dt>Actividades</dt><dd>' + activities.length + '</dd></div>' +
      '<div><dt>Cumplimiento del plan</dt><dd title="' + completed + ' de ' + planned.length + ' planificadas">' +
      planText + '</dd></div></dl>';
  }

  function dayHead(day,ctx) {
    const now = day.date===model.today();
    const full = civilLabel(day.date);
    const activities = day.tasks.filter(t=>t.kind!=='space').length;
    const spaces = day.tasks.length-activities;
    const meta = totalTime(day.minutes) + ' h · ' + activities + (activities===1 ? ' actividad' : ' actividades') +
      (spaces ? ' · ' + spaces + (spaces===1 ? ' espacio' : ' espacios') : '');
    const labels = day.absences.map(model.absenceLabel);
    const holiday = labels.length ? ' · '+labels.join(' · ') : '';
    const totals = !labels.length || day.tasks.length ? '<small>' + esc(meta) + '</small>' : '';
    return '<button class="jw-day-head" type="button" data-week-day="' + day.date + '" ' +
      'aria-label="Abrir jornada del ' + esc(full + holiday) + '" title="' + esc(full + holiday + ' · ' + meta) + '"' +
      (now ? ' aria-current="date"' : '') + (day.date===ctx.date ? ' data-selected' : '') + '>' +
      '<span>' + esc(model.formatDate(day.date,{weekday:'long'})) + ' <time datetime="' + day.date + '">' +
      esc(model.formatDate(day.date,{day:'2-digit',month:'2-digit'})) + '</time></span>' +
      labels.map(label=>'<small class="jw-vacation">'+esc(label)+'</small>').join('') + totals + '</button>';
  }

  function nameMarkup(task) {
    return (task.kind === 'space' ? '<span class="jd-space-label">Espacio</span>' : '') + esc(task.title) +
      (task.workspaceAuthor ? ' <small class="wsa-author">'+esc(task.workspaceAuthor)+'</small>' : '');
  }

  function planRows(columns,goals,ctx) {
    const count = Math.max(...columns.map(day=>day.unplaced.length));
    return Array.from({length:count},(_,i)=>{
      const cells = columns.map(day=>{
        const task = day.unplaced[i];
        const button = task ? '<button type="button" class="jw-plan-task" ' + identity(task.id,0) +
          ' style="' + ctx.eventPaint(ctx.groupFor(task,goals)) + '" aria-label="' +
          esc(task.title + ' · Sin horario · ' + civilLabel(day.date)) + '" title="' + esc(task.title) + '">' +
          '<span>' + nameMarkup(task) + '</span></button>' : '';
        return '<div class="jw-plan-cell" data-date="' + day.date + '">' + button + '</div>';
      }).join('');
      return '<div class="jw-plan-strip"><span class="jw-corner jw-plan-caption">Sin horario</span>' + cells + '</div>';
    }).join('');
  }

  function slot(entry,day,scale,ctx) {
    const length = entry.end - entry.start;
    const open = !entry.segment.end;
    const time = segmentTime(entry);
    const label = entryName(entry,day,time);
    const y = scale.at(entry.start);
    const position = 'top:' + y + 'px;height:' + (scale.at(entry.end)-y) + 'px;';
    return '<li class="jw-slot' + (length===0 ? ' jw-point' : '') + (open ? ' jw-open' : '') + '" data-id="' +
      esc(entry.task.id) + '" data-start-minute="' + entry.start + '" data-end-minute="' + entry.end + '" style="' +
      position + (entry.laneStyle || '') + ctx.eventPaint(entry.goal) + '">' +
      '<button class="jw-event" type="button" ' + identity(entry.task.id,entry.index) + ' title="' +
      esc(label) + '" aria-label="' + esc(label) + '">' +
      '<span class="jw-slot-heading"><span class="jw-name">' + nameMarkup(entry.task) + '</span>' +
      (entry.count>1 ? '<small class="jw-part">' + entry.index + '/' + entry.count + '</small>' : '') +
      (time.duration ? '<small class="jw-short-duration">' + time.duration + '</small>' : '') + '</span>' +
      '<span class="jw-range">' + timeMarkup(time) + '</span>' +
      (entry.task.context ? '<span class="jw-context">' + window.JMentions.render(entry.task,'context',{inButton:true}) + '</span>' : '') +
      '</button></li>';
  }

  function legend(columns,goals,ctx) {
    const seen = new Set(columns.flatMap(day=>day.tasks.map(t=>ctx.groupFor(t,goals))));
    if (!seen.size) return '';
    return '<div class="jw-legend" aria-label="Objetivos y espacios de la semana">' +
      [...seen].map(group=>'<span><i aria-hidden="true" style="' + ctx.eventPaint(group) + '"></i>' +
        esc(group?.title || 'Sin objetivo') + '</span>').join('') + '</div>';
  }

  function teamCell(tasks,day,goals,ctx,memberName) {
    if (!tasks.length) return '<td data-date="' + day + '"></td>';
    const unplaced = tasks.filter(task=>!task.segments.length);
    const entries = ctx.weekEntries(tasks,goals,day);
    function button(task,entry) {
      const time = entry && segmentTime(entry);
      const name = time ? entryName(entry,day,time) : [task.title,'Sin horario',civilLabel(day)].join(' · ');
      const label = esc(memberName + ' · ' + name);
      const part = entry?.count > 1 ? '<small>' + entry.index + '/' + entry.count + '</small>' : '';
      return '<li><button type="button" class="jw-team-task" ' + identity(task.id,entry?.index || 0) +
        ' style="' + ctx.eventPaint(ctx.groupFor(task,goals)) + '" aria-label="' + label + '" title="' + label + '">' +
        (time ? '<span class="jw-team-time">' + esc(time.range) + part + '</span>' : '') +
        '<strong>' + (task.kind==='space' ? '<span class="jd-space-label">Espacio</span>' : '') + esc(task.title) + '</strong>' +
        (task.context ? '<span class="jw-team-context">' + window.JMentions.render(task,'context',{inButton:true}) + '</span>' : '') +
        '</button></li>';
    }
    return '<td data-date="' + day + '">' +
      (entries.length ? '<ol>' + entries.map(entry=>button(entry.task,entry)).join('') + '</ol>' : '') +
      (unplaced.length ? '<span class="jw-team-plan-label">Sin horario</span><ul>' +
        unplaced.map(task=>button(task,null)).join('') + '</ul>' : '') + '</td>';
  }

  function renderTeam(mount,ctx,week,columns,goals) {
    const members = window.JTeamAgenda.byMember(columns.flatMap(day=>day.tasks));
    const rows = members.map(member=>{
      const byDate = new Map();
      for (const task of member.tasks) {
        if (!byDate.has(task.date)) byDate.set(task.date,[]);
        byDate.get(task.date).push(task);
      }
      const minutes = member.tasks.reduce((n,task)=>n+model.minutes(task),0);
      return '<tr data-jw-member="' + esc(member.id) + '"><th scope="row">' + esc(member.name) +
        '<small>' + esc(model.duration(minutes)) + '</small></th>' +
        columns.map(day=>teamCell(byDate.get(day.date) || [],day.date,goals,ctx,member.name)).join('') + '</tr>';
    });
    const empty = ctx.filtered ? 'Ninguna actividad coincide con los filtros de esta semana.' : 'No hay actividades compartidas en esta semana.';
    mount.innerHTML = '<section class="jw-week jw-team" aria-label="Agenda semanal del equipo" data-week-start="' + week.start +
      '" data-week-end="' + week.end + '" style="--jw-days:' + columns.length + '">' + totals(columns,true) +
      (!rows.length ? '<p class="jw-empty">' + empty + '</p>' : '') +
      '<div class="jw-frame"><div class="jw-scroller" tabindex="0" role="region" aria-label="Actividades por integrante y día">' +
      '<table class="jw-team-matrix"><caption class="jd-sr">Actividades del equipo por integrante y día</caption>' +
      '<colgroup><col class="jw-member-col"><col span="' + columns.length + '"></colgroup><thead><tr><th scope="col">Integrante</th>' +
      columns.map(day=>'<th scope="col">' + dayHead(day,ctx) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.join('') + '</tbody></table></div></div>' + legend(columns,goals,ctx) + '</section>';
    const scroller = mount.querySelector('.jw-scroller');
    const key = JSON.stringify([ctx.user?.id,ctx.space.id,week.start]);
    scroller.scrollLeft = viewPositions.get(key) || 0;
    scroller.onscroll = () => viewPositions.set(key,scroller.scrollLeft);
  }

  function bindActions(mount,ctx) {
    mount.onclick = event=>{
      const button = event.target.closest('button');
      if (!button || !mount.contains(button)) return;
      if (button.hasAttribute('data-week-day')) {
        event.stopPropagation(); ctx.openDay(button.dataset.weekDay);
      } else if (button.hasAttribute('data-week-detail')) {
        event.stopPropagation(); ctx.openEntry(button.dataset.id,Number(button.dataset.segment),button);
      }
    };
  }

  function render(mount,ctx) {
    const {week,columns,goals} = gather(ctx);
    bindActions(mount,ctx);
    if (ctx.space?.id) {
      renderTeam(mount,ctx,week,columns,goals);
      return;
    }
    for (const day of columns) day.entries = ctx.weekEntries(day.tasks,goals,day.date);
    const entries = columns.flatMap(day=>day.entries);
    const low = entries.reduce((n,e)=>Math.min(n,Math.floor(e.start/60)*60),dayStart);
    const high = entries.reduce((n,e)=>Math.max(n,Math.ceil(Math.max(e.start+1,e.end)/60)*60),dayStart+60);
    const content = entries.map(({task})=>{
      const lines = Math.min(2,Math.max(1,Math.ceil(task.title.length/19)));
      const contextLines = Math.min(2,Math.ceil(task.context.length/23));
      return {height:lines*14 + 18 + contextLines*15};
    });
    const scale = ctx.weekScale(low,high,entries,content,{baseHeight:baseHour,maxHourHeight:maxHour});
    const ticks = [];
    const lines = [];
    for (let minute=low;minute<=high;minute+=60) {
      const y = scale.at(minute);
      ticks.push('<span class="jw-tick' + (minute===high ? ' jw-last' : '') + '" data-minute="' + minute +
        '" style="top:' + y + 'px">' + hour(minute) + '</span>');
      if (minute<high) lines.push('<i style="top:' + y + 'px"></i>');
    }
    const showEmpty = !columns.some(day=>day.tasks.length) && (ctx.filtered || !columns.some(day=>day.absences.length));
    mount.innerHTML = '<section class="jw-week" aria-label="Calendario laboral semanal" data-week-start="' + week.start +
      '" data-week-end="' + week.end + '" style="--jw-days:' + columns.length + ';--jw-height:' + scale.total + 'px">' +
      totals(columns) +
      (showEmpty ? '<p class="jw-empty">' + (ctx.filtered ? 'Ninguna actividad coincide con los filtros de esta semana.' : 'Esta semana aún no tiene actividades.') + '</p>' : '') +
      '<div class="jw-frame"><div class="jw-head-scroll"><div class="jw-day-heads"><span class="jw-corner">Hora</span>' +
        columns.map(day=>dayHead(day,ctx)).join('') + '</div></div>' +
      '<div class="jw-scroller" tabindex="0" role="region" aria-label="Calendario de lunes a ' +
      esc(model.formatDate(columns.at(-1).date,{weekday:'long'})) + ', con desplazamiento horizontal"><div class="jw-sheet">' +
        '<div class="jw-board" data-start-minute="' + low + '" data-end-minute="' + high +
        '" data-hour-heights="' + scale.heights.join(',') + '" data-pixels-per-hour="' + baseHour +
        '"><div class="jw-rules" aria-hidden="true">' + lines.join('') + '</div><div class="jw-ruler" aria-hidden="true">' + ticks.join('') + '</div>' +
        columns.map(day=>'<div class="jw-lane" data-date="' + day.date + '"' + (day.absences.some(p=>p.kind!=='half') || day.absences.length===2 ? ' data-vacation' : '') + '><ol aria-label="Tramos, ' + esc(civilLabel(day.date)) + '">' +
          day.entries.map(entry=>slot(entry,day.date,scale,ctx)).join('') + '</ol></div>').join('') +
      '</div>' + planRows(columns,goals,ctx) + '</div></div></div>' + legend(columns,goals,ctx) + '</section>';

    const scroller = mount.querySelector('.jw-scroller');
    const headings = mount.querySelector('.jw-head-scroll');
    const left = viewPositions.get(week.start) || 0;
    headings.scrollLeft = scroller.scrollLeft = left;
    function align(source,destination) {
      const offset = source.scrollLeft;
      if (destination.scrollLeft !== offset) destination.scrollLeft = offset;
      viewPositions.set(week.start,offset);
    }
    scroller.onscroll = () => align(scroller,headings);
    headings.onscroll = () => align(headings,scroller);
  }

  window.JWeek = {range,days,render};
})();
