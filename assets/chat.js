/* Chat de consulta. El hilo y el borrador viven en la memoria de la pestaña. */
(() => {
  'use strict';
  const scopes = new Map([
    ['all', 'Todo Workance'], ['tasks', 'Actividades y espacios'], ['notes', 'Notas'],
    ['calendar', 'Calendario'], ['goals', 'Objetivos']
  ]);
  const models = new Map([
    ['gpt-6.2-sol', {label:'GPT-6.2 Sol', hint:'Consultas diarias con menor consumo.'}],
    ['gpt-6.3-astra', {label:'GPT-6.3 Astra', hint:'Análisis complejo con mayor consumo.'}],
    ['gpt-6.2-astra-pro', {label:'GPT-6.2 Astra Pro', hint:'Modo Pro. Puede usar más tiempo y créditos.'}]
  ]);
  const defaultModel = 'gpt-6.2-sol';
  let model = defaultModel;
  const modelKey = id => 'workance:chat-model:1:'+id;

  function loadModel(id) {
    if (!id) return defaultModel;
    try {
      const saved = localStorage.getItem(modelKey(id));
      return models.has(saved) ? saved : defaultModel;
    } catch { return defaultModel; }
  }

  function modelPickerHTML(id,icon) {
    return '<div class="jchat-model" data-chat-model>'+
      '<button type="button" class="jchat-model-trigger" data-model-trigger aria-haspopup="menu" aria-expanded="false" aria-controls="'+id+'-models">'+
      '<span class="jchat-sr">Elegir modelo. Actual </span><span data-model-label></span>'+icon('chevron-down',14)+'</button>'+
      '<div id="'+id+'-models" class="jchat-model-menu" role="menu" aria-label="Modelo para tu consulta" hidden>'+
      [...models].map(([key,entry])=>'<button type="button" role="menuitemradio" tabindex="-1" data-model="'+key+'">'+
        '<span><strong>'+entry.label+'</strong><small>'+entry.hint+'</small></span>'+icon('check',16)+'</button>').join('')+
      '</div></div>';
  }

  function bindModels(v) {
    const picker = v.page.querySelector('[data-chat-model]');
    const trigger = picker.querySelector('[data-model-trigger]');
    const label = trigger.querySelector('[data-model-label]');
    const menu = picker.querySelector('[role="menu"]');
    const items = [...menu.querySelectorAll('[data-model]')];
    function close() {
      if (menu.hidden) return;
      menu.hidden=true;
      trigger.setAttribute('aria-expanded','false');
    }
    function sync(pending) {
      if (pending || v.voice.active) close();
      trigger.disabled=pending;
      if (label.textContent===models.get(model).label) return;
      label.textContent=models.get(model).label;
      for (const item of items) item.setAttribute('aria-checked',String(item.dataset.model===model));
    }
    function open() {
      v.mentions.close();
      menu.hidden=false;
      trigger.setAttribute('aria-expanded','true');
      menu.querySelector('[aria-checked="true"]').focus({preventScroll:true});
    }
    trigger.addEventListener('click',()=>menu.hidden ? open() : close());
    menu.addEventListener('click',event=>{
      const key=event.target.closest('[data-model]')?.dataset.model;
      if (!models.has(key) || trigger.disabled) return;
      model=key;
      if (owner) {
        try { localStorage.setItem(modelKey(owner),key); } catch { /* Conserva la selección durante la sesión. */ }
      }
      close();
      sync(false);
      trigger.focus({preventScroll:true});
    });
    picker.addEventListener('keydown',event=>{
      if (event.key==='Tab' || trigger.disabled) return;
      if (!['Escape','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
      if (menu.hidden && !['ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (menu.hidden) {open();return;}
      if (event.key==='Escape') {close();trigger.focus({preventScroll:true});return;}
      const step=event.key==='ArrowUp' ? -1 : 1;
      let next=(items.indexOf(document.activeElement)+step+items.length)%items.length;
      if (event.key==='Home') next=0;
      if (event.key==='End') next=items.length-1;
      items[next].focus();
    });
    picker.addEventListener('focusout',event=>{
      if (event.relatedTarget && !picker.contains(event.relatedTarget)) close();
    });
    return {close,sync};
  }

  const examples = {
    all: [
      ['file-text', 'Avances de la semana', '¿Qué avances documenté esta semana en mis comentarios?'],
      ['team', 'Personas y áreas', '¿Qué áreas y subáreas tengo en mi directorio y quiénes las integran?'],
      ['calendar', 'Prioridades de hoy', '¿Qué debo retomar hoy según mis pendientes, las respuestas recibidas y mi agenda?']
    ],
    tasks: [
      ['activity', 'Avances registrados', '¿Qué avances anoté en mis comentarios esta semana?'],
      ['timer', 'Tiempo registrado', '¿Cuántas horas registré en actividades y en espacios este mes?'],
      ['clipboard', 'Seguimientos pendientes', '¿Quién me debe información y qué solicitudes ya tuvieron respuesta?']
    ],
    notes: [
      ['clock', 'Próximas revisiones', '¿Qué notas debo revisar esta semana?'],
      ['notes-board', 'Notas en espera', '¿Qué notas siguen en espera y desde cuándo?'],
      ['list', 'Temas frecuentes', '¿Qué temas se repiten en mis notas?']
    ],
    calendar: [
      ['calendar', 'Reuniones de mañana', '¿A qué hora tengo reuniones mañana?'],
      ['calendar-days', 'Agenda semanal', '¿Qué eventos tengo programados esta semana?'],
      ['layers', 'Categorías', '¿Cómo se distribuyen los eventos del mes por categoría?']
    ],
    goals: [
      ['target', 'Objetivos en curso', '¿Qué objetivos siguen en curso?'],
      ['check-circle', 'Objetivos alcanzados', '¿Qué objetivos marqué como alcanzados este mes?'],
      ['timer', 'Tiempo por objetivo', '¿Cuánto tiempo registré en cada objetivo este mes?']
    ]
  };
  const sourceTypes = new Map([
    ['task','Actividad'], ['space','Espacio'], ['note','Nota'], ['goal','Objetivo'], ['event','Evento'], ['update','Actualización']
  ]);
  const followups = [
    ['Revisar pendientes','De estos asuntos, ¿qué me queda por hacer y qué está pendiente de respuesta?'],
    ['Ver evolución','¿Cómo evolucionaron estos asuntos entre el primer y el último registro del período?'],
    ['Preparar un correo','Con los avances documentados que acabamos de revisar, redacta un correo breve para mi gerencia.']
  ];
  const esc = value => window.JUI.esc(value);
  const maxQuestion = 3000;
  const progressText = {
    sending:'Enviando tu consulta…', searching:'Consultando tus registros…', writing:'Redactando la respuesta…',
    stopped:'Respuesta parcial · Detenida', interrupted:'Respuesta parcial · Se interrumpió la consulta'
  };
  const threads = new Map();
  let owner, scope = 'all', view;

  let teamId='', memberId='', personalScope='all';
  const selectedMembers=new Map(), revisions=new Map();
  function threadKey() { return teamId ? JSON.stringify([teamId,memberId,scope]) : scope; }
  function thread() {
    const key=threadKey();
    if (!threads.has(key)) threads.set(key, {turns:[], draft:'', mentions:[], pending:null, incomplete:null, error:null});
    return threads.get(key);
  }

  function showElapsed(request) {
    const elapsed = Math.max(0, Date.now() - request.startedAt);
    if (view?.interim === request && view.page.isConnected) {
      const seconds = Math.floor(elapsed / 1000);
      const label = Math.floor(seconds / 60)+':'+String(seconds % 60).padStart(2,'0');
      if (view.elapsed.textContent !== label) view.elapsed.textContent = label;
    }
    return 1000 - elapsed % 1000;
  }

  function cancel(t) {
    if (!t.pending) return;
    const request = t.pending;
    t.pending = null;
    clearTimeout(request.clock);
    request.stage = 'stopped';
    t.incomplete = request.text ? request : null;
    t.draft = request.question; t.mentions=request.mentions;
    request.controller.abort();
  }

  function reset() {
    view?.mentions.destroy();
    view?.voice.cancel();
    for (const t of threads.values()) cancel(t);
    threads.clear();
    scope = 'all'; teamId=''; memberId=''; personalScope='all';
    selectedMembers.clear(); revisions.clear();
    owner = undefined;
    model = defaultModel;
    window.WorkStationChatBudget?.setUser(null);
    if (view) view.page.remove();
    view = null;
  }

  function readableDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return '';
    const date = new Date(value+'T12:00:00Z');
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('es-PE', {
      day:'numeric', month:'short', year:'numeric', timeZone:'UTC'
    });
  }

  function verifiedSources(list, sharedContext) {
    const found = new Map();
    for (const source of Array.isArray(list) ? list : []) {
      if (!source || !sourceTypes.has(source.type) || (teamId && source.teamId!==teamId) ||
          (source.teamId && (!sharedContext && !teamId || typeof source.teamId!=='string' || source.teamId.length>160)) ||
          (source.type==='update' && (!source.teamId || !source.recordId)) || typeof source.id !== 'string' ||
          !source.id || typeof source.title !== 'string' ||
          !Number.isSafeInteger(source.number) || source.number < 1 || found.has(source.number)) continue;
      found.set(source.number, source);
    }
    return found;
  }

  function sourceLabel(source) {
    return [sourceTypes.get(source.type), source.title,source.teamId && !teamId?'Equipo':'',readableDate(source.date)].filter(Boolean).join(' · ');
  }

  function sourceButton(source, turnIndex, label, cls) {
    return '<button type="button" class="'+cls+'" data-chat-source data-turn="'+turnIndex+
      '" data-number="'+source.number+'" aria-label="Abrir registro '+source.number+' · '+esc(sourceLabel(source))+
      '" title="'+esc(sourceLabel(source))+'">'+label+'</button>';
  }

  function exampleItems(context) {
    if (teamId) return [
      ['activity','Avances del equipo','¿Qué cambió esta semana, quién lo registró y qué sigue bloqueado?'],
      ['calendar','Cobertura del equipo','¿Quién estará de vacaciones o de licencia la próxima semana y qué trabajo compartido queda pendiente?'],
      ['timer','Dedicación por objetivo','¿Cuántas horas-persona registramos por objetivo esta semana?']
    ];
    if (context.view === 'Equipo' && (scope === 'all' || scope === 'tasks')) {
      return [
        ['clock','Respuestas pendientes','Según mis actividades, ¿de quién sigo esperando información y qué le pedí?'],
        ['mail','Envíos de la semana','¿Qué envié esta semana y a qué personas o áreas? Incluye la fecha de cada envío.'],
        ['check-circle','Respuestas recibidas','¿Qué solicitudes ya tuvieron respuesta y en qué registro quedó anotada?']
      ];
    }
    if (!context.from && !context.to) return examples[scope];
    const periodItems = {
      all:[
        ['file-text','Qué cambió','¿Qué avances y decisiones documenté en el período visible?'],
        ['clipboard','Por atender','De los asuntos del período visible, ¿qué me quedó por hacer y qué esperaba de otras personas?'],
        examples.all[2]
      ],
      tasks:[
        ['activity','Evolución','¿Qué cambió según los comentarios de las actividades del período visible?'],
        ['timer','Tiempo registrado','¿Cuántas horas registré en actividades y en espacios en el período visible?'],
        ['clipboard','Por atender','¿Qué actividades quedaron pendientes al cierre del período visible?']
      ],
      calendar:[
        ['calendar','Reuniones','¿Qué reuniones tengo en el período visible?'],
        ['calendar-days','Agenda del período','¿Cómo se organiza mi agenda en el período visible?'],
        ['layers','Categorías','¿Cómo se distribuyen los eventos del período visible por categoría?']
      ]
    };
    return periodItems[scope] || examples[scope];
  }

  function refreshContext(v) {
    const context = window.WorkStationChatContext?.get() || {};
    v.viewContext = context;
    v.examples = exampleItems(context);
    if (v.thread && !v.thread.turns.length) v.empty.innerHTML = examplesHTML(v.ctx.icon,v.examples);
  }

  function row(speaker, content, icon) {
    const assistant = speaker === 'Asistente';
    const element = document.createElement('article');
    element.className = 'jchat-turn '+(assistant ? 'jchat-assistant' : 'jchat-user');
    const mark = assistant ? '<span class="jchat-speaker-mark">'+icon('sparkles',13)+'</span>' : '';
    element.innerHTML = '<p class="jchat-speaker">'+mark+speaker+'</p>'+content;
    return element;
  }

  function answerRow(turn, index, icon) {
    const chips = [...turn.sources.values()].map(source => {
      const details = [sourceTypes.get(source.type),source.teamId && !teamId?'Equipo':'',readableDate(source.date)].filter(Boolean).join(' · ');
      const label = '<b>'+source.number+'</b><span class="jchat-source-copy"><strong>'+esc(source.title)+
        '</strong><small class="jchat-source-detail">'+esc(details)+'</small></span>'+icon('arrow-up-right',13);
      return sourceButton(source, index, label, 'jchat-source');
    }).join('');
    const sources = chips ? '<div class="jchat-sources" role="group" aria-label="Registros citados">'+
      '<p class="jchat-source-title">Registros citados</p><div class="jchat-source-list">'+chips+'</div></div>' : '';
    const answer = window.JChatFormat.render(turn.answer, {citation(number) {
      const source = turn.sources.get(number);
      return source ? sourceButton(source,index,String(number),'jchat-ref') : '';
    }});
    return row('Asistente', '<div class="jchat-answer">'+answer+'</div>'+sources+
      '<div class="jchat-answer-actions"><button type="button" class="jchat-copy" data-chat-copy data-turn="'+index+
      '">'+icon('clipboard',13)+'<span>Copiar respuesta</span></button>'+
      '<span class="jchat-sr" role="status" data-chat-copy-status></span></div>', icon);
  }

  async function copyAnswer(button, turn, icon) {
    const actions = button.parentNode;
    const status = actions.querySelector('[data-chat-copy-status]');
    const references = [...turn.sources.values()].map(source=>'['+source.number+'] '+sourceLabel(source));
    const text = turn.answer+(references.length ? '\n\nRegistros citados\n'+references.join('\n') : '');
    try {
      const clipboard = navigator.clipboard;
      let copied = false;
      if (clipboard?.write && typeof ClipboardItem === 'function') {
        const rich = button.closest('.jchat-turn').querySelector('.jchat-answer').cloneNode(true);
        for (const ref of rich.querySelectorAll('[data-chat-source]')) {
          const number = Number(ref.dataset.number);
          ref.replaceWith(document.createTextNode(turn.sources.has(number) ? '['+number+']' : ''));
        }
        for (const wrap of rich.querySelectorAll('.jchat-table-wrap')) wrap.replaceWith(wrap.querySelector('table'));
        if (references.length) {
          const heading = document.createElement('h3');
          heading.textContent = 'Registros citados';
          rich.append(heading);
          for (const label of references) {
            const line = document.createElement('p');
            line.textContent = label;
            rich.append(line);
          }
        }
        // Algunos navegadores aceptan texto simple aunque bloqueen el formato HTML.
        try {
          await clipboard.write([new ClipboardItem({
            'text/plain':new Blob([text],{type:'text/plain'}),
            'text/html':new Blob([rich.innerHTML],{type:'text/html'})
          })]);
          copied = true;
        } catch { /* Usar la misma respuesta en texto simple. */ }
      }
      if (!copied) await clipboard.writeText(text);
      if (!button.isConnected) return;
      actions.querySelector('.jchat-copy-manual')?.remove();
      status.classList.add('jchat-sr');
      button.innerHTML = icon('check-circle',13)+'<span>Copiada</span>';
      status.textContent = 'Respuesta copiada al portapapeles.';
      setTimeout(()=>{
        if (!button.isConnected) return;
        button.innerHTML = icon('clipboard',13)+'<span>Copiar respuesta</span>';
        status.textContent = '';
      },2200);
    } catch {
      if (!button.isConnected) return;
      let field = actions.querySelector('.jchat-copy-manual');
      if (!field) {
        field = document.createElement('textarea');
        field.className = 'jchat-copy-manual';
        field.readOnly = true;
        field.rows = 2;
        field.setAttribute('aria-label','Respuesta y referencias para copiar');
        actions.append(field);
      }
      field.value = text;
      field.focus({preventScroll:true});
      field.select();
      status.classList.remove('jchat-sr');
      status.textContent = 'Usa la opción Copiar sobre el texto seleccionado.';
    }
  }

  function examplesHTML(icon,items) {
    return '<div class="jchat-welcome"><span class="jchat-mark" aria-hidden="true">'+icon('sparkles',25)+'</span>'+
      '<div class="jchat-welcome-copy"><h2>¿Qué quieres revisar?</h2>'+
      '<p>Puedes abrir los registros citados en cada respuesta.</p></div>'+
      '<div class="jchat-examples">'+items.map(([glyph,title,question],i)=>
        '<button type="button" data-chat-example="'+i+'"><span class="jchat-example-icon">'+icon(glyph,18)+
        '</span><span class="jchat-example-copy"><strong>'+esc(title)+'</strong><span>'+esc(question)+'</span></span>'+
        '<span class="jchat-example-arrow">'+icon('arrow-up-right',15)+'</span></button>').join('')+'</div></div>';
  }

  // Conserva los párrafos, la selección y el desplazamiento mientras crece el Markdown.
  function syncAnswerChildren(target, source) {
    const incoming = [...source.childNodes];
    for (const [index, fresh] of incoming.entries()) {
      const current = target.childNodes[index];
      if (!current) { target.append(fresh); continue; }
      if (current.isEqualNode(fresh)) continue;
      if (current.nodeType === 3 && fresh.nodeType === 3) {
        if (fresh.data.startsWith(current.data) && typeof current.appendData === 'function') {
          current.appendData(fresh.data.slice(current.data.length));
        } else {
          current.nodeValue = fresh.data;
        }
      } else if (current.nodeType === 1 && fresh.nodeType === 1 && current.cloneNode(false).isEqualNode(fresh.cloneNode(false))) {
        syncAnswerChildren(current,fresh);
      } else {
        current.replaceWith(fresh);
      }
    }
    while (target.childNodes.length > incoming.length) target.lastChild.remove();
  }

  // El matiz solo afecta a caracteres que el navegador ya ha mostrado.
  function softenAppend(container, offset) {
    const registry = window.CSS?.highlights;
    if (!registry || typeof Highlight !== 'function' || typeof StaticRange !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const walker = document.createTreeWalker(container,NodeFilter.SHOW_TEXT);
    let start, end;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!start && offset < node.length) start = {node,offset};
      if (!start) offset -= node.length;
      end = node;
    }
    if (!start || !end) return;
    // Un fragmento posterior puede ampliar el mismo nodo sin modificar este intervalo.
    const frozen = new StaticRange({startContainer:start.node,startOffset:start.offset,
      endContainer:end,endOffset:end.length});
    function layer(key) {
      if (!registry.has(key)) registry.set(key,new Highlight());
      return registry.get(key);
    }
    const fresh = layer('jchat-fresh'), settling = layer('jchat-settling');
    fresh.add(frozen);
    setTimeout(()=>{
      fresh.delete(frozen); settling.add(frozen);
      setTimeout(()=>settling.delete(frozen),55);
    },55);
  }

  function renderPartial(container, text, soften) {
    const markup = window.JChatFormat.render(text.replace(/\[\d*$/,''), {citation:()=> ' '});
    const template = document.createElement('template');
    template.innerHTML = markup;
    const before = container.textContent;
    syncAnswerChildren(container,template.content);
    if (soften && container.textContent.startsWith(before)) softenAppend(container,before.length);
  }

  function paint() {
    if (!view?.page.isConnected) return;
    const t = thread(), v = view, icon = v.ctx.icon;
    v.models.sync(!!t.pending);
    if (teamId && (v.checking || v.blocked)) {
      v.mentions.close();
      v.log.replaceChildren(); v.empty.replaceChildren(); v.input.value=''; v.mentions.paint([]);
      v.thread=null; v.seen=0; v.interim=null; v.send.disabled=true;
      v.input.readOnly=true; v.page.dataset.teamChecking='true';
      return;
    }
    const fresh = v.thread !== t;
    const previousTop = v.scroll.scrollTop;
    const atEnd = v.scroll.scrollHeight - v.scroll.clientHeight - previousTop < 60;
    let latestAnswer;
    const reply = t.pending || t.incomplete;
    const hadLiveText = !!v.shownText && !fresh;
    if (fresh) {
      v.mentions.close();
      v.thread = t;
      v.seen = 0; v.interim = null; v.shownText = '';
      v.log.replaceChildren();
      v.examples = exampleItems(v.viewContext);
      v.empty.innerHTML = examplesHTML(icon,v.examples);
      v.scroll.scrollTop = 0;
    }
    const added = v.seen < t.turns.length || !!reply && (v.interim !== reply || v.shownText !== reply.text);
    if (v.interim !== reply && v.interim) {
      const completed = !reply && t.turns[v.seen];
      if (completed && completed.question === v.interim.question) {
        // Finalizar sobre los nodos que ya se están leyendo también conserva la selección.
        const finished = answerRow(completed,v.seen,icon);
        const content = finished.querySelector('.jchat-answer');
        syncAnswerChildren(v.partial,content);
        const existing = v.partial.parentNode;
        v.partial.classList.remove('jchat-partial');
        v.partial.removeAttribute('data-chat-partial');
        v.progress.remove();
        while (content.nextSibling) existing.append(content.nextSibling);
        existing.removeAttribute('aria-live');
        for (const node of v.log.querySelectorAll('[data-chat-interim]')) node.removeAttribute('data-chat-interim');
        latestAnswer = existing;
        v.seen++;
      } else {
        for (const node of v.log.querySelectorAll('[data-chat-interim]')) node.remove();
      }
      v.interim = null; v.shownText = '';
    }
    while (v.seen < t.turns.length) {
      const turn = t.turns[v.seen];
      latestAnswer = answerRow(turn,v.seen,icon);
      v.log.append(row('Tú','<div class="jchat-text">'+window.JChatMentions.markup(turn.question,turn.mentions)+'</div>'),latestAnswer);
      v.seen++;
    }
    if (reply && !v.interim) {
      const question = row('Tú','<div class="jchat-text">'+window.JChatMentions.markup(reply.question,reply.mentions)+'</div>');
      const waiting = row('Asistente','<div class="jchat-wait" data-chat-progress><i aria-hidden="true"></i>'+
        '<span data-chat-stage></span><span class="jchat-elapsed" data-chat-elapsed role="timer" aria-label="Tiempo de respuesta" aria-live="off"></span></div>'+
        '<div class="jchat-answer jchat-partial" data-chat-partial></div>',icon);
      waiting.setAttribute('aria-live','off');
      question.setAttribute('data-chat-interim',''); waiting.setAttribute('data-chat-interim','');
      v.log.append(question,waiting);
      v.interim = reply;
      v.partial = waiting.querySelector('[data-chat-partial]');
      v.progress = waiting.querySelector('[data-chat-progress]');
      v.stage = waiting.querySelector('[data-chat-stage]');
      v.elapsed = waiting.querySelector('[data-chat-elapsed]');
      if (t.pending) showElapsed(reply);
    }
    const status = reply ? progressText[reply.stage] : latestAnswer && !fresh ? 'Respuesta completa.' : '';
    if (v.activity.textContent !== status) v.activity.textContent = status;
    if (reply) {
      if (v.stage.textContent !== status) v.stage.textContent = status;
      v.elapsed.hidden = !t.pending;
      v.progress.firstElementChild.hidden = !t.pending;
      if (v.shownText !== reply.text) {
        renderPartial(v.partial,reply.text,!fresh && !!t.pending);
        v.shownText = reply.text;
      }
    }
    v.empty.hidden = !!(t.turns.length || reply);
    v.log.hidden = !v.empty.hidden;
    v.select.value = scope;
    v.typeField.hidden=!!teamId;
    v.memberField.hidden=!teamId;
    v.input.placeholder=teamId?'Pregunta sobre el trabajo compartido…':'Pregunta sobre tus registros…';
    const dictating = v.voice.active;
    if (!dictating) {
      if (v.input.value !== t.draft) v.input.value = t.draft;
      v.mentions.paint(t.mentions);
    }
    v.input.readOnly = !!v.checking || !!t.pending || dictating;
    if (v.input.readOnly) v.mentions.close();
    v.voice.sync(!!t.pending);
    v.send.hidden = !!t.pending || dictating;
    v.send.disabled = !!v.checking || !t.draft.trim() || !!t.pending || dictating;
    v.stop.hidden = !t.pending;
    v.followups.hidden = dictating || !!reply || !!t.error || !!t.draft || !t.turns.at(-1)?.sources.size;
    v.clear.disabled = !(t.turns.length || reply || t.draft || t.error);
    v.error.hidden = !t.error;
    if (t.error) {
      v.error.querySelector('[data-chat-error-text]').textContent = t.error.message;
      const setup = ['CHAT_NOT_CONFIGURED','CHAT_SUPABASE_CONFIG','CHAT_KEY_MISSING','CHAT_KEY_INVALID',
        'CHAT_KEY_PERMISSION','CHAT_MODEL','CHAT_QUOTA'].includes(t.error.code);
      v.error.querySelector('[data-chat-setup]').hidden = !setup;
      v.error.querySelector('[data-chat-retry]').hidden = !t.draft.trim();
    }
    if (v.log.hidden || (!fresh && !added)) return;
    if (!fresh && !atEnd) {
      v.scroll.scrollTop = previousTop;
    } else if (latestAnswer && hadLiveText) {
      v.scroll.scrollTop = previousTop;
    } else if (latestAnswer && !reply) {
      const top = latestAnswer.getBoundingClientRect().top - v.scroll.getBoundingClientRect().top;
      // El navegador limita el desplazamiento al final si la respuesta entera cabe.
      v.scroll.scrollTop = Math.max(0, v.scroll.scrollTop + top - 10);
    } else {
      v.scroll.scrollTop = v.scroll.scrollHeight;
    }
  }

  function clearTeamThreads(id) {
    for (const [key,t] of threads) {
      if (key.startsWith('[') && JSON.parse(key)[0]===id) {cancel(t);threads.delete(key);}
    }
    revisions.delete(id);
  }

  function switchSpace(next) {
    if (teamId===next) return false;
    view?.voice.cancel();
    view?.voice.clearMessage();
    cancel(thread());
    if (!teamId) personalScope=scope;
    teamId=next;
    memberId=selectedMembers.get(next) || '';
    scope=next ? 'all' : personalScope;
    if (view) {view.teamRead++;view.blocked=false;view.checking=!!next;}
    return true;
  }

  function revokeAccess(v) {
    if (teamId) clearTeamThreads(teamId);
    v.checking=false; v.blocked=true;
    v.scopeNotice.textContent='El acceso a este espacio cambió.';
    paint();
  }

  async function recheckReferences(expected,current) {
    const used=new Map();
    for (const [key,t] of threads) {
      if (!key.startsWith('[') || JSON.parse(key)[0]!==expected) continue;
      for (const turn of t.turns) for (const ref of turn.sources.values()) {
        used.set(ref.type+'/'+ref.id,{type:ref.type,id:ref.id});
      }
    }
    const refs=[...used.values()];
    for (let i=0;i<refs.length;i+=64) {
      const batch=refs.slice(i,i+64);
      const grant=await window.JCollab.readView(expected,'refs',{references:batch,idsOnly:true});
      if (!current()) return;
      const valid=new Set(grant.allowedKeys || []);
      if (batch.some(ref=>!valid.has(ref.type+'/'+ref.id))) {
        clearTeamThreads(expected); return;
      }
    }
  }

  async function refreshTeams(v) {
    const expected=teamId, seq=++v.teamRead;
    const current=()=>view===v && seq===v.teamRead && teamId===expected && v.page.isConnected;
    v.typeField.hidden=!!expected;
    v.memberField.hidden=!expected;
    if (!expected) {
      v.checking=false;v.blocked=false;v.scopeNotice.replaceChildren();
      delete v.page.dataset.teamChecking;paint();return;
    }
    v.checking=true;
    paint();
    try {
      // Una conversación existente comprueba sus fuentes antes de volver a mostrarlas.
      const hasHistory=[...threads].some(([key,t])=>key.startsWith('[') && JSON.parse(key)[0]===expected &&
        (t.turns.length || t.incomplete || t.pending));
      const team=await window.JCollab.readView(expected,'meta',{},{preferCache:!hasHistory});
      if (!current()) return;
      if (!team.members.some(person=>person.id===owner)) {revokeAccess(v);return;}
      if (revisions.has(expected) && revisions.get(expected)!==team.revision) {
        await recheckReferences(expected,current);
        if (!current()) return;
      }
      revisions.set(expected,team.revision);
      const options=[new Option('Todos','')];
      for (const person of team.members) options.push(new Option(person.name,person.id));
      if (memberId && !team.members.some(person=>person.id===memberId)) {memberId='';selectedMembers.delete(expected);}
      v.memberSelect.replaceChildren(...options); v.memberSelect.value=memberId;
      v.scopeNotice.replaceChildren();
      v.checking=false;v.blocked=false; delete v.page.dataset.teamChecking;
    } catch (error) {
      if (!current()) return;
      if ([401,403].includes(error.status) || error.code==='ACCESS') revokeAccess(v);
      else {
        v.checking=false;v.blocked=true;
        v.scopeNotice.textContent='No se pudo verificar el acceso al equipo. ';
        const retry=document.createElement('button'); retry.className='btn ghost'; retry.textContent='Reintentar';
        retry.onclick=()=>refreshTeams(v);v.scopeNotice.append(retry);
      }
    } finally {if (current()) paint();}
  }

  async function submit() {
    const t = thread(), question = t.draft.trim();
    if (view?.checking || view?.blocked || view?.voice.active || t.pending || !question || question.length > maxQuestion) return;
    view?.voice.clearMessage();
    const visible=window.WorkStationChatContext?.get() || {};
    const period=visible.from && visible.to ? {from:visible.from,to:visible.to} : undefined;
    const viewContext = teamId ? {} : visible;
    const payload = teamId ? {scope:'all',message:question,team:{teamId,...(memberId?{memberId}:{}),...(period?{period}:{}),
      ...window.JChatHistory.team(t,teamId)}} :
      {scope,message:question,viewContext,...window.JChatHistory.personal(t,sourceLabel),...(scope==='all'?{sharedHistorySafe:true}:{})};
    // El historial y los temas abarcan a lo sumo ocho turnos. Mantén también sus derivados fuera del historial factual.
    const inheritedShared=!teamId && t.turns.slice(-8).some(turn=>turn.usedTeamData);
    const trimOffset=t.draft.length-t.draft.trimStart().length;
    const mentions=t.mentions.map(r=>({...r,start:r.start-trimOffset,end:r.end-trimOffset}));
    payload.model=model;
    if (mentions.length) payload.mentions=window.JChatMentions.keys(mentions);
    const request = {question, mentions, controller:new AbortController(), text:'', stage:'sending', startedAt:Date.now()};
    t.pending = request;
    t.incomplete = null; t.draft = ''; t.mentions=[]; t.error = null;
    paint();
    function tick() {
      if (t.pending === request) request.clock = setTimeout(tick, showElapsed(request));
    }
    tick();
    let scheduled = false;
    function update(event) {
      if (t.pending !== request) return;
      if (event.type === 'status') request.stage = event.stage;
      else if (event.type === 'reset') { request.text = ''; request.stage = 'searching'; }
      else if (event.type === 'delta') { request.text += event.text; request.stage = 'writing'; }
      else return;
      if (!scheduled && view?.thread === t && view.page.isConnected) {
        scheduled = true;
        requestAnimationFrame(()=>{
          scheduled = false;
          if (t.pending === request && view?.thread === t) paint();
        });
      }
    }
    try {
      const result = await view.ctx.askChat(payload, request.controller.signal, update);
      if (t.pending !== request) return;
      if (typeof result?.answer !== 'string' || !result.answer.trim())
        throw new Error('La consulta no devolvió una respuesta. Puedes volver a enviarla.');
      const usedTeamData=result.sharedContext===true || Boolean(result.sources?.some(source=>source?.teamId));
      const sharedContext=usedTeamData || inheritedShared;
      t.turns.push({question,mentions,viewContext,usedTeamData,sharedContext,answer:result.answer,
        sources:verifiedSources(result.sources,usedTeamData)});
    } catch (err) {
      if (t.pending !== request) return;
      if (teamId && (err?.code==='CHAT_ACCESS' || err?.code==='CHAT_AUTH')) {
        if (view) revokeAccess(view);
        else clearTeamThreads(teamId);
        return;
      }
      t.draft = question; t.mentions=mentions;
      if (!request.controller.signal.aborted) {
        request.stage = 'interrupted';
        t.incomplete = request.text ? request : null;
        t.error = {code:err?.code, message:err?.message || 'No se pudo completar la consulta.'};
      }
    } finally {
      clearTimeout(request.clock);
      if (t.pending === request) {
        t.pending = null;
        const restoreFocus = view?.page.isConnected && view.thread === t && document.activeElement === view.stop;
        paint();
        if (restoreFocus) view.input.focus({preventScroll:true});
      }
    }
  }

  function render(el, ctx, {compact = false} = {}) {
    const userId = ctx.user?.id;
    if (owner !== undefined && owner !== userId) reset();
    if (owner!==userId) model=loadModel(userId);
    owner = userId;
    const switched=switchSpace(ctx.space?.id || '');
    window.WorkStationChatBudget?.setUser(owner);
    if (view?.page.parentNode === el && view.compact === compact) {
      view.ctx = ctx; refreshContext(view); if (switched || view.needsSpace) {view.needsSpace=false;void refreshTeams(view);} paint(); return;
    }
    if (view) {
      view.mentions.destroy();
      view.voice.cancel();
      view.page.remove();
    }
    const icon = ctx.icon, id = compact ? 'jchat-quick' : 'jchat';
    const header = compact ? '' : '<header class="jchat-head"><div class="jchat-heading">'+
      '<span class="jchat-brand-icon">'+icon('sparkles',20)+'</span><div><h1 id="'+id+'-title">Chat de Workance</h1>'+
      '<p>Consulta tus registros, el directorio y la disponibilidad de tu equipo.</p></div></div>'+
      (window.WorkStationChatBudget?.header() || '')+'</header>';
    el.innerHTML = '<section class="jchat'+(compact ? ' jchat-compact' : '')+'" '+
      (compact ? 'aria-label="Conversación"' : 'aria-labelledby="'+id+'-title"')+'>'+header+
      '<div class="panel jchat-panel"><div class="jchat-tools jchat-toolbar">'+
      '<label class="jchat-scope" data-chat-member-field hidden><span>Integrante</span><select data-chat-member><option value="">Todos</option></select></label>'+
      '<label class="jchat-scope" data-chat-type-field><span>Consultar en</span><select data-chat-scope>'+
      [...scopes].map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')+'</select></label>'+
      '<button type="button" class="btn ghost" data-chat-new title="Empezar de nuevo en el ámbito seleccionado" disabled>'+
      icon('plus',15)+'<span>Nuevo Chat</span></button></div><p class="jchat-scope-notice" data-chat-scope-notice role="status"></p>'+
      '<div class="jchat-scroll" data-chat-scroll><div data-chat-empty></div>'+
      '<div class="jchat-log" role="log" aria-label="Mensajes de la conversación" aria-live="polite" aria-relevant="additions" data-chat-log></div></div>'+
      '<div class="jchat-footer"><span class="jchat-sr" role="status" data-chat-activity></span>'+
      '<div class="jchat-error" data-chat-error role="alert" hidden>'+
      '<span data-chat-error-text></span><a href="./docs/chat.html" target="_blank" rel="noopener" data-chat-setup hidden>Ver configuración</a>'+
      '<button type="button" data-chat-retry hidden>Reintentar</button></div>'+
      '<div class="jchat-followups" data-chat-followups role="group" aria-label="Continuar la conversación" hidden>'+
      followups.map(([label],i)=>'<button type="button" data-chat-followup="'+i+'">'+esc(label)+'</button>').join('')+'</div>'+
      '<form class="jchat-compose" data-chat-form><label class="jchat-sr" for="'+id+'-question">Tu consulta</label>'+
      '<div class="jchat-mention-panel" data-mention-panel hidden><strong class="jchat-mention-title" data-mention-title></strong>'+
      '<ul role="listbox" id="'+id+'-matches"></ul><p role="status"></p></div>'+
      '<textarea id="'+id+'-question" name="message" rows="2" title="Enter para enviar · Mayús + Enter para otra línea" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="'+id+'-matches" aria-describedby="'+id+'-mention-help" maxlength="'+maxQuestion+
      '" placeholder="Pregunta sobre tus registros…" enterkeyhint="send" required></textarea>'+
      '<div class="jchat-actions">'+modelPickerHTML(id,icon)+
      '<span class="jchat-reference-hint" id="'+id+'-mention-help">@ persona · / objetivo · // actividad</span>'+
      window.JChatDictation.controls(icon)+
      '<button type="submit" class="btn primary" data-chat-send aria-label="Enviar consulta" disabled><span>Enviar</span> '+icon('arrow-right',16)+'</button>'+
      '<button class="btn" type="button" data-chat-stop hidden>'+icon('x',15)+' Detener</button></div>'+
      '<p class="jchat-voice-feedback" role="status" aria-atomic="true" data-voice-feedback></p></form>'+
      '</div></div></section>';
    const page = el.querySelector('.jchat');
    const get = selector => page.querySelector(selector);
    const v = {page,ctx,compact,log:get('[data-chat-log]'),scroll:get('[data-chat-scroll]'),empty:get('[data-chat-empty]'),
      error:get('[data-chat-error]'),activity:get('[data-chat-activity]'),input:get('textarea'),select:get('[data-chat-scope]'),clear:get('[data-chat-new]'),
      send:get('[data-chat-send]'),stop:get('[data-chat-stop]'),memberSelect:get('[data-chat-member]'),
      memberField:get('[data-chat-member-field]'),typeField:get('[data-chat-type-field]'),
      scopeNotice:get('[data-chat-scope-notice]'),teamRead:0,checking:false,
      followups:get('[data-chat-followups]'),thread:null,seen:0,interim:null};
    view = v;
    v.models=bindModels(v);
    const composer=get('[data-chat-form]');
    let nativeEdit=null;
    v.input.addEventListener('beforeinput',event=>{
      nativeEdit={start:v.input.selectionStart,end:v.input.selectionEnd,type:event.inputType};
    });
    function setDraft(value,edit) {
      const t=thread();
      t.mentions=window.JChatMentions.rebase(t.draft,value,t.mentions,edit);
      t.draft=value;
    }
    v.voice = window.JChatDictation.mount(composer,paint,setDraft,(value,selection)=>{
      const t=thread();
      v.mentions.paint(window.JChatMentions.rebase(t.draft,value,t.mentions,selection));
    });
    v.mentions=window.JChatMentions.mount(composer,{
      draft:thread,context:()=>({ctx:v.ctx,teamId,memberId,scope}),
      onChoose:({value,refs})=>{
        const t=thread();t.draft=value;t.mentions=refs;t.error=null;
        v.voice.clearMessage();paint();
      }
    });
    refreshContext(v);
    v.memberSelect.addEventListener('change',()=>{
      if (!teamId || v.checking || v.blocked) return;
      v.voice.cancel();cancel(thread());memberId=v.memberSelect.value;
      selectedMembers.set(teamId,memberId);v.scopeNotice.replaceChildren();
      refreshContext(v);paint();
    });
    void refreshTeams(v);
    v.select.addEventListener('change',()=>{
      if (!scopes.has(v.select.value) || scope === v.select.value) return;
      v.voice.cancel();
      v.voice.clearMessage();
      cancel(thread());
      scope = v.select.value;
      paint();
    });
    v.input.addEventListener('input',()=>{
      if (v.voice.active) return;
      v.voice.clearMessage();
      const t = thread(); setDraft(v.input.value,nativeEdit);nativeEdit=null;
      v.mentions.paint(t.mentions);
      if (t.error) { t.error = null; v.error.hidden = true; }
      v.send.disabled = !t.draft.trim() || !!t.pending;
      v.clear.disabled = !(t.turns.length || t.pending || t.incomplete || t.draft);
      v.followups.hidden = !!t.pending || !!t.incomplete || !!t.draft || !t.turns.at(-1)?.sources.size;
    });
    v.input.addEventListener('keydown',event=>{
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        if (!event.repeat) submit();
      }
    });
    get('[data-chat-form]').addEventListener('submit',event=>{event.preventDefault(); submit();});
    v.clear.addEventListener('click',()=>{
      v.voice.cancel();
      v.voice.clearMessage();
      cancel(thread());
      threads.delete(threadKey());
      paint();
      v.input.focus({preventScroll:true});
    });
    v.stop.addEventListener('click',()=>{
      cancel(thread()); paint();
      v.input.focus({preventScroll:true});
    });
    get('[data-chat-retry]').addEventListener('click',submit);
    page.addEventListener('click',event=>{
      const button = event.target.closest?.('button');
      if (!button) return;
      if (button.hasAttribute('data-chat-example')) {
        const item = v.examples[Number(button.dataset.chatExample)];
        if (item && !v.voice.active && !thread().pending) { thread().draft = item[2]; thread().mentions=[]; submit(); v.input.focus({preventScroll:true}); }
      } else if (button.hasAttribute('data-chat-followup')) {
        const item = followups[Number(button.dataset.chatFollowup)];
        if (item && !v.voice.active && !thread().pending) {
          thread().draft = item[1];thread().mentions=[];
          paint();
          v.input.focus({preventScroll:true});
        }
      } else if (button.hasAttribute('data-chat-copy')) {
        const turn = thread().turns[Number(button.dataset.turn)];
        if (turn) copyAnswer(button,turn,icon);
      } else if (button.hasAttribute('data-chat-source')) {
        const source = thread().turns[Number(button.dataset.turn)]?.sources.get(Number(button.dataset.number));
        if (source) v.ctx.openChatSource(source);
      }
    });
    paint();
  }
  function detach(host) {
    if (!view || (host ? !host.contains(view.page) : view.page.isConnected)) return;
    view.mentions.destroy();
    view.voice.cancel();
    view = null;
  }
  document.addEventListener('pointerdown',event=>{
    if (view && !event.target.closest?.('[data-chat-model]')) view.models.close();
  },true);
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) view?.voice.cancel();
  });
  window.addEventListener('workance:space-data-changed',e=>{
    if (view && teamId && (!e.detail?.teamId || e.detail.teamId===teamId)) void refreshTeams(view);
  });
  window.addEventListener('workance:space-changed',e=>{
    const id=window.JSpaces?.current()?.id || '';
    if (switchSpace(id) && view) {
      view.needsSpace=true;
      if (view.page.isConnected) {view.scopeNotice.replaceChildren();paint();}
    }
  });
  window.addEventListener('pagehide',()=>view?.voice.cancel());
  window.JChat = Object.freeze({render,reset,detach});
})();
