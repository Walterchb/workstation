/* Directorio de áreas y personas. Las menciones enlazan a estos IDs, incluso después de archivar. */
(() => {
  'use strict';
  const MAX_NAME = 100;
  const names = new Intl.Collator('es-PE', {sensitivity:'base'});
  const fail = message => { throw new Error(message); };

  function directory(state) {
    return state.team === undefined ? {areas:[], people:[]} : state.team;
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
  function validate(state) {
    const team = directory(state);
    if (!team || !Array.isArray(team.areas) || !Array.isArray(team.people)) fail('El directorio de Equipo no es válido.');
    const ids = new Set();
    for (const entry of [...team.areas,...team.people]) {
      if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) fail('Hay una referencia de Equipo inválida o repetida.');
      if (typeof entry.archived !== 'boolean' || cleanName(entry.name) !== entry.name) fail('Revisa el nombre y el estado de la entrada del directorio.');
      ids.add(entry.id);
    }
    assertUnique(team.areas,'Ya existe un área con ese nombre. Si está archivada, puedes reactivarla.');
    const byArea = new Map(team.areas.map(area => [area.id,[]]));
    for (const person of team.people) {
      if (!byArea.has(person.areaId)) fail('Selecciona un área del directorio para esta persona.');
      byArea.get(person.areaId).push(person);
    }
    for (const people of byArea.values()) {
      assertUnique(people,'Ya existe una persona con ese nombre en esta área. Revisa también las entradas archivadas.');
    }
  }
  function entries(state, {includeArchived=false}={}) {
    const {areas, people} = directory(state);
    const byArea = new Map(areas.map(area => [area.id,area]));
    const result = areas.map(area => ({...area,kind:'area',areaId:area.id,areaName:area.name}));
    for (const person of people) {
      const area = byArea.get(person.areaId);
      if (area) result.push({...person,kind:'person',areaName:area.name,archived:person.archived || area.archived});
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
  globalThis.JTeamModel = Object.freeze({MAX_NAME,directory,validate,entries,resolve,save,setArchived});
})();
