/* Herramientas de la barra que consultan exclusivamente el espacio elegido. */
(() => {
  'use strict';
  const {esc,icon}=window.JUI;
  const empty = () => ({tasks:[],notes:[],events:[],eventCategories:[],calendars:[]});
  let noticeData=empty(), noticeKey='', pending=null, version=0;
  function reset() {
    version++; pending=null; noticeKey=''; noticeData=empty();
    document.querySelectorAll('.wr-banner').forEach(node=>node.remove());
  }
  function notices(ctx,force=false) {
    const id=ctx.space.id, today=window.JModel.today(), key=id+'|'+today;
    if (!force && pending && pending.key===key) return pending.promise;
    if (!force && noticeKey===key) return Promise.resolve(noticeData);
    const token=++version;
    const future=window.JModel.shiftDate(today,30);
    const work=Promise.all([
      window.JCollab.readView(id,'reminders',{to:future}),
      window.JStore.calendarSpaceRequest('range',{teamId:id,from:window.JModel.shiftDate(today,-1),to:future})
    ]).then(([notes,cal])=>{
      if(token!==version || !ctx.isCurrentSpace()) return empty();
      noticeData={tasks:[],notes:notes.records.map(row=>({...row.data,id:row.id})),
        calendars:[{id:'team',name:ctx.space.name,color:'#326a88'}],events:cal.events,eventCategories:cal.categories};
      noticeKey=key;
      return noticeData;
    }).finally(()=>{if(token===version)pending=null;});
    pending={promise:work,key};
    return work;
  }
  function search(ctx) {
    const id=ctx.space.id, box=document.createElement('dialog');
    box.className='jsearch-dialog'; box.setAttribute('aria-labelledby','ws-search-title');
    box.innerHTML='<header><div><h2 id="ws-search-title">Buscar en '+esc(ctx.space.name)+'</h2></div><button type="button" class="icon-btn" aria-label="Cerrar">'+icon('x',16)+'</button></header>'+
      '<div class="jsearch-tools"><label class="jsearch-input">'+icon('search',17)+'<input type="search" aria-label="Buscar en el espacio" placeholder="Actividad, objetivo, nota o evento…" autocomplete="off" autofocus></label></div>'+
      '<div class="jsearch-list"><p class="jsearch-status" role="status" aria-live="polite"></p><ul aria-label="Resultados"></ul></div>';
    const input=box.querySelector('input'), list=box.querySelector('ul'), status=box.querySelector('[role=status]');
    let timer, sequence=0, rows=[];
    function draw() {
      const q=input.value.trim(), ticket=++sequence;
      clearTimeout(timer); list.replaceChildren();rows=[];
      if(!q){status.textContent='Escribe para buscar en el equipo.';return;}
      status.textContent='Buscando…';
      timer=setTimeout(async()=>{
        try {
          const [result,cal]=await Promise.all([window.JCollab.readView(id,'search',{query:q}),window.JStore.calendarSpaceRequest('search',{teamId:id,q,limit:12})]);
          if(!box.open || ticket!==sequence || !ctx.isCurrentSpace())return;
          rows=[...result.records.map(r=>({id:r.id,title:r.data.title,date:r.data.date,kind:r.kind==='note'?'Nota':'Actividad',detail:[r.data.date,r.authorName].filter(Boolean).join(' · ')})),
            ...result.goals.map(g=>({id:g.id,title:g.title,kind:'Objetivo'})),
            ...cal.events.map(e=>({id:e.id,title:e.title,date:e.startDate,kind:e.kind==='meeting'?'Reunión':'Evento',detail:e.startDate}))];
          status.textContent=rows.length?'Resultados del equipo':'Sin coincidencias.';
          list.innerHTML=rows.map((row,i)=>{
            const symbol=row.kind==='Nota'?'file-text':row.kind==='Objetivo'?'target':row.kind==='Actividad'?'list':'calendar-days';
            return '<li><button type="button" class="jsearch-result" data-row="'+i+'"><span class="jsearch-kind'+(row.kind==='Nota'?' notes':'')+'">'+icon(symbol,17)+'</span>'+
              '<span class="jsearch-copy"><small>'+esc([row.kind,row.detail].filter(Boolean).join(' · '))+'</small><strong>'+esc(row.title)+'</strong></span>'+
              '<span class="jsearch-arrow">'+icon('arrow-right',16)+'</span></button></li>';
          }).join('');
        }catch(error){if(box.open && ticket===sequence)status.textContent=error.message;}
      },220);
    }
    input.oninput=draw;
    box.querySelector('header button').onclick=()=>box.close();
    list.onclick=e=>{
      const button=e.target.closest('[data-row]'), row=button && rows[Number(button.dataset.row)];
      if(!row || !ctx.isCurrentSpace())return;
      box.close();
      if(row.kind==='Objetivo')return window.JWorkgroups.openGoal(ctx,id,row.id);
      if(row.kind==='Actividad')return ctx.openSearchTask(row.id,row.date);
      if(row.kind==='Reunión'||row.kind==='Evento')return ctx.openCalendarEvent(row.id,row.date);
      return window.JWorkgroups.openRecord(ctx,id,row.id);
    };
    box.addEventListener('keydown',e=>{
      const choices=[...list.querySelectorAll('button')], at=choices.indexOf(document.activeElement);
      if(choices.length && ['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();choices[(at+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length].focus();}
      if(e.key==='Enter' && document.activeElement===input && choices[0]){e.preventDefault();choices[0].click();}
    });
    box.addEventListener('close',()=>{clearTimeout(timer);box.remove();},{once:true});
    document.body.append(box);box.showModal();draw();input.focus();
  }
  window.JSpaceTools=Object.freeze({search,notices,reset});
})();
