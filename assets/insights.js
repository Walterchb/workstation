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

  function getRange(fallback) {
    if (filters.period === 'custom' && filters.from && filters.to) return { from: filters.from, to: filters.to };
    return rangeFor(filters.period, filters.anchor || fallback);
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
    return { range, entries, tasks, spaces, total, spaceMinutes, activityMinutes:total-spaceMinutes,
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

  function evidenceList(s, list, interactive) {
    return `<ol class="ji-evidence">${list.map(t => `<li><time datetime="${esc(t.date)}">${esc(shortDate(t.date))}</time><div>${interactive ? `<button class="ji-textbtn" data-task="${esc(t.id)}">${esc(t.title)}</button>` : `<b>${esc(t.title)}</b>`}<p>${esc(t.comment)}</p><small>${esc(stages[executionStage(t)].single)} · ${esc(s.goalsById.get(t.goalId)?.title || unassignedGoal)}</small></div></li>`).join('')}</ol>`;
  }

  function analysisView(el, ctx) {
    if (filters.lastDate && filters.lastDate !== ctx.date) filters.anchor = ctx.date;
    filters.lastDate=ctx.date;
    const range = getRange(ctx.date);
    const s = summarize(ctx.state, range);
    const pct = s.planned ? `${Math.round(100 * s.fulfilled / s.planned)}%` : '—';
    el.innerHTML = `<div class="ji-page"><header class="ji-head"><div><h1>Análisis</h1><p>Tiempo invertido, avances y resultados por período.</p></div><div class="ji-actions"><button class="btn ghost" data-csv>${ctx.icon('download', 16)} Exportar CSV</button><button class="btn primary" data-print>${ctx.icon('file-text', 16)} Informe gerencial</button></div></header>
      ${rangeControls(ctx, range)}<div class="ji-kpis${s.achieved.length ? '' : ' compact'}">${metric('Tiempo registrado', formatTime(s.total), s.spaces.length ? `${formatTime(s.activityMinutes)} de actividades · ${formatTime(s.spaceMinutes)} de espacios` : 'Suma de tramos cerrados', 'clock', 'teal', ctx)}${metric('Cumplimiento del plan', pct, s.planned ? `${s.fulfilled} de ${s.planned} planificadas cumplidas` : 'Sin actividades planificadas', 'check-circle', 'blue', ctx)}${metric('Trabajo imprevisto', formatTime(s.unplannedMinutes), label(s.unplanned, 'actividad imprevista', 'actividades imprevistas'), 'layers', 'amber', ctx)}${s.achieved.length ? metric('Objetivos alcanzados', String(s.achieved.length), 'Con resultado fechado en el período', 'flag', 'violet', ctx) : ''}</div>
      <div class="ji-charts">${filters.period === 'day' ? dayChart(s) : chart(s)}${composition(s)}</div>
      <section class="panel ji-panel" data-distribution><header class="ji-panel-head ji-distribution-head"><div><h2 data-distribution-title>Tiempo por ${filters.grouping === 'categories' ? 'categoría' : 'objetivo general'}</h2><p>Participación sobre el tiempo registrado en actividades</p></div><div class="ji-switch" role="group" aria-label="Agrupar el tiempo por">${[['goals','Por objetivo general'],['categories','Por categoría']].map(([id, text]) => `<button type="button" data-grouping="${id}" aria-pressed="${filters.grouping === id}" aria-controls="ji-distribution-table">${text}</button>`).join('')}</div></header><div id="ji-distribution-table">${distributionTable(s, filters.grouping, true)}</div></section>
      <div class="ji-bottom"><section class="panel ji-panel"><header class="ji-panel-head"><div><h2>Comentarios de las actividades</h2><p>Detalle y estado de ejecución en el período</p></div></header>${s.evidence.length ? evidenceList(s, s.evidence, true) : empty('Los comentarios de tus actividades aparecerán aquí.')}</section>${s.achieved.length ? `<section class="panel ji-panel"><header class="ji-panel-head"><div><h2>Resultados alcanzados</h2><p>Resultados que confirmaste en tus objetivos generales</p></div></header>${achievedList(s.achieved)}</section>` : ''}</div></div>`;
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

    const rows = [], joins = [];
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
      }
    });
    const abbreviated = rows.length < total || shortened;
    const subtitle = rows.length < total ? `${rows.length} de ${total} comentarios del período. Selección cronológica por actividad.` :
      shortened ? `${label(total,'comentario','comentarios')} del período. Los textos largos aparecen abreviados.` : '';
    return {title:'Seguimiento por actividad', kind:'comments', subtitle, abbreviated,
      columns:['Actividad y objetivo','Fecha y estado','Comentario registrado'], widths:[.28,.18,.54],rows,joins};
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

    let takeaway = '';
    if (!s.tasks.length && !milestones.length) takeaway = s.spaces.length
      ? 'En este período se registraron únicamente espacios sin objetivo.' : 'No se registraron actividades ni resultados en el período.';
    const footnote = 'Las horas corresponden a tramos cerrados. El cumplimiento del plan se calcula con la casilla «¿Se hizo?».';
    return {period,from:s.range.from,to:s.range.to,title:reportTitles[period],periodLabel:dateText,author,takeaway,metrics,sections,footnote,abbreviatedComments:!!history?.abbreviated,
      filename:`Informe_${({day:'diario',week:'semanal',month:'mensual',custom:'de_gestion'})[period]}_${s.range.from}${s.range.from===s.range.to?'':'_'+s.range.to}.pdf`};
  }

  function reportSection(section) {
    const rowHTML = (row,i) => {
      if (section.kind !== 'comments') return '<tr>'+row.map(cell=>`<td>${esc(cell)}</td>`).join('')+'</tr>';
      const [title,...objective] = row[0].split('\n');
      const [date,stage] = row[1].split('\n');
      return `<tr class="ji-comment-row ${section.joins[i] ? 'ji-repeat' : ''}"><td><div class="ji-comment-key"><b>${esc(title)}</b><small>${esc(objective.join('\n'))}</small></div></td><td><time>${esc(date)}</time><small>${esc(stage)}</small></td><td>${esc(row[2])}</td></tr>`;
    };
    return `<section class="ji-paper-section"><h3>${esc(section.title)}</h3>${section.subtitle ? `<p>${esc(section.subtitle)}</p>` : ''}
      <div class="ji-paper-scroll"><table><colgroup>${section.widths.map(w => `<col style="width:${Math.round(w*100)}%">`).join('')}</colgroup>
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
      ${report.sections.map(reportSection).join('')}
      <footer class="ji-paper-note">${esc(report.footnote)}</footer></article>`;
  }

  function showReport(makeReport, ctx) {
    const summary=makeReport(false);
    const full=summary.abbreviatedComments ? makeReport(true) : summary;
    const dialog=document.createElement('dialog');
    dialog.className='ji-report-dialog'; dialog.setAttribute('aria-labelledby','ji-report-title');
    const trigger=document.activeElement;
    dialog.innerHTML=`<div class="ji-report-tools"><span>Informe gerencial</span><div>${summary.abbreviatedComments ? '<label class="ji-edition"><span>Edición del informe</span><select data-edition aria-label="Edición del informe"><option value="summary">Comentarios destacados</option><option value="complete">Comentarios completos</option></select></label>' : ''}<button type="button" class="btn ghost" data-print-paper>${ctx.icon('printer',16)} Imprimir</button><button type="button" class="btn primary" data-pdf>${ctx.icon('download',16)} Descargar PDF</button><button type="button" class="icon-btn" aria-label="Cerrar informe" data-close-report>${ctx.icon('x',18)}</button></div></div><div class="ji-report-message" role="status" hidden></div><div class="ji-paper-wrap">${reportHTML(summary)}</div>`;
    const paper=dialog.querySelector('.ji-paper-wrap');
    paper.addEventListener('error',e=>{
      if (e.target.matches?.('.ji-paper-avatar img')) e.target.remove();
    },true);
    const edition=dialog.querySelector('[data-edition]');
    const exportReport=()=>edition?.value==='complete' ? full : summary;
    edition?.addEventListener('change',()=>{paper.innerHTML=reportHTML(exportReport());});
    document.body.append(dialog);
    const download=dialog.querySelector('[data-pdf]'),message=dialog.querySelector('.ji-report-message');
    download.addEventListener('click',async()=>{
      if(download.disabled) return;
      download.disabled=true; download.setAttribute('aria-busy','true'); message.hidden=true;
      try { await window.JReportPDF.download(exportReport(),paper.querySelector('.ji-paper')); }
      catch { message.textContent='No se pudo generar el PDF. Vuelve a intentarlo.'; message.hidden=false; }
      finally { download.disabled=false; download.removeAttribute('aria-busy'); }
    });
    const preparePaper=()=>document.body.classList.add('ji-printing');
    const restorePaper=()=>document.body.classList.remove('ji-printing');
    const printWindow=dialog.ownerDocument.defaultView;
    printWindow.addEventListener('beforeprint',preparePaper);
    printWindow.addEventListener('afterprint',restorePaper);
    dialog.querySelector('[data-print-paper]').addEventListener('click',()=>{preparePaper();printWindow.print();});
    dialog.querySelector('[data-close-report]').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{
      printWindow.removeEventListener('beforeprint',preparePaper);
      printWindow.removeEventListener('afterprint',restorePaper);
      restorePaper();dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});
    },{once:true});
    dialog.showModal(); dialog.querySelector('[data-close-report]').focus();
  }

  const goalTitleOrder = new Intl.Collator('es-PE', {sensitivity:'base', numeric:true});

  const expandedGoals = new Set();
  const openActivities = new Map();

  function goalDirectory(state) {
    const catalog = model().categoryList(state);
    const byId = new Map(catalog.map(c => [c.id, c]));
    const byName = new Map(catalog.map(c => [c.title, c]));
    const mixed = {key:'mixed', title:'Varias categorías', color:neutral};
    const unassigned = {key:'unassigned', title:'Sin categoría', color:neutral};
    const entries = new Map(state.goals.map(goal => [goal.id, {goal, tasks:[], activities:new Map(), taskCategories:new Set(), minutes:0, days:new Set()}]));
    const now = new Date();
    const cutoff = model().today(now) + ' ' + model().timeNow(now);
    for (const task of state.tasks) {
      const entry = entries.get(task.goalId);
      if (task.kind === 'space' || !entry) continue;
      // La clasificación histórica del objetivo también puede venir de una actividad planificada.
      const category = byName.get(task.category);
      if (category) entry.taskCategories.add(category);
      if (!task.segments.length) continue;

      const segments = [...task.segments].sort((a,b) => a.start.localeCompare(b.start));
      const elapsed = segments.filter(s => s.end && task.date + ' ' + s.end <= cutoff);
      const minutes = model().minutes({segments:elapsed});
      entry.tasks.push(task);
      entry.minutes += minutes;
      if (minutes) entry.days.add(task.date);
      const key = task.title.normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('es-PE');
      if (!entry.activities.has(key)) entry.activities.set(key, {key, title:task.title.trim(), records:[], minutes:0, next:null, latest:''});
      const activity = entry.activities.get(key);
      const first = segments[0].start;
      const future = task.date + ' ' + first > cutoff;
      activity.records.push({record:task, segments, first, end:segments.at(-1).end, future});
      activity.minutes += minutes;
      const started = segments.filter(s => task.date + ' ' + s.start <= cutoff).at(-1);
      if (started) {
        const stamp = task.date + ' ' + started.start;
        if (activity.latest < stamp) activity.latest = stamp;
      }
      const scheduled = segments.find(s => task.date + ' ' + s.start > cutoff);
      if (scheduled) {
        const stamp = task.date + ' ' + scheduled.start;
        if (!activity.next || stamp < activity.next.stamp) activity.next = {stamp, record:task, segment:scheduled};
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

  function categoryKey(group) {
    return group.id ? 'category:' + group.id : group.key;
  }

  function categoryName(category) {
    return category.title + (category.archived ? ' (archivada)' : '');
  }

  function recordOrder(a,b) {
    return a.record.date.localeCompare(b.record.date) || a.first.localeCompare(b.first);
  }

  // El texto pertenece al registro entero. Si sus tramos se intercalan, las horas no ordenan las anotaciones.
  function latestEntries(ordered, accepts) {
    const eligible = ordered.filter(item => !item.future && accepts(item.record));
    if (!eligible.length) return [];
    const last = eligible.at(-1);
    return eligible.filter(item => item.record.date === last.record.date &&
      (item.first === last.first || !item.end || item.end > last.first));
  }

  function annotation(record,field,start=0,end=record[field].length) {
    const render = window.JMentions?.render;
    const full = record[field];
    if (!render) return esc(full.slice(start,end));
    if (start === 0 && end === full.length) return render(record,field);
    const mentions = (record.mentions || []).filter(ref =>
      ref.field === field && ref.start >= start && ref.end <= end
    ).map(ref => ({...ref, start:ref.start-start, end:ref.end-start}));
    return render({...record, [field]:full.slice(start,end), mentions},field);
  }

  function annotationExcerpt(record,field,limit,end=record[field].length) {
    const value = record[field].slice(0,end).trimEnd();
    if (value.length <= limit) return annotation(record,field,0,value.length);
    const head = Array.from(value).slice(0,limit-1).join('');
    const space = head.lastIndexOf(' ');
    return annotation(record,field,0,space >= head.length-20 ? space : head.length)+'…';
  }

  function nextStep(text) {
    // Una indicación explícita al final evita reactivar un pendiente anterior ya atendido.
    const label = /(?:^|[.!;|•–—\n]\s*)\s*((?:siguientes? pasos?|próximos? pasos?|para retomar|por hacer|pendiente)\s*:\s*[^\n.!?¿]+[.!]?)$/iu;
    const plain = /(?:^|[.!;•\n]\s*)\s*((?:quedan? pendientes?|queda por|falta por|falta confirmar|falta revisar|falta enviar|a la espera de)\s+[^\n.!?¿]+[.!]?)$/iu;
    const trimmed = text.trimEnd();
    // Los puntos internos de dominios o numerales y los que preceden a una cifra no cierran la indicación.
    const searchable = trimmed.replace(/\.(?=[\p{L}\p{N}]|\s+\p{N})/gu,'·');
    const tail = label.exec(searchable) || plain.exec(searchable);
    if (!tail) return null;
    const start = trimmed.length - tail[1].length;
    const literal = trimmed.slice(start);
    const prefix = /^(?:siguientes? pasos?|próximos? pasos?|para retomar|por hacer|pendiente)\s*:\s*/iu.exec(literal);
    return {start, actionStart:start + (prefix?.[0].length || 0)};
  }

  function sourceLabel(item) {
    return esc(shortDate(item.record.date,true)) + ' · ' + esc(item.first);
  }

  function recordButton(record,ctx,label) {
    return '<button type="button" class="ji-open-log" data-task="'+esc(record.id)+'" aria-label="Abrir registro de '+
      esc(record.title)+' del '+esc(shortDate(record.date,true))+'">'+label+' '+ctx.icon('arrow-up-right',13)+'</button>';
  }

  function handoff(group, ordered, ctx) {
    const latest = latestEntries(ordered,()=>true);
    const notes = latestEntries(ordered,r=>r.comment.trim());
    const current = latest.length === 1 ? latest[0] : null;
    // El comentario registra el avance. El contexto puede aportar un relevo cuando falta ese comentario.
    const annotated = current && (current.record.comment.trim() ? 'comment' : current.record.context.trim() ? 'context' : '');
    const step = annotated && nextStep(current.record[annotated]);
    const written = latestEntries(ordered,r=>r.context.trim() || r.comment.trim());
    const notesToShow = [...new Set([...notes,...written])].sort(recordOrder);

    const quotes = notesToShow.map(item => {
      const field = item.record.comment.trim() ? 'comment' : 'context';
      const caption = field === 'comment' ? (notes.length > 1 ? 'Comentario' : 'Último comentario') : 'Contexto';
      const divide = step && item === current && field === annotated;
      const quote = annotationExcerpt(item.record,field,240,divide ? step.start : undefined);
      if (!quote.trim()) return '';
      return '<div class="ji-handoff-note"><span>'+caption+' · '+sourceLabel(item)+'</span><p>'+quote+'</p>'+recordButton(item.record,ctx,'Ver registro fuente')+'</div>';
    }).join('');
    const ambiguity = latest.length > 1 || notes.length > 1 || written.length > 1;
    const guidance = ambiguity ? 'Los tramos se intercalan. Las horas no permiten ordenar las anotaciones de esa jornada.' :
      current && !annotated ? 'El registro del '+sourceLabel(current)+' no tiene contexto ni comentario.' : '';
    const next = group.next;
    const scheduled = next ? '<div class="ji-handoff-next"><span>Siguiente tramo programado</span><p><time datetime="'+esc(next.record.date)+'">'+
      esc(shortDate(next.record.date,true))+'</time> · '+esc(next.segment.start)+(next.segment.end?'–'+esc(next.segment.end):'')+'</p></div>' : '';
    const action = step ? '<div class="ji-handoff-next" data-next-step><span>Próximo paso anotado · '+sourceLabel(current)+'</span><p>'+annotation(current.record,annotated,step.actionStart)+'</p>'+(current.record[annotated].slice(0,step.start).trim()?'':recordButton(current.record,ctx,'Ver registro fuente'))+'</div>' : '';
    const content = quotes || (latest.length ? '' : '<p class="ji-log-empty">El primer tramo comienza en la fecha programada que figura a continuación.</p>');
    return '<aside class="ji-handoff" data-handoff><header><h4>Para retomar</h4>'+
      '</header><div class="ji-handoff-columns">'+(content || guidance ? '<div>'+content+(guidance?'<p class="ji-handoff-hint">'+guidance+'</p>':'')+'</div>' : '')+
      (action || scheduled ? '<div class="ji-handoff-actions">'+action+scheduled+'</div>' : '')+'</div></aside>';
  }

  function recordTimeline(group, ctx) {
    const ordered = group.records;
    const dates = new Map();
    for (const item of ordered) {
      if (!dates.has(item.record.date)) dates.set(item.record.date,[]);
      dates.get(item.record.date).push(item);
    }

    const days = [...dates].map(([date,entries]) => {
      const dateLabel = esc(shortDate(date,true));
      const items = entries.map(({record, segments, future}) => {
        const times = segments.map(segment => segment.start + '–' + (segment.end || 'sin cierre')).join(' · ');
        const cells = [['context','Contexto'],['comment','Comentario']].map(([field,title]) =>
          '<div><dt>'+title+'</dt><dd>'+(record[field].trim()?annotation(record,field):'<span class="ji-field-empty" aria-label="Sin '+title.toLowerCase()+'">—</span>')+'</dd></div>').join('');
        return `<li class="ji-log-item" data-history-record="${esc(record.id)}">
          <div class="ji-log-meta"><span>${esc(times)}</span>${future ? '<span class="ji-scheduled">Programado</span>' : ''}<span>${esc(record.category)}</span><span>Estado del registro · ${esc(record.status)}</span>${record.done ? '<span>Hecho</span>' : ''}
          ${recordButton(record,ctx,'Abrir registro')}</div><dl class="ji-log-evidence">${cells}</dl>
        </li>`;
      }).join('');
      return `<section class="ji-log-day" data-history-date="${esc(date)}"><h4><time datetime="${esc(date)}">${dateLabel}</time></h4><ul>${items}</ul></section>`;
    });
    return handoff(group,ordered,ctx)+'<h4 class="ji-timeline-heading">Historial por fecha</h4>'+days.join('');
  }

  function activityBrowser(entry, ctx, inDirectory) {
    const {goal, activities, tasks} = entry;
    const active = openActivities.get(goal.id);
    const groups = [...activities.values()].sort((a,b) => b.latest.localeCompare(a.latest) ||
      (a.next?.stamp || '').localeCompare(b.next?.stamp || '') || goalTitleOrder.compare(a.title,b.title));
    const list = groups.map(group => {
      const opened = active?.has(group.key);
      const date = (group.latest || group.next.stamp).slice(0,10);
      group.records.sort(recordOrder);
      const written = latestEntries(group.records,r=>r.comment.trim() || r.context.trim());
      let preview = '';
      if (written.length === 1) {
        const record = written[0].record, field = record.comment.trim() ? 'comment' : 'context';
        const source = field === 'comment' ? 'Comentario' : 'Contexto';
        preview = '<span class="ji-activity-peek"><span>'+source+' · '+esc(shortDate(record.date,true))+'</span> '+annotationExcerpt(record,field,125)+'</span>';
      } else if (written.length > 1) {
        preview = '<span class="ji-activity-peek">'+label(written.length,'anotación','anotaciones')+' del '+esc(shortDate(written[0].record.date,true))+'</span>';
      }
      return `<details class="ji-activity-group" data-activity-history="${esc(group.key)}"${opened ? ' open' : ''}>
        <summary>${ctx.icon('chevron-right',15)}<span class="ji-activity-heading"><strong>${esc(group.title)}</strong>${preview}</span>
        <span class="ji-activity-summary"><span>${label(group.records.length,'registro','registros')}</span><span>${esc(formatTime(group.minutes))}</span><span>${group.latest?'Última jornada':'Programada'} · <time datetime="${esc(date)}">${esc(shortDate(date,true))}</time></span></span></summary>
        <div class="ji-record-timeline">${opened ? recordTimeline(group,ctx) : ''}</div>
      </details>`;
    }).join('');
    const action = inDirectory ? `<button type="button" class="ji-goal-sheet-link" data-goal-detail="${esc(goal.id)}">Ver ficha del objetivo ${ctx.icon('arrow-up-right',14)}</button>` : '';
    return `<section class="ji-activity-browser" data-history-for="${esc(goal.id)}">
      <header><div><h3>Actividades con horario</h3><span class="ji-history-totals">${label(activities.size,'actividad','actividades')} · ${label(tasks.length,'registro','registros')}</span></div>${action}</header>
      ${list || '<p class="ji-log-empty">Este objetivo aún no tiene actividades con horario.</p>'}
    </section>`;
  }

  function bindActivityBrowsers(el, directory, ctx) {
    el.querySelectorAll('[data-history-for]').forEach(browser => {
      const id = browser.dataset.historyFor;
      const entry = directory.entries.get(id);
      browser.querySelectorAll('details[data-activity-history]').forEach(details => {
        const key = details.dataset.activityHistory;
        details.addEventListener('toggle', () => {
          if (!details.isConnected) return;
          if (details.open) {
            if (!openActivities.has(id)) openActivities.set(id, new Set());
            openActivities.get(id).add(key);
            const body = details.querySelector('.ji-record-timeline');
            if (!body.firstElementChild) body.innerHTML = recordTimeline(entry.activities.get(key),ctx);
          } else {
            openActivities.get(id)?.delete(key);
          }
        });
      });
      browser.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button?.hasAttribute('data-task')) ctx.openTask(button.dataset.task);
        if (button?.hasAttribute('data-goal-detail')) {
          filters.goalId = id;
          ctx.render();
          el.querySelector('[data-goals-back]')?.focus({preventScroll:true});
        }
      });
    });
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
    const tasks = entry.tasks;
    const minutes = entry.minutes;
    const days = entry.days.size;
    const editable = ctx.canEdit?.() !== false;
    el.innerHTML = `<div class="ji-page"><button class="ji-back" data-goals-back>${ctx.icon('chevron-left', 16)} Volver a objetivos</button><header class="ji-head ji-detail-head"><div><span class="ji-goal-tag">${mark(group.color)}${esc(group.title)}${group.archived ? ' (archivada)' : ''} <span aria-hidden="true">/</span> ${mark(goal.color)}Objetivo general · ${esc(goal.status)}</span><h1>${esc(goal.title)}</h1>${goal.description ? `<p>${esc(goal.description)}</p>` : ''}</div><div class="ji-actions"${editable ? '' : ' hidden'}><button class="btn ghost" data-edit-goal>${ctx.icon('pencil', 16)} Editar objetivo general</button><button class="btn primary" data-create-task>${ctx.icon('plus', 16)} Actividad vinculada</button></div></header><div class="ji-kpis compact">${metric('Tiempo invertido',formatTime(minutes),'Tramos finalizados hasta ahora','clock','teal',ctx)}${metric('Actividades con horario',String(entry.activities.size),label(tasks.length,'registro','registros'),'layers','blue',ctx)}${metric('Días con dedicación',String(days),'Fechas con tiempo registrado','calendar','violet',ctx)}</div>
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
    dlg.innerHTML = `<form class="ji-form"><header><h2 id="ji-form-title">${goal ? 'Editar objetivo general' : 'Nuevo objetivo general'}</h2><button type="button" class="icon-btn" data-cancel aria-label="Cerrar">${ctx.icon('x',18)}</button></header><div class="ji-form-body">${categoryControl}<label>Nombre del objetivo general<input name="title" required autofocus value="${esc(goal?.title || '')}"></label><label>Descripción <small>(opcional)</small><textarea rows="2" name="description" placeholder="¿Qué esperas conseguir?">${esc(goal?.description || '')}</textarea></label>${colorControls}<div class="ji-form-row"><label>Estado<select name="status"><option${!isReached ? ' selected' : ''}>En curso</option><option${isReached ? ' selected' : ''}>Alcanzado</option></select></label><label data-date-wrap>Fecha del resultado<input type="date" name="date" max="${esc(model().today())}" value="${esc(goal?.achievedOn || model().today())}"></label></div><label><span data-result-label></span><textarea rows="3" name="result" placeholder="Describe el hito o entregable concreto">${esc(goal?.result || '')}</textarea></label><p class="ji-form-error" role="alert" hidden></p><div class="ji-delete-prompt" hidden><strong>¿Eliminar este objetivo general?</strong><p>Las actividades conservarán sus horas y comentarios y pasarán a figurar sin objetivo general asignado.</p><div><button type="button" class="btn ghost" data-keep>Conservar</button><button type="button" class="btn ji-danger" data-remove>Confirmar eliminación</button></div></div></div><footer>${goal ? `<button class="ji-delete" type="button" data-ask-remove>${ctx.icon('trash',16)} Eliminar</button>` : ''}<span></span><button class="btn ghost" type="button" data-cancel>Cancelar</button><button class="btn primary" type="submit">Guardar objetivo general</button></footer></form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form'), fields = form.elements;
    const message = dlg.querySelector('.ji-form-error');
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
      setBusy(true); message.hidden = true;
      try {
        const ok = await ctx.mutate(state => {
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
    chatPeriod: getRange,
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
    reset() { expandedGoals.clear(); openActivities.clear(); Object.assign(filters, { period: 'day', anchor: '', lastDate: '', from: '', to: '', scope: 'Todos', goalCategory: '', goalId: '', grouping: 'goals' }); }
  };
})();
