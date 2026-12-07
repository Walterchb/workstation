/* Ficha del mismo registro en Agenda, Objetivos, Calendario y Equipo. */
(() => {
  'use strict';
  const {esc,icon}=window.JUI;
  const {isDate,formatDate,minutes,duration}=window.JModel;

  function timeTable(record,options) {
    const segments=(record.segments || []).slice().sort((a,b)=>a.start.localeCompare(b.start));
    if (!segments.length) return '<p class="wg-record-unscheduled">'+icon('clock',15)+'Sin horario</p>';
    const total=segments.some(s=>s.end)?duration(minutes({segments})):'Sin tramos cerrados';
    const rows=segments.map((segment,index)=>{
      const selected=segments.length>1 && segment.start===options.selectedStart;
      const marker=selected?'<small class="wr-tramo">Tramo '+(index+1)+' de '+segments.length+'</small>':'';
      const running=!segment.end && options.live?.start===segment.start;
      const elapsed=segment.end?esc(duration(minutes({segments:[segment]}))):
        running?esc(duration(options.live.minutes))+' en curso':'—';
      return '<tr'+(selected?' aria-current="true"':'')+'><td>'+esc(segment.start)+marker+'</td><td>'+
        esc(segment.end || 'Sin cierre')+'</td><td>'+elapsed+'</td></tr>';
    }).join('');
    return '<table class="ji-record-times"><caption>Tramos registrados'+(options.calendar?' · Hora de Lima':'')+'</caption>'+
      '<thead><tr><th scope="col">Inicio</th><th scope="col">Cierre</th><th scope="col">Duración</th></tr></thead><tbody>'+rows+
      '</tbody><tfoot><tr><th scope="row" colspan="2">Total de tramos con cierre</th><td>'+esc(total)+'</td></tr></tfoot></table>';
  }

  function render(record,options) {
    const {goal,author,team,calendar,controls}=options;
    const space=record.kind==='space';
    const byline=[
      author && '<span>'+icon('user',15)+'<span class="jd-sr">Autor: </span>'+esc(author)+'</span>',
      isDate(record.date) && '<span>'+icon('calendar',15)+'<time datetime="'+esc(record.date)+'">'+esc(formatDate(record.date))+'</time></span>',
      team && '<span>'+icon('team',15)+'<span class="jd-sr">Equipo: </span>'+esc(team)+'</span>',
      calendar && '<span>'+icon('calendar-days',15)+'<span class="jd-sr">Calendario: </span>'+esc(calendar)+'</span>'
    ].filter(Boolean).join('');
    const indicators=controls || window.JTeamAgenda.readonlyFields(record);
    let check=indicators.done;
    if (!controls) check=typeof record.done==='boolean'?check+'<span aria-hidden="true">'+(record.done?'Sí':'No')+'</span>':'Sin registrar';
    const color=/^#[a-f0-9]{6}$/i.test(goal?.color)?' style="--wg-goal-color:'+goal.color+'"':'';
    const goalTitle=space?'Espacio sin objetivo':goal?.title || (team?'Sin objetivo de equipo':'Sin objetivo');
    const overview='<dl class="wg-record-overview"><div class="wg-record-goal"'+color+'><dt>'+(space?'Tipo':'Objetivo')+'</dt><dd>'+
      icon(space?'clock':'target',16)+esc(goalTitle)+'</dd></div><div><dt>Estado</dt><dd>'+(record.status?indicators.status:'Sin registrar')+
      '</dd></div><div><dt>Hecho</dt><dd>'+check+'</dd></div></dl>';
    const evidence=[['context','Contexto','Sin contexto registrado'],['comment','Comentario','Sin comentario registrado']].map(([field,label,missing])=>{
      const text=record[field]?.trim()?(window.JMentions?.render(record,field,options.mentionCard) ?? esc(record[field])):'<span class="wg-record-missing">'+missing+'</span>';
      return '<div><dt>'+label+'</dt><dd>'+text+'</dd></div>';
    }).join('');
    const facts=space?[]:[['Categoría',record.category],['Origen',record.origin],['Prioridad',record.priority],['Tipo',record.meeting?'Reunión':'Actividad']];
    const cells=facts.filter(([,value])=>value).map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('');
    return (byline?'<div class="wg-record-byline">'+byline+'</div>':'')+overview+'<dl class="wg-record-evidence">'+evidence+'</dl>'+
      (cells?'<dl class="wg-record-classification">'+cells+'</dl>':'')+timeTable(record,options)+
      (options.showId?'<p class="ji-record-id">ID del registro · '+esc(record.id)+'</p>':'');
  }

  function personal(record,ctx,options={}) {
    const goal=options.goal || ctx.state.goals.find(item=>item.id===record.goalId);
    return render(record,{goal,mentionCard:true,author:record.workspaceAuthor || ctx.state.profile?.name,showId:true,...options});
  }

  window.JActivityDetail={render,personal};
})();
