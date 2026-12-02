/* Directorio de áreas y personas. Las menciones enlazan a estos IDs, incluso después de archivar. */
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
  function validate(state) {
    const team = directory(state);
    if (!team || !Array.isArray(team.areas) || !Array.isArray(team.people)) fail('El directorio de Equipo no es válido.');
    const ids = new Set();
    for (const entry of [...team.areas,...team.people]) {
      if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) fail('Hay una referencia de Equipo inválida o repetida.');
      if (typeof entry.archived !== 'boolean' || cleanName(entry.name) !== entry.name) fail('Revisa el nombre y el estado de la entrada del directorio.');
      ids.add(entry.id);
    }
    if (team.areas.some(area => !scopes.includes(scopeOf(area)))) fail('Elige un área interna o externa.');
    for (const scope of scopes) {
      assertUnique(team.areas.filter(area => scopeOf(area) === scope),'Ya existe un área con ese nombre en este grupo. Revisa también las áreas archivadas.');
    }
    const byArea = new Map(team.areas.map(area => [area.id,[]]));
    for (const person of team.people) {
      if (!byArea.has(person.areaId)) fail('Selecciona un área del directorio para esta persona.');
      if (person.role !== undefined && cleanRole(person.role) !== person.role) fail('Revisa el cargo de esta persona.');
      byArea.get(person.areaId).push(person);
    }
    for (const people of byArea.values()) {
      assertUnique(people,'Ya existe una persona con ese nombre en esta área. Revisa también las entradas archivadas.');
    }
  }
  function entries(state, {includeArchived=false}={}) {
    const {areas, people} = directory(state);
    const byArea = new Map(areas.map(area => [area.id,area]));
    const result = areas.map(area => ({...area,scope:scopeOf(area),kind:'area',areaId:area.id,areaName:area.name}));
    for (const person of people) {
      const area = byArea.get(person.areaId);
      if (area) result.push({...person,kind:'person',scope:scopeOf(area),areaName:area.name,archived:person.archived || area.archived});
    }
    return includeArchived ? result : result.filter(entry => !entry.archived);
  }
  function resolve(state,kind,id) {
    return entries(state,{includeArchived:true}).find(entry => entry.kind === kind && entry.id === id);
  }
  function listKey(kind) {
    if (kind === 'area') return 'areas';
    if (kind === 'person') return 'people';
    fail('Elige un área o una persona.');
  }
  function save(state,kind,id,values) {
    const team = directory(state), key = listKey(kind);
    const existing = id ? team[key].find(item => item.id === id) : null;
    if (id && !existing) fail('Esta entrada ya no está en el directorio.');
    const entry = {...(existing || {id:globalThis.JModel.id(),archived:false}),name:cleanName(values.name)};
    if (kind === 'person') {
      const area = team.areas.find(item => item.id === values.areaId);
      if (!area || (area.archived && area.id !== existing?.areaId)) fail('Selecciona un área activa para esta persona.');
      entry.areaId = area.id;
      if (values.role !== undefined) {
        const role = cleanRole(values.role);
        if (role) entry.role = role;
        else delete entry.role;
      }
    } else {
      entry.scope = values.scope === undefined ? scopeOf(entry) : values.scope;
    }
    const rows = existing ? team[key].map(item => item.id === id ? entry : item) : [...team[key],entry];
    const updated = {...team,[key]:rows};
    validate({team:updated});
    state.team = updated;
    return entry.id;
  }
  function setArchived(state,kind,id,archived) {
    const team = directory(state), key = listKey(kind);
    const current = team[key].find(item => item.id === id);
    if (!current || typeof archived !== 'boolean') fail('Esta entrada ya no está disponible.');
    if (current.archived === archived) fail('El estado cambió. Vuelve a abrir la entrada.');
    if (kind === 'person' && !archived && team.areas.find(item => item.id === current.areaId)?.archived) {
      fail('Reactiva el área antes de reactivar a esta persona.');
    }
    const updated = {...team,[key]:team[key].map(item => item.id === id ? {...item,archived} : item)};
    validate({team:updated});
    state.team = updated;
  }
  function areaMemberIds(state,id) {
    return directory(state).people.filter(person => person.areaId === id).map(person => person.id).sort();
  }
  function remove(state,kind,id,expectedMembers) {
    const team = directory(state), list = team[listKey(kind)];
    if (!list.some(entry => entry.id === id)) fail('Esta entrada ya no está en el directorio.');
    const deletingArea = kind === 'area';
    const members = deletingArea ? areaMemberIds(state,id) : [id];
    if (deletingArea && (!Array.isArray(expectedMembers) || members.length !== expectedMembers.length ||
        members.some((member,index) => member !== expectedMembers[index]))) {
      fail('Las personas del área cambiaron. Vuelve a abrirla para revisar a quiénes se eliminará.');
    }
    const deletedPeople = new Set(members);
    const updated = {...team,areas:deletingArea ? team.areas.filter(area => area.id !== id) : team.areas,
      people:team.people.filter(person => !deletedPeople.has(person.id))};
    validate({team:updated});
    // Los textos pertenecen a la actividad. Se eliminan los enlaces a las identidades retiradas.
    const tasks = state.tasks.map(task => {
      if (!task.mentions?.length) return task;
      let changed = false;
      const mentions = [];
      for (const ref of task.mentions) {
        if ((ref?.kind === 'person' && deletedPeople.has(ref.id)) ||
            (deletingArea && ref?.kind === 'area' && ref.id === id)) {
          changed = true;
        } else if (deletingArea && ref?.kind === 'person' && ref.areaId === id) {
          // Una persona trasladada conserva su enlace aunque ya no exista su área anterior.
          const retained = {...ref};
          delete retained.areaId;
          delete retained.areaName;
          mentions.push(retained);
          changed = true;
        } else mentions.push(ref);
      }
      if (!changed) return task;
      const retained = {...task};
      if (mentions.length) retained.mentions = mentions;
      else delete retained.mentions;
      return retained;
    });
    Object.assign(state,{team:updated,tasks});
  }
  globalThis.JTeamModel = Object.freeze({MAX_NAME,directory,scopeOf,validate,entries,resolve,save,setArchived,areaMemberIds,remove});
})();
