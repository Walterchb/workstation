/* Calendario mensual, horario del día y edición de eventos. Los horarios se registran en la hora de Lima. */
(() => {
  'use strict';

  const M = window.JModel;
  const C = window.JCalendarModel;
  const {esc,icon} = window.JUI;
  const weekNames = ['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo'];
  const weekdays = ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
  const palette = ['#167365','#366FAB','#985874','#7365A6','#AA672E','#587B41'];
  const longDay = new Intl.DateTimeFormat('es-PE',{timeZone:'UTC',weekday:'long',day:'numeric',month:'long'});
  const monthName = new Intl.DateTimeFormat('es-PE',{timeZone:'UTC',month:'long',year:'numeric'});
  const shortDate = new Intl.DateTimeFormat('es-PE',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
  const initiallyHidden = [C.activityCalendar.id];
  let currentUser, hidden = new Set(initiallyHidden), activeView = 'month', dialogNumber = 0;
  const compactMonthLimit = 2;
  let monthExpanded = false;
  const uncategorized = {id:'source:uncategorized', name:'Sin categoría', kind:'uncategorized'};
  let categoryFilter = '', spaceKey = '';
  const preferences = new Map();

  function useSpace(ctx) {
    if (currentUser!==ctx.user?.id) {
      currentUser=ctx.user?.id;
      preferences.clear(); activeView='month'; monthExpanded=false;
      hidden=new Set(initiallyHidden); categoryFilter=''; spaceKey='';
    }
    const next=ctx.space?.id || '';
    if(spaceKey===next) return;
    preferences.set(spaceKey,{hidden,categoryFilter});
    const saved=preferences.get(next);
    hidden=saved?.hidden || new Set(initiallyHidden);
    categoryFilter=saved?.categoryFilter || '';
    spaceKey=next;
  }

  function period(ctx) {
    useSpace(ctx);
    const dates=(activeView==='day' ? [ctx.date] : activeView==='week' ? window.JCalendarWeek.days(ctx.date) : daysOnGrid(ctx.date)).filter(Boolean);
    return {from:dates[0],to:dates.at(-1),activities:!hidden.has(C.activityCalendar.id)};
  }

  function saveIn(ctx, action, args) {
    return ctx.teamCalendar ? {...ctx,mutate:()=>ctx.teamCalendar(action,args)} : ctx;
  }

  function selectedCategory(state) {
    if (!categoryFilter) return null;
    if (categoryFilter === uncategorized.id) return uncategorized;
    if (categoryFilter.startsWith('goal:')) {
      const goal = (state.goals || []).find(item => 'goal:'+item.id === categoryFilter);
      if (goal) return {...C.objectiveCategory(goal), kind:'goal'};
    } else {
      const category = C.categories(state).find(item => item.id === categoryFilter);
      if (category) return {...category, kind:'event'};
      if (categoryFilter.startsWith('source:team:') && C.calendars(state).some(cal=>
          cal.sourceTeam && cal.loading && categoryFilter.startsWith(cal.id+':category:'))) {
        return {id:categoryFilter,kind:'event'};
      }
    }
    // El filtro puede haber desaparecido tras una edición o sincronización.
    categoryFilter = '';
    return null;
  }

  function visibleCalendarIds(state, view=activeView) {
    return C.calendarsForView(state,view).filter(cal=>cal.sourceTeam ? cal.enabled : !hidden.has(cal.id)).map(cal=>cal.id);
  }

  function visibleEvents(state, view=activeView, first, last) {
    const ids = new Set(visibleCalendarIds(state,view));
    const events = C.events(state).filter(event=>ids.has(event.calendarId) &&
      (!first || event.endDate >= first) && (!last || event.startDate <= last));
    const visible = ids.has(C.activityCalendar.id) ? events.concat(C.activityItems(state,first,last)) : events;
    const selected = selectedCategory(state);
    if (!selected) return visible;
    if (selected.kind === 'uncategorized') {
      const known = new Set([...C.categories(state).map(item=>item.id), ...(state.goals || []).map(goal=>'goal:'+goal.id)]);
      return visible.filter(event => !known.has(event.categoryId));
    }
    return visible.filter(event => event.categoryId === selected.id);
  }

  function civilDate(date) { return new Date(date + 'T12:00:00Z'); }

  function dateKey(date) {
    const year=date.getUTCFullYear();
    return year>=1 && year<=9999 ? date.toISOString().slice(0,10) : '';
  }

  function shiftDay(day,amount) {
    const result=civilDate(day);
    result.setUTCDate(result.getUTCDate()+amount);
    return dateKey(result);
  }

  function changeMonth(date, amount) {
    const result = civilDate(date);
    const day = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth()+amount);
    const last = new Date(result.getTime());
    last.setUTCMonth(last.getUTCMonth()+1,0);
    result.setUTCDate(Math.min(day,last.getUTCDate()));
    return dateKey(result);
  }

  function daysOnGrid(date) {
    const start=civilDate(date.slice(0,7)+'-01');
    const end=civilDate(date);
    end.setUTCMonth(end.getUTCMonth()+1,0);
    const offset=(start.getUTCDay()+6)%7;
    const count=Math.ceil((offset+end.getUTCDate())/7)*7;
    start.setUTCDate(1-offset);
    return Array.from({length:count},()=>{
      const day=dateKey(start);
      start.setUTCDate(start.getUTCDate()+1);
      return day;
    });
  }

  function focusControl(stage, selector, data, value) {
    const button = [...stage.querySelectorAll(selector)].find(el => !data || el.dataset[data]===value);
    button?.focus({preventScroll:true});
  }

  function mountDialog(title, html, origin, role='editor') {
    const dialog = document.createElement('dialog');
    dialog.className = 'wc-dialog';
    if(role==='editor') dialog.setAttribute('data-edit-dialog','');
    if(role==='detail') dialog.setAttribute('data-record-detail','');
    const titleId='wc-dialog-title-'+(++dialogNumber);
    dialog.setAttribute('aria-labelledby',titleId);
    dialog.innerHTML = '<form><header><h2 id="'+titleId+'">'+esc(title)+'</h2><button type="button" data-wc-close class="icon-btn" aria-label="Cerrar">'+icon('x',16)+'</button></header>'+html+'</form>';
    const form = dialog.querySelector('form');
    let busy = false;
    dialog.oncancel = event => { if(busy) event.preventDefault(); };
    dialog.addEventListener('click',event => {
      if(!busy && event.target.closest('[data-wc-close]')) dialog.close();
    });
    dialog.addEventListener('close',() => {
      dialog.remove();
      if(origin?.isConnected && (!document.querySelector('dialog[open]') || origin.closest('dialog[open]'))) origin.focus({preventScroll:true});
      else if(document.querySelector('dialog[open]')) return;
      else document.querySelector('[data-wc-number][aria-pressed="true"], [data-wc-date]')?.focus({preventScroll:true});
    },{once:true});
    document.body.append(dialog);
    dialog.showModal();
    async function commit(ctx,change,onSave) {
      if(busy || ctx.canEdit?.()===false) return;
      busy = true;
      form.inert = true;
      form.setAttribute('aria-busy','true');
      try {
        if(await ctx.mutate(change)) {
          dialog.close();
          if(onSave) onSave();
        }
      } finally {
        busy = false;
        form.inert = false;
        form.removeAttribute('aria-busy');
      }
    }
    return {dialog,form,commit};
  }

  function editorFooter(saveText, hasItem, blocked = false) {
    return '<footer>'+(hasItem ? '<button type="button" class="wc-remove" data-wc-delete'+(blocked?' disabled':'')+'>'+icon('trash',14)+'Eliminar</button>' : '')+
      '<button type="button" data-wc-close class="btn">Cancelar</button><button class="btn primary" type="submit">'+saveText+'</button></footer>';
  }

  function deletionPrompt(question) {
    return '<div class="wc-confirm" hidden><p>'+esc(question)+'</p><button class="btn" type="button" data-wc-keep>Conservar</button> <button class="btn wc-danger" type="button" data-wc-confirm>Eliminar</button></div>';
  }

  function bindDelete(form,submitDelete) {
    const del = form.querySelector('[data-wc-delete]');
    if(!del || del.disabled) return;
    const prompt = form.querySelector('.wc-confirm');
    const keep = form.querySelector('[data-wc-keep]');
    const submit = form.querySelector('[type="submit"]');
    del.onclick = () => {
      prompt.hidden=false; del.hidden=true; submit.disabled=true;
      keep.focus();
    };
    keep.onclick = () => {
      prompt.hidden=true; del.hidden=false; submit.disabled=false;
      del.focus();
    };
    form.querySelector('[data-wc-confirm]').onclick=submitDelete;
  }

  function collectionEditor(ctx,item,origin,isCategory=false,onSave) {
    if(ctx.canEdit?.()===false) return;
    const list = isCategory ? C.categories(ctx.state) : C.calendars(ctx.state);
    const assigned = item && C.events(ctx.state).some(event=>(isCategory?event.categoryId:event.calendarId)===item.id);
    const blocked = item && (assigned || (!isCategory && list.length===1));
    const nameLabel = isCategory?'Nombre de la categoría':'Nombre del calendario';
    const type = isCategory?'categoría':'calendario';
    const title = item ? 'Editar '+type : (isCategory?'Nueva categoría':'Nuevo calendario');
    const id = item?.id || M.id();
    const color = item?.color || palette[list.length%palette.length];
    const help = assigned ? (isCategory?'Cambia la categoría de sus eventos antes de eliminarla.':'Para eliminar este calendario, mueve o elimina primero sus eventos.') : 'Debe haber al menos un calendario.';
    const {form,commit} = mountDialog(title,
      '<div class="wc-form-body"><label>'+nameLabel+'<input name="name" maxlength="80" required autocomplete="off" value="'+esc(item?.name)+'" placeholder="'+(isCategory?'Ej. Seguimiento':'Ej. Estudios')+'"></label>'+
      '<fieldset class="wc-colors"><legend>Color</legend><div>'+palette.map(c=>'<button type="button" data-wc-color="'+c+'" aria-label="Elegir color '+c+'" style="--wc-color:'+c+'"></button>').join('')+
      '<label class="wc-custom-color">Personalizar<input aria-label="Color personalizado" type="color" name="color" value="'+esc(color)+'"></label></div></fieldset>'+
      (blocked?'<small class="wc-help">'+help+'</small>':'')+
      (item&&!blocked?deletionPrompt('¿Eliminar «'+item.name+'»?'):'')+'</div>'+editorFooter('Guardar '+type,!!item,blocked),origin);
    ctx.tagDialog?.(form.closest('dialog'));
    const name = form.elements.name, input = form.elements.color;
    function setColor(c) {
      input.value=c;
      for(const button of form.querySelectorAll('[data-wc-color]')) button.setAttribute('aria-pressed',String(button.dataset.wcColor.toLowerCase()===c.toLowerCase()));
    }
    setColor(color);
    for(const button of form.querySelectorAll('[data-wc-color]')) button.onclick=()=>setColor(button.dataset.wcColor);
    input.oninput=()=>setColor(input.value);
    form.onsubmit=event=>{
      event.preventDefault();
      name.value=name.value.trim();
      if(!form.reportValidity()) return;
      const values = {id,name:name.value,color:input.value};
      const save = isCategory ? C.saveCategory : C.saveCalendar;
      commit(saveIn(ctx,'save_category',{category:values,expectedVersion:item?.version}),state=>save(state,values),()=>onSave?.(values));
    };
    const remove = isCategory ? C.removeCategory : C.removeCalendar;
    bindDelete(form,()=>commit(saveIn(ctx,'delete_category',{category:{id},expectedVersion:item?.version}),state=>remove(state,id)));
    name.focus();
  }

  function daySpan(event) {
    return Math.round((civilDate(event.endDate)-civilDate(event.startDate))/86400000);
  }

  function reminderLabel(minutes) {
    if(minutes==null)return 'Sin aviso';
    if(minutes===0)return 'Al comenzar';
    if(minutes===60)return '1 hora antes';
    if(minutes===1440)return '1 día antes';
    return minutes+' minutos antes';
  }

  function searchKey(text) {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('es-PE');
  }

  function titleHistory(state) {
    const unique = new Set();
    const history = C.events(state).slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    return history.filter(event=>{
      const key = JSON.stringify([searchKey(event.title),event.categoryId||'',event.kind,event.reminderMinutes??null]);
      if(unique.has(key)) return false;
      unique.add(key);
      return true;
    }).map(event=>{
      const category = C.eventCategory(state,event);
      const detail = [category?.name||'Sin categoría',event.kind==='meeting'?'Reunión':'Evento',reminderLabel(event.reminderMinutes)].join(' · ');
      return {event, name:event.title, color:C.eventColor(state,event), detail, key:searchKey(event.title)};
    });
  }

  function swatch(color) {
    return '<span class="wc-field-swatch" aria-hidden="true" style="--wc-color:'+esc(color)+'"></span>';
  }

  // Mantiene el foco en el campo mientras el teclado recorre las opciones.
  function bindOptions(control, list, choices, onPick, selectedId) {
    const editable = !selectedId;
    let options = [], active = -1;
    function close() {
      list.hidden = true;
      active = -1;
      control.setAttribute('aria-expanded','false');
      control.removeAttribute('aria-activedescendant');
    }
    function highlight(index) {
      const previous = list.children[active];
      previous?.removeAttribute('data-active');
      if(editable) previous?.setAttribute('aria-selected','false');
      active = index;
      const option = list.children[active];
      if(!option) return;
      option.setAttribute('data-active','');
      if(editable) option.setAttribute('aria-selected','true');
      control.setAttribute('aria-activedescendant',option.id);
      option.scrollIntoView({block:'nearest'});
    }
    function open() {
      options = choices();
      close();
      if(!options.length) return;
      const selected = selectedId?.();
      list.innerHTML = options.map((item,index)=>
        '<li role="option" data-wc-option="'+index+'" id="'+list.id+'-'+index+'" aria-selected="'+(!editable && item.id===selected)+'">'+
        swatch(item.color)+'<span class="wc-option-copy"><span>'+esc(item.name)+'</span>'+
        (item.detail?'<small>'+esc(item.detail)+'</small>':'')+'</span>'+
        (!editable && item.id===selected?icon('check',14):'')+'</li>').join('');
      list.hidden = false;
      control.setAttribute('aria-expanded','true');
      if(!editable) highlight(Math.max(0,options.findIndex(item=>item.id===selected)));
    }
    function pick(index) {
      if(!options[index]) return;
      onPick(options[index]);
      close();
      control.focus({preventScroll:true});
    }
    control.onclick = ()=>{ if(editable || list.hidden) open(); else close(); };
    if(editable) control.oninput = open;
    control.addEventListener('keydown',event=>{
      if(event.isComposing) return;
      const key = event.key;
      if(key==='Escape' && !list.hidden) {
        event.preventDefault();event.stopPropagation();close();return;
      }
      if(key==='Tab') { close();return; }
      if(key==='ArrowDown' || key==='ArrowUp') {
        event.preventDefault();
        if(list.hidden) { open(); if(!editable || list.hidden) return; }
        const index = key==='ArrowDown'?Math.min(active+1,options.length-1):(active<0?options.length-1:Math.max(0,active-1));
        highlight(index);return;
      }
      if(!list.hidden && (key==='Enter' || (!editable && key===' '))) {
        if(active>=0) { event.preventDefault();pick(active); }
        return;
      }
      if(!editable && !list.hidden && (key==='Home' || key==='End')) {
        event.preventDefault();highlight(key==='Home'?0:options.length-1);return;
      }
      if(!editable && key.length===1 && key.trim() && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if(list.hidden) open();
        const index = options.findIndex(item=>searchKey(item.name).startsWith(searchKey(key)));
        if(index>=0) { event.preventDefault();highlight(index); }
      }
    });
    list.onmousedown = event=>{ if(event.target.closest('[data-wc-option]')) event.preventDefault(); };
    list.onclick = event=>{
      const option = event.target.closest('[data-wc-option]');
      if(option) pick(Number(option.dataset.wcOption));
    };
    control.addEventListener('blur',event=>{
      if(event.relatedTarget && !list.contains(event.relatedTarget)) close();
    });
    control.closest('dialog').addEventListener('pointerdown',event=>{
      if(!control.contains(event.target) && !list.contains(event.target)) close();
    });
    return {close,open};
  }

  function eventEditor(ctx,record,origin,defaults={}) {
    if(record?.sourceTeam && ctx.openPersonalTeamEvent) {
      return ctx.openPersonalTeamEvent(record.sourceTeam,record.sourceEvent);
    }
    if(ctx.personalState) ctx={...ctx,state:ctx.personalState};
    if (record?.calendarId===C.activityCalendar.id && ctx.openTeamActivity) {
      ctx.openTeamActivity(record.sourceTaskId);
      return;
    }
    if(record?.calendarId===C.activityCalendar.id) {
      eventDetail(ctx,record,origin);
      return;
    }
    if(ctx.canEdit?.()===false || (ctx.teamCalendar && record && record.authorId!==ctx.user.id)) {
      if(record) eventDetail(ctx,record,origin);
      return;
    }
    const initial=record||defaults;
    const categories=C.categories(ctx.state).slice();
    const calendars=C.calendars(ctx.state);
    const monthly = activeView==='month' && C.calendarsForView(ctx.state,'month')[0];
    const primary = monthly || calendars.find(cal=>!hidden.has(cal.id)) || calendars[0];
    const choices = calendars.map(cal=>'<option value="'+esc(cal.id)+'"'+(cal.id===(initial.calendarId||primary.id)?' selected':'')+'>'+esc(cal.name)+'</option>').join('');
    const start=initial.startDate||ctx.date;
    const end=initial.endDate||start;
    const id=record?.id||M.id();
    const activeCategory=record || categoryFilter.startsWith('source:team:') ? null : selectedCategory(ctx.state);
    const categoryId=initial.categoryId ?? (activeCategory?.kind==='event' ? activeCategory.id : '');
    const reminder=record ? initial.reminderMinutes??null : 5;
    const fieldId='wc-editor-'+(dialogNumber+1);
    let history=record?[]:titleHistory(ctx.state);
    const suggest=history.length || (!record && ctx.findTeamEvents);
    const titlePopup=suggest?' role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="'+fieldId+'-titles"':'';
    const reminderChoices=[null,...C.reminderOptions].map(value=>'<option value="'+(value??'')+'"'+(value===reminder?' selected':'')+'>'+reminderLabel(value)+'</option>').join('');
    const {form,commit}=mountDialog(record?'Editar evento':'Nuevo evento','<div class="wc-form-body">'+
      '<div class="wc-picker"><label>Título<input name="title" maxlength="180" autocomplete="off" required'+titlePopup+' placeholder="'+(history.length?'Escribe o busca un evento anterior':'Ej. Reunión de coordinación')+'" value="'+esc(initial.title)+'"></label>'+
      (suggest?'<ul class="wc-options wc-title-options" id="'+fieldId+'-titles" role="listbox" aria-label="Eventos anteriores" hidden></ul>':'')+'</div>'+
      '<div class="wc-field-pair"><label>Calendario<select name="calendarId">'+choices+'</select></label><label>Tipo<select name="kind"><option value="event">Evento</option><option value="meeting"'+(initial.kind==='meeting'?' selected':'')+'>Reunión</option></select></label></div>'+
      '<div class="wc-field-pair"><div class="wc-category-field"><div class="wc-picker"><label id="'+fieldId+'-category-label" for="'+fieldId+'-category">Categoría</label>'+
      '<input type="hidden" name="categoryId"><button type="button" role="combobox" id="'+fieldId+'-category" class="wc-category-select" aria-labelledby="'+fieldId+'-category-label '+fieldId+'-value" aria-expanded="false" aria-controls="'+fieldId+'-categories"><span id="'+fieldId+'-value"></span>'+icon('chevron-down',14)+'</button>'+
      '<ul class="wc-options" id="'+fieldId+'-categories" role="listbox" aria-label="Categorías" hidden></ul></div>'+
      '<button type="button" data-wc-add-category class="wc-icon" aria-label="Nueva categoría" title="Nueva categoría">'+icon('plus',15)+'</button></div>'+
      '<label>Aviso<select name="reminderMinutes">'+reminderChoices+'</select></label></div>'+
      '<label class="wc-check"><input type="checkbox" name="allDay"'+(initial.allDay?' checked':'')+'>Todo el día</label>'+
      '<div class="wc-field-pair"><label>Fecha de inicio<input required name="startDate" type="date" min="0001-01-01" max="9999-12-31" value="'+esc(start)+'"></label><label data-wc-time>Hora de inicio<input required name="startTime" type="time" value="'+esc(initial.startTime||'09:00')+'"></label></div>'+
      '<div class="wc-field-pair"><label>Fecha de fin<input required name="endDate" type="date" min="0001-01-01" max="9999-12-31" value="'+esc(end)+'"></label><label data-wc-time>Hora de fin<input required name="endTime" type="time" value="'+esc(initial.endTime||'10:00')+'"></label></div>'+
      '<small class="wc-help" data-wc-time>Zona horaria de Lima</small>'+
      '<label>Lugar o enlace <small>(opcional)</small><input name="location" maxlength="240" value="'+esc(initial.location)+'"></label>'+
      '<label>Descripción <small>(opcional)</small><textarea name="description" rows="2" maxlength="6000">'+esc(initial.description)+'</textarea></label>'+
      (record?deletionPrompt('¿Eliminar «'+record.title+'»?'):'')+'</div>'+editorFooter('Guardar evento',!!record),origin);
    ctx.tagDialog?.(form.closest('dialog'));
    const f=form.elements;
    let previousStart=start, pendingKey='', stamp='';
    function checkDates() {
      f.endDate.min=f.startDate.value||'0001-01-01';
      f.endTime.setCustomValidity('');
      if(!f.allDay.checked && f.startDate.value===f.endDate.value && f.endTime.value && f.startTime.value && f.endTime.value<=f.startTime.value)
        f.endTime.setCustomValidity('La hora de fin debe ser posterior a la de inicio.');
    }
    function setAllDay() {
      form.querySelectorAll('[data-wc-time]').forEach(el=>{el.hidden=f.allDay.checked;});
      f.startTime.disabled=f.endTime.disabled=f.allDay.checked;
      checkDates();
    }
    const categoryButton=form.querySelector('.wc-category-select');
    const categoryValue=categoryButton.querySelector('span');
    const unassigned={id:'',name:'Sin categoría',color:C.eventColor(ctx.state,{})};
    function setCategory(id) {
      const choice=categories.find(category=>category.id===id)||unassigned;
      f.categoryId.value=choice.id;
      categoryValue.innerHTML=swatch(choice.color)+'<span>'+esc(choice.name)+'</span>';
    }
    setCategory(categoryId);
    bindOptions(categoryButton,form.querySelector('#'+fieldId+'-categories'),()=>[unassigned,...categories],
      item=>setCategory(item.id),()=>f.categoryId.value);
    const addCategory=form.querySelector('[data-wc-add-category]');
    addCategory.onclick=()=>collectionEditor(ctx,null,addCategory,true,value=>{
      categories.push(value);
      setCategory(value.id);
      categoryButton.focus();
    });
    if(ctx.teamCalendar && ctx.space.role!=='admin') addCategory.hidden=true;
    if(suggest) {
      const titles=bindOptions(f.title,form.querySelector('#'+fieldId+'-titles'),()=>{
        const query=searchKey(f.title.value);
        if(!query) return [];
        const words=query.split(/\s+/);
        const matches=history.filter(item=>words.every(word=>item.key.includes(word)));
        return matches.sort((a,b)=>Number(b.key.startsWith(query))-Number(a.key.startsWith(query)));
      },({event})=>{
        f.title.value=event.title;
        setCategory(event.categoryId);
        f.kind.value=event.kind;
        f.reminderMinutes.value=String(event.reminderMinutes??'');
      });
      if(ctx.findTeamEvents) {
        let timer;
        f.title.addEventListener('input',()=>{
          clearTimeout(timer);
          const query=f.title.value.trim();
          if(query.length<2) return;
          timer=setTimeout(async()=>{
            try {
              const results=await ctx.findTeamEvents(query);
              if(!form.isConnected || f.title.value.trim()!==query || document.activeElement!==f.title) return;
              history=titleHistory({...ctx.state,events:results});
              titles.open();
            } catch { /* Las coincidencias del período siguen disponibles. */ }
          },180);
        });
        form.closest('dialog').addEventListener('close',()=>clearTimeout(timer),{once:true});
      }
    }
    f.startDate.oninput=()=>{
      if(f.startDate.value && previousStart && f.endDate.value && f.endDate.value>=previousStart) {
        const span=daySpan({startDate:previousStart,endDate:f.endDate.value});
        f.endDate.value=shiftDay(f.startDate.value,span) || f.startDate.value;
      } else if(f.startDate.value && f.endDate.value < f.startDate.value) f.endDate.value=f.startDate.value;
      previousStart=f.startDate.value;checkDates();
    };
    f.endDate.oninput=f.startTime.oninput=f.endTime.oninput=checkDates;
    f.allDay.onchange=setAllDay;
    setAllDay();
    form.onsubmit=event=>{
      event.preventDefault();
      f.title.value=f.title.value.trim();
      checkDates();
      if(!form.reportValidity()) return;
      const allDay=f.allDay.checked;
      const values={id,title:f.title.value,calendarId:f.calendarId.value,categoryId:f.categoryId.value,reminderMinutes:f.reminderMinutes.value===''?null:Number(f.reminderMinutes.value),
        kind:f.kind.value,allDay,startDate:f.startDate.value,endDate:f.endDate.value,
        startTime:allDay?'':f.startTime.value,endTime:allDay?'':f.endTime.value,location:f.location.value.trim(),description:f.description.value.trim()};
      const signature=JSON.stringify(values);
      if(signature!==pendingKey) {pendingKey=signature; stamp=new Date().toISOString();}
      if(record) values.expectedSequence=record.sequence;
      commit(saveIn(ctx,'save_event',{event:values,expectedSequence:record?.sequence}),state=>C.saveEvent(state,values,stamp),()=>{
        hidden.delete(values.calendarId);
        if(C.occursOn(values,ctx.date)) ctx.render();
        else ctx.setDate(values.startDate);
      });
    };
    bindDelete(form,()=>commit(saveIn(ctx,'delete_event',{id,expectedSequence:record?.sequence}),state=>C.removeEvent(state,id)));
    f.title.focus();
  }

  function appleChooser(ctx,origin) {
    const calendars=C.calendars(ctx.state);
    if(calendars.length===1){window.JAppleCalendar.open(calendars[0],ctx);return;}
    const {dialog,form}=mountDialog('Calendario de Apple','<div class="wc-form-body"><label>Calendario para vincular<select name="calendarId">'+
      calendars.map(cal=>'<option value="'+esc(cal.id)+'">'+esc(cal.name)+'</option>').join('')+'</select></label></div>'+
      '<footer><button type="button" data-wc-close class="btn">Cancelar</button><button class="btn primary" type="submit">Continuar</button></footer>',origin,'chooser');
    form.onsubmit=event=>{
      event.preventDefault();
      const chosen=calendars.find(cal=>cal.id===form.elements.calendarId.value);
      dialog.close();
      window.JAppleCalendar.open(chosen,ctx);
    };
    form.elements.calendarId.focus();
  }

  function timeLabel(event,date) {
    if(event.calendarId===C.activityCalendar.id) {
      if(!event.startTime) return 'Sin horario';
      if(!event.endTime) return event.startTime+' · sin hora de fin';
    }
    if(event.allDay) return 'Todo el día';
    if(event.startDate===event.endDate) return event.startTime+' – '+event.endTime;
    if(date===event.startDate) return 'Desde '+event.startTime;
    if(date===event.endDate) return 'Hasta '+event.endTime;
    return 'Todo el día';
  }

  function fullDateRange(event) {
    return shortDate.formatRange(civilDate(event.startDate),civilDate(event.endDate));
  }

  function eventDetail(ctx,event,origin) {
    if(event.calendarId===C.activityCalendar.id) {
      const record=ctx.state.tasks.find(task=>task.id===event.sourceTaskId);
      if(!record) return ctx.toast('El registro ya no está disponible.');
      const body=window.JActivityDetail.personal(record,ctx,{calendar:C.activityCalendar.name,selectedStart:event.startTime});
      const detail=mountDialog(record.title,'<div class="wr-record-body">'+body+'</div>',origin,'detail');
      detail.dialog.classList.add('wr-calendar-detail');
      ctx.tagDialog?.(detail.dialog);
      return;
    }
    const calendar=C.calendars(ctx.state).find(item=>item.id===event.calendarId);
    const category=C.eventCategory(ctx.state,event);
    let schedule;
    if(event.allDay) schedule=fullDateRange(event)+' · Todo el día';
    else if(event.startDate===event.endDate) schedule=fullDateRange(event)+' · '+event.startTime+' – '+event.endTime+' (Lima)';
    else schedule=shortDate.format(civilDate(event.startDate))+' '+event.startTime+' – '+
      shortDate.format(civilDate(event.endDate))+' '+event.endTime+' (Lima)';
    const fields=[['Cuándo',schedule],['Calendario',calendar?.name],
      ['Tipo',event.kind==='meeting'?'Reunión':'Evento'],['Categoría',category?.name||'Sin categoría'],
      ['Aviso',reminderLabel(event.reminderMinutes)],['Lugar o enlace',event.location]];
    if(event.authorName) fields.push(['Registrado por',event.authorName]);
    const body='<div class="wc-form-body"><dl class="record-fields">'+fields.filter(([,value])=>value).map(([label,value])=>
      '<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>'+
      (event.description?'<p class="record-description">'+esc(event.description)+'</p>':'')+'</div>';
    const detail=mountDialog(event.title,body,origin,'detail');
    ctx.tagDialog?.(detail.dialog);
  }

  function monthAgenda(ctx,weekday,events,byCalendar) {
    const startOnDay = event => event.startDate < ctx.date ? '00:00' : event.startTime;
    const endOnDay = event => event.endDate > ctx.date ? '24:00' : event.endTime;
    const allDay = events.filter(event=>event.allDay);
    const scheduled = events.filter(event=>!event.allDay).sort((a,b)=>
      startOnDay(a).localeCompare(startOnDay(b)) || endOnDay(a).localeCompare(endOnDay(b)) || a.title.localeCompare(b.title,'es'));

    function group(label,records) {
      if(!records.length) return '';
      const rows=records.map(event=>{
        const category=C.eventCategory(ctx.state,event);
        const calendar=byCalendar.get(event.calendarId);
        const meta=[category?.name,calendar?.name,event.kind==='meeting'?'Reunión':''].filter(Boolean).join(' · ');
        const times=event.allDay?'':'<span class="wc-agenda-times"><b>'+esc(startOnDay(event))+'</b><span> – '+esc(endOnDay(event))+'</span></span>';
        return '<li><button type="button" class="wc-agenda-entry" data-wc-event="'+esc(event.id)+'" style="--wc-color:'+esc(C.eventColor(ctx.state,event))+'">'+
          times+'<span class="wc-agenda-detail"><strong>'+esc(event.title)+'</strong><span class="wc-agenda-meta">'+esc(meta)+'</span>'+
          (event.startDate!==event.endDate?'<small>'+esc(fullDateRange(event))+'</small>':'')+
          (event.location?'<small>'+esc(event.location)+'</small>':'')+'</span></button></li>';
      }).join('');
      return '<div class="wc-agenda-group"><h3>'+label+'</h3><ul>'+rows+'</ul></div>';
    }

    const count=events.length+' '+(events.length===1?'evento':'eventos');
    return '<section class="wc-day wc-month-agenda panel" aria-label="Agenda del día"><header><div class="wc-agenda-heading"><span>Agenda del día</span>'+
      (events.length?'<small>'+count+'</small>':'')+'</div><h2 tabindex="-1">'+esc(weekday)+'</h2></header>'+
      (events.length?group('Todo el día',allDay)+group('Con horario',scheduled):'<p class="wc-empty">Sin eventos visibles para este día.</p>')+'</section>';
  }

  function render(stage,ctx) {
    useSpace(ctx);
    const shared=Boolean(ctx.teamCalendar);
    const editCtx=ctx.personalState ? {...ctx,state:ctx.personalState} : ctx;
    const editCategories=!shared || ctx.space.role==='admin';
    const dayMode=activeView==='day', weekMode=activeView==='week';
    if(!weekMode) window.JCalendarWeek?.disconnect();
    const editable=ctx.canEdit?.()!==false;
    const calendars=C.calendarsForView(ctx.state,activeView), byId=new Map(calendars.map(c=>[c.id,c]));
    const dates=dayMode?[ctx.date]:weekMode?window.JCalendarWeek.days(ctx.date):daysOnGrid(ctx.date);
    const actualDates=dates.filter(Boolean), first=actualDates[0], last=actualDates.at(-1), today=M.today();
    const items=visibleEvents(ctx.state,activeView,first,last)
      .sort((a,b)=>Number(b.allDay)-Number(a.allDay) || a.startDate.localeCompare(b.startDate) || a.startTime.localeCompare(b.startTime) || a.title.localeCompare(b.title,'es'));
    const onDay=new Map(actualDates.map(date=>[date,items.filter(e=>C.occursOn(e,date))]));
    const selected=onDay.get(ctx.date)||[];
    const month=monthName.format(civilDate(ctx.date));
    const weekday=longDay.format(civilDate(ctx.date));
    const categories=C.categories(ctx.state);
    function categoryRow(category,canRename=false) {
      const id=esc(category.id), name=esc(category.name);
      const marker=category.color ? '<span aria-hidden="true" class="wc-category-dot" style="--wc-color:'+esc(category.color)+'"></span>'
        : category.id ? '<span aria-hidden="true" class="wc-category-dot wc-category-unassigned"></span>' : icon('layers',13);
      const edit=canRename && editable ? '<button type="button" class="wc-icon" data-wc-category-edit="'+id+'" aria-label="Editar categoría '+name+'" title="Editar categoría">'+icon('pencil',14)+'</button>' : '';
      return '<li><label class="wc-category-choice"><input type="radio" name="wc-category-filter" value="'+id+'" data-wc-category-filter="'+id+'"'+
        (category.id===categoryFilter?' checked':'')+'>'+marker+'<span class="wc-category-name">'+name+'</span></label>'+edit+'</li>';
    }
    const categoriesList=categoryRow({id:'',name:'Todas'}) + categories.filter(c=>!c.sourceTeam).map(c=>categoryRow(c,editCategories)).join('') + categoryRow(uncategorized);
    const sources=C.calendars(ctx.state).filter(cal=>cal.sourceTeam);
    const teamCategories=sources.map(cal=>{
      const rows=categories.filter(c=>c.sourceTeam===cal.sourceTeam);
      return rows.length?'<h3 class="wc-objective-heading">'+esc(cal.name)+'</h3><ul>'+rows.map(c=>categoryRow(c)).join('')+'</ul>':'';
    }).join('');
    const objectiveList=(ctx.state.goals||[]).map(C.objectiveCategory).filter(c=>shared || activeView!=='month' || c.id===categoryFilter)
      .map(c=>categoryRow(c)).join('');
    const calendarList=calendars.filter(cal=>!cal.sourceTeam).map(cal=>'<li><label style="--wc-color:'+esc(cal.color)+'"><input type="checkbox" data-wc-visible="'+esc(cal.id)+'"'+
      (hidden.has(cal.id)?'':' checked')+'><span>'+esc(cal.name)+'</span></label>'+(cal===C.activityCalendar?'<small class="wc-auto-source">Automático</small>':editable && !shared?'<button type="button" class="wc-icon" data-wc-cal-edit="'+esc(cal.id)+'" aria-label="Editar calendario '+esc(cal.name)+'">'+icon('pencil',14)+'</button>':'')+'</li>').join('');
    const teamList=sources.map(cal=>{
      const name=esc(cal.name),id=esc(cal.sourceTeam);
      if(activeView==='month') return '<li><span class="wc-shared-name">'+icon('team',14)+name+'</span><button type="button" class="wc-team-week" data-wc-team-week="'+id+'" aria-label="Ver calendario de '+name+' en Semana">Ver en Semana</button></li>';
      return '<li><label style="--wc-color:'+esc(cal.color)+'"><input type="checkbox" data-wc-team="'+id+'"'+(cal.enabled?' checked':'')+'><span>'+name+'</span></label><small class="wc-auto-source">Equipo</small></li>';
    }).join('');
    const teamNotice=ctx.teamCalendarNotice ? '<p class="wc-source-notice" role="status">'+esc(ctx.teamCalendarNotice)+' <button type="button" class="wc-team-week" data-wc-team-retry>Reintentar</button></p>' : '';
    function dayBox(date) {
      if(!date) return '<div class="wc-cell outside" aria-hidden="true"></div>';
      const events=onDay.get(date), other=date.slice(0,7)!==ctx.date.slice(0,7);
      const label=longDay.format(civilDate(date))+(events.length?', '+events.length+(events.length===1?' evento':' eventos'):'');
      const shown=monthExpanded ? events : events.slice(0,compactMonthLimit);
      const remaining=events.length-shown.length;
      const chips=shown.map(event=>{
        const clock=event.allDay || !event.startTime || date!==event.startDate ? '' : '<time>'+esc(event.startTime)+'</time> ';
        return '<button class="wc-chip" type="button" data-wc-event="'+esc(event.id)+'" aria-label="'+esc(event.title+', '+timeLabel(event,date))+'" style="--wc-color:'+esc(C.eventColor(ctx.state,event))+'">'+clock+'<span>'+esc(event.title)+'</span></button>';
      }).join('');
      const more=remaining ? '<button type="button" class="wc-month-more" data-wc-more="'+date+'" aria-label="+'+remaining+' más. Ver la agenda completa del '+esc(label)+'">+'+remaining+' más</button>' : '';
      return '<div class="wc-cell'+(other?' outside':'')+(date===ctx.date?' selected':'')+(date===today?' today':'')+'" data-wc-day="'+date+'">'+
        '<button type="button" class="wc-number" data-wc-number="'+date+'" tabindex="'+(date===ctx.date?'0':'-1')+'" aria-label="'+esc(label)+'" aria-pressed="'+(date===ctx.date)+'"'+(date===today?' aria-current="date"':'')+'>'+Number(date.slice(8))+'</button>'+
        '<div class="wc-chips">'+chips+more+'</div></div>';
    }
    const movePage=dayMode?shiftDay:weekMode?window.JCalendarWeek.shift:changeMonth;
    const label=dayMode?weekday:weekMode?shortDate.formatRange(civilDate(first),civilDate(last)):month;
    const picker=(dayMode || weekMode)?'<input type="date" data-wc-date aria-label="Elegir fecha" min="0001-01-01" max="9999-12-31" value="'+ctx.date+'">':
      '<input type="month" data-wc-month aria-label="Elegir mes y año" min="0001-01" max="9999-12" value="'+ctx.date.slice(0,7)+'">';
    const modePicker='<div class="wc-modes" role="group" aria-label="Vista del calendario">'+[['month','Mes'],['week','Semana'],['day','Día']].map(([key,name])=>
      '<button type="button" data-wc-mode="'+key+'" aria-pressed="'+(activeView===key)+'">'+name+'</button>').join('')+'</div>';
    const expansionLabel=monthExpanded ? 'Contraer' : 'Expandir';
    const expansionButton=activeView==='month' ? '<button type="button" class="wc-month-expand" data-wc-month-expand aria-expanded="'+monthExpanded+
      '" aria-controls="wc-month-grid" aria-label="'+expansionLabel+' los eventos del mes" title="'+expansionLabel+' los eventos del mes">'+
      icon('chevron-down',14)+'<span>'+expansionLabel+'</span></button>' : '';
    let monthNote='';
    if (activeView==='month' && !shared) {
      const calendar=calendars[0];
      const label=!calendar?'Para ver eventos en Mes, crea un calendario llamado Workance en Mis calendarios o renombra uno desde la vista Día.':
        hidden.has(calendar.id)?'Activa '+calendar.name+' en Mis calendarios para ver sus eventos en Mes.':'La vista Mes muestra solo el calendario '+calendar.name+'.';
      monthNote='<p class="wc-month-scope">'+esc(label)+'</p>';
    }
    const body=dayMode?'<div data-wc-day-body></div>':weekMode?'<div data-wc-week-body></div>':
      monthNote+'<div class="wc-weekdays" aria-hidden="true">'+weekdays.map((short,i)=>'<span title="'+weekNames[i]+'">'+short+'</span>').join('')+'</div><div class="wc-grid" id="wc-month-grid">'+dates.map(dayBox).join('')+'</div>';
    const dayAgenda=activeView==='month'?monthAgenda(ctx,weekday,selected,byId):'';
    stage.innerHTML='<section class="wc-view" data-wc-view="'+activeView+'"><header class="wc-heading"><h1>Calendario</h1><div class="wc-actions">'+(shared?'':'<button type="button" class="btn" data-wc-apple>'+icon('calendar',16)+'Calendario de Apple</button>')+
      (editable?'<button type="button" class="btn primary" data-wc-new>'+icon('plus',16)+'Nuevo evento</button>':'')+'</div></header>'+
      '<div class="wc-layout"><section class="wc-month panel" aria-label="'+(dayMode?'Vista de día':weekMode?'Vista semanal':'Vista mensual')+'"><header class="wc-month-head"><h2><label class="wc-month-picker"><span>'+esc(label)+'</span>'+icon('chevron-down',14)+picker+'</label></h2>'+
      '<div class="wc-month-controls">'+expansionButton+modePicker+'<div class="wc-month-nav"><button type="button" class="wc-today" data-wc-today>Hoy</button>'+
      '<button class="wc-icon" type="button" data-wc-step="-1" aria-label="'+(dayMode?'Día anterior':weekMode?'Semana anterior':'Mes anterior')+'"'+(!movePage(ctx.date,-1)?' disabled':'')+'>'+icon('chevron-left',16)+'</button><button class="wc-icon" type="button" data-wc-step="1" aria-label="'+(dayMode?'Día siguiente':weekMode?'Semana siguiente':'Mes siguiente')+'"'+(!movePage(ctx.date,1)?' disabled':'')+'>'+icon('chevron-right',16)+'</button></div></div></header>'+body+'</section>'+
      '<aside class="wc-right">'+dayAgenda+'<section class="wc-calendars panel" aria-label="Calendarios"><header><h2>'+(shared?'Calendarios del equipo':'Mis calendarios')+'</h2>'+(editable && !shared?'<button type="button" class="wc-icon" data-wc-cal-new aria-label="Agregar calendario" title="Agregar calendario">'+icon('plus',17)+'</button>':'')+'</header><ul>'+calendarList+teamList+'</ul>'+teamNotice+'</section>'+
      '<section class="wc-calendars wc-categories panel" aria-label="Categorías"><header><h2>Categorías</h2>'+(editable && editCategories?'<button type="button" class="wc-icon" data-wc-category-new aria-label="Agregar categoría" title="Agregar categoría">'+icon('plus',17)+'</button>':'')+'</header><div role="radiogroup" aria-label="Filtrar por categoría"><ul>'+categoriesList+'</ul>'+
      (objectiveList?'<h3 class="wc-objective-heading">Objetivos de Actividades</h3><ul>'+objectiveList+'</ul>':'')+teamCategories+'</div></section></aside></div></section>';
    const view=stage.querySelector('.wc-view');
    window.JCalendarLayout?.bind(view,ctx.user?.id);
    if(dayMode || weekMode) {
      const timeline=dayMode?window.JCalendarDay:window.JCalendarWeek;
      timeline.render(view.querySelector(dayMode?'[data-wc-day-body]':'[data-wc-week-body]'),{
        date:ctx.date,state:ctx.state,events:items,restoreKey:ctx.user?.id,
        onCreate:editable?(defaults,origin)=>eventEditor(ctx,null,origin,defaults):null,
        onEdit:(item,origin)=>eventEditor(ctx,item,origin),
        onDay:day=>{activeView='day';ctx.setDate(day);focusControl(stage,'[data-wc-date]');}
      });
    }
    function goTo(date,refocus=false) {
      if(!date) return;
      ctx.setDate(date);
      if(refocus) {
        if(dayMode || weekMode) focusControl(stage,'[data-wc-date]');
        else focusControl(stage,'[data-wc-number]','wcNumber',date);
      }
    }
    view.onchange=event=>{
      if(event.target.hasAttribute('data-wc-team')) {
        const id=event.target.dataset.wcTeam;
        ctx.togglePersonalTeam(id,event.target.checked);
        focusControl(stage,'[data-wc-team]','wcTeam',id);
        return;
      }
      if(event.target.hasAttribute('data-wc-category-filter')) {
        categoryFilter=event.target.dataset.wcCategoryFilter;
        ctx.render();
        focusControl(stage,'[data-wc-category-filter]','wcCategoryFilter',categoryFilter);
        return;
      }
      if(event.target.hasAttribute('data-wc-date')) {
        const chosen=event.target.value;
        if(chosen && chosen>='0001-01-01' && chosen<='9999-12-31') goTo(chosen,true);
        return;
      }
      if(event.target.hasAttribute('data-wc-month')) {
        const next=event.target.value;
        if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(next) || next.startsWith('0000')) return;
        const dest=civilDate(next+'-01'), from=civilDate(ctx.date);
        const difference=12*(dest.getUTCFullYear()-from.getUTCFullYear())+dest.getUTCMonth()-from.getUTCMonth();
        goTo(changeMonth(ctx.date,difference));focusControl(stage,'[data-wc-month]');
        return;
      }
      const visible=event.target.closest('[data-wc-visible]');
      if(!visible) return;
      const id=visible.dataset.wcVisible;
      if(visible.checked) hidden.delete(id); else hidden.add(id);
      ctx.render(); focusControl(stage,'[data-wc-visible]','wcVisible',id);
    };
    view.onkeydown=event=>{
      const day=event.target.closest('[data-wc-number]');
      const steps={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
      if(!day || !Object.hasOwn(steps,event.key)) return;
      event.preventDefault();goTo(shiftDay(day.dataset.wcNumber,steps[event.key]),true);
    };
    view.onclick=event=>{
      const button=event.target.closest('button');
      const day=event.target.closest('[data-wc-day]')?.dataset.wcDay;
      if(button?.hasAttribute('data-wc-team-week')) {
        activeView='week';
        ctx.togglePersonalTeam(button.dataset.wcTeamWeek,true);
        focusControl(stage,'[data-wc-team]','wcTeam',button.dataset.wcTeamWeek);
      } else if(button?.hasAttribute('data-wc-team-retry')) {
        ctx.retryTeamCalendars();
      } else if(button?.hasAttribute('data-wc-month-expand')){
        monthExpanded=!monthExpanded;
        ctx.render();
        focusControl(stage,'[data-wc-month-expand]');
      } else if(button?.hasAttribute('data-wc-more')){
        goTo(button.dataset.wcMore);
        const heading=stage.querySelector('.wc-month-agenda h2');
        heading?.focus({preventScroll:true});
        heading?.scrollIntoView({block:'center',inline:'nearest'});
      } else if(button?.hasAttribute('data-wc-event')){
        const item=items.find(e=>e.id===button.dataset.wcEvent);
        if(item) {
          if(day && day!==ctx.date){ctx.setDate(day);eventEditor({...ctx,date:day},item,button);}
          else eventEditor(ctx,item,button);
        }
      } else if(day) goTo(day,true);
      else if(button?.hasAttribute('data-wc-today')) goTo(today,true);
      else if(button?.hasAttribute('data-wc-step')){
        const step=button.dataset.wcStep;
        goTo(movePage(ctx.date,Number(step)));focusControl(stage,'[data-wc-step]','wcStep',step);
      } else if(button?.hasAttribute('data-wc-mode')){
        activeView=button.dataset.wcMode;ctx.render();focusControl(stage,'[data-wc-mode]','wcMode',activeView);
      } else if(button?.hasAttribute('data-wc-new')) eventEditor(ctx,null,button);
      else if(button?.hasAttribute('data-wc-cal-new')) collectionEditor(editCtx,null,button);
      else if(button?.hasAttribute('data-wc-cal-edit')) collectionEditor(editCtx,byId.get(button.dataset.wcCalEdit),button);
      else if(button?.hasAttribute('data-wc-category-new')) collectionEditor(editCtx,null,button,true);
      else if(button?.hasAttribute('data-wc-category-edit')) collectionEditor(editCtx,categories.find(c=>!c.sourceTeam && c.id===button.dataset.wcCategoryEdit),button,true);
      else if(button?.hasAttribute('data-wc-apple')) appleChooser(editCtx,button);
    };
  }
  function openEvent(id,ctx) {
    const item=C.events(ctx.state).find(event=>event.id===id) || C.activityItems(ctx.state).find(event=>event.id===id);
    if(item)eventEditor(ctx,item,document.activeElement);
  }

  window.JWorkCalendar={render,period,mode:()=>activeView,visibleEvents,visibleCalendarIds,selectedCategory,openEvent};
})();
