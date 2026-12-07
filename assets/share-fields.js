/* Selectores de colaboración en los editores personales. La autorización se comprueba al guardar. */
(() => {
  'use strict';

  function createSession() {
    let index;
    const teams = new Map(), goals = new Map();
    return {
      index() {
        if (!index) index = window.JCollab.loadIndex().catch(error => { index = null; throw error; });
        return index;
      },
      team(id,sourceId='',kind='activity') {
        const key=JSON.stringify([id,sourceId,kind]);
        if (!teams.has(key)) {
          teams.set(key,window.JCollab.readView(id,'meta',{sourceId,kind}).catch(error => { teams.delete(key); throw error; }));
        }
        return teams.get(key);
      },
      goal(teamId,goalId) {
        const key=JSON.stringify([teamId,goalId]);
        if (!goals.has(key)) {
          const load=window.JCollab.readView(teamId,'goals',{goalId}).catch(error=>{ goals.delete(key); throw error; });
          goals.set(key,load);
        }
        return goals.get(key);
      },
      record(id,sourceId,kind) {
        return window.JCollab.readView(id,'record',{sourceId,kind});
      }
    };
  }

  function threads(team, sourceId, userId, goalId, selectedId) {
    if (!goalId) return [];
    const byThread = new Map();
    const titleOf=record=>(record.data.title || '').trim().replace(/\s+/g,' ');
    let currentRecord;
    for (const record of team.records) {
      if (record.goalId!==goalId || record.kind!=='activity' || record.data.kind==='space') continue;
      const id=record.threadId || record.id;
      if (record.sourceId===sourceId && record.authorId===userId) {
        if (id===selectedId) currentRecord=record;
        continue;
      }
      const lastStart=(record.data.segments || []).reduce((last,s)=>s.start>last?s.start:last,'');
      const stamp=[record.data.date,lastStart,record.id].join('|');
      let thread=byThread.get(id);
      if (!thread) {
        thread={id,stamp:'',title:'',eligible:false};
        byThread.set(id,thread);
      }
      if (stamp>thread.stamp) {
        thread.stamp=stamp;
        thread.title=titleOf(record);
      }
      if (record.linked!==false) thread.eligible=true;
    }
    if (currentRecord && currentRecord.linked!==false) {
      const thread=byThread.get(selectedId);
      if (thread) thread.eligible=true;
      else byThread.set(selectedId,{id:selectedId,title:titleOf(currentRecord),stamp:'',eligible:true});
    }

    const activities=new Map();
    for (const thread of byThread.values()) {
      if (!thread.eligible || !thread.title) continue;
      const key=window.JModel.activityTitleKey(thread.title), previous=activities.get(key);
      // Conservar una continuidad explícita. Para una selección nueva, usar el avance más reciente.
      if (!previous || thread.id===selectedId || (previous.id!==selectedId && thread.stamp>previous.stamp)) activities.set(key,thread);
    }
    return [...activities.values()].sort((a,b)=>a.title.localeCompare(b.title,'es-PE'))
      .map(({id,title})=>({id,title}));
  }

  function changeGoal(share,goalId) {
    const next={...share};
    if ((share.goalId || '')!==(goalId || '')) {
      delete next.threadId;
      if (goalId) next.goalId=goalId;
      else delete next.goalId;
    }
    return next;
  }

  function applyShare(record, share) {
    if (share && record.kind !== 'space') record.share = {...share};
    else delete record.share;
  }

  function ownRecord(team, userId, kind, sourceId) {
    return (team.self ? [team.self] : team.records).find(record => record.sourceId === sourceId && record.kind === kind && record.authorId === userId);
  }

  function foreignUpdates(row, userId) {
    return row?.linked !== false && (row?.foreignUpdates || row?.updates?.some(update => update.authorId !== userId));
  }

  const protectedText = 'El registro tiene actualizaciones firmadas por otros integrantes. Puedes corregir su contenido y conservar el historial en ese equipo.';

  async function verifyRelease(before, after, kind, session) {
    const next = new Map(after.map(row => [row.id,row.share?.teamId]));
    const removed = before.filter(row => row.share && row.share.teamId !== next.get(row.id));
    if (!removed.length) return;
    const index = await session.index();
    for (const row of removed) {
      if (!index.teams.some(team => team.id === row.share.teamId)) continue;
      const team = await session.record(row.share.teamId,row.id,kind);
      if (foreignUpdates(ownRecord(team,index.userId,kind,row.id),index.userId)) throw new Error('«'+row.title+'». '+protectedText);
    }
  }

  function bind(host, {kind, sourceId, share, originalTeamId, onChange, suggestions, session = createSession()}) {
    if (!host) return;
    let value = share && {...share}, index, generation = 0, frozen = false;
    const activity = kind === 'activity';
    host.classList.add('wshare');
    host.innerHTML = '<div class="wshare-fields"><label>Compartir con<select data-wshare-team disabled></select></label>' +
      '<div class="wshare-more"></div></div><div class="wshare-help" aria-live="polite"></div>';
    const picker = host.querySelector('[data-wshare-team]');
    const more = host.querySelector('.wshare-more');
    const help = host.querySelector('.wshare-help');

    function fill(select, items, id, empty, unknown) {
      select.replaceChildren(new Option(empty,''));
      for (const item of items) select.add(new Option(item.title || item.name,item.id));
      if (id && !items.some(item => item.id === id)) {
        const missing = new Option(unknown,id);
        missing.disabled = true;
        select.add(missing);
      }
      select.value = id || '';
    }

    function explain(text, retry) {
      help.textContent = text;
      if (!retry) return;
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = 'Reintentar';
      button.onclick = retry;
      help.append(' ',button);
    }

    function update(key, id) {
      if (id) value[key] = id;
      else delete value[key];
      onChange({...value});
    }

    function field(title, key, items, empty, unknown) {
      const label = document.createElement('label'), select = document.createElement('select');
      label.textContent = title;
      select.dataset.wshareField = key;
      fill(select,items,value[key],empty,unknown);
      select.onchange = () => update(key,select.value);
      label.append(select); more.append(label);
      return select;
    }

    async function choose() {
      const token = ++generation, id = value?.teamId;
      frozen = false;
      more.replaceChildren();
      if (!id) {
        explain(index.teams.length ? '' : 'Puedes crear o aceptar un equipo en Equipo → Mis equipos.');
        const links=suggestions?.();
        for (const team of index.teams.filter(team=>links?.[team.id])) {
          const suggest=document.createElement('button');
          suggest.type='button'; suggest.textContent='Compartir con '+team.name;
          suggest.title='Tu objetivo está vinculado con este equipo';
          suggest.onclick=()=>switchTeam(team.id);
          help.append(suggest);
        }
        return;
      }
      if (!index.teams.some(team => team.id === id)) {
        explain('Ya no perteneces a este equipo. Puedes volver a guardar el registro como personal.');
        return;
      }
      const message = activity ? 'El equipo verá esta actividad, sus horarios, contexto, comentarios y menciones.' :
        'El equipo verá el título, el detalle, el tema, la fecha de revisión y la columna de esta tarjeta.';
      explain(message);
      try {
        const team = await session.team(id,id===originalTeamId?sourceId:'',kind);
        if (token !== generation || !host.isConnected) return;
        if (id === originalTeamId && ownRecord(team,index.userId,kind,sourceId)?.linked === false) {
          frozen = true;
          explain('Tu equipo conserva la versión anterior a tu salida. Tus cambios actuales son personales. Para compartirlos, guarda primero «Solo yo», vuelve a abrir el registro y elige este equipo.');
          return;
        }
        const goalPicker=field('Objetivo del equipo','goalId',team.goals,'Sin objetivo de equipo','Objetivo anterior');
        if (activity) {
          const select=field('Continuar actividad del equipo','threadId',[],'Actividad independiente','Continuidad actual');
          async function showActivities() {
            const goalId=value.goalId, current=++generation;
            const live=()=>current===generation && host.isConnected && value?.teamId===id && value.goalId===goalId;
            explain(message);
            select.disabled=true;
            if (!goalId) {
              fill(select,[],value.threadId,'Selecciona un objetivo del equipo','Continuidad actual');
              // Un enlace previo sin objetivo se puede conservar o retirar explícitamente.
              if (value.threadId) {
                fill(select,[],value.threadId,'Actividad independiente','Continuidad actual');
                select.disabled=false;
              }
              return;
            }
            fill(select,[],value.threadId,'Cargando actividades…','Continuidad actual');
            try {
              const scoped=await session.goal(id,goalId);
              if (!live()) return;
              const choices=threads(scoped,sourceId,index.userId,goalId,value.threadId);
              fill(select,choices,value.threadId,choices.length || value.threadId ? 'Actividad independiente' : 'Sin actividades para continuar','Continuidad actual');
              select.disabled=!choices.length && !value.threadId;
            } catch {
              if (live()) {
                fill(select,[],value.threadId,'Actividades no disponibles','Continuidad actual');
                explain('No se pudieron cargar las actividades de este objetivo.',showActivities);
              }
            }
          }
          goalPicker.onchange=()=>{
            value=changeGoal(value,goalPicker.value);
            onChange({...value});
            void showActivities();
          };
          await showActivities();
        } else {
          field('Responsable','assigneeId',team.members,'Sin asignar','Integrante anterior');
        }
      } catch {
        if (token === generation && host.isConnected) explain(message+' No se pudieron cargar sus opciones.',choose);
      }
    }

    async function load() {
      fill(picker,[],value?.teamId,'Solo yo','Equipo asociado');
      picker.disabled = true;
      try {
        index = await session.index();
        if (!host.isConnected) return;
        fill(picker,index.teams,value?.teamId,'Solo yo','Equipo anterior');
        picker.disabled = !index.teams.length && !value;
        await choose();
      } catch {
        if (host.isConnected) explain('No se pudieron consultar tus equipos.',load);
      }
    }

    function switchTeam(id) {
      picker.value = id;
      value = id ? {teamId:id} : undefined;
      const target=suggestions?.()?.[id];
      if (value && target) value.goalId=target;
      onChange(value && {...value}); choose();
    }

    picker.onchange = async () => {
      const id = picker.value, old = value?.teamId;
      if (!old || old !== originalTeamId) { switchTeam(id); return; }
      picker.value = old;
      const token = ++generation;
      const previous = index.teams.find(team => team.id === old);
      if (previous) {
        try {
          const team = await session.record(old,sourceId,kind);
          if (!host.isConnected || token !== generation) return;
          if (foreignUpdates(ownRecord(team,index.userId,kind,sourceId),index.userId)) { explain(protectedText); return; }
        } catch {
          if (token === generation) explain('No se pudo verificar el historial del equipo. Vuelve a intentarlo.');
          return;
        }
      }
      const target = index.teams.find(team => team.id === id);
      const action = target ? 'Cambiar a '+target.name : 'Guardar como personal';
      explain(previous && !frozen ? 'Al guardar se retirará este registro de '+previous.name+'.' :
        'Al guardar se retirará el vínculo de tu registro personal. El equipo conserva su versión histórica.');
      for (const [caption,handle] of [[action,() => switchTeam(id)],['Cancelar',choose]]) {
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = caption;
        button.dataset.wshareAction = caption === 'Cancelar' ? 'cancel' : 'confirm';
        button.onclick = () => { handle(); picker.focus(); };
        help.append(' ',button);
      }
    };
    load();
  }

  window.JShareFields = Object.freeze({createSession,bind,applyShare,changeGoal,threads,verifyRelease});
})();
