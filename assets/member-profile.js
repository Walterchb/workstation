/* Perfil visible dentro de un equipo y recuento diario de sus registros compartidos. */
(() => {
  'use strict';
  const model = window.JModel;
  const {esc,icon} = window.JUI;
  const months = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
  const roles = {admin:'Administrador',member:'Miembro'};
  const plural = (n,word) => n+' '+word+(n===1?'':'s');
  let active = null;

  function avatar(member) {
    const name = String(member.name || 'Integrante');
    const parts = name.split(name.includes(',')?',':/\s+/).map(part=>part.trim()).filter(Boolean);
    const initials = parts.slice(0,2).map(part=>Array.from(part)[0]).join('').toLocaleUpperCase('es-PE');
    const photo = member.photo && model.validProfilePhoto(member.photo)
      ? '<img src="'+esc(member.photo)+'" alt="" loading="lazy" decoding="async">' : '';
    return '<span class="wg-member-avatar" aria-hidden="true">'+esc(initials)+photo+'</span>';
  }

  function intensity(count) {
    if (!count) return 0;
    if (count===1) return 1;
    if (count<=3) return 2;
    return count<=6 ? 3 : 4;
  }

  function yearData(year,today,days,periods=[]) {
    const from = String(year).padStart(4,'0')+'-01-01', end = from.slice(0,4)+'-12-31';
    const through = today < end ? today : end;
    const counts = new Map();
    for (const {date,count} of days) {
      if (model.isDate(date) && date >= from && date <= through && Number.isSafeInteger(count) && count>0)
        counts.set(date,count);
    }
    const byDay=new Map();
    for (const period of periods) {
      const last=period.to<end?period.to:end;
      for (let day=period.from>from?period.from:from;day<=last;day=model.shiftDate(day,1)) {
        if (!byDay.has(day)) byDay.set(day,[]);
        byDay.get(day).push(model.absenceLabel(period));
        if (day===last) break;
      }
    }
    return {from,end,through,counts,byDay,total:[...counts.values()].reduce((sum,value)=>sum+value,0)};
  }

  function mapHTML(data, selected) {
    const quarters = [];
    let quarter = '', week = 0;
    for (let date=data.from; date<=data.end; date=model.shiftDate(date,1)) {
      const month=Number(date.slice(5,7))-1, first=date.endsWith('-01');
      const weekday=(new Date(date+'T12:00:00Z').getUTCDay()+6)%7;
      if (first && month%3===0) {
        if (quarter) quarters.push(quarter+'</div>');
        week=0;
        quarter='<div class="wm-quarter" role="group" aria-label="'+months[month]+' – '+months[month+2]+'">'+
          [ ['L',2],['X',4],['V',6] ].map(([label,row])=>'<span class="wm-weekday" aria-hidden="true" style="grid-row:'+row+'">'+label+'</span>').join('');
      } else if (weekday===0) week++;
      const column=week+2;
      if (first) quarter+='<span class="wm-month" aria-hidden="true" style="grid-column:'+column+' / span 2">'+months[month]+'</span>';
      const count=data.counts.get(date)||0, future=date>data.through;
      const formatted=model.formatDate(date,{weekday:'short',day:'numeric',month:'long',year:'numeric'});
      const absence=data.byDay.get(date)?.join(' y ');
      const label=[formatted,absence,future?'Fecha futura':plural(count,'registro')].filter(Boolean).join(' · ');
      quarter+='<button type="button" class="wm-day" data-level="'+intensity(count)+'"'+(absence?' data-absence':'')+' data-map-day="'+date+
        '" style="grid-column:'+column+';grid-row:'+(weekday+2)+'" title="'+esc(label)+'" aria-label="'+esc(label)+
        '" tabindex="'+(date===selected?'0':'-1')+'" aria-pressed="'+(date===selected)+'"'+(future && !absence?' disabled':'')+'></button>';
      if (date===data.end) break;
    }
    quarters.push(quarter+'</div>');
    return quarters.join('');
  }

  function open(ctx,teamId,userId,trigger) {
    const owner=window.JStore.activeOwner();
    if (!teamId || !userId || !owner || ctx.user?.id!==owner || ctx.isCurrentSpace?.()===false) return;
    if (active?.open) active.close();
    const dialog=document.createElement('dialog');
    dialog.className='wm-profile';
    dialog.dataset.memberProfile='';
    dialog.dataset.wgDialog='';
    dialog.setAttribute('aria-labelledby','wm-profile-heading');
    dialog.innerHTML='<header class="wm-top"><h2 id="wm-profile-heading">Perfil del integrante</h2>'+
      '<button type="button" class="icon-btn" data-close-profile aria-label="Cerrar perfil">'+icon('x',17)+'</button></header>'+
      '<div class="wm-body"><div data-profile-status role="status"></div><div data-profile-content hidden>'+
      '<div class="wm-identity" data-profile-identity></div><section class="wm-absences" data-profile-absences aria-labelledby="wm-absence-heading">'+
      '<header class="wm-map-head"><h3 id="wm-absence-heading">Ausencias</h3><label>Año del perfil<select data-profile-year></select></label></header>'+
      '<div data-absence-list aria-live="polite"></div></section><section class="wm-activity" aria-labelledby="wm-map-heading">'+
      '<header class="wm-map-head"><div><h3 id="wm-map-heading">Actividad compartida</h3><p data-map-totals></p></div></header>'+
      '<p class="wm-explainer">Cada cuadro cuenta los registros de actividad compartidos con este equipo que tienen tiempo registrado ese día.</p>'+
      '<div class="wm-map" data-profile-map role="group" aria-label="Mapa de actividad. Usa las flechas para recorrer los días y Enter para ver los registros."></div><div class="wm-legend" aria-label="Registros por día"><span>Registros por día</span>'+
      ['0','1','2–3','4–6','7+'].map((label,index)=>'<span><i aria-hidden="true" data-level="'+index+'"></i>'+label+'</span>').join('')+'<span data-absence-key hidden><i class="wm-absence-key"></i>Ausencia</span></div>'+
      '<div class="wm-reading" data-profile-day-detail><div class="wm-read-head"><p data-day-summary aria-live="polite"></p><label>Consultar día <input data-profile-date type="date"></label></div><button type="button" class="btn ghost" data-read-day hidden>Ver registros del día</button><div data-day-records aria-live="polite"></div></div></section></div></div>';
    const find=key=>dialog.querySelector(key);
    const yearSelect=find('[data-profile-year]'), status=find('[data-profile-status]'), content=find('[data-profile-content]');
    const map=find('[data-profile-map]'), summary=find('[data-day-summary]'), dayInput=find('[data-profile-date]');
    const dayResults=find('[data-day-records]'), showRecords=find('[data-read-day]');
    let year=Number(model.today().slice(0,4)), currentYear=year, data=null, selected='', ticket=0, dayTicket=0, unwatch=null, dayOpen=false;
    const current=()=>dialog.open && active===dialog && window.JStore.activeOwner()===owner && ctx.isCurrentSpace?.()!==false &&
      ctx.isCurrentPage?.()!==false;
    async function readDay() {
      if (!current() || !data?.counts.get(selected)) return;
      const day=selected, request=++dayTicket;
      dayOpen=true;showRecords.hidden=true;
      dayResults.textContent='Cargando registros…';
      try {
        const result=await window.JStore.teamPeopleRequest('profile-day',{teamId,userId,date:day});
        if (request!==dayTicket || !current()) return;
        if (result?.teamId!==teamId || result.userId!==userId || result.date!==day || !Array.isArray(result.activities))
          throw new Error('No se pudieron consultar los registros del día.');
        dayResults.innerHTML=result.activities.length ? '<ul class="wm-day-records">'+result.activities.map(record=>
          '<li><strong>'+esc(record.title || 'Actividad')+'</strong><span>'+esc(model.duration(record.minutes))+'</span></li>').join('')+'</ul>' :
          'No hay registros compartidos con tiempo para esta fecha.';
      } catch(error) {
        if (request!==dayTicket || !current()) return;
        dayOpen=false;dayResults.textContent=error.message || 'No se pudieron consultar los registros del día.';
        showRecords.hidden=false;
        if (['ACCESS','AUTH'].includes(error.code) || [401,403,404].includes(error.status)) void read(true);
      }
    }
    function pick(date,focus=false) {
      const cell=map.querySelector('[data-map-day="'+date+'"]');
      if (!cell || cell.disabled || !data) return;
      const previous=map.querySelector('[tabindex="0"]');
      if (previous && previous!==cell) { previous.tabIndex=-1; previous.setAttribute('aria-pressed','false'); }
      dayTicket++;dayOpen=false;dayResults.replaceChildren();
      selected=date;cell.tabIndex=0;cell.setAttribute('aria-pressed','true');
      dayInput.value=date;
      const count=data.counts.get(date)||0;
      showRecords.hidden=!count;
      const activity=count ? plural(count,'registro')+' con tiempo' :
        date>data.through ? 'Fecha futura' : (data.byDay.has(date)?'':'Sin registros compartidos con tiempo');
      summary.textContent=[model.formatDate(date,{weekday:'long',day:'numeric',month:'long',year:'numeric'}),
        ...(data.byDay.get(date)||[]),activity].filter(Boolean).join(' · ');
      if (focus) cell.focus();
    }
    function showAbsences(periods,today,unavailable) {
      const host=find('[data-absence-list]');
      if (unavailable) {
        host.innerHTML='<p>No se pudieron consultar las ausencias. <button type="button" class="wm-retry">Reintentar</button></p>';
        host.querySelector('button').onclick=()=>void read();
        return;
      }
      if (!periods.length) {
        host.textContent='Sin ausencias registradas para este año.';
        return;
      }
      const date=value=>model.formatDate(value,{day:'numeric',month:'short',year:'numeric'});
      host.innerHTML='<ul>'+periods.map(period=>{
        const range=date(period.from)+(period.from===period.to?'':' – '+date(period.to));
        const state=period.from>today?'Programada':period.to>=today?'En curso':'';
        return '<li><strong>'+esc(model.absenceLabel(period))+'</strong><span>'+esc(range)+'</span>'+
          (state?'<small>'+state+'</small>':'')+'</li>';
      }).join('')+'</ul>';
    }
    function show(result,periods,unavailable) {
      const {member,today}=result;
      const wasOnDay=map.contains(document.activeElement), reopenDay=dayOpen;
      currentYear=Number(today.slice(0,4));
      data=yearData(year,today,result.year===year?result.days:[],periods);
      const lastActivity=[...data.counts.keys()].sort().at(-1);
      const absDates=[...data.byDay.keys()].sort();
      if (!selected || selected<data.from || (selected>data.through && !data.byDay.has(selected))) {
        selected=data.byDay.has(today)?today:lastActivity || (data.through>=data.from?data.through:absDates[0] || '');
      }
      showAbsences(periods,today,unavailable);
      find('[data-absence-key]').hidden=!absDates.length;
      find('[data-profile-identity]').innerHTML=avatar(member)+'<div><h3>'+esc(member.name||'Integrante')+'</h3>'+
        (member.email?'<p>'+esc(member.email)+'</p>':'')+'<p class="wm-membership">'+icon('team',14)+esc([result.teamName,roles[member.role]].filter(Boolean).join(' · '))+'</p></div>';
      const first=Math.max(1,Math.min(result.firstYear || currentYear,year-1));
      const last=Math.min(9999,Math.max(currentYear,year)+1);
      yearSelect.replaceChildren();
      for (let value=last;value>=first;value--) yearSelect.add(new Option(String(value),String(value)));
      yearSelect.value=String(year);
      find('[data-map-totals]').textContent=data.total ? plural(data.total,'registro')+' en '+plural(data.counts.size,'día') :
        'Sin registros compartidos con tiempo en este año';
      map.innerHTML=mapHTML(data,selected);map.inert=false;dayInput.disabled=false;
      dayInput.min=data.from;dayInput.max=[data.through,absDates.at(-1) || ''].sort().at(-1);
      content.hidden=false;status.hidden=true;
      if (selected) {
        pick(selected,wasOnDay);
        if (reopenDay) void readDay();
      } else {
        dayInput.value='';dayInput.disabled=true;dayResults.replaceChildren();showRecords.hidden=true;
        summary.textContent='Año futuro.';
      }
    }
    async function read(hide=false) {
      if (!current()) {if (dialog.open) dialog.close();return;}
      const request=++ticket;
      if (hide || !data) {
        content.hidden=true;status.hidden=false;status.textContent='Cargando perfil…';
      }
      try {
        const yearKey=String(year).padStart(4,'0'), mapYear=Math.min(year,currentYear);
        const [result,availability]=await Promise.all([
          window.JStore.teamPeopleRequest('profile',{teamId,userId,year:mapYear}),
          window.JStore.teamAbsences(teamId,yearKey+'-01-01',yearKey+'-12-31',userId).catch(error=>{
            if (['ACCESS','AUTH'].includes(error.code) || [401,403].includes(error.status)) throw error;
            return null;
          })
        ]);
        if (ticket!==request || !current()) return;
        if (result?.teamId!==teamId || result.member?.id!==userId || result.year!==mapYear || !model.isDate(result.today) || !Array.isArray(result.days))
          throw new Error('No se pudo leer el perfil del integrante.');
        show(result,availability?.absences || [],!availability);
      } catch(error) {
        if (ticket!==request || !current()) return;
        data=null;content.hidden=true;map.replaceChildren();find('[data-profile-identity]').replaceChildren();
        status.hidden=false;status.textContent=error.message || 'No se pudo cargar el perfil.';
        if (!['AUTH','ACCESS'].includes(error.code) && ![401,403,404].includes(error.status)) {
          const retry=document.createElement('button');retry.type='button';retry.className='btn';retry.textContent='Reintentar';
          retry.onclick=()=>read(true);status.append(' ',retry);
        }
      }
    }
    yearSelect.onchange=()=>{
      year=Number(yearSelect.value);selected='';dayTicket++;dayOpen=false;map.inert=true;dayInput.disabled=true;
      dayResults.replaceChildren();showRecords.hidden=true;summary.textContent='Cargando año…';void read();
    };
    showRecords.onclick=readDay;
    dayInput.onchange=()=>{
      if (!data || !dayInput.validity.valid || !model.isDate(dayInput.value)) {dayInput.value=selected;return;}
      pick(dayInput.value);dayInput.value=selected;void readDay();
    };
    map.onclick=event=>{const cell=event.target.closest('[data-map-day]');if (cell && !cell.disabled) {pick(cell.dataset.mapDay);void readDay();}};
    map.onkeydown=event=>{
      const cell=event.target.closest('[data-map-day]');
      if (!cell || !data) return;
      const delta={ArrowUp:-1,ArrowDown:1,ArrowLeft:-7,ArrowRight:7}[event.key];
      if (delta===undefined && event.key!=='Home' && event.key!=='End') return;
      event.preventDefault();
      const target=event.key==='Home'?data.from:event.key==='End'?dayInput.max:model.shiftDate(cell.dataset.mapDay,delta);
      pick(target<data.from?data.from:target>dayInput.max?dayInput.max:target,true);
    };
    find('[data-close-profile]').onclick=()=>dialog.close();
    dialog.addEventListener('error',event=>{if (event.target.matches?.('.wg-member-avatar img')) event.target.remove();},true);
    const close=()=>{if (dialog.open) dialog.close();};
    dialog.addEventListener('close',()=>{
      ticket++;unwatch?.();window.removeEventListener('workance:space-changed',close);
      if(active===dialog) active=null;
      dialog.remove();if (!active && trigger?.isConnected) trigger.focus({preventScroll:true});
    },{once:true});
    window.addEventListener('workance:space-changed',close);
    (document.querySelector('.shell-content')||document.body).append(dialog);
    active=dialog;dialog.showModal();find('[data-close-profile]').focus();
    unwatch=window.JCollab.watchRevision(teamId,()=>void read(),close);
    void read(true);
  }

  window.JMemberProfile=Object.freeze({open,avatar,yearData,intensity});
})();
