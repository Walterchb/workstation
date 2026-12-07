/* Directorio de áreas, subáreas y personas. Las menciones enlazan a estos IDs, incluso después de archivar. */
(() => {
  'use strict';
  const MAX_NAME = 100;
  const scopes = ['internal','external'];
  const names = new Intl.Collator('es-PE', {sensitivity:'base'});
  const fail = message => { throw new Error(message); };

  function directory(state) {
    return state.team === undefined ? {areas:[], people:[]} : state.team;
  }
  function scopeOf(area) {
    return area.scope === undefined ? 'internal' : area.scope;
  }
  function areaNameKey(name) {
    return name.normalize('NFD').replace(/[nN]\u0303/g,'ñ').replace(/[\u0300-\u036f]/g,'')
      .toLocaleLowerCase('es-PE').trim().replace(/\s+/gu,' ');
  }
  function cleanName(value) {
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) fail('Escribe un nombre válido.');
    const name = value.normalize('NFC').trim().replace(/\s+/gu,' ');
    if (!name || name.length > MAX_NAME) fail('Escribe un nombre de hasta ' + MAX_NAME + ' caracteres.');
    return name;
  }
  function assertUnique(records, message) {
    const sorted = records.map(record => record.name).sort(names.compare);
    for (let i = 1; i < sorted.length; i++) {
      if (!names.compare(sorted[i-1],sorted[i])) fail(message);
    }
  }
  function cleanRole(value) {
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) fail('Escribe un cargo válido.');
    const role = value.normalize('NFC').trim().replace(/\s+/gu,' ');
    if (role.length > MAX_NAME) fail('Escribe un cargo de hasta ' + MAX_NAME + ' caracteres.');
    return role;
  }
  function cleanEmail(value) {
    if (typeof value !== 'string') fail('Revisa el correo de la persona.');
    const email = value.trim().toLowerCase();
    if (email && (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))) {
      fail('Escribe un correo válido para esta persona.');
    }
    return email;
  }
  function cleanDetail(value) {
    if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail('Revisa el detalle de esta persona.');
    return value.replace(/\r\n?/g,'\n').trim();
  }
  function validate(state) {
    const team = directory(state);
    if (!team || !Array.isArray(team.areas) || !Array.isArray(team.people)) fail('El directorio de Equipo no es válido.');
    const {subareas = []} = team;
    if (!Array.isArray(subareas)) fail('El directorio de subáreas no es válido.');
    const ids = new Set();
    for (const entry of [...team.areas,...subareas,...team.people]) {
      if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) fail('Hay una referencia de Equipo inválida o repetida.');
      if (typeof entry.archived !== 'boolean' || cleanName(entry.name) !== entry.name) fail('Revisa el nombre y el estado de la entrada del directorio.');
      ids.add(entry.id);
    }
    if (team.areas.some(area => !scopes.includes(scopeOf(area)))) fail('Elige un área interna o externa.');
    for (const scope of scopes) {
      assertUnique(team.areas.filter(area => scopeOf(area) === scope),'Ya existe un área con ese nombre en este grupo. Revisa también las áreas archivadas.');
    }
    const byArea = new Map(team.areas.map(area => [area.id,[]]));
    const subareasByArea = new Map(team.areas.map(area => [area.id,[]]));
    const bySubarea = new Map(subareas.map(subarea => [subarea.id,subarea]));
    for (const subarea of subareas) {
      if (!subareasByArea.has(subarea.areaId)) fail('Selecciona un área para esta subárea.');
      subareasByArea.get(subarea.areaId).push(subarea);
    }
    for (const list of subareasByArea.values()) assertUnique(list,'Ya existe una subárea con ese nombre en esta área.');
    for (const person of team.people) {
      if (person.subareaId !== undefined && bySubarea.get(person.subareaId)?.areaId !== person.areaId) fail('La subárea debe pertenecer al área de esta persona.');
      if (person.email !== undefined && cleanEmail(person.email) !== person.email) fail('Revisa el correo de la persona.');
      if (person.detail !== undefined && cleanDetail(person.detail) !== person.detail) fail('Revisa el detalle de esta persona.');
      if (!byArea.has(person.areaId)) fail('Selecciona un área del directorio para esta persona.');
      if (person.role !== undefined && cleanRole(person.role) !== person.role) fail('Revisa el cargo de esta persona.');
      byArea.get(person.areaId).push(person);
    }
    for (const people of byArea.values()) {
      assertUnique(people,'Ya existe una persona con ese nombre en esta área. Revisa también las entradas archivadas.');
    }
  }
  function entries(state, {includeArchived=false}={}) {
    const {areas, people, subareas = []} = directory(state);
    const byArea = new Map(areas.map(area => [area.id,area]));
    const result = areas.map(area => ({...area,scope:scopeOf(area),kind:'area',areaId:area.id,areaName:area.name}));
    const bySubarea = new Map(subareas.map(subarea => [subarea.id,subarea]));
    for (const subarea of subareas) {
      const area = byArea.get(subarea.areaId);
      if (area) result.push({...subarea,kind:'subarea',scope:scopeOf(area),areaName:area.name,archived:subarea.archived || area.archived});
    }
    for (const person of people) {
      const area = byArea.get(person.areaId), subarea = bySubarea.get(person.subareaId);
      if (area) result.push({...person,kind:'person',scope:scopeOf(area),areaName:area.name,
        ...(subarea ? {subareaName:subarea.name} : {}),archived:person.archived || area.archived || !!subarea?.archived});
    }
    return includeArchived ? result : result.filter(entry => !entry.archived);
  }
  function resolve(state,kind,id) {
    return entries(state,{includeArchived:true}).find(entry => entry.kind === kind && entry.id === id);
  }
  function listKey(kind) {
    if (kind === 'area') return 'areas';
    if (kind === 'subarea') return 'subareas';
    if (kind === 'person') return 'people';
    fail('Selecciona una entrada del directorio.');
  }
  function save(state,kind,id,values) {
    const team = directory(state), key = listKey(kind);
    const list = team[key] || [];
    const existing = id ? list.find(item => item.id === id) : null;
    if (id && !existing) fail('Esta entrada ya no está en el directorio.');
    const entry = {...(existing || {id:globalThis.JModel.id(),archived:false}),name:cleanName(values.name)};
    if (kind !== 'area') {
      const area = team.areas.find(item => item.id === values.areaId);
      if (!area || (area.archived && area.id !== existing?.areaId)) fail(kind === 'person' ? 'Selecciona un área activa para esta persona.' : 'Selecciona un área activa para esta subárea.');
      if (kind === 'subarea' && existing && area.id !== existing.areaId) fail('Esta subárea pertenece a otra área.');
      entry.areaId = area.id;
    } else {
      entry.scope = values.scope === undefined ? scopeOf(entry) : values.scope;
    }
    if (kind === 'person') {
      const subareaId = values.subareaId === undefined && existing?.areaId === entry.areaId ? existing.subareaId : values.subareaId;
      if (subareaId) {
        const subarea = team.subareas?.find(row=>row.id===subareaId);
        if (!subarea || subarea.areaId !== entry.areaId || (subarea.archived && subarea.id !== existing?.subareaId)) fail('Elige una subárea activa de esta área.');
        entry.subareaId = subarea.id;
      } else delete entry.subareaId;
      if (values.email !== undefined) {
        const email = cleanEmail(values.email);
        if (email) entry.email = email;
        else delete entry.email;
      }
      if (values.detail !== undefined) {
        const detail = cleanDetail(values.detail);
        if (detail) entry.detail = detail;
        else delete entry.detail;
      }
      if (values.role !== undefined) {
        const role = cleanRole(values.role);
        if (role) entry.role = role;
        else delete entry.role;
      }
    }
    const rows = existing ? list.map(item => item.id === id ? entry : item) : [...list,entry];
    const updated = {...team,[key]:rows};
    validate({team:updated});
    state.team = updated;
    return entry.id;
  }
  function setArchived(state,kind,id,archived) {
    const team = directory(state), key = listKey(kind);
    const current = team[key]?.find(item => item.id === id);
    if (!current || typeof archived !== 'boolean') fail('Esta entrada ya no está disponible.');
    if (current.archived === archived) fail('El estado cambió. Vuelve a abrir la entrada.');
    if (kind !== 'area' && !archived && team.areas.find(item => item.id === current.areaId)?.archived) {
      fail('Reactiva el área antes de reactivar esta entrada.');
    }
    if (kind === 'person' && !archived && team.subareas?.find(item => item.id === current.subareaId)?.archived) {
      fail('Reactiva la subárea antes de reactivar a esta persona.');
    }
    const updated = {...team,[key]:team[key].map(item => item.id === id ? {...item,archived} : item)};
    validate({team:updated});
    state.team = updated;
  }
  function areaMemberIds(state,id) {
    return directory(state).people.filter(person => person.areaId === id).map(person => person.id).sort();
  }
  function subareaMemberIds(state,id) {
    return directory(state).people.filter(person => person.subareaId === id).map(person => person.id).sort();
  }
  function areaSubareaIds(state,id) {
    return (directory(state).subareas || []).filter(row => row.areaId === id).map(row => row.id).sort();
  }
  function sameIds(snapshot,actual) {
    return Array.isArray(snapshot) && snapshot.length === actual.length && actual.every((id,i)=>id===snapshot[i]);
  }
  function remove(state,kind,id,expectedMembers,expectedSubareas = []) {
    const team = directory(state), list = team[listKey(kind)] || [];
    if (!list.some(entry => entry.id === id)) fail('Esta entrada ya no está en el directorio.');
    const deletingArea = kind === 'area', deletingSubarea = kind === 'subarea';
    const members = deletingArea ? areaMemberIds(state,id) : subareaMemberIds(state,id);
    if ((deletingArea || deletingSubarea) && !sameIds(expectedMembers,members)) {
      fail('Las personas del área cambiaron. Vuelve a abrir la ficha y revisa sus integrantes.');
    }
    const children = deletingArea ? areaSubareaIds(state,id) : [];
    if (deletingArea && !sameIds(expectedSubareas,children)) fail('Las subáreas cambiaron. Vuelve a abrir el área antes de eliminarla.');
    const deletedSubs = new Set(deletingSubarea ? [id] : children);
    const deleted = new Set([id,...children,...(deletingArea ? members : [])]);
    const people = team.people.filter(person => !deleted.has(person.id)).map(person => {
      if (!deletedSubs.has(person.subareaId)) return person;
      const retained = {...person};
      delete retained.subareaId;
      return retained;
    });
    const updated = {...team,areas:deletingArea ? team.areas.filter(area => area.id !== id) : team.areas,people};
    if (team.subareas) updated.subareas = team.subareas.filter(subarea => !deletedSubs.has(subarea.id));
    validate({team:updated});
    const tasks = state.tasks.map(task => {
      if (!task.mentions?.length) return task;
      let changed = false;
      const mentions = [];
      for (const ref of task.mentions) {
        if (deleted.has(ref?.id)) {
          changed = true;
          continue;
        }
        const lostArea = deletingArea && ref?.areaId === id;
        if (!lostArea && !deletedSubs.has(ref?.subareaId)) {
          mentions.push(ref);
          continue;
        }
        const retained = {...ref};
        if (lostArea) {
          delete retained.areaId;
          delete retained.areaName;
        }
        delete retained.subareaId;
        delete retained.subareaName;
        mentions.push(retained);
        changed = true;
      }
      if (!changed) return task;
      const retained = {...task};
      if (mentions.length) retained.mentions = mentions;
      else delete retained.mentions;
      return retained;
    });
    Object.assign(state,{team:updated,tasks});
  }
  globalThis.JTeamModel = Object.freeze({MAX_NAME,directory,scopeOf,areaNameKey,validate,entries,resolve,save,setArchived,areaMemberIds,areaSubareaIds,subareaMemberIds,remove});
})();
