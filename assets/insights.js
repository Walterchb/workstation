/* Análisis del tiempo y trazabilidad de objetivos. */
(() => {
  'use strict';
  const palette = ['#087F79', '#3067B6', '#8759A4', '#B16B32', '#BB5266', '#528048'];
  const neutral = '#687D89';
  const unassignedGoal = 'Sin objetivo general asignado';
  const filters = { period: 'day', anchor: '', lastDate: '', from: '', to: '', scope: 'Todos', goalCategory: '', goalId: '', grouping: 'goals' };
  const esc = value => window.JUI.esc(String(value ?? ''));
  const model = () => window.JModel;
  const label = (n, singular, plural) => `${n} ${n === 1 ? singular : plural}`;
  const color = value => /^#[0-9a-f]{6}$/i.test(value || '') ? value : neutral;
  const dateAt = iso => new Date(`${iso}T12:00:00Z`);
  const isoDate = date => date.toISOString().slice(0, 10);
  const shortDate = (iso, withYear = false) => dateAt(iso).toLocaleDateString('es-PE', {
    day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC'
  }).replace(/\./g, '');
  const formatTime = n => model().duration(n);
  const mark = value => `<span class="ji-dot" aria-hidden="true" style="--ji-color:${color(value)}"></span>`;
  const empty = message => `<p class="ji-empty">${esc(message)}</p>`;
  const stages = {
    completed: {label:'Culminadas', single:'Culminada'},
    started: {label:'Iniciadas', single:'Iniciada'},
    pending: {label:'Sin iniciar', single:'Sin iniciar'}
  };

  function executionStage(task) {
    if (task.status === 'En proceso' || task.segments.some(segment => !segment.end)) return 'started';
    if (task.status === 'Culminado' || task.done) return 'completed';
    return task.segments.length ? 'started' : 'pending';
  }

  function rangeFor(kind, anchor) {
    if (kind === 'day') return {from:anchor,to:anchor};
    const date = dateAt(anchor);
    if (kind === 'month') {
      date.setUTCDate(1);
      const from = isoDate(date);
      date.setUTCMonth(date.getUTCMonth() + 1, 0);
      return { from, to: isoDate(date) };
    }
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    const from = model().shiftDate(anchor, -mondayOffset);
    return { from, to: model().shiftDate(from, 6) };
  }

  function getRange(fallback, anchor=filters.anchor || fallback) {
    if (filters.period === 'custom' && filters.from && filters.to) return { from: filters.from, to: filters.to };
    return rangeFor(filters.period, anchor);
  }

  function absenceSection(periods, range, team = false) {
    const entries=(periods || []).filter(p=>p.from<=range.to && p.to>=range.from).map(p=>({
      from:p.from<range.from ? range.from : p.from,
      to:p.to>range.to ? range.to : p.to,
      name:team ? p.name : '',label:model().absenceLabel(p)
    }));
    if (!entries.length) return null;
    entries.sort((a,b)=>a.from.localeCompare(b.from) || a.name.localeCompare(b.name,'es') ||
      a.label.localeCompare(b.label,'es') || a.to.localeCompare(b.to));
    return {kind:'absences',title:'Ausencias del período',columns:team ? ['Integrante','Período','Ausencia'] : ['Período','Ausencia'],
      widths:team ? [.34,.36,.30] : [.5,.5],rows:entries.map(entry=>{
        const start=shortDate(entry.from,true);
        const dates=entry.from===entry.to ? start : start+' al '+shortDate(entry.to,true);
        return [...(team ? [entry.name] : []),dates,entry.label];
      })};
  }

  function summarize(state, range) {
    const inRange = date => date >= range.from && date <= range.to;
    const entries = state.tasks.filter(t => inRange(t.date)).sort((a, b) => a.date.localeCompare(b.date));
    const tasks = [], spaces = [];
    const goalsById = new Map(state.goals.map(g => [g.id, g]));
    const achieved = state.goals.filter(g => g.status === 'Alcanzado' && inRange(g.achievedOn));
    const byGoal = new Map();
    const byCategory = new Map(model().categoryList(state).map(c => [c.title, { title:c.title, color:c.color, minutes:0, count:0 }]));
    const byDay = new Map();
    let total = 0, spaceMinutes = 0, planned = 0, fulfilled = 0, unplanned = 0, unplannedMinutes = 0;
    for (const t of entries) {
      const minutes = model().minutes(t);
      total += minutes;
      byDay.set(t.date, (byDay.get(t.date) || 0) + minutes);
      if (t.kind === 'space') {
        spaces.push(t);
        spaceMinutes += minutes;
        continue;
      }
      tasks.push(t);
      const category = byCategory.get(t.category);
      category.minutes += minutes;
      category.count++;
      if (t.origin === 'Planificada') {
        planned++;
        if (t.done) fulfilled++;
      } else {
        unplanned++;
        unplannedMinutes += minutes;
      }
      const id = goalsById.has(t.goalId) ? t.goalId : '';
      const g = goalsById.get(id);
      if (!byGoal.has(id)) byGoal.set(id, { id, title: g?.title || unassignedGoal, color: g?.color || neutral, minutes: 0, count: 0, completed:0, started:0, pending:0 });
      const row = byGoal.get(id);
      row.minutes += minutes;
      row.count++;
      row[executionStage(t)]++;
    }
    const ranked = (a, b) => b.minutes - a.minutes || b.count - a.count || a.title.localeCompare(b.title, 'es');
    const goals = [...byGoal.values()].sort(ranked);
    const categories = [...byCategory.values()].sort(ranked);
    const evidence = tasks.filter(t => t.comment.trim()).reverse();
    return { range, entries, tasks, spaces, total, spaceMinutes, activityMinutes:total-spaceMinutes, absenceSection:absenceSection(state.vacations,range),
      planned, fulfilled, unplanned, unplannedMinutes, achieved, goals, categories, goalsById, byDay, evidence };
  }

  function series(summary) {
    const { from, to } = summary.range;
    const days = Math.round((dateAt(to) - dateAt(from)) / 86400000) + 1;
    const span = days <= 10 ? 1 : days <= 56 ? 7 : Math.ceil(days / 7);
    const count = Math.ceil(days / span);
    const values = Array.from({ length: count }, (_, index) => {
      const start = model().shiftDate(from, index * span);
      const end = index === count - 1 ? to : model().shiftDate(start, span - 1);
      let tick;
      if (span === 1) tick = dateAt(start).toLocaleDateString('es-PE', { weekday: 'short', timeZone: 'UTC' }).replace(/\./g, '');
      else if (start.slice(0, 7) === end.slice(0, 7)) tick = `${+start.slice(8)}–${+end.slice(8)}`;
      else tick = shortDate(start);
      return { start, end, tick, minutes: 0 };
    });
    for (const [date, minutes] of summary.byDay) {
      const offset = Math.round((dateAt(date) - dateAt(from)) / 86400000);
      values[Math.floor(offset / span)].minutes += minutes;
    }
    return values;
  }

  function rangeControls(ctx, range) {
    const controls = [['day', 'Diario'], ['week', 'Semanal'], ['month', 'Mensual'], ['custom', 'Rango']];
    const periodName = `${shortDate(range.from, range.from.slice(0, 4) !== range.to.slice(0, 4))} – ${shortDate(range.to, true)}`;
    const today = '<button type="button" class="jd-today" data-analysis-today>Hoy</button>';
    return `<section class="ji-controls" aria-label="Período del análisis"><div class="ji-switch" role="group" aria-label="Escala del período">${controls.map(([id, title]) => `<button type="button" data-period="${id}" aria-pressed="${filters.period === id}">${title}</button>`).join('')}</div>
      ${filters.period === 'custom' ? `<form class="ji-custom" data-range-form>${today}<label>Desde <input type="date" name="from" min="0001-01-01" max="9999-12-31" required value="${esc(range.from)}"></label><label>Hasta <input type="date" name="to" min="0001-01-01" max="9999-12-31" required value="${esc(range.to)}"></label><button class="btn ghost" type="submit">Aplicar</button></form>` : `<div class="ji-range">${today}<button class="icon-btn" data-step="-1" aria-label="Período anterior">${ctx.icon('chevron-left', 17)}</button>${filters.period === 'day' ? `<label class="ji-date-control">${ctx.icon('calendar',16)}<input type="date" data-analysis-date aria-label="Fecha del análisis diario" min="0001-01-01" max="9999-12-31" value="${esc(range.from)}"></label>` : `<span>${ctx.icon('calendar',16)} ${esc(periodName)}</span>`}<button class="icon-btn" data-step="1" aria-label="Período siguiente">${ctx.icon('chevron-right', 17)}</button></div>`}</section>`;
  }

  function metric(title, value, note, icon, tone, ctx) {
    return `<article class="panel ji-metric"><div class="ji-metric-label"><span>${title}</span><i class="ji-tint ${tone}">${ctx.icon(icon, 17)}</i></div><strong>${esc(value)}</strong><small>${esc(note)}</small></article>`;
  }

  function chart(s) {
    const points = series(s);
    const peak = Math.max(...points.map(p => p.minutes), 1);
    return `<section class="panel ji-panel"><header class="ji-panel-head"><div><h2>Evolución del tiempo</h2><p>${points[0].start === points[0].end ? 'Tramos cerrados por día (h:mm)' : 'Tramos cerrados por intervalo (h:mm)'}</p></div></header><div class="ji-chart-scroll"><div class="ji-bars" style="--ji-cols:${points.length}">${points.map(p => {
      const description = `${shortDate(p.start)}${p.start === p.end ? '' : ` al ${shortDate(p.end)}`}, ${formatTime(p.minutes)}`;
      return `<div class="ji-col" title="${esc(description)}" aria-label="${esc(description)}"><div class="ji-bar-track"><div class="ji-bar" style="height:${Math.round(p.minutes / peak * 100)}%;${p.minutes ? '' : 'opacity:0'}"></div></div><small>${esc(p.tick)}</small><b>${p.minutes ? Math.floor(p.minutes / 60) + ':' + String(p.minutes % 60).padStart(2, '0') : '—'}</b></div>`;
    }).join('')}</div></div></section>`;
  }

  function dayChart(s) {
    const hours=Array(24).fill(0);
    const minute=hhmm=>Number(hhmm.slice(0,2))*60+Number(hhmm.slice(3,5));
    for(const task of s.entries) for (const span of task.segments) {
      if(!span.end) continue;
      const start=minute(span.start),end=minute(span.end);
      for(let hour=Math.floor(start/60);hour<Math.ceil(end/60);hour++) {
        hours[hour]+=Math.min(end,(hour+1)*60)-Math.max(start,hour*60);
      }
    }
    const first=hours.findIndex(n=>n>0),last=hours.findLastIndex(n=>n>0);
    const bars=first<0 ? '' : hours.slice(first,last+1).map((minutes,index)=>{
      const hour=first+index,start=`${String(hour).padStart(2,'0')}:00`,end=`${String(hour+1).padStart(2,'0')}:00`;
      return `<div class="ji-col" aria-label="${start} a ${end}, ${minutes} minutos" title="${start}–${end} · ${minutes} min"><div class="ji-bar-track"><div class="ji-bar" style="height:${100*minutes/60}%"></div></div><small>${start}</small><b>${minutes} min</b></div>`;
    }).join('');
    return `<section class="panel ji-panel"><header class="ji-panel-head"><div><h2>Tiempo por hora</h2><p>Minutos registrados dentro de cada hora de la jornada</p></div></header>${bars ? `<div class="ji-chart-scroll"><div class="ji-bars ji-hour-bars" style="--ji-cols:${last-first+1}">${bars}</div></div>` : empty('Los tramos aparecerán cuando registres una hora de cierre.')}</section>`;
  }

  function composition(s) {
    const rows = [
      {title:'Planificado', minutes:s.activityMinutes - s.unplannedMinutes, count:label(s.planned,'actividad','actividades'), color:'#087F79'},
      {title:'Imprevisto', minutes:s.unplannedMinutes, count:label(s.unplanned,'actividad','actividades'), color:'#B56A30'}
    ];
    if (s.spaces.length) rows.push({title:'Espacios sin objetivo', minutes:s.spaceMinutes, count:label(s.spaces.length,'espacio','espacios'), color:neutral});
    return `<section class="panel ji-panel"><header class="ji-panel-head"><div><h2>${s.spaces.length ? 'Distribución de la jornada' : 'Planificado e imprevisto'}</h2><p>Distribución del tiempo registrado</p></div></header><div class="ji-composition"><div class="ji-total"><strong>${esc(formatTime(s.total))}</strong><small>en el período</small></div>
      <div class="ji-split ${s.total ? '' : 'is-empty'}" aria-hidden="true">${rows.map(r => `<span style="width:${s.total ? r.minutes/s.total*100 : 0}%;background:${r.color}"></span>`).join('')}</div>
      <div class="ji-breakdown">${rows.map(r => `<div><span>${mark(r.color)}${r.title}<small>${r.count}</small></span><b>${esc(formatTime(r.minutes))} <small>${pctTime(r.minutes,s.total)}</small></b></div>`).join('')}</div></div></section>`;
  }

  function distributionTable(s, grouping, interactive) {
    const rows = grouping === 'categories' ? s.categories : s.goals;
    if (!s.tasks.length) return empty('Aún no hay actividades en este período.');
    return `<div class="ji-table-scroll"><table class="ji-table"><thead><tr><th>${grouping === 'categories' ? 'Categoría' : 'Objetivo general'}</th><th>Actividades</th><th>Tiempo</th><th>Participación</th></tr></thead><tbody>${rows.map(g => `<tr><td><span class="ji-table-title">${mark(g.color)}${interactive && g.id ? `<button class="ji-textbtn" data-show-goal="${esc(g.id)}">${esc(g.title)}</button>` : esc(g.title)}</span></td><td>${g.count}</td><td><b>${esc(formatTime(g.minutes))}</b></td><td><span class="ji-share"><span class="ji-meter"><i style="width:${s.activityMinutes ? 100 * g.minutes / s.activityMinutes : 0}%;background:${color(g.color)}"></i></span>${s.activityMinutes ? Math.round(g.minutes / s.activityMinutes * 100) + '%' : '—'}</span></td></tr>`).join('')}</tbody></table></div>`;
  }

  function achievedList(goals) {
    return `<ul class="ji-achieved">${goals.map(g => `<li>${mark(g.color)}<div><b>${esc(g.title)}</b><p>${esc(g.result)}</p><small>${esc(shortDate(g.achievedOn, true))}</small></div></li>`).join('')}</ul>`;
  }

  function commentHTML(task) {
    return window.JMentions ? window.JMentions.render(task,'comment') : esc(task.comment);
  }

  function evidenceList(s, list, interactive) {
    return `<ol class="ji-evidence">${list.map(t => `<li><time datetime="${esc(t.date)}">${esc(shortDate(t.date))}</time><div>${interactive ? `<button class="ji-textbtn" data-task="${esc(t.id)}">${esc(t.title)}</button>` : `<b>${esc(t.title)}</b>`}<p>${commentHTML(t)}</p><small>${esc(stages[executionStage(t)].single)} · ${esc(s.goalsById.get(t.goalId)?.title || unassignedGoal)}</small></div></li>`).join('')}</ol>`;
  }

  function bindRange(el,ctx,range) {
    el.querySelectorAll('[data-period]').forEach(btn => btn.addEventListener('click', () => {
      if (btn.dataset.period === 'custom' && (!filters.from || filters.period !== 'custom')) Object.assign(filters, range);
      filters.period = btn.dataset.period;
      ctx.render();
    }));
    el.querySelector('[data-analysis-today]').addEventListener('click', () => {
      const today = model().today();
      filters.anchor = today;
      if (filters.period === 'custom') {
        filters.from = today;
        filters.to = today;
      }
      ctx.render();
      el.querySelector('[data-analysis-today]')?.focus({preventScroll:true});
    });
    el.querySelectorAll('[data-step]').forEach(btn => btn.addEventListener('click', () => {
      const step = Number(btn.dataset.step);
      if (filters.period === 'month') {
        const day = dateAt(range.from);
        day.setUTCMonth(day.getUTCMonth() + step);
        filters.anchor = isoDate(day);
      } else filters.anchor = model().shiftDate(range.from, (filters.period==='day' ? 1 : 7) * step);
      ctx.render();
    }));
    const dayInput=el.querySelector('[data-analysis-date]');
    dayInput?.addEventListener('change',()=>{
      if (!dayInput.value || !dayInput.checkValidity()) {dayInput.value=range.from;return;}
      filters.anchor=dayInput.value;ctx.render();el.querySelector('[data-analysis-date]')?.focus();
    });
    const form = el.querySelector('[data-range-form]');
    if (form) {
      form.addEventListener('input', () => form.elements.to.setCustomValidity(''));
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (form.elements.to.value < form.elements.from.value) {
          form.elements.to.setCustomValidity('El fin debe ser igual o posterior al inicio.');
          form.reportValidity();
          return;
        }
        filters.from = form.elements.from.value;
        filters.to = form.elements.to.value;
        filters.anchor = filters.from;
        ctx.render();
      });
    }
  }

  function personalAnalysis(el, ctx) {
    if (filters.lastDate && filters.lastDate !== ctx.date) filters.anchor = ctx.date;
    filters.lastDate=ctx.date;
    const range = getRange(ctx.date);
    const s = summarize(ctx.state, range);
    const pct = s.planned ? `${Math.round(100 * s.fulfilled / s.planned)}%` : '—';
    el.innerHTML = `<div class="ji-page"><header class="ji-head"><div><h1>Análisis</h1><p>Tiempo invertido, avances y resultados por período.</p></div><div class="ji-actions"><button class="btn ghost" data-csv>${ctx.icon('download', 16)} Exportar CSV</button><button class="btn primary" data-print>${ctx.icon('file-text', 16)} Informe gerencial</button></div></header>
      ${rangeControls(ctx, range)}<div class="ji-kpis${s.achieved.length ? '' : ' compact'}">${metric('Tiempo registrado', formatTime(s.total), s.spaces.length ? `${formatTime(s.activityMinutes)} de actividades · ${formatTime(s.spaceMinutes)} de espacios` : 'Suma de tramos cerrados', 'clock', 'teal', ctx)}${metric('Cumplimiento del plan', pct, s.planned ? `${s.fulfilled} de ${s.planned} planificadas cumplidas` : 'Sin actividades planificadas', 'check-circle', 'blue', ctx)}${metric('Trabajo imprevisto', formatTime(s.unplannedMinutes), label(s.unplanned, 'actividad imprevista', 'actividades imprevistas'), 'layers', 'amber', ctx)}${s.achieved.length ? metric('Objetivos alcanzados', String(s.achieved.length), 'Con resultado fechado en el período', 'flag', 'violet', ctx) : ''}</div>
      ${s.absenceSection ? reportSection(s.absenceSection,true) : ''}<div class="ji-charts">${filters.period === 'day' ? dayChart(s) : chart(s)}${composition(s)}</div>
      <section class="panel ji-panel" data-distribution><header class="ji-panel-head ji-distribution-head"><div><h2 data-distribution-title>Tiempo por ${filters.grouping === 'categories' ? 'categoría' : 'objetivo general'}</h2><p>Participación sobre el tiempo registrado en actividades</p></div><div class="ji-switch" role="group" aria-label="Agrupar el tiempo por">${[['goals','Por objetivo general'],['categories','Por categoría']].map(([id, text]) => `<button type="button" data-grouping="${id}" aria-pressed="${filters.grouping === id}" aria-controls="ji-distribution-table">${text}</button>`).join('')}</div></header><div id="ji-distribution-table">${distributionTable(s, filters.grouping, true)}</div></section>
      <div class="ji-bottom"><section class="panel ji-panel"><header class="ji-panel-head"><div><h2>Comentarios de las actividades</h2><p>Detalle y estado de ejecución en el período</p></div></header>${s.evidence.length ? evidenceList(s, s.evidence, true) : empty('Los comentarios de tus actividades aparecerán aquí.')}</section>${s.achieved.length ? `<section class="panel ji-panel"><header class="ji-panel-head"><div><h2>Resultados alcanzados</h2><p>Resultados que confirmaste en tus objetivos generales</p></div></header>${achievedList(s.achieved)}</section>` : ''}</div></div>`;
    bindRange(el,ctx,range);
    el.querySelector('[data-print]').addEventListener('click', () => {
      const author = window.JProfile?.display(ctx.state, ctx.user);
      showReport(fullHistory => managementReport(s, filters.period, author, fullHistory), ctx);
    });
    el.querySelector('[data-csv]').addEventListener('click', () => exportCSV(s));
    el.querySelectorAll('[data-task]').forEach(b => b.addEventListener('click', () => ctx.openTask(b.dataset.task)));
    const panel = el.querySelector('[data-distribution]');
    panel.addEventListener('click', event => {
      const toggle = event.target.closest('[data-grouping]');
      if (toggle) {
        filters.grouping = toggle.dataset.grouping;
        for (const button of panel.querySelectorAll('[data-grouping]')) button.setAttribute('aria-pressed', String(button === toggle));
        panel.querySelector('[data-distribution-title]').textContent = filters.grouping === 'categories' ? 'Tiempo por categoría' : 'Tiempo por objetivo general';
        panel.querySelector('#ji-distribution-table').innerHTML = distributionTable(s, filters.grouping, true);
        return;
      }
      const goal = event.target.closest('[data-show-goal]');
      if (goal) { filters.scope = 'Todos'; filters.goalCategory = ''; filters.goalId = goal.dataset.showGoal; ctx.navigate('goals'); }
    });
  }

  const perspective = {teamId:'', memberId:'', goalId:''};
  let analysisGeneration=0;
  let sharedReport=null;
  let stopAnalysisWatch=null;

  function watchTeamAccess(target,check) {
    let busy=false,active=true;
    async function refresh() {
      if (!target.isConnected) {stop();return;}
      if (document.hidden || busy || !active) return;
      busy=true;
      try {await check();} finally {busy=false;}
    }
    window.addEventListener('workance:space-data-changed',refresh);
    function stop() {
      active=false;
      window.removeEventListener('workance:space-data-changed',refresh);
    }
    return stop;
  }

  function leaveAnalysis() {
    analysisGeneration++;
    stopAnalysisWatch?.();
    stopAnalysisWatch=null;
    if (sharedReport?.open) sharedReport.close();
  }

  function scopeControls(host,team,ctx) {
    const option=(id,title,current)=>`<option value="${esc(id)}"${id===current?' selected':''}>${esc(title)}</option>`;
    const people=window.JTeamInsights.members(team);
    host.innerHTML='<div class="ji-scope-controls"><label>Integrante<select data-analysis-member>'+option('','Todo el equipo',perspective.memberId)+
      people.map(p=>option(p.id,p.name,perspective.memberId)).join('')+'</select></label>'+
      '<label>Objetivo del equipo<select data-analysis-goal>'+option('','Todos los objetivos',perspective.goalId)+
      team.goals.map(g=>option(g.id,g.title,perspective.goalId)).join('')+'</select></label></div>';
    host.querySelector('[data-analysis-member]').onchange=e=>{perspective.memberId=e.target.value;ctx.render();};
    host.querySelector('[data-analysis-goal]').onchange=e=>{perspective.goalId=e.target.value;ctx.render();};
  }

  function teamMetrics(s) {
    return [
      {label:'Horas-persona',value:formatTime(s.activityMinutes),note:label(s.activities,'actividad compartida','actividades compartidas')},
      s.spaces ? {label:'Espacios',value:formatTime(s.spaceMinutes),note:label(s.spaces,'espacio compartido','espacios compartidos')} :
        {label:'Actualizaciones firmadas',value:String(s.updates),note:'Aportes fechados de los integrantes'},
      {label:'Hecho',value:String(s.checked),note:`De ${label(s.activities,'actividad','actividades')}`}
    ];
  }

  function teamHistory(s,full) {
    const rows=[], joins=[], mentions=[];
    const total=s.threads.reduce((sum,group)=>sum+group.entries.length,0);
    let shortened=false;
    for (const group of s.threads) {
      const all=group.entries;
      // En la edición breve reservamos la primera y la última evidencia de cada continuidad.
      const available=full ? all.length : Math.min(8-rows.length,2,all.length);
      if (!available) break;
      const selected=available===all.length ? all : available===1 ? [all.at(-1)] : [all[0],all.at(-1)];
      let previous='';
      for (const entry of selected) {
        const normalized=entry.text.trim().replace(/\s+/g,' ');
        const excerpt=full ? entry.text : reportExcerpt(entry.text,220);
        const clipped=!full && normalized!==excerpt;
        const body=clipped ? excerpt : entry.text.trim();
        const refs=reportCommentMentions({comment:entry.text,mentions:entry.mentions},body,clipped);
        const follows=entry.sourceId!==selected[0].sourceId && entry.title!==selected[0].title ? '\nMismo seguimiento que «'+selected[0].title+'»' : '';
        const key=entry.title+'\n'+entry.goal+follows;
        joins.push(key===previous);
        previous=key;
        const date=shortDate(entry.date,true)+' · '+(entry.time || 'sin hora');
        rows.push([key,date+'\n'+entry.author+' · '+entry.type,body]);
        mentions.push(refs);
        shortened=shortened || clipped;
      }
    }
    return {title:'Evolución de los aportes',kind:'comments',columns:['Actividad o nota · objetivo','Fecha e integrante','Contexto y comentario'],
      widths:[.27,.23,.50],rows,joins,mentions,abbreviated:shortened || total>rows.length,
      subtitle:total>rows.length ? `${rows.length} de ${total} aportes. Selección por seguimiento, empezando por los de actividad más reciente.` : ''};
  }

  function teamReport(team,scope,range,period,full=false) {
    const s=window.JTeamInsights.summarize(team,range,scope);
    return teamReportFromSummary(s,range,period,full);
  }

  function teamReportFromSummary(s,range,period,full) {
    const history=teamHistory(s,full);
    const sections=history.rows.length ? [history] : [];
    if (s.byGoal.length) sections.push({title:'Dedicación por objetivo de equipo',
      columns:['Objetivo','Actividades','Horas-persona','Estado registrado'],widths:[.35,.17,.20,.28],
      rows:s.byGoal.map(g=>[g.title,String(g.activities),formatTime(g.minutes),model().statuses.filter(status=>g.stages.has(status)).map(status=>status+' · '+g.stages.get(status)).join('\n') || '—'])});
    if (s.byPerson.length) sections.push({title:'Aportes por integrante',columns:['Integrante','Actividades','Horas-persona','Actualizaciones'],
      widths:[.40,.18,.22,.20],rows:s.byPerson.map(p=>[p.name,String(p.activities),formatTime(p.minutes),String(p.updates)])});
    if (s.notes.length) sections.push({title:'Notas con revisión en el período',columns:['Revisión prevista','Nota','Autor','Responsable'],
      widths:[.2,.38,.21,.21],rows:s.notes.map(n=>[shortDate(n.date,true),n.title,n.author,n.responsible||'—'])});
    const availability=absenceSection(s.absences,range,true);
    if (availability) {
      if (s.goalName && !s.memberName) availability.subtitle='Integrantes con aportes o notas vinculados al objetivo en el período.';
      sections.push(availability);
    }
    const availabilityNote=s.absencesUnavailable ? ' No se pudo consultar la disponibilidad de los integrantes para este período.' : '';
    const rangeLabel=period==='day' ? longDate(range.from) : shortDate(range.from,true)+' al '+shortDate(range.to,true);
    const audience=[s.name,s.memberName,s.goalName].filter(Boolean).join(' · ');
    const suffix=audience.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9_-]+/g,'_').slice(0,100);
    return {period,from:range.from,to:range.to,title:reportTitles[period]+' del equipo',periodLabel:audience+' · '+rangeLabel,
      author:null,takeaway:!sections.length?'Sin registros compartidos para los filtros y el período seleccionados.':'',
      metrics:teamMetrics(s),sections,footnote:'Las horas-persona suman los tramos cerrados de las actividades de cada integrante. '+(s.spaces?'Los espacios se contabilizan aparte. ':'Los espacios personales se consultan en Mi trabajo. ')+'«Hecho» corresponde a la casilla de la actividad.'+availabilityNote,
      abbreviatedComments:history.abbreviated,filename:'Informe_equipo_'+suffix+'_'+range.from+(range.to===range.from?'':'_'+range.to)+'.pdf'};
  }

  function teamDashboard(host,team,range,ctx,s) {
    const period=filters.period;
    const report=teamReportFromSummary(s,range,period,true);
    const summaryCards=teamMetrics(s).map((m,i)=>metric(m.label,m.value,m.note,['clock','layers','check-circle'][i],['teal','amber','blue'][i],ctx)).join('');
    const histories=s.threads.map(group=>`<ol class="ji-team-thread">${group.entries.map(entry=>{
      const body=commentHTML({comment:entry.text,mentions:entry.mentions});
      return `<li><div><time>${esc(shortDate(entry.date,true))} · ${esc(entry.time || 'sin hora')}</time><strong>${esc(entry.author)}</strong><small>${esc(entry.type)}</small></div><div><button type="button" class="ji-textbtn" data-team-source="${esc(entry.sourceId)}">${esc(entry.title)}</button><small>${esc(entry.goal)}</small><p>${body}</p></div></li>`;
    }).join('')}</ol>`).join('');
    host.innerHTML='<div class="ji-kpis compact">'+summaryCards+'</div>'+
      (report.takeaway ? empty(report.takeaway) : '')+
      (s.absencesUnavailable ? '<p role="status">No se pudieron consultar las ausencias del período.</p>' : '')+
      (histories ? '<section class="panel ji-panel"><header class="ji-panel-head"><h2>Evolución de los aportes</h2></header>'+histories+'</section>' : '')+
      '<div class="ji-team-tables">'+report.sections.filter(section=>section.kind!=='comments').map(section=>reportSection(section,true)).join('')+'</div>';
    for(const link of host.querySelectorAll('[data-team-source]')) link.onclick=()=>window.JWorkgroups.openRecord(ctx,team.id,link.dataset.teamSource);
  }

  async function analysisView(el,ctx) {
    const teamId=ctx.space?.id || '';
    if (perspective.teamId!==teamId) {
      leaveAnalysis();
      Object.assign(perspective,{teamId,memberId:'',goalId:''});
    }
    const generation=++analysisGeneration;
    stopAnalysisWatch?.();
    stopAnalysisWatch=null;
    if (!teamId) {
      personalAnalysis(el,ctx);
      return;
    } else {
      if (filters.lastDate && filters.lastDate!==ctx.date) filters.anchor=ctx.date;
      filters.lastDate=ctx.date;
      el.innerHTML=`<div class="ji-page"><header class="ji-head"><div><h1>Análisis</h1><p>${esc(ctx.space.name)}</p></div><div class="ji-actions"><button class="btn primary" data-team-report disabled>${ctx.icon('file-text',16)} Informe gerencial</button></div></header>
        <div data-analysis-scope></div>${rangeControls(ctx,getRange(ctx.date))}<div class="ji-team-results" data-team-results role="region" aria-label="Resultados del equipo"><p role="status">Cargando los aportes del equipo…</p></div></div>`;
      bindRange(el,ctx,getRange(ctx.date));
    }
    const scopeHost=el.querySelector('[data-analysis-scope]');
    if (!ctx.user || !window.JCollab || !scopeHost) return;
    const current=()=>generation===analysisGeneration && el.contains(scopeHost) && el.isConnected;
    const body=el.querySelector('[data-team-results]');
    const button=el.querySelector('[data-team-report]');
    function unavailable() {
      if (!current() || !body) return;
      stopAnalysisWatch?.();
      stopAnalysisWatch=null;
      button.disabled=true;
      button.onclick=null;
      scopeHost.replaceChildren();
      body.innerHTML='<p role="status">No se pudo consultar el equipo con esta cuenta.</p><button class="btn ghost" data-retry-team>Reintentar</button>';
      body.querySelector('[data-retry-team]').onclick=()=>ctx.render();
    }
    try {
      const scope={...perspective}, range=getRange(ctx.date), period=filters.period;
      let snapshot=null;
      async function readTeam(preferCache=false) {
        const team=await window.JCollab.readView(teamId,'analysis',range,{preferCache});
        if (!current()) throw new Error('Cambió el espacio activo.');
        let absences=[],absencesUnavailable=false;
        if (!scope.memberId || team.members.some(member=>member.id===scope.memberId && member.active!==false)) {
          try {
            const data=await window.JStore.teamAbsences(teamId,range.from,range.to,scope.memberId || null);
            absences=data.absences;
          } catch (error) {
            if (error.code==='ACCESS' || error.code==='AUTH' || [401,403].includes(error.status)) throw error;
            absencesUnavailable=true;
          }
        }
        if (!current()) throw new Error('Cambió el espacio activo.');
        const signature=JSON.stringify([absences,absencesUnavailable]);
        if (snapshot?.team===team && snapshot.signature===signature) return snapshot;
        const summary=window.JTeamInsights.summarize({...team,absences},range,scope);
        summary.absencesUnavailable=absencesUnavailable;
        snapshot={team,summary,signature};
        return snapshot;
      }
      let shown=null;
      async function refreshView() {
        if (!current() || sharedReport?.open) return;
        try {
          const {team,summary}=await readTeam(true);
          if (!current()) return;
          if (shown===summary) return;
          shown=summary;
          scopeControls(scopeHost,team,ctx);
          teamDashboard(body,team,range,ctx,summary);
          button.disabled=false;
        } catch {unavailable();}
      }
      const refreshReport=async()=>{
        const {summary}=await readTeam();
        return full=>teamReportFromSummary(summary,range,period,full);
      };
      await refreshView();
      if (!current() || button.disabled) return;
      stopAnalysisWatch=watchTeamAccess(scopeHost,refreshView);
      button.onclick=async ()=>{
        button.disabled=true;
        let make;
        try {make=await refreshReport();}
        catch {unavailable();return;}
        finally {if (button.onclick) button.disabled=false;}
        if (current()) showReport(make,ctx,refreshReport,refreshView);
      };
    } catch {unavailable();}
  }

  // Un movimiento por tramo. Una tarea sin horas también conserva una fila.
  function csvText(s) {
    const rows = [['ID actividad', 'Fecha', 'Actividad', 'Objetivo específico', 'Objetivo general', 'Categoría', 'Prioridad', 'Origen', 'Estado', 'Se cumplió', 'Tramo', 'Inicio', 'Fin', 'Minutos cerrados', 'Conteo de actividades', 'Evidencia registrada', 'Tipo de registro']];
    for (const t of s.entries) {
      const space = t.kind === 'space';
      const pieces = t.segments.length ? t.segments : [null];
      pieces.forEach((segment, index) => rows.push([t.id, t.date, t.title, t.context, s.goalsById.get(t.goalId)?.title || '', space ? '' : t.category, space ? '' : t.priority, space ? '' : t.origin, t.status, space ? '' : t.done ? 'Sí' : 'No', segment ? index + 1 : '', segment?.start || '', segment?.end || '', segment?.end ? model().minutes({ segments: [segment] }) : 0, space || index ? 0 : 1, t.comment, space ? 'Espacio sin objetivo' : 'Actividad']));
    }
    function cell(value) {
      const str = String(value ?? '');
      // Algunos lectores CSV evalúan fórmulas incluso en celdas entrecomilladas.
      const safe = /^[\uff1d\uff0b\uff0d\uff20=+@\-]/.test(str.trimStart()) || /^[\t\n\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replaceAll('"','""')}"`;
    }
    return '\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n');
  }

  function exportCSV(s) {
    const url = URL.createObjectURL(new Blob([csvText(s)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = `Jornada_${s.range.from}_${s.range.to}.csv`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  const reportTitles = { day: 'Informe diario de gestión', week: 'Informe semanal de gestión', month: 'Informe mensual de gestión', custom: 'Informe de gestión del período' };
  const longDate = value => model().formatDate(value, {day:'numeric',month:'long',year:'numeric'});
  const pctTime = (minutes, sum) => sum ? `${Math.round(100 * minutes / sum)}%` : '—';

  // Sólo se abrevia el texto libre del informe. La agenda y el CSV conservan el registro completo.
  function reportExcerpt(text, limit) {
    const line = text.trim().replace(/\s+/g, ' ');
    if (line.length <= limit) return line;
    const chars = Array.from(line);
    if (chars.length <= limit) return line;
    let excerpt = chars.slice(0, limit - 1).join('');
    const lastSpace = excerpt.lastIndexOf(' ');
    if (lastSpace >= excerpt.length - 20) excerpt = excerpt.slice(0,lastSpace);
    return excerpt + '…';
  }

  function objectiveSummary(goals) {
    const assigned = goals.filter(g => g.id);
    const unassigned = goals.find(g => !g.id);
    const visible = assigned.length > 5 ? assigned.slice(0,4) : assigned.slice();
    const rest = assigned.slice(visible.length);
    if (rest.length) {
      const other = {title:`Otros objetivos (${rest.length})`, minutes:0, completed:0, started:0, pending:0};
      for (const g of rest) {
        other.minutes += g.minutes;
        other.completed += g.completed;
        other.started += g.started;
        other.pending += g.pending;
      }
      visible.push(other);
    }
    if (unassigned) visible.push(unassigned);
    return {title:'Ejecución por objetivo general',
      subtitle:rest.length ? 'Objetivos ordenados por horas. La fila agrupada incluye los demás objetivos del período.' : '',
      columns:['Objetivo general','Tiempo','Culminadas','Iniciadas','Sin iniciar'], widths:[.41,.17,.14,.14,.14],
      rows:visible.map(g=>[reportExcerpt(g.title,100), formatTime(g.minutes), String(g.completed), String(g.started), String(g.pending)])};
  }

  function reportActivityKey(task) {
    const title = task.title.trim().replace(/\s+/g, ' ').normalize('NFC').toLocaleLowerCase('es-PE');
    return JSON.stringify([task.goalId, title]);
  }

  // Los índices guardados pertenecen al comentario original. En los extractos se
  // compactan los espacios y sólo se conservan las menciones visibles completas.
  function reportCommentMentions(task, visible, truncated) {
    const refs = window.JMentions?.forField(task,'comment') || [];
    if (!refs.length) return [];
    const normalize = text => truncated ? text.replace(/\s+/g,' ') : text;
    const limit = visible.length - (truncated ? 1 : 0);
    let original = task.comment.length - task.comment.trimStart().length;
    let offset = 0;
    const result = [];
    for (const ref of refs) {
      if (ref.start < original) continue;
      const start = offset + normalize(task.comment.slice(original,ref.start)).length;
      const label = normalize(ref.label);
      const end = start + 1 + label.length;
      if (end > limit) break;
      result.push({...ref,label,start,end});
      original = ref.end;
      offset = end;
    }
    return result;
  }

  function commentHistory(s, fullHistory) {
    const byActivity = new Map();
    let total = 0;
    // Las tareas llegan en orden de fecha. En el mismo día prevalece el orden de la agenda.
    for (const task of s.tasks) {
      if (!task.comment.trim()) continue;
      const key = reportActivityKey(task);
      if (!byActivity.has(key)) byActivity.set(key, {entries:[], dates:new Set(), worked:false});
      const group = byActivity.get(key);
      group.entries.push(task);
      group.dates.add(task.date);
      if (executionStage(task) !== 'pending') group.worked = true;
      total++;
    }
    if (!total) return null;

    const ordered = [...byActivity.values()].sort((a,b) => Number(b.worked)-Number(a.worked) ||
      b.dates.size-a.dates.size || b.entries.at(-1).date.localeCompare(a.entries.at(-1).date) ||
      a.entries[0].title.localeCompare(b.entries[0].title,'es'));
    // Reservar dos fechas para las actividades que se repiten y distribuir el espacio restante.
    const needsSelection = !fullHistory && total > 8;
    let remaining = needsSelection ? 8 : total;
    const groups = [], quotas = [];
    for (const group of ordered) {
      if (!remaining) break;
      const count = needsSelection ? Math.min(group.entries.length, 2, remaining) : group.entries.length;
      groups.push(group);
      quotas.push(count);
      remaining -= count;
    }
    while (remaining > 0 && quotas.some((n,i)=>n<groups[i].entries.length)) {
      for (let i=0; i<groups.length && remaining>0; i++) {
        if (quotas[i]===groups[i].entries.length) continue;
        quotas[i]++;
        remaining--;
      }
    }

    const rows = [], joins = [], mentions = [];
    let shortened = false;
    const withYear = s.range.from.slice(0,4) !== s.range.to.slice(0,4);
    groups.forEach((group,i) => {
      const count = quotas[i], entries = group.entries;
      const title = entries[0].title.trim().replace(/\s+/g,' ');
      const objective = s.goalsById.get(entries[0].goalId)?.title || unassignedGoal;
      for (let j=0; j<count; j++) {
        // Si se seleccionan dos o más hitos, conservar el primero y el último.
        const index = count===1 ? entries.length-1 : Math.round(j*(entries.length-1)/(count-1));
        const task = entries[index];
        const original = task.comment.trim();
        const excerpt = fullHistory ? original : reportExcerpt(original,220);
        const truncated = !fullHistory && excerpt !== original.replace(/\s+/g,' ');
        const comment = truncated ? excerpt : original;
        if (truncated) shortened = true;
        joins.push(j>0);
        rows.push([title+'\n'+objective, shortDate(task.date,withYear)+'\n'+stages[executionStage(task)].single, comment]);
        mentions.push(reportCommentMentions(task,comment,truncated));
      }
    });
    const abbreviated = rows.length < total || shortened;
    const subtitle = rows.length < total ? `${rows.length} de ${total} comentarios del período. Selección cronológica por actividad.` :
      shortened ? `${label(total,'comentario','comentarios')} del período. Los textos largos aparecen abreviados.` : '';
    return {title:'Seguimiento por actividad', kind:'comments', subtitle, abbreviated,
      columns:['Actividad y objetivo','Fecha y estado','Comentario registrado'], widths:[.28,.18,.54],rows,joins,mentions};
  }

  function managementReport(s, period, author = null, fullHistory = false) {
    const daily = period === 'day';
    const dateText = daily ? longDate(s.range.from) : `${shortDate(s.range.from,true)} al ${shortDate(s.range.to,true)}`;
    const milestones = [...s.achieved].sort((a,b) => b.achievedOn.localeCompare(a.achievedOn) || a.title.localeCompare(b.title,'es'));
    const metrics = [
      {label:'Tiempo registrado',value:formatTime(s.total),note:s.spaces.length ? `${formatTime(s.activityMinutes)} de actividades · ${formatTime(s.spaceMinutes)} de espacios` : label(s.tasks.length,'actividad en la agenda','actividades en la agenda')},
      {label:'Cumplimiento del plan',value:s.planned ? pctTime(s.fulfilled,s.planned) : '—',note:s.planned ? `${s.fulfilled} de ${s.planned} planificadas cumplidas` : 'Sin actividades planificadas'},
      {label:'Trabajo imprevisto',value:formatTime(s.unplannedMinutes),note:label(s.unplanned,'actividad imprevista','actividades imprevistas')}
    ];
    const history = commentHistory(s,fullHistory);
    const sections = history ? [history] : [];
    const priorityOrder = {Alta:0, Media:1, Baja:2};
    const ranked = [...s.tasks].sort((a,b) => priorityOrder[a.priority] - priorityOrder[b.priority] ||
      b.date.localeCompare(a.date) || a.title.localeCompare(b.title,'es'));
    // En prioridades basta una fila por actividad. Su historial conserva cada comentario.
    function examples(candidates, limit) {
      const selected = [], seen = new Set();
      for (const task of candidates) {
        const key = reportActivityKey(task);
        if (seen.has(key)) continue;
        seen.add(key);
        selected.push(task);
        if (selected.length === limit) break;
      }
      return selected;
    }
    if (milestones.length) {
      const shown = milestones.slice(0, 3);
      sections.push({title:'Resultados confirmados',
        subtitle:milestones.length > shown.length ? `Los ${shown.length} más recientes de ${milestones.length} objetivos alcanzados en el período.` : '',
        columns:daily ? ['Objetivo general','Resultado registrado'] : ['Fecha','Objetivo general','Resultado registrado'],
        widths:daily ? [.36,.64] : [.16,.30,.54],
        rows:shown.map(g => [...(daily ? [] : [shortDate(g.achievedOn,true)]),reportExcerpt(g.title,100),reportExcerpt(g.result,210)])});
    }
    if (s.goals.length) sections.push(objectiveSummary(s.goals));

    const open = ranked.filter(t => executionStage(t) !== 'completed');
    if (open.length) {
      const shown = examples(open, 3);
      const selection = shown.length < open.length ? `${shown.length} de ${open.length} registros abiertos. ` : '';
      sections.push({title:'Prioridades de seguimiento', subtitle:selection + 'Por prioridad y fecha de actividad más reciente.',
        columns:['Actividad','Objetivo general',daily ? 'Ejecución' : 'Fecha y estado','Prioridad'], widths:[.40,.30,.18,.12],
        rows:shown.map(t => [reportExcerpt(t.title,100),reportExcerpt(s.goalsById.get(t.goalId)?.title || unassignedGoal,80),
          (daily ? '' : shortDate(t.date,s.range.from.slice(0,4)!==s.range.to.slice(0,4))+'\n')+stages[executionStage(t)].single,t.priority])});
    }

    if (s.absenceSection) sections.push(s.absenceSection);
    let takeaway = '';
    if (!s.tasks.length && !milestones.length && !s.absenceSection) takeaway = s.spaces.length
      ? 'En este período se registraron únicamente espacios sin objetivo.' : 'No se registraron actividades ni resultados en el período.';
    const footnote = 'Las horas corresponden a tramos cerrados. El cumplimiento del plan se calcula con la casilla «Hecho».';
    return {period,from:s.range.from,to:s.range.to,title:reportTitles[period],periodLabel:dateText,author,takeaway,metrics,sections,footnote,abbreviatedComments:!!history?.abbreviated,
      filename:`Informe_${({day:'diario',week:'semanal',month:'mensual',custom:'de_gestion'})[period]}_${s.range.from}${s.range.from===s.range.to?'':'_'+s.range.to}.pdf`};
  }

  function reportSection(section,dashboard=false) {
    const rowHTML = (row,i) => {
      if (section.kind !== 'comments') return '<tr>'+row.map(cell=>`<td>${esc(cell)}</td>`).join('')+'</tr>';
      const [title,...objective] = row[0].split('\n');
      const [date,stage] = row[1].split('\n');
      const comment = commentHTML({comment:row[2],mentions:section.mentions?.[i]});
      return `<tr class="ji-comment-row ${section.joins[i] ? 'ji-repeat' : ''}"><td><div class="ji-comment-key"><b>${esc(title)}</b><small>${esc(objective.join('\n'))}</small></div></td><td><time>${esc(date)}</time><small>${esc(stage)}</small></td><td>${comment}</td></tr>`;
    };
    const title=esc(section.title), subtitle=section.subtitle ? `<p>${esc(section.subtitle)}</p>` : '';
    const heading=dashboard ? `<header class="ji-panel-head"><div><h2>${title}</h2>${subtitle}</div></header>` : `<h3>${title}</h3>${subtitle}`;
    return `<section class="${dashboard ? 'panel ji-panel' : 'ji-paper-section'}"${section.kind==='absences'?' data-report-absences':''}>${heading}
      <div class="${dashboard ? 'ji-table-scroll' : 'ji-paper-scroll'}"><table${dashboard ? ' class="ji-table"' : ''}><colgroup>${section.widths.map(w => `<col style="width:${Math.round(w*100)}%">`).join('')}</colgroup>
      <thead><tr>${section.columns.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${section.rows.map(rowHTML).join('')}</tbody></table></div></section>`;
  }

  function reportHTML(report) {
    const author = report.author;
    const byline = author ? `<span class="ji-paper-author"><span class="ji-paper-avatar" aria-hidden="true">${esc(author.initials)}${author.photo ? `<img src="${esc(author.photo)}" alt="">` : ''}</span><span>${esc(author.name)}</span></span>` : '';
    return `<article class="ji-paper"><header class="ji-paper-head">
      <div class="ji-paper-masthead"><span class="ji-paper-brand"><img src="./assets/icons/mark.svg" alt="" width="26" height="26">Workance</span>${byline}</div>
      <h2 id="ji-report-title">${esc(report.title)}</h2><p>${esc(report.periodLabel)}</p></header>
      ${report.takeaway ? `<p class="ji-paper-lead">${esc(report.takeaway)}</p>` : ''}
      <dl class="ji-paper-metrics" style="--ji-metric-count:${report.metrics.length}">${report.metrics.map(m=>`<div><dt>${esc(m.label)}</dt><dd>${esc(m.value)}</dd><small>${esc(m.note)}</small></div>`).join('')}</dl>
      ${report.sections.map(section=>reportSection(section)).join('')}
      <footer class="ji-paper-note">${esc(report.footnote)}</footer></article>`;
  }

  function showReport(makeReport, ctx, refreshTeam, onReturn) {
    let summary=makeReport(false);
    let full=summary.abbreviatedComments ? makeReport(true) : summary;
    const dialog=document.createElement('dialog');
    dialog.className='ji-report-dialog'; dialog.setAttribute('aria-labelledby','ji-report-title');
    const trigger=document.activeElement;
    if (refreshTeam) {
      dialog.dataset.scopedReport='team';
      sharedReport=dialog;
    }
    dialog.innerHTML=`<div class="ji-report-tools"><span>Informe gerencial</span><div>${summary.abbreviatedComments || refreshTeam ? '<label class="ji-edition"><span>Edición del informe</span><select data-edition aria-label="Edición del informe"><option value="summary">Comentarios destacados</option><option value="complete">Comentarios completos</option></select></label>' : ''}<button type="button" class="btn ghost" data-print-paper>${ctx.icon('printer',16)} Imprimir</button><button type="button" class="btn primary" data-pdf>${ctx.icon('download',16)} Descargar PDF</button><button type="button" class="icon-btn" aria-label="Cerrar informe" data-close-report>${ctx.icon('x',18)}</button></div></div><div class="ji-report-message" role="status" hidden></div><div class="ji-paper-wrap">${reportHTML(summary)}</div>`;
    const paper=dialog.querySelector('.ji-paper-wrap');
    paper.addEventListener('error',e=>{
      if (e.target.matches?.('.ji-paper-avatar img')) e.target.remove();
    },true);
    const edition=dialog.querySelector('[data-edition]');
    const exportReport=()=>edition?.value==='complete' ? full : summary;
    edition?.addEventListener('change',()=>{paper.innerHTML=reportHTML(exportReport());});
    document.body.append(dialog);
    const download=dialog.querySelector('[data-pdf]'),message=dialog.querySelector('.ji-report-message');
    const printButton=dialog.querySelector('[data-print-paper]');
    let printingAuthorized=false;
    const preparePaper=()=>{
      if (!refreshTeam || printingAuthorized) document.body.classList.add('ji-printing');
    };
    const restorePaper=()=>{
      document.body.classList.remove('ji-printing');
      printingAuthorized=false;
      delete dialog.dataset.printAllowed;
    };
    const printWindow=dialog.ownerDocument.defaultView;
    printWindow.addEventListener('beforeprint',preparePaper);
    printWindow.addEventListener('afterprint',restorePaper);
    async function authorizeEdition() {
      if (!refreshTeam) return true;
      let makeFresh;
      try { makeFresh=await refreshTeam(); }
      catch {
        if (dialog.open) {
          dialog.close();
          ctx.toast('El informe del equipo ya no está disponible. Vuelve a consultar el equipo.');
          ctx.render();
        }
        return false;
      }
      if (!dialog.open) return false;
      const previous=JSON.stringify(exportReport());
      summary=makeFresh(false);
      full=summary.abbreviatedComments ? makeFresh(true) : summary;
      if (JSON.stringify(exportReport())===previous) return true;
      paper.innerHTML=reportHTML(exportReport());
      message.textContent='El equipo tiene cambios. Revisa la vista actualizada y vuelve a elegir imprimir o descargar.';
      message.hidden=false;
      return false;
    }
    async function output(kind) {
      if (download.disabled || printButton.disabled) return;
      download.disabled=true;
      printButton.disabled=true;
      if (edition) edition.disabled=true;
      const button=kind==='pdf' ? download : printButton;
      button.setAttribute('aria-busy','true');
      message.hidden=true;
      try {
        if (refreshTeam && !(await authorizeEdition())) return;
        if (kind==='pdf') await window.JReportPDF.download(exportReport(),paper.querySelector('.ji-paper'));
        else {
          printingAuthorized=true;
          dialog.dataset.printAllowed='true';
          preparePaper();
          printWindow.print();
        }
      } catch {
        message.textContent=kind==='pdf' ? 'No se pudo generar el PDF. Vuelve a intentarlo.' : 'No se pudo imprimir el informe.';
        message.hidden=false;
      } finally {
        download.disabled=false;
        printButton.disabled=false;
        if (edition) edition.disabled=false;
        button.removeAttribute('aria-busy');
      }
    }
    const stopReportWatch=refreshTeam ? watchTeamAccess(dialog,async()=>{
      if (dialog.open && !download.disabled) await authorizeEdition();
    }) : null;
    download.addEventListener('click',()=>output('pdf'));
    printButton.addEventListener('click',()=>output('print'));
    dialog.querySelector('[data-close-report]').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{
      printWindow.removeEventListener('beforeprint',preparePaper);
      printWindow.removeEventListener('afterprint',restorePaper);
      stopReportWatch?.();
      if (sharedReport===dialog) sharedReport=null;
      restorePaper();dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});
      if (onReturn) void onReturn();
    },{once:true});
    dialog.showModal(); dialog.querySelector('[data-close-report]').focus();
  }

  const goalTitleOrder = new Intl.Collator('es-PE', {sensitivity:'base', numeric:true});

  const expandedGoals = new Set();
  const openActivities = new Map();

  function activityStatusAtCutoff(group) {
    const latest = group.records.reduce((last,row) => row.statusStamp > last ? row.statusStamp : last, '');
    if (!latest) return {label:group.latest ? 'Pendiente' : 'Programada'};
    const day = latest.slice(0,10);
    const rows = group.records.filter(row => row.statusStamp.startsWith(day));
    const lastStart = latest.slice(11);
    // Tramos superpuestos o filas sin hora pueden corresponder a la última actualización.
    const candidates = rows.filter(({statusSegment:segment}) => !segment || !segment.end || segment.end > lastStart || segment.start === lastStart);
    const states = new Set(candidates.map(({record}) => model().statuses.includes(record.status) ? record.status : 'Sin estado'));
    return {label:states.size === 1 ? states.values().next().value : 'Por confirmar', day};
  }

  function goalDirectory(state, titleForTask = task => task.title) {
    const catalog = model().categoryList(state);
    const byId = new Map(catalog.map(c => [c.id, c]));
    const byName = new Map(catalog.map(c => [c.title, c]));
    const mixed = {key:'mixed', title:'Varias categorías', color:neutral};
    const unassigned = {key:'unassigned', title:'Sin categoría', color:neutral};
    const entries = new Map(state.goals.map(goal => [goal.id, {goal, tasks:[], activities:new Map(), taskCategories:new Set(), minutes:0, days:new Set()}]));
    const now = new Date();
    const today = model().today(now);
    const cutoff = today + ' ' + model().timeNow(now);
    for (const task of state.tasks) {
      const entry = entries.get(task.goalId);
      if (task.kind === 'space' || !entry) continue;
      // La clasificación histórica del objetivo también puede venir de una actividad planificada.
      const category = byName.get(task.category);
      if (category) entry.taskCategories.add(category);
      const segments = [...task.segments].sort((a,b) => a.start.localeCompare(b.start));
      const elapsed = segments.filter(s => s.end && task.date + ' ' + s.end <= cutoff);
      const minutes = model().minutes({segments:elapsed});
      entry.tasks.push(task);
      entry.minutes += minutes;
      if (minutes) entry.days.add(task.date);
      const title = titleForTask(task).trim();
      const key = model().activityTitleKey(title);
      if (!entry.activities.has(key)) entry.activities.set(key, {key, title, records:[], minutes:0, unscheduled:0, next:'', latest:''});
      const activity = entry.activities.get(key);
      const started = segments.filter(s => task.date + ' ' + s.start <= cutoff).at(-1);
      // Un avance o cierre anotado hoy ya es vigente aunque todavía no llegue su primer tramo.
      const reportedToday = task.date === today && (task.status === 'En proceso' || task.status === 'Culminado');
      const statusSegment = started || (reportedToday ? segments[0] : undefined);
      let stamp = '';
      if (statusSegment) stamp = task.date + ' ' + statusSegment.start;
      else if (!segments.length && task.date <= today) stamp = task.date;
      // Un pendiente sin horario cuenta como registro del plan, pero no actualiza el estado.
      const statusStamp = !segments.length && task.status === 'Pendiente' ? '' : stamp;
      activity.records.push({record:task, segments, statusSegment, statusStamp});
      if (stamp > activity.latest) activity.latest = stamp;
      activity.minutes += minutes;
      if (!segments.length) {
        activity.unscheduled++;
        if (task.date > today && (!activity.next || task.date < activity.next)) activity.next = task.date;
        continue;
      }
      const scheduled = segments.find(s => task.date + ' ' + s.start > cutoff);
      if (scheduled) {
        const stamp = task.date + ' ' + scheduled.start;
        if (!activity.next || stamp < activity.next) activity.next = stamp;
      }
    }

    // Sin clasificación explícita, un historial mixto también se encuentra por sus categorías reales.
    const used = new Set();
    for (const entry of entries.values()) {
      const inherited = entry.taskCategories.size === 1 ? [...entry.taskCategories][0] : null;
      entry.category = byId.get(entry.goal.categoryId) || inherited;
      entry.group = entry.category || (entry.taskCategories.size ? mixed : unassigned);
      used.add(entry.group);
      if (entry.group === mixed) for (const category of entry.taskCategories) used.add(category);
    }
    const groups = [...catalog, mixed, unassigned].filter(group => used.has(group));
    return {entries, groups};
  }

  function sharedGoalDirectory(goal,tasks) {
    const records = new Map();
    const latestByThread = new Map();
    for (const task of tasks) {
      if (task.goalId !== goal.id || task.kind === 'space' || records.has(task.id)) continue;
      records.set(task.id,task);
      const thread = task.workspaceThread || task.id;
      const lastStart = task.segments.reduce((latest,s) => s.start > latest ? s.start : latest, '');
      const stamp = [task.date,lastStart,task.id].join('|');
      if (!latestByThread.has(thread) || stamp > latestByThread.get(thread).stamp) {
        latestByThread.set(thread,{stamp,title:task.title});
      }
    }
    // Un cambio de título acompaña sólo al hilo identificado, sin vincular homónimos por su nombre anterior.
    return goalDirectory({goals:[goal],categories:[],tasks:[...records.values()]},
      task => latestByThread.get(task.workspaceThread || task.id).title);
  }

  function categoryKey(group) {
    return group.id ? 'category:' + group.id : group.key;
  }

  function categoryName(category) {
    return category.title + (category.archived ? ' (archivada)' : '');
  }

  function recordOrder(a,b) {
    return a.record.date.localeCompare(b.record.date) || a.segments[0].start.localeCompare(b.segments[0].start);
  }

  function annotation(record,field) {
    if (!String(record[field] ?? '').trim()) return '<span class="ji-field-empty">Sin '+(field === 'context' ? 'contexto' : 'comentario')+'</span>';
    return window.JMentions?.render?.(record,field) ?? esc(record[field]);
  }

  function recordTimeline(group, ctx) {
    const timed = group.records.filter(item => item.segments.length);
    if (!timed.length) return '<p class="ji-log-empty">Esta actividad aún no tiene registros con horario.</p>';
    const dates = new Map();
    for (const item of timed.sort(recordOrder)) {
      if (!dates.has(item.record.date)) dates.set(item.record.date,[]);
      dates.get(item.record.date).push(item);
    }
    let sequence = 0;
    return [...dates].map(([date,entries]) => {
      const dateLabel = esc(shortDate(date,true));
      const start = sequence + 1;
      const items = entries.map(({record, segments}) => {
        const times = segments.map(segment =>
          '<span>'+esc(segment.start)+'–'+esc(segment.end || 'sin cierre')+'</span>').join('');
        sequence++;
        return `<li class="ji-log-item" data-history-record="${esc(record.id)}">
          <div class="ji-log-stamp"><span class="ji-log-number" data-history-number aria-hidden="true">${sequence}</span>
            <div class="ji-log-times" role="group" aria-label="Horario">${times}</div></div>
          <div class="ji-log-entry">${ctx.openSharedRecord ? '<span class="ji-log-author">'+esc(record.workspaceAuthor)+'</span>' : ''}<dl class="ji-log-evidence"><div><dt>Contexto</dt><dd>${annotation(record,'context')}</dd></div><div><dt>Comentario</dt><dd>${annotation(record,'comment')}</dd></div></dl>
          <button type="button" class="ji-open-log" data-open-goal-record="${esc(record.id)}"${ctx.openSharedRecord ? ' data-wsa-record="'+esc(record.id)+'"' : ''} aria-label="Abrir registro ${sequence} de ${esc(record.title)} del ${dateLabel}">Abrir registro ${ctx.icon('arrow-up-right',13)}</button></div>
        </li>`;
      }).join('');
      return `<section class="ji-log-day" data-history-date="${esc(date)}"><h4>${window.JUI.faIcon('calendar-days',13)}<time datetime="${esc(date)}">${dateLabel}</time></h4><ol start="${start}" aria-label="Registros del ${dateLabel}">${items}</ol></section>`;
    }).join('');
  }

  let detailNumber=0;
  function showReadOnlyDetail(title,kind,date,body,ctx,trigger,recordId,editInSheet) {
    const dialog = document.createElement('dialog');
    const heading='ji-record-title-'+(++detailNumber);
    dialog.className = 'ji-dialog ji-record-detail';
    if (recordId) dialog.setAttribute('data-goal-record-detail',recordId);
    dialog.setAttribute('aria-labelledby',heading);
    dialog.innerHTML = `<header><div><span>${esc(kind)}</span><h2 id="${heading}">${esc(title)}</h2>
      ${date ? '<time datetime="'+esc(date)+'">'+esc(model().formatDate(date))+'</time>' : ''}</div>
      <button class="icon-btn" type="button" data-close-record aria-label="Cerrar detalle">${ctx.icon('x',18)}</button></header>
      <div class="${recordId?'wr-record-body':'ji-record-body'}">${body}</div>
      ${editInSheet ? '<footer class="jd-detail-actions"><button class="btn primary" type="button" data-edit-goal-record>'+ctx.icon('pencil',15)+' Editar actividades</button></footer>' : ''}`;
    document.body.appendChild(dialog);
    const close = dialog.querySelector('[data-close-record]');
    close.addEventListener('click',() => dialog.close());
    if (editInSheet) dialog.querySelector('[data-edit-goal-record]').addEventListener('click',() => {
      const proceed = () => {
        if (dialog.open && ctx.isCurrentPage?.() !== false && ctx.canEdit?.() !== false) dialog.close('edit');
      };
      if (ctx.canEdit?.() === false) ctx.requestLinkEdit?.(proceed);
      else proceed();
    });
    dialog.addEventListener('close',() => {
      dialog.remove();
      if (trigger?.isConnected) trigger.focus({preventScroll:true});
      if (dialog.returnValue === 'edit') editInSheet?.();
    },{once:true});
    dialog.showModal();
    close.focus({preventScroll:true});
  }

  function openRecord(record,goal,ctx,trigger) {
    const body=window.JActivityDetail.personal(record,ctx,{goal});
    const canLaunchSheet = trigger && !ctx.space?.id && ctx.openActivitySheet && (ctx.canEdit?.() !== false || ctx.requestLinkEdit);
    showReadOnlyDetail(record.title,record.kind==='space'?'Detalle del espacio':'Detalle de la actividad','',body,ctx,trigger,record.id,
      canLaunchSheet ? () => ctx.openActivitySheet(record.id) : undefined);
  }

  function openCitedDetail(source,ctx) {
    if (source.type==='goal') {
      const entry=goalDirectory(ctx.state).entries.get(source.id);
      if (!entry) return ctx.toast('El objetivo ya no está disponible.');
      const {goal,group,minutes}=entry;
      const fields=[['Estado',goal.status],['Categoría',group.title],['Tiempo registrado',formatTime(minutes)]];
      const text=[['Descripción',goal.description],['Resultado',goal.result],['Fecha del resultado',goal.achievedOn && shortDate(goal.achievedOn,true)]];
      const rows=pairs=>pairs.filter(([,value])=>value).map(([key,value])=>'<div><dt>'+key+'</dt><dd>'+esc(value)+'</dd></div>').join('');
      const body='<dl class="ji-record-facts">'+rows(fields)+'</dl><dl class="ji-record-text">'+rows(text)+'</dl>';
      return showReadOnlyDetail(goal.title,'Objetivo general','',body,ctx);
    }
    if (source.type!=='task' && source.type!=='space') return;
    const record=ctx.state.tasks.find(row=>row.id===source.id);
    if (!record) return ctx.toast('El registro ya no está disponible.');
    openRecord(record,ctx.state.goals.find(goal=>goal.id===record.goalId),ctx);
  }

  function activityBrowser(entry, ctx, inDirectory, expanded = openActivities) {
    const {goal, activities, tasks} = entry;
    const active = expanded.get(goal.id);
    const groups = [...activities.values()].sort((a,b) => b.latest.localeCompare(a.latest) ||
      a.next.localeCompare(b.next) || goalTitleOrder.compare(a.title,b.title));
    const dateHeading = groups.every(g=>g.latest) ? 'Último registro' :
      groups.every(g=>!g.latest) ? 'Próxima fecha' : 'Fecha';
    const shared = Boolean(ctx.teamSharing);
    const list = groups.map(group => {
      const opened = active?.has(group.key);
      const date = (group.latest || group.next).slice(0,10);
      const {label:status, day:statusDay} = activityStatusAtCutoff(group);
      const time = group.unscheduled === group.records.length ? 'Sin horario' : esc(formatTime(group.minutes));
      const statusLabel = status === 'Programada' ? 'Solo hay registros futuros' : 'Estado según Actividades del día';
      const dateLabel = group.latest ? 'Último registro' : 'Próxima fecha';
      const name = shared ? '<span class="ji-team-title"><strong>'+esc(group.title)+'</strong><small data-thread-author></small></span>' : '<strong>'+esc(group.title)+'</strong>';
      return `<details class="ji-activity-group" data-activity-history="${esc(group.key)}"${opened ? ' open' : ''}>
        <summary><span class="ji-activity-name">${ctx.icon('chevron-right',15)}${name}</span>
        <span class="ji-activity-status" data-status="${esc(status)}" title="${statusLabel}"><span class="jd-sr">${statusLabel}. </span>${esc(status)}</span>
        ${shared ? '<span class="ji-team-share" data-share-activity="'+esc(group.key)+'" aria-label="Compartido con el equipo"></span>' : ''}
        <span class="ji-activity-stat ji-stat-count"><span class="ji-stat-label jd-sr">Registros</span><span>${group.records.length}</span></span>
        <span class="ji-activity-stat ji-stat-time"><span class="ji-stat-label jd-sr">Dedicación</span><span>${time}</span></span>
        <span class="ji-activity-stat ji-stat-date"><span class="ji-stat-label${dateHeading==='Fecha'?'':' jd-sr'}">${dateLabel}</span><time datetime="${esc(date)}">${esc(shortDate(date,true))}</time></span></summary>
        ${status==='Por confirmar'?'<p class="ji-status-note">Los registros del '+esc(shortDate(statusDay,true))+' tienen estados distintos y sus horarios no permiten determinar cuál fue el último. Revisa esa jornada en Actividades para consultar sus estados.</p>':''}
        ${!ctx.space?.id && ctx.canEdit?.() !== false ? '<div class="ji-history-actions"><button type="button" class="wsa-history-share" data-rename-goal-activity="'+esc(group.key)+'">'+ctx.icon('pencil',14)+' Cambiar nombre</button><button type="button" class="wsa-history-share" data-share-goal-history="'+esc(group.key)+'">'+ctx.icon('team',14)+' Compartir esta actividad e historial</button></div>' : ''}
        <div class="ji-record-timeline">${opened ? recordTimeline(group,ctx) : ''}</div>
      </details>`;
    }).join('');
    const action = inDirectory ? `<button type="button" class="ji-goal-sheet-link" data-goal-detail="${esc(goal.id)}">Ver ficha del objetivo ${ctx.icon('arrow-up-right',14)}</button>` : '';
    return `<section class="ji-activity-browser" data-history-for="${esc(goal.id)}"${shared?' data-team-sharing':''}>
      <header><div><span class="ji-history-totals">${label(activities.size,'actividad','actividades')} · ${label(tasks.length,'registro','registros')}${shared?' · Visible para todo el equipo':''}</span></div><div class="wsa-goal-actions">${ctx.canEdit?.() !== false ? '<button type="button" class="btn ghost" data-share-goal-history>'+ctx.icon('team',14)+' Compartir objetivo e historial</button>' : ''}${action}</div></header>
      ${window.JPersonalTeamLinks?.listHTML(goal,ctx) || ''}
      ${list ? '<div class="ji-activity-columns" aria-hidden="true"><span>Actividad</span><span>Estado</span>'+(shared?'<span class="ji-share-heading">Compartido</span>':'')+'<span>Registros</span><span>Dedicación</span><span>'+dateHeading+'</span></div>'+list : '<p class="ji-log-empty">Este objetivo aún no tiene actividades registradas.</p>'}
    </section>`;
  }

  function bindActivityBrowsers(el, directory, ctx, expanded = openActivities) {
    el.querySelectorAll('[data-history-for]').forEach(browser => {
      const id = browser.dataset.historyFor;
      const entry = directory.entries.get(id);
      window.JPersonalTeamLinks?.bindList(browser,entry.goal,ctx);
      browser.querySelectorAll('details[data-activity-history]').forEach(details => {
        const key = details.dataset.activityHistory;
        details.addEventListener('toggle', () => {
          if (!details.isConnected) return;
          if (details.open) {
            if (!expanded.has(id)) expanded.set(id, new Set());
            expanded.get(id).add(key);
            const body = details.querySelector('.ji-record-timeline');
            if (!body.firstElementChild) body.innerHTML = recordTimeline(entry.activities.get(key),ctx);
          } else {
            expanded.get(id)?.delete(key);
          }
        });
      });
      browser.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button?.hasAttribute('data-rename-goal-activity')) {
          const group = entry.activities.get(button.dataset.renameGoalActivity);
          if (group) renameActivityForm(el, ctx, entry.goal, group, expanded, button);
          return;
        }
        if (button?.hasAttribute('data-share-goal-history')) {
          return window.JSpaceActivities.shareGoal(ctx,id,button.dataset.shareGoalHistory || '');
        }
        if (button?.hasAttribute('data-open-goal-record')) {
          if (ctx.openSharedRecord) return ctx.openSharedRecord(button.dataset.openGoalRecord);
          const record = entry.tasks.find(task => task.id === button.dataset.openGoalRecord);
          if (record) openRecord(record,entry.goal,ctx,button);
        }
        if (button?.hasAttribute('data-goal-detail')) {
          filters.goalId = id;
          ctx.render();
          el.querySelector('[data-goals-back]')?.focus({preventScroll:true});
        }
      });
    });
  }

  function renameActivityForm(el, ctx, goal, group, expanded, trigger) {
    if (ctx.space?.id || ctx.canEdit?.() === false || document.querySelector('.ji-activity-rename[open]')) return;
    const records = model().goalActivityRecords(ctx.state,goal.id,group.key);
    const expectedIds = new Set(records.map(row => row.id));
    const unscheduled = records.filter(row => !row.segments.length).length;
    const dialog = document.createElement('dialog');
    dialog.className = 'ji-dialog ji-activity-rename';
    dialog.setAttribute('data-edit-dialog','');
    dialog.setAttribute('aria-labelledby','ji-rename-heading');
    dialog.innerHTML = `<form class="ji-form"><header><h2 id="ji-rename-heading">Cambiar nombre de actividad</h2>
      <button type="button" class="icon-btn" data-cancel aria-label="Cerrar">${ctx.icon('x',18)}</button></header>
      <div class="ji-form-body"><label>Nombre de la actividad<input name="title" required autocomplete="off" value="${esc(group.title)}" aria-describedby="ji-rename-scope"></label>
      <p id="ji-rename-scope">El cambio se aplicará a ${label(records.length,'registro','registros')} de <strong>${esc(goal.title)}</strong>${unscheduled ? ', incluidos los registros sin horario ('+unscheduled+')' : ''}.</p>
      <p class="ji-form-error" role="alert" hidden></p></div>
      <footer><span></span><button type="button" class="btn ghost" data-cancel>Cancelar</button><button type="submit" class="btn primary">Guardar nombre</button></footer></form>`;
    document.body.appendChild(dialog);
    const form = dialog.querySelector('form');
    const input = form.elements.title;
    const error = form.querySelector('.ji-form-error');
    let busy = false, focusAfterClose = trigger;
    form.querySelectorAll('[data-cancel]').forEach(button => button.addEventListener('click',() => dialog.close()));
    dialog.addEventListener('cancel',event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close',() => {
      dialog.remove();
      if (focusAfterClose?.isConnected) focusAfterClose.focus({preventScroll:true});
    },{once:true});
    input.addEventListener('input',() => { error.hidden = true; });
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (busy || ctx.canEdit?.() === false) return;
      const title = input.value.trim();
      if (records.every(row => row.title === title)) return dialog.close();
      busy = true;
      for (const field of form.elements) field.disabled = true;
      let reason = '';
      const saved = await ctx.mutate(state => {
        try { model().renameGoalActivity(state,goal.id,group.key,title,expectedIds); }
        catch (err) { reason = err.message; throw err; }
      });
      if (!saved) {
        busy = false;
        for (const field of form.elements) field.disabled = false;
        error.textContent = reason || 'No se pudo guardar el nombre. Revisa el aviso de guardado y vuelve a intentarlo.';
        error.hidden = false;
        input.focus();
        return;
      }
      const key = model().activityTitleKey(title);
      if (!expanded.has(goal.id)) expanded.set(goal.id,new Set());
      expanded.get(goal.id).delete(group.key);
      expanded.get(goal.id).add(key);
      const browser = [...el.querySelectorAll('[data-history-for]')].find(node => node.dataset.historyFor === goal.id);
      const branch = browser && [...browser.querySelectorAll('details[data-activity-history]')].find(node => node.dataset.activityHistory === key);
      if (branch) {
        branch.open = true;
        focusAfterClose = branch.querySelector('[data-rename-goal-activity]');
      }
      dialog.close();
      ctx.toast('Nombre actualizado en '+label(expectedIds.size,'registro','registros')+'.');
    });
    dialog.showModal();
    input.focus();
    input.select();
  }

  function goalRow(entry, ctx, index) {
    const {goal, category, group} = entry;
    const names = !category && entry.taskCategories.size > 1
      ? [...entry.taskCategories].map(categoryName).sort(goalTitleOrder.compare).join(' · ')
      : categoryName(group);
    const minutes = entry.minutes;
    const expanded = expandedGoals.has(goal.id);
    const panelId = 'ji-goal-history-' + index;
    return `<tr data-goal-row="${esc(goal.id)}">
      <th scope="row" class="ji-goal-name"><button type="button" class="ji-goal-link" data-goal="${esc(goal.id)}" aria-expanded="${expanded}" aria-controls="${panelId}">${ctx.icon('chevron-right',15)}${mark(goal.color)}<span>${esc(goal.title)}</span></button></th>
      <td class="ji-goal-category"><span class="ji-category-value">${mark(group.color)}<span>${esc(names)}</span></span></td>
      <td class="ji-goal-status"><span class="ji-badge${goal.status === 'Alcanzado' ? ' is-achieved' : ''}">${esc(goal.status)}</span></td>
      <td class="ji-goal-time"><span>${esc(formatTime(minutes))}</span></td>
      <td class="ji-goal-count"><span>${entry.activities.size}</span><span class="ji-mobile-unit"> ${entry.activities.size === 1 ? 'actividad' : 'actividades'}</span></td>
    </tr><tr class="ji-goal-expansion" id="${panelId}" data-goal-children="${esc(goal.id)}"${expanded ? '' : ' hidden'}><td colspan="5">${expanded ? activityBrowser(entry,ctx,true) : ''}</td></tr>`;
  }

  function goalDetail(el, ctx, entry) {
    const {goal, category, group} = entry;
    const minutes = entry.minutes;
    const days = entry.days.size;
    const editable = ctx.canEdit?.() !== false;
    el.innerHTML = `<div class="ji-page"><button class="ji-back" data-goals-back>${ctx.icon('chevron-left', 16)} Volver a objetivos</button><header class="ji-head ji-detail-head"><div><span class="ji-goal-tag">${mark(group.color)}${esc(group.title)}${group.archived ? ' (archivada)' : ''} <span aria-hidden="true">/</span> ${mark(goal.color)}Objetivo general · ${esc(goal.status)}</span><h1>${esc(goal.title)}</h1>${goal.description ? `<p>${esc(goal.description)}</p>` : ''}</div><div class="ji-actions"${editable ? '' : ' hidden'}><button class="btn ghost" data-edit-goal>${ctx.icon('pencil', 16)} Editar objetivo general</button><button class="btn primary" data-create-task>${ctx.icon('plus', 16)} Actividad vinculada</button></div></header><div class="ji-kpis compact ji-goal-kpis">${metric('Tiempo invertido',formatTime(minutes),'Tramos finalizados hasta ahora','clock','teal',ctx)}${metric('Días con dedicación',String(days),'Fechas con tiempo registrado','calendar','violet',ctx)}</div>
    ${goal.status === 'Alcanzado' || goal.result ? `<section class="panel ji-panel ji-outcome"><div class="ji-panel-head"><div><h2>${goal.status === 'Alcanzado' ? 'Resultado alcanzado' : 'Avance del objetivo general'}</h2>${goal.achievedOn ? `<p>${esc(shortDate(goal.achievedOn, true))}</p>` : ''}</div></div><p>${esc(goal.result)}</p></section>` : ''}
    <div class="panel ji-goal-activity-panel">${activityBrowser(entry,ctx,false)}</div></div>`;
    el.querySelector('[data-goals-back]').addEventListener('click', () => {
      filters.goalId = '';
      ctx.render();
      const trigger = [...el.querySelectorAll('[data-goal]')].find(button => button.dataset.goal === goal.id);
      (trigger || el.querySelector('[data-goal-category]'))?.focus({preventScroll:true});
    });
    el.querySelector('[data-edit-goal]').addEventListener('click', () => goalForm(goal, ctx));
    el.querySelector('[data-create-task]').addEventListener('click', () => ctx.openTask(null, { goalId:goal.id, category:category?.archived ? undefined : category?.title }));

  }

  function goalsView(el, ctx) {
    const directory = goalDirectory(ctx.state);
    const selected = directory.entries.get(filters.goalId);
    if (selected) {
      goalDetail(el,ctx,selected);
      bindActivityBrowsers(el,directory,ctx);
      return;
    }
    filters.goalId = '';
    const groups = directory.groups;
    const selectedCategory = groups.find(group => categoryKey(group) === filters.goalCategory);
    if (!selectedCategory) filters.goalCategory = '';
    const visible = [...directory.entries.values()].filter(entry => {
      const matchesCategory = !selectedCategory || entry.group === selectedCategory ||
        (!entry.category && entry.taskCategories.has(selectedCategory));
      return matchesCategory && (filters.scope === 'Todos' || filters.scope === entry.goal.status);
    }).sort((left, right) => goalTitleOrder.compare(left.goal.title, right.goal.title));
    const editable = ctx.canEdit?.() !== false;
    const count = label(visible.length, 'objetivo', 'objetivos');
    const statusOptions = [['Todos','Todos'],['En curso','En curso'],['Alcanzado','Alcanzados']];
    const toolbar = `<div class="ji-directory-toolbar"><label class="ji-category-filter"><span>Categoría</span>
      <select data-goal-category><option value="">Todas las categorías</option>${groups.map(group =>
        `<option value="${esc(categoryKey(group))}"${group === selectedCategory ? ' selected' : ''}>${esc(categoryName(group))}</option>`).join('')}</select></label>
      <div class="ji-switch" role="group" aria-label="Estado del objetivo general">${statusOptions.map(([key, text]) =>
        `<button type="button" data-scope="${key}" aria-pressed="${filters.scope === key}">${text}</button>`).join('')}</div>
      <span class="ji-count" role="status">${count}</span></div>`;
    const table = `<table class="ji-directory-table" aria-label="Objetivos generales"><thead><tr>
      <th scope="col">Objetivo</th><th scope="col">Categoría</th><th scope="col">Estado</th>
      <th scope="col">Tiempo registrado</th><th scope="col">Actividades</th>
      </tr></thead><tbody>${visible.map((entry,index) => goalRow(entry,ctx,index)).join('')}</tbody></table>`;
    const panel = ctx.state.goals.length
      ? toolbar + (visible.length ? table : '<div class="ji-no-goals"><h2>Sin objetivos con estos filtros</h2><button type="button" class="btn ghost" data-clear-goal-filters>Quitar filtros</button></div>')
      : `<div class="ji-no-goals"><h2>Todavía no hay objetivos generales</h2>${editable ? '<p>Crea un objetivo para vincular sus actividades.</p>' : ''}</div>`;
    el.innerHTML = `<div class="ji-page ji-goal-directory"><header class="ji-head"><h1>Objetivos generales</h1>
      <div class="ji-actions"><button type="button" class="btn ghost" data-goal-categories>${ctx.icon('layers',16)} Categorías</button>
      <button type="button" class="btn primary" data-new-goal${editable ? '' : ' hidden'}>${ctx.icon('plus',17)} Nuevo objetivo general</button></div></header>
      <section class="panel ji-directory-panel">${panel}</section></div>`;
    el.querySelector('[data-goal-categories]').addEventListener('click', () => ctx.navigate('categories'));
    el.querySelector('[data-new-goal]').addEventListener('click', () => goalForm(null, ctx));
    el.querySelector('.ji-directory-table')?.addEventListener('click', event => {
      const row = event.target.closest('[data-goal-row]');
      if (!row) return;
      const id = row.dataset.goalRow;
      if (expandedGoals.has(id)) expandedGoals.delete(id);
      else expandedGoals.add(id);
      ctx.render();
      const trigger = [...el.querySelectorAll('[data-goal]')].find(button => button.dataset.goal === id);
      trigger?.focus({preventScroll:true});
    });
    bindActivityBrowsers(el,directory,ctx);
    el.querySelector('[data-goal-category]')?.addEventListener('change', event => {
      filters.goalCategory = event.currentTarget.value;
      ctx.render();
      el.querySelector('[data-goal-category]')?.focus({preventScroll:true});
    });
    el.querySelectorAll('[data-scope]').forEach(button => button.addEventListener('click', () => {
      filters.scope = button.dataset.scope;
      ctx.render();
      el.querySelector('[data-scope][aria-pressed="true"]')?.focus({preventScroll:true});
    }));
    el.querySelector('[data-clear-goal-filters]')?.addEventListener('click', () => {
      filters.goalCategory = '';
      filters.scope = 'Todos';
      ctx.render();
      el.querySelector('[data-goal-category]')?.focus({preventScroll:true});
    });
  }

  function sharedGoalChoices(dialog,ctx) {
    const hint=dialog.querySelector('[data-goal-name-hint]');
    const store=window.JStore;
    if (!hint || !ctx.user?.id || !store?.spaceRequest) return () => null;
    const title=dialog.querySelector('input[name="title"]');
    let available=[], selected=null, sequence=0;
    const current=()=>dialog.open && ctx.isCurrentPage?.()!==false && store.activeOwner()===ctx.user.id;
    function show() {
      if (!current()) { hint.hidden=true;return; }
      const key=model().goalNameKey(title.value);
      const matches=key ? available.filter(goal=>model().goalNameKey(goal.title)===key) : [];
      if (!matches.includes(selected)) selected=null;
      hint.hidden=!matches.length; hint.replaceChildren();
      if (!matches.length) return;
      const label=document.createElement('span');
      label.textContent=selected ? 'Se vinculará con «'+selected.title+'» de '+selected.teamName+' al guardar.' :
        'Este nombre ya figura en tus equipos. Puedes vincular tu objetivo al guardarlo.';
      hint.append(label);
      for (const goal of selected ? [selected] : matches) {
        const button=document.createElement('button');
        button.type='button'; button.className='ji-goal-sheet-link';
        button.textContent=selected ? 'Quitar vínculo' : 'Vincular con '+goal.teamName+
          (matches.filter(item=>item.teamId===goal.teamId).length>1 ? ' · '+goal.title : '');
        button.onclick=()=>{ if (current()) { selected=selected ? null : goal; show(); } };
        hint.append(button);
      }
    }
    title.addEventListener('input',show);
    function load() {
      const ticket=++sequence;
      store.spaceRequest('goal-names',{}).then(response=>{
        if (ticket===sequence && current() && response?.userId===ctx.user.id && Array.isArray(response.goals)) {
          available=response.goals; show();
        }
      }).catch(()=>{ /* The personal form remains available offline. */ });
    }
    function invalidate() {
      selected=null; available=[]; show();
      if (current()) load();
    }
    window.addEventListener('workance:teams-changed',invalidate);
    dialog.addEventListener('close',()=>{sequence++;window.removeEventListener('workance:teams-changed',invalidate);},{once:true});
    load();
    return () => selected;
  }

  function goalForm(goal, ctx) {
    if (ctx.canEdit?.() === false || document.getElementById('ji-goal-form')) return;
    const dlg = document.createElement('dialog');
    dlg.setAttribute('data-edit-dialog','');
    dlg.id = 'ji-goal-form'; dlg.className = 'ji-dialog'; dlg.setAttribute('aria-labelledby', 'ji-form-title');
    const isReached = goal?.status === 'Alcanzado';
    const currentColor = color(goal?.color || palette[ctx.state.goals.length % palette.length]);
    const toneNames = ['Verde azulado', 'Azul', 'Violeta', 'Ocre', 'Rosado', 'Verde'];
    const categories = model().categoryList(ctx.state).filter(c => !c.archived || c.id === goal?.categoryId);
    const categoryControl = `<label>Categoría<select name="categoryId"><option value="">Según las actividades vinculadas</option>${categories.map(c =>
      `<option value="${esc(c.id)}"${goal?.categoryId === c.id ? ' selected' : ''}>${esc(c.title)}${c.archived ? ' (archivada)' : ''}</option>`).join('')}</select></label>`;
    const colorControls = `<fieldset class="ji-colors"><legend>Color del objetivo general</legend>
      <div class="ji-color-row">
        <div class="ji-swatches">${palette.map((value,i) => `<button type="button" class="ji-swatch" data-swatch="${value}" style="--ji-color:${value}" aria-label="${toneNames[i]}" title="${toneNames[i]}" aria-pressed="${value.toUpperCase() === currentColor.toUpperCase()}"></button>`).join('')}</div>
        <label class="ji-color-field">Personalizar<input type="color" name="color" aria-label="Color personalizado" value="${currentColor}"></label>
        <label class="ji-color-field">Hexadecimal<input type="text" name="colorHex" aria-label="Código hexadecimal" required maxlength="7" size="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="#RRGGBB" value="${currentColor.toUpperCase()}"></label>
      </div></fieldset>`;
    dlg.innerHTML = `<form class="ji-form"><header><h2 id="ji-form-title">${goal ? 'Editar objetivo general' : 'Nuevo objetivo general'}</h2><button type="button" class="icon-btn" data-cancel aria-label="Cerrar">${ctx.icon('x',18)}</button></header><div class="ji-form-body">${categoryControl}<label>Nombre del objetivo general<input name="title" required autofocus value="${esc(goal?.title || '')}"></label>${goal ? '' : '<div class="ji-goal-name-hint" data-goal-name-hint role="status" hidden></div>'}<label>Descripción <small>(opcional)</small><textarea rows="2" name="description" placeholder="¿Qué esperas conseguir?">${esc(goal?.description || '')}</textarea></label>${colorControls}<div class="ji-form-row"><label>Estado<select name="status"><option${!isReached ? ' selected' : ''}>En curso</option><option${isReached ? ' selected' : ''}>Alcanzado</option></select></label><label data-date-wrap>Fecha del resultado<input type="date" name="date" max="${esc(model().today())}" value="${esc(goal?.achievedOn || model().today())}"></label></div><label><span data-result-label></span><textarea rows="3" name="result" placeholder="Describe el hito o entregable concreto">${esc(goal?.result || '')}</textarea></label><p class="ji-form-error" role="alert" hidden></p><div class="ji-delete-prompt" hidden><strong>¿Eliminar este objetivo general?</strong><p>Las actividades conservarán sus horas y comentarios y pasarán a figurar sin objetivo general asignado.</p><div><button type="button" class="btn ghost" data-keep>Conservar</button><button type="button" class="btn ji-danger" data-remove>Confirmar eliminación</button></div></div></div><footer>${goal ? `<button class="ji-delete" type="button" data-ask-remove>${ctx.icon('trash',16)} Eliminar</button>` : ''}<span></span><button class="btn ghost" type="button" data-cancel>Cancelar</button><button class="btn primary" type="submit">Guardar objetivo general</button></footer></form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form'), fields = form.elements;
    const message = dlg.querySelector('.ji-form-error');
    const selectedShared=sharedGoalChoices(dlg,ctx);
    let busy = false;
    const showError = txt => { message.textContent = txt; message.hidden = false; };
    const close = () => dlg.close();
    const colorInput = fields.color;
    const hexInput = fields.colorHex;
    const swatches = [...dlg.querySelectorAll('[data-swatch]')];
    const colorError = 'Escribe un código hexadecimal de seis dígitos, como #327C9B.';
    const readHex = () => {
      const typed = hexInput.value.trim().replace(/^#/, '');
      return /^[a-f0-9]{6}$/i.test(typed) ? '#' + typed.toUpperCase() : '';
    };
    function syncColor(value) {
      if (value) colorInput.value = value;
      for (const swatch of swatches) {
        swatch.setAttribute('aria-pressed', String(swatch.dataset.swatch === value));
      }
      hexInput.setCustomValidity(value ? '' : colorError);
      if (value) hexInput.removeAttribute('aria-invalid');
    }
    function chooseColor(value) {
      hexInput.value = value.toUpperCase();
      syncColor(hexInput.value);
    }
    for (const swatch of swatches) swatch.addEventListener('click', () => chooseColor(swatch.dataset.swatch));
    for (const event of ['input','change']) colorInput.addEventListener(event, () => chooseColor(colorInput.value));
    hexInput.addEventListener('input', () => syncColor(readHex()));
    hexInput.addEventListener('change', () => {
      const selected = readHex();
      if (selected) chooseColor(selected);
      else syncColor('');
    });
    hexInput.addEventListener('invalid', () => hexInput.setAttribute('aria-invalid','true'));
    const updateStatus = () => {
      const reached = fields.status.value === 'Alcanzado';
      dlg.querySelector('[data-date-wrap]').hidden = !reached;
      fields.date.required = reached; fields.date.disabled = !reached; fields.result.required = reached;
      dlg.querySelector('[data-result-label]').textContent = reached ? 'Resultado alcanzado' : 'Avance del objetivo general (opcional)';
    };
    const setBusy = locked => {
      busy = locked;
      dlg.querySelector('.ji-form-body').inert=locked;
      dlg.querySelectorAll('button').forEach(b => b.disabled = locked);
      form.setAttribute('aria-busy', String(locked));
    };
    dlg.addEventListener('close', () => dlg.remove(), { once: true });
    dlg.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
    dlg.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', close));
    fields.status.addEventListener('change', updateStatus); updateStatus();
    dlg.querySelector('[data-ask-remove]')?.addEventListener('click', () => {
      dlg.querySelector('.ji-delete-prompt').hidden = false;
      dlg.querySelector('[data-keep]').focus();
    });
    dlg.querySelector('[data-keep]').addEventListener('click', () => { dlg.querySelector('.ji-delete-prompt').hidden = true; dlg.querySelector('[data-ask-remove]').focus(); });
    dlg.querySelector('[data-remove]').addEventListener('click', async () => {
      if (busy || !goal) return;
      setBusy(true);
      try {
        const ok = await ctx.mutate(state => {
          state.goals = state.goals.filter(g => g.id !== goal.id);
          for (const t of state.tasks) if (t.goalId === goal.id) t.goalId = '';
        });
        if (ok) { filters.goalId = ''; close(); ctx.render(); ctx.toast('Objetivo eliminado.'); }
        else showError('No se pudo eliminar el objetivo. Puedes volver a intentarlo.');
      } catch (e) { showError(e.message || 'No se pudo eliminar el objetivo.'); }
      finally { setBusy(false); }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault(); if (busy) return;
      const selectedColor = readHex();
      if (!selectedColor) {
        syncColor('');
        hexInput.reportValidity();
        hexInput.focus();
        return;
      }
      const reached = fields.status.value === 'Alcanzado';
      const entry = { id: goal?.id || model().id(), title: fields.title.value.trim(), description: fields.description.value.trim(), color: selectedColor === goal?.color.toUpperCase() ? goal.color : selectedColor, status: fields.status.value, result: fields.result.value.trim(), achievedOn: reached ? fields.date.value : '' };
      if (!entry.title || (reached && !entry.result)) { showError(!entry.title ? 'Escribe el nombre del objetivo.' : 'Describe el resultado alcanzado.'); return; }
      try { model().checkGoalName(ctx.state,entry.id,entry.title); }
      catch (error) { showError(error.message); fields.title.focus(); return; }
      setBusy(true); message.hidden = true;
      try {
        const shared=selectedShared();
        if (shared) {
          const team=await window.JCollab.readView(shared.teamId,'meta',{});
          if (!dlg.open || ctx.isCurrentPage?.()===false || ctx.canEdit?.()===false) return;
          const target=team.id===shared.teamId && team.goals.find(item=>item.id===shared.id);
          if (!target || model().goalNameKey(target.title)!==model().goalNameKey(entry.title)) {
            throw new Error('El objetivo del equipo cambió. Revisa el vínculo o quítalo para guardar en Personal.');
          }
          entry.workspaceLinks={[team.id]:target.id};
        }
        const ok = await ctx.mutate(state => {
          model().checkGoalName(state,entry.id,entry.title);
          if (shared && state.goals.some(item=>item.workspaceLinks?.[shared.teamId]===shared.id)) {
            throw new Error('Ya tienes este objetivo de equipo vinculado a tu agenda personal.');
          }
          const categoryId = fields.categoryId.value;
          if (categoryId) {
            const category = model().categoryList(state).find(item => item.id === categoryId);
            if (!category || (category.archived && category.id !== goal?.categoryId)) throw new Error('La categoría ya no está disponible. Vuelve a abrir el objetivo.');
            entry.categoryId = categoryId;
          }
          if (goal) {
            const existing = state.goals.find(g => g.id === goal.id);
            if (!existing) throw new Error('Este objetivo general ya no existe.');
            if (!categoryId) delete existing.categoryId;
            Object.assign(existing, entry);
          } else state.goals.push(entry);
        });
        if (ok) { filters.goalId = entry.id; close(); ctx.render(); ctx.toast(goal ? 'Objetivo actualizado.' : 'Objetivo creado.'); }
        else showError('No se pudo guardar el objetivo. Tu edición sigue aquí.');
      } catch (e) { showError(e.message || 'No se pudo guardar el objetivo.'); }
      finally { setBusy(false); }
    });
    dlg.showModal();
  }

  window.JInsights = {
    openCitedDetail,
    sharedGoalTask(row) {
      return {...row.data,id:row.id,goalId:row.goalId,segments:row.data.segments || [],
        workspaceAuthor:row.authorName || 'Integrante',workspaceThread:row.threadId || row.id};
    },
    sharedGoalActivities(goal,tasks) {
      return sharedGoalDirectory(goal,tasks).entries.get(goal.id).activities;
    },
    renderSharedGoalHistory(host,goal,tasks,ctx) {
      const directory=sharedGoalDirectory(goal,tasks);
      const expanded=new Map();
      const readOnly={...ctx,canEdit:()=>false,openSharedRecord:recordId=>
        window.JWorkgroups.openRecord(ctx,ctx.space.id,recordId)};
      const entry=directory.entries.get(goal.id);
      host.innerHTML=activityBrowser(entry,readOnly,false,expanded);
      bindActivityBrowsers(host,directory,readOnly,expanded);
      return entry.activities;
    },
    chatPeriod: getRange,
    prefetchAnalysis(ctx) {
      const anchor=filters.lastDate && filters.lastDate!==ctx.date ? ctx.date : filters.anchor || ctx.date;
      return window.JCollab.readView(ctx.space.id,'analysis',getRange(ctx.date,anchor),{preferCache:true});
    },
    leaveAnalysis,
    makeTeamReport: teamReport,
    chatGoal: () => filters.goalId,
    reportPaper(report) {
      const template=document.createElement('template');
      template.innerHTML=reportHTML(report);
      return template.content.firstElementChild;
    },
    openGoal(id,ctx) { filters.goalId=id; filters.scope='Todos'; filters.goalCategory=''; ctx.navigate('goals'); },
    makeReport(state, range, period, user, fullHistory = false) {
      return managementReport(summarize(state, range), period, window.JProfile?.display(state, user), fullHistory);
    },
    render(el, ctx, view) { if (view === 'goals') goalsView(el, ctx); else analysisView(el, ctx); },
    reset() { leaveAnalysis(); Object.assign(perspective,{teamId:'',memberId:'',goalId:''}); expandedGoals.clear(); openActivities.clear(); Object.assign(filters, { period: 'day', anchor: '', lastDate: '', from: '', to: '', scope: 'Todos', goalCategory: '', goalId: '', grouping: 'goals' }); }
  };
})();
