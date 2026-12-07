/* Calendario y registro de trabajo. Las horas de la agenda son horas civiles de Lima. */
(() => {
  'use strict';

  const timeZone = 'America/Lima';
  const calendar = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const clock = new Intl.DateTimeFormat('es-PE', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const dateFormats = new Map();
  const categories = ['Control de gestión', 'Mercado de capitales', 'Coordinación', 'Otros'];
  const categoryColors = ['#087F79', '#3067B6', '#8759A4', '#B16B32'];
  const categoryIds = ['gestion', 'mercados', 'coordinacion', 'otros'];
  const profileLimits = Object.freeze({name:80, side:256, bytes:65536});
  const noteLanes = Object.freeze({inbox:'Entrada', followup:'Por revisar', waiting:'En espera', resolved:'Resueltas'});
  const noteLimits = Object.freeze({title:160, body:5000, topic:80});
  const priorities = ['Alta', 'Media', 'Baja'];
  const origins = ['Planificada', 'Imprevista'];
  const statuses = ['Pendiente', 'En proceso', 'Culminado'];
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

  function id() {
    if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function today(moment = new Date()) {
    const parts = Object.fromEntries(calendar.formatToParts(moment).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function timeNow(moment = new Date()) {
    return clock.format(moment);
  }

  function isDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T12:00:00Z`);
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  }

  function shiftDate(value, days) {
    const date = new Date(`${value}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function formatDate(value, options = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) {
    const key = JSON.stringify(options);
    let formatter = dateFormats.get(key);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('es-PE', { ...options, timeZone: 'UTC' });
      if (dateFormats.size >= 32) dateFormats.delete(dateFormats.keys().next().value);
      dateFormats.set(key, formatter);
    }
    return formatter.format(new Date(`${value}T12:00:00Z`));
  }

  function minuteOfDay(value) {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  }

  function minutes(activity) {
    return activity.segments.reduce((total, { start, end }) => (
      end ? total + minuteOfDay(end) - minuteOfDay(start) : total
    ), 0);
  }

  function duration(value) {
    const total = Math.max(0, Math.floor(value));
    const hours = Math.floor(total / 60);
    const remainder = total % 60;
    if (!hours) return `${remainder} min`;
    return remainder ? `${hours} h ${remainder} min` : `${hours} h`;
  }

  function empty() {
    return { version: 1, goals: [], tasks: [] };
  }

  function absenceLabel(period) {
    if (period.kind === 'half') return 'Medio día libre · ' + (period.slot === 'pm' ? 'tarde' : 'mañana');
    return period.kind === 'leave' ? 'Licencia' : 'Vacaciones';
  }

  function validateVacations(periods) {
    requireValue(Array.isArray(periods), 'Revisa los períodos de ausencia.');
    const ids = new Set();
    for (const period of periods) {
      validateIdentity(period, ids, 'período de ausencia');
      requireValue(period.kind === undefined || ['vacation','leave','half'].includes(period.kind), 'Selecciona un tipo de ausencia válido.');
      requireValue(isDate(period.from) && isDate(period.to), 'Selecciona fechas válidas para el período.');
      requireValue(period.from <= period.to, 'El fin del período debe ser igual o posterior al inicio.');
      if (period.kind === 'half') {
        requireValue(period.from === period.to && ['am','pm'].includes(period.slot), 'Elige un solo día y su franja para el medio día libre.');
      } else {
        requireValue(period.slot === undefined, 'La franja de mañana o tarde corresponde a un medio día libre.');
      }
    }
    // Las franjas de dos medios días pueden ser contiguas en una misma fecha civil.
    const start = period => period.from + (period.kind === 'half' && period.slot === 'pm' ? '1' : '0');
    const end = period => period.to + (period.kind === 'half' && period.slot === 'am' ? '0' : '1');
    const sorted = periods.slice().sort((a,b) => start(a).localeCompare(start(b)));
    for (let i = 1; i < sorted.length; i++) {
      requireValue(end(sorted[i-1]) < start(sorted[i]), 'Otro período ya incluye esa fecha o franja.');
    }
    return sorted;
  }

  function absencesAt(state,date) {
    return (state.vacations || []).filter(period => period.from <= date && date <= period.to);
  }

  function vacationAt(state,date) {
    return state.vacations?.find(period => period.from <= date && date <= period.to) || null;
  }

  // Merge por ID para conservar períodos editados desde otro dispositivo.
  function applyVacationChanges(state, baseline, proposed) {
    const asMap = periods => new Map(periods.map(period => [period.id, period]));
    const original = asMap(baseline), draft = asMap(validateVacations(proposed)), current = asMap(state.vacations || []);
    const same = (a,b) => a?.from === b?.from && a?.to === b?.to && (a?.kind ?? 'vacation') === (b?.kind ?? 'vacation') && a?.slot === b?.slot;
    let changed = false;
    for (const key of new Set([...original.keys(), ...draft.keys()])) {
      const before = original.get(key), next = draft.get(key), live = current.get(key);
      if (same(before,next) || same(live,next)) continue;
      requireValue(same(live,before), 'El período cambió desde que abriste el perfil. Vuelve a abrirlo para revisar las fechas.');
      if (next) {
        const period = {...live,...next};
        if (period.kind !== 'half') delete period.slot;
        current.set(key,period);
      } else current.delete(key);
      changed = true;
    }
    if (changed) {
      const periods = validateVacations([...current.values()]);
      if (periods.length) state.vacations = periods;
      else delete state.vacations;
    }
    return changed;
  }

  function categoryList(state) {
    if (state?.categories !== undefined) {
      requireValue(Array.isArray(state.categories), 'El catálogo de categorías no es válido.');
      return state.categories.map(category => ({ ...category }));
    }
    // Las agendas anteriores a la gestión del catálogo guardan sólo el nombre en cada actividad.
    return categories.map((title, index) => ({
      id: categoryIds[index], title, color: categoryColors[index], archived: false, isDefault: index === 0
    }));
  }

  function categoryOptions(state, current = '') {
    return categoryList(state).filter(category => !category.archived || category.title === current);
  }

  function defaultCategory(state) {
    const category = categoryList(state).find(item => item.isDefault && !item.archived);
    requireValue(category, 'Selecciona una categoría activa como predeterminada.');
    return category.title;
  }

  function categoryForNewTask(state, requested) {
    return categoryOptions(state).some(category => category.title === requested) ? requested : defaultCategory(state);
  }

  function validateCategories(list) {
    const ids = new Set(), names = new Set();
    for (const category of list) {
      validateIdentity(category, ids, 'categoría');
      requireValue(hasText(category.title), 'Escribe un nombre para la categoría.');
      const key = category.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-PE');
      requireValue(!names.has(key), 'Ya existe una categoría con ese nombre. Elige otro nombre.');
      names.add(key);
      requireValue(typeof category.color === 'string' && /^#[a-fA-F\d]{6}$/.test(category.color), 'Selecciona un color válido para la categoría.');
      requireValue(typeof category.isDefault === 'boolean' && typeof category.archived === 'boolean', 'Revisa el estado de la categoría.');
      requireValue(!(category.isDefault && category.archived), 'La categoría predeterminada debe estar activa.');
    }
    requireValue(list.filter(item => item.isDefault).length === 1, 'Elige una categoría activa como predeterminada.');
  }

  function saveCategory(state, categoryId, changes) {
    const list = categoryList(state);
    const item = categoryId ? list.find(category => category.id === categoryId) : {id:id(),archived:false,isDefault:false};
    requireValue(item, 'La categoría que intentas editar ya no está disponible.');
    const previous = item.title;
    item.title = String(changes.title ?? '').trim().replace(/\s+/g, ' ');
    item.color = changes.color;
    if (!categoryId) list.push(item);
    if (changes.isDefault && !item.archived) {
      for (const category of list) category.isDefault = category.id === item.id;
    }
    validateCategories(list);
    if (categoryId && item.title !== previous) {
      state.tasks = state.tasks.map(row => row.category === previous ? {...row, category:item.title} : row);
    }
    state.categories = list;
    return item.id;
  }

  function setCategoryArchived(state, categoryId, archive, replacementId = '', reassign = false) {
    const list = categoryList(state);
    const item = list.find(category => category.id === categoryId);
    requireValue(item, 'La categoría ya no está disponible.');
    requireValue(typeof archive === 'boolean' && archive !== item.archived, 'La categoría ya cambió de estado.');
    const replacement = list.find(category => category.id === replacementId && !category.archived && category.id !== categoryId);
    if (archive && (item.isDefault || reassign)) requireValue(replacement, 'Elige una categoría activa de destino.');
    if (archive && item.isDefault) {
      item.isDefault = false;
      replacement.isDefault = true;
    }
    item.archived = archive;
    validateCategories(list);
    if (archive && reassign) {
      state.tasks = state.tasks.map(row => row.category === item.title ? {...row, category:replacement.title} : row);
    }
    state.categories = list;
  }

  function task(defaults = {}, state) {
    return {
      id: id(), date: today(), title: '', context: '', goalId: '', kind: 'activity',
      category: state ? defaultCategory(state) : categories[0], priority: 'Media', origin: 'Planificada', status: 'Pendiente',
      done: false, comment: '', segments: [], ...defaults
    };
  }

  function setMeeting(activity, checked) {
    if (checked && activity.kind !== 'space') activity.meeting = true;
    else delete activity.meeting;
  }

  function activityTitleKey(title) {
    return title.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-PE');
  }

  function goalNameKey(title) {
    return String(title || '').normalize('NFC').toLocaleLowerCase('es-PE')
      .replace(/[áéíóúü]/g, letter => ({á:'a',é:'e',í:'i',ó:'o',ú:'u',ü:'u'})[letter])
      .trim().replace(/\s+/g,' ');
  }

  function checkGoalName(state, id, title) {
    const key = goalNameKey(title);
    requireValue(key, 'Escribe el nombre del objetivo.');
    const original = state.goals.find(goal => goal.id === id);
    // An older document can contain homonyms. Its existing records remain editable.
    if (original && goalNameKey(original.title) === key) return;
    requireValue(!state.goals.some(goal => goalNameKey(goal.title) === key),
      'Ya tienes un objetivo con ese nombre en Personal. Puedes usar el que ya existe.');
  }

  function teamGoalMatch(state, teamId, shared) {
    const linked = state.goals.find(goal => goal.workspaceLinks?.[teamId] === shared.id);
    if (linked) return {status:'linked',goal:linked};
    const key = goalNameKey(shared.title);
    const matches = state.goals.filter(goal => goalNameKey(goal.title) === key);
    if (matches.length > 1) return {status:'ambiguous'};
    if (matches[0]?.workspaceLinks?.[teamId]) return {status:'conflict'};
    return matches.length ? {status:'match',goal:matches[0]} : {status:'new'};
  }

  function useTeamGoal(state, teamId, shared) {
    const match = teamGoalMatch(state,teamId,shared);
    requireValue(!['ambiguous','conflict'].includes(match.status),
      'Elige el objetivo correspondiente desde Personal para revisar sus vínculos.');
    if (match.status === 'linked') return match.goal;
    if (match.goal) {
      match.goal.workspaceLinks = {...match.goal.workspaceLinks,[teamId]:shared.id};
      return match.goal;
    }
    checkGoalName(state,null,shared.title);
    const goal = {id:id(),title:shared.title,description:'',status:'En curso',result:'',achievedOn:'',
      color:/^#[a-f0-9]{6}$/i.test(shared.color) ? shared.color : '#087F79',workspaceLinks:{[teamId]:shared.id}};
    state.goals.push(goal);
    return goal;
  }

  function linkedActivities(goal) {
    return (goal.activityLinks || []).filter(link => goal.workspaceLinks?.[link.teamId] === link.goalId);
  }

  function hasTeamActivityLink(state, teamId, goalId, threadId, ownSourceIds = []) {
    return state.goals.some(goal => linkedActivities(goal).some(link =>
      link.teamId === teamId && link.goalId === goalId && link.threadId === threadId)) ||
      state.tasks.some(task => task.kind !== 'space' && task.share?.teamId === teamId &&
        task.share.goalId === goalId && (task.share.threadId === threadId || ownSourceIds.includes(task.id)));
  }

  function linkTeamActivity(state, teamId, teamName, sharedGoal, record, renewal) {
    const threadId = record.threadId || record.id;
    requireValue(record.kind === 'activity' && record.linked !== false && record.data?.kind !== 'space' &&
      record.goalId === sharedGoal.id && hasText(threadId) && hasText(record.data?.title),
      'Esta actividad ya no está disponible en el objetivo del equipo.');
    const goal = useTeamGoal(state,teamId,sharedGoal);
    const current = linkedActivities(goal).find(link => link.teamId === teamId && link.threadId === threadId);
    if (current && (!renewal || current.linkId !== renewal.previous)) return goal;
    const link = {linkId:id(),teamId,goalId:sharedGoal.id,threadId,title:record.data.title,
      ...(teamName ? {teamName} : {}),...(record.data.meeting ? {meeting:true} : {})};
    if (current) goal.activityLinks[goal.activityLinks.indexOf(current)] = link;
    else (goal.activityLinks ||= []).push(link);
    return goal;
  }

  function removeTeamActivityLink(state, personalGoalId, target) {
    const goal = state.goals.find(item => item.id === personalGoalId);
    if (!goal?.activityLinks) return false;
    const actual = goal.activityLinks.findIndex(link => link.teamId === target.teamId && link.goalId === target.goalId &&
      link.threadId === target.threadId && link.linkId === target.linkId);
    if (actual < 0) return false;
    goal.activityLinks.splice(actual,1);
    if (!goal.activityLinks.length) delete goal.activityLinks;
    return true;
  }

  function goalActivityRecords(state, goalId, key) {
    return state.tasks.filter(row => row.kind !== 'space' && row.goalId === goalId && activityTitleKey(row.title) === key);
  }

  function renameGoalActivity(state, goalId, sourceKey, newTitle, expectedIds) {
    const title = newTitle.trim();
    requireValue(hasText(title), 'Escribe un nombre para la actividad.');
    const records = goalActivityRecords(state,goalId,sourceKey);
    requireValue(records.length > 0 && records.length === expectedIds.size && records.every(row => expectedIds.has(row.id)),
      'El historial cambió. Cierra esta ventana y vuelve a abrir la actividad para revisar sus registros.');
    const key = activityTitleKey(title);
    requireValue(key === sourceKey || !goalActivityRecords(state,goalId,key).length,
      'Ya existe otra actividad con ese nombre en este objetivo. Elige un nombre distinto para conservar ambos historiales.');
    for (const row of records) row.title = title;
  }

  function planKey(activity) {
    const normalize = value => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-PE');
    // Dos homónimos pueden quedar escritos igual y referirse a personas de áreas distintas.
    const references = activity.mentions?.length ? globalThis.JMentions.forField(activity,'context').map(ref =>
      [normalize(activity.context.slice(0,ref.start)).length,ref.kind,ref.id]) : [];
    return JSON.stringify([activity.kind || 'activity', activity.meeting === true, normalize(activity.title), normalize(activity.context), activity.goalId, references]);
  }

  function reusableActivities(state, source, destination) {
    if (!isDate(source) || !isDate(destination) || source >= destination) return [];
    const inDestination = new Set(state.tasks.filter(row => row.date === destination).map(planKey));
    const inSource = new Set();
    return state.tasks.filter(row => row.date === source).map(activity => {
      const key = planKey(activity);
      const reason = inDestination.has(key) ? 'Ya está en esta jornada' : inSource.has(key) ? 'Repetida en el día de origen' : '';
      inSource.add(key);
      return { activity, reason };
    });
  }

  function reuseActivities(state, source, destination, selectedIds) {
    const rows = reusableActivities(state, source, destination);
    let count = 0;
    for (const {activity, reason} of rows) {
      if (reason || !selectedIds.has(activity.id)) continue;
      const {title, context, goalId, category, priority} = activity;
      const reused = task({date:destination, title, context, goalId, kind:activity.kind || 'activity',
        category:categoryForNewTask(state,category), priority});
      setMeeting(reused,activity.meeting);
      if (activity.mentions?.length) globalThis.JMentions.copy(activity, reused);
      state.tasks.push(reused);
      count++;
    }
    return count;
  }

  function requireValue(condition, message) {
    if (!condition) throw new Error(message);
  }

  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function hasText(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function validateIdentity(record, ids, label) {
    requireValue(isRecord(record) && hasText(record.id), `Falta el identificador de ${label}.`);
    requireValue(!ids.has(record.id), `Hay un identificador duplicado de ${label}.`);
    ids.add(record.id);
  }

  function validProfilePhoto(value) {
    if (value === '') return true;
    const prefix = 'data:image/jpeg;base64,';
    const maxLength = prefix.length + Math.ceil(profileLimits.bytes / 3) * 4;
    if (typeof value !== 'string' || value.length > maxLength || !value.startsWith(prefix)) return false;
    const data = value.slice(prefix.length);
    if (data.length % 4 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data)) return false;
    let bytes;
    try { bytes = atob(data); } catch { return false; }
    if (bytes.length > profileLimits.bytes || !bytes.endsWith('\xff\xd9')) return false;
    // Leer las dimensiones del cuadro JPEG y verificar que también haya datos de imagen.
    let frame = false, at = 2;
    while (at < bytes.length - 3 && bytes.charCodeAt(at) === 255) {
      while (bytes.charCodeAt(at) === 255) at++;
      const marker = bytes.charCodeAt(at++);
      const length = bytes.charCodeAt(at) * 256 + bytes.charCodeAt(at + 1);
      if (length < 2 || at + length > bytes.length - 2) return false;
      if (marker === 0xda) return frame && at + length < bytes.length - 2;
      if (marker >= 0xc0 && marker <= 0xc2) {
        if (length < 8) return false;
        const height = bytes.charCodeAt(at + 3) * 256 + bytes.charCodeAt(at + 4);
        const width = bytes.charCodeAt(at + 5) * 256 + bytes.charCodeAt(at + 6);
        if (!height || !width || Math.max(height, width) > profileLimits.side) return false;
        frame = true;
      }
      at += length;
    }
    return false;
  }

  function validateProfile(profile) {
    requireValue(isRecord(profile), 'El formato del perfil no es válido.');
    const {name = '', photo = ''} = profile;
    requireValue(typeof name === 'string' && name.length <= profileLimits.name && !/[\u0000-\u001f\u007f]/.test(name),
      'El nombre del perfil debe tener hasta ' + profileLimits.name + ' caracteres en una línea.');
    requireValue(validProfilePhoto(photo), 'La foto del perfil debe ser un JPEG reducido de hasta 256 píxeles y 64 KB.');
  }

  function profileIdentity(profile) {
    function part(value, label) {
      requireValue(typeof value === 'string' && /\p{L}/u.test(value),
        'Escribe al menos un ' + label + '.');
      requireValue(!/[,\u0000-\u001f\u007f-\u009f]/u.test(value),
        'Escribe el ' + label + ' en una línea, sin comas.');
      return value.normalize('NFC').trim().replace(/\s+/gu, ' ');
    }
    const givenNames = part(profile?.givenNames, 'nombre');
    const familyNames = part(profile?.familyNames, 'apellido');
    const name = (familyNames + ', ' + givenNames).toLocaleUpperCase('es-PE');
    requireValue(name.length <= profileLimits.name,
      'El nombre y los apellidos juntos deben caber en ' + profileLimits.name + ' caracteres, incluida la coma y el espacio.');
    return {givenNames, familyNames, name};
  }

  function hasProfileIdentity(profile) {
    try {
      const identity = profileIdentity(profile);
      return Object.keys(identity).every(key => profile[key] === identity[key]);
    } catch { return false; }
  }

  function saveProfile(state, expected, changes) {
    const current = state.profile || {};
    for (const key of ['name', 'givenNames', 'familyNames', 'photo']) {
      requireValue((current[key] ?? '') === (expected[key] ?? ''), 'El perfil cambió desde que lo abriste. Vuelve a abrirlo para ver la versión actual.');
    }
    const profile = {...current, ...profileIdentity(changes), photo:changes.photo ?? current.photo ?? ''};
    validateProfile(profile);
    state.profile = profile;
  }

  function validateShare(share, kind) {
    if (share === undefined) return;
    const id = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 128;
    requireValue(kind !== 'space' && isRecord(share) && id(share.teamId), 'Selecciona un equipo válido para compartir.');
    requireValue(share.goalId === undefined || id(share.goalId), 'Elige un objetivo de equipo válido.');
    requireValue(share.threadId === undefined || (kind === 'activity' && id(share.threadId)), 'Revisa la actividad del equipo que deseas continuar.');
    requireValue(share.assigneeId === undefined || (kind === 'note' && id(share.assigneeId)), 'Elige un integrante del equipo como responsable.');
  }

  function validateNotes(notes) {
    requireValue(Array.isArray(notes), 'El formato del tablero de notas no es válido.');
    const ids = new Set();
    for (const note of notes) {
      validateIdentity(note, ids, 'nota');
      validateShare(note.share,'note');
      requireValue(hasText(note.title) && note.title.length <= noteLimits.title,
        'Escribe un título de hasta ' + noteLimits.title + ' caracteres para la nota.');
      requireValue(typeof note.body === 'string' && note.body.length <= noteLimits.body &&
        typeof note.topic === 'string' && note.topic.length <= noteLimits.topic, 'Revisa el contenido y el tema de la nota.');
      requireValue(Object.hasOwn(noteLanes, note.lane), 'Elige una columna del tablero.');
      requireValue(note.reviewDate === '' || isDate(note.reviewDate), 'Selecciona una fecha de revisión válida.');
    }
  }

  function validate(state) {
    requireValue(isRecord(state) && state.version === 1 && Array.isArray(state.goals) && Array.isArray(state.tasks),
      'El formato de la agenda no es válido.');
    if (state.vacations !== undefined) validateVacations(state.vacations);
    if (state.notes !== undefined) validateNotes(state.notes);
    if (state.team !== undefined) globalThis.JTeamModel.validate(state);
    if (state.calendars !== undefined || state.events !== undefined || state.eventCategories !== undefined) globalThis.JCalendarModel.validate(state);
    if (state.profile !== undefined) validateProfile(state.profile);
    const catalog = categoryList(state);
    validateCategories(catalog);
    const categoryNames = new Set(catalog.map(item => item.title));
    const goalIds = new Set();
    for (const goal of state.goals) {
      validateIdentity(goal, goalIds, 'objetivo');
      if (goal.activityLinks !== undefined) {
        requireValue(Array.isArray(goal.activityLinks), 'Revisa las actividades vinculadas al objetivo.');
        const seen = new Set();
        for (const link of goal.activityLinks) {
          requireValue(isRecord(link) && [link.teamId, link.goalId, link.threadId, link.title].every(hasText),
            'Falta la referencia de una actividad vinculada.');
          const key=JSON.stringify([link.teamId,link.goalId,link.threadId]);
          requireValue(!seen.has(key), 'Esta actividad ya está vinculada al objetivo.');
          seen.add(key);
        }
      }
      requireValue(hasText(goal.title), 'Escribe el nombre del objetivo.');
      requireValue(typeof goal.description === 'string' && typeof goal.result === 'string',
        'Revisa la descripción y el resultado del objetivo.');
      requireValue(typeof goal.color === 'string' && /^#[a-fA-F\d]{6}$/.test(goal.color), 'Selecciona un color válido para el objetivo.');
      requireValue(['En curso', 'Alcanzado'].includes(goal.status), 'Selecciona el estado del objetivo.');
      if (goal.status === 'Alcanzado') {
        requireValue(hasText(goal.result), 'Describe el resultado alcanzado para registrar el logro.');
        requireValue(isDate(goal.achievedOn), 'Indica en qué fecha se alcanzó el objetivo.');
      } else {
        requireValue(goal.achievedOn === '', 'Quita la fecha de logro de los objetivos en curso.');
      }
    }

    const taskIds = new Set();
    const sessionsByDay = new Map();
    let openSession = null;
    for (const activity of state.tasks) {
      validateIdentity(activity, taskIds, 'actividad');
      validateShare(activity.share,activity.kind || 'activity');
      requireValue(activity.kind === undefined || ['activity','space'].includes(activity.kind), 'Selecciona un tipo de fila válido.');
      requireValue(activity.kind !== 'space' || activity.goalId === '', 'Un espacio de tiempo debe quedar sin objetivo.');
      if (activity.meeting !== undefined) {
        requireValue(typeof activity.meeting === 'boolean' && !(activity.kind === 'space' && activity.meeting),
          'La casilla Reunión corresponde a las actividades.');
      }
      requireValue(hasText(activity.title), 'Escribe el nombre de la actividad.');
      requireValue(isDate(activity.date), 'Selecciona una fecha válida para la actividad.');
      requireValue(typeof activity.context === 'string' && typeof activity.comment === 'string',
        'Revisa el contexto y el comentario de la actividad.');
      requireValue(activity.goalId === '' || goalIds.has(activity.goalId), 'El objetivo seleccionado ya no existe.');
      requireValue(categoryNames.has(activity.category), 'Selecciona una categoría válida.');
      requireValue(priorities.includes(activity.priority), 'Selecciona una prioridad válida.');
      requireValue(origins.includes(activity.origin), 'Selecciona el origen de la actividad.');
      requireValue(statuses.includes(activity.status), 'Selecciona un estado válido para la actividad.');
      requireValue(typeof activity.done === 'boolean', 'Revisa la casilla de cumplimiento de la actividad.');
      requireValue(Array.isArray(activity.segments), 'Revisa los tramos de la actividad.');
      if (!sessionsByDay.has(activity.date)) sessionsByDay.set(activity.date, []);
      for (const segment of activity.segments) {
        requireValue(isRecord(segment) && typeof segment.start === 'string' && timePattern.test(segment.start), 'Indica una hora de inicio válida en cada tramo.');
        requireValue(typeof segment.end === 'string' && (segment.end === '' || timePattern.test(segment.end)), 'Indica una hora de fin válida.');
        if (segment.end === '') {
          requireValue(!openSession, `Ya hay un tramo abierto${openSession ? ` en «${openSession.title}» (${openSession.date})` : ''}. Ciérralo antes de abrir otro.`);
          openSession = activity;
        } else {
          requireValue(segment.end > segment.start, 'La hora de fin debe ser posterior a la de inicio en la misma fecha.');
        }
        sessionsByDay.get(activity.date).push({ title: activity.title, start: segment.start, end: segment.end || '24:00' });
      }
    }

    for (const sessions of sessionsByDay.values()) {
      sessions.sort((a, b) => a.start.localeCompare(b.start));
      for (let index = 1; index < sessions.length; index++) {
        const previous = sessions[index - 1];
        const current = sessions[index];
        requireValue(previous.end <= current.start,
          `Los tramos de «${previous.title}» y «${current.title}» se superponen. Ajusta las horas.`);
      }
    }
    return state;
  }

  globalThis.JModel = {
    id, today, timeNow, isDate, shiftDate, formatDate, minutes, duration, empty, task, setMeeting, validate, reusableActivities, reuseActivities,
    vacationAt, absencesAt, absenceLabel, applyVacationChanges,
    activityTitleKey, goalActivityRecords, renameGoalActivity, goalNameKey, checkGoalName, teamGoalMatch, useTeamGoal, linkedActivities, hasTeamActivityLink, linkTeamActivity, removeTeamActivityLink,
    profileLimits, validProfilePhoto, profileIdentity, hasProfileIdentity, saveProfile, noteLanes, noteLimits,
    categoryList, categoryOptions, defaultCategory, categoryForNewTask, saveCategory, setCategoryArchived,
    categories: Object.freeze(categories), priorities: Object.freeze(priorities),
    origins: Object.freeze(origins), statuses: Object.freeze(statuses)
  };
})();
