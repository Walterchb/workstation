/* La selección pertenece a la sesión. La base vuelve a comprobar la membresía antes de abrir un equipo. */
(() => {
  'use strict';
  const personal = Object.freeze({id:'',name:'Personal',role:''});
  let current=personal, account=null, generation=0, requestId=0, stopWatch=null;
  let host=null, callbacks=null, expanded=false, menuVersion=0;
  let menuGrant=null;
  const fire=(name,detail)=>window.dispatchEvent(new CustomEvent(name,{detail}));

  function set(space) {
    const previous=current;
    stopWatch?.(); stopWatch=null;
    current=space; generation++;
    if (space.id) {
      const expected=generation;
      stopWatch=window.JCollab.watchRevision(space.id,revision=>{
        if (expected===generation) fire('workance:space-data-changed',{teamId:space.id,revision});
      },error=>{
        if (expected!==generation) return;
        if (error?.code==='AUTH' || error?.code==='ACCESS' || [401,403,404].includes(error?.status)) {
          set(personal);
          callbacks?.notify('Tu acceso a este equipo cambió. Estás en Personal.');
        }
      },space.revision);
    }
    paint();
    fire('workance:space-changed',{previous:previous.id,teamId:space.id,space});
    callbacks?.onSelect();
  }

  function reset(userId) {
    requestId++; menuVersion++; generation++;
    stopWatch?.(); stopWatch=null;
    current=personal; account=userId; host=null; expanded=false; callbacks=null;menuGrant=null;
  }

  function closeMenu(focus=false) {
    if (!expanded) return;
    expanded=false; menuVersion++;menuGrant=null;
    const menu=host?.querySelector('[data-space-options]');
    if (menu) { menu.hidden=true; menu.replaceChildren(); }
    const button=host?.querySelector('[data-space-toggle]');
    button?.setAttribute('aria-expanded','false');
    if (focus) button?.focus();
  }

  async function select(id) {
    const ticket=++requestId, owner=account;
    if (id===current.id) { closeMenu(true); return; }
    if (!callbacks?.canSwitch()) return;
    // Una respuesta recién recibida por este menú ya comprobó la membresía.
    // Un menú abierto desde memoria siempre valida el equipo al seleccionarlo.
    const grant=expanded && menuGrant;
    closeMenu(true);
    if (!id) { set(personal); return; }
    try {
      const granted=grant && Date.now()-grant.at<5000 && window.JCollab.peekCatalog?.()===grant.data
        ? grant.data.teams.find(team=>team.id===id && team.revision!=null) : null;
      const row=granted || await window.JCollab.readView(id,'revision');
      if (ticket!==requestId || owner!==account || !callbacks?.canSwitch()) return;
      set(Object.freeze({id:row.id,name:row.name,role:row.role,revision:row.revision}));
    } catch(error) {
      if (ticket===requestId && owner===account) callbacks?.notify(error.message || 'No se pudo abrir el equipo.');
    }
  }

  function paint() {
    if (!host) return;
    host.querySelector('[data-space-name]').textContent=current.name;
    host.querySelector('[data-space-glyph]').innerHTML=window.JUI.icon(current.id?'team':'user',16);
    host.querySelector('[data-space-toggle]').setAttribute('aria-label','Cambiar espacio. Espacio actual: '+current.name);
    const mobile=document.querySelector('[data-mobile-space]');
    if (mobile) { mobile.textContent=current.name; mobile.title='Cambiar espacio · '+current.name; mobile.setAttribute('aria-label','Cambiar espacio. Espacio actual: '+current.name); }
  }

  async function openMenu() {
    if (!host) return;
    if (expanded) {closeMenu(true);return;}
    expanded=true;
    const ticket=++menuVersion, target=host, menu=target.querySelector('[data-space-options]');
    target.querySelector('[data-space-toggle]').setAttribute('aria-expanded','true');
    const {esc,icon}=window.JUI;
    const choice=space=>'<button type="button" role="menuitemradio" data-choose-space="'+esc(space.id)+'" aria-checked="'+(space.id===current.id)+'">'+icon(space.id?'team':'user',15)+'<span>'+esc(space.name)+'</span>'+(space.id===current.id?icon('check',15):'')+'</button>';
    const draw=(teams,feedback='')=>{
      menu.innerHTML=choice(personal)+teams.map(choice).join('')+(feedback?'<small role="status">'+esc(feedback)+'</small>':'')+
        '<button type="button" role="menuitem" data-space-manage>'+icon('team',15)+'<span>Gestionar equipos</span></button>';
    };
    menu.hidden=false;
    try {
      const cached=window.JCollab.peekCatalog?.();
      draw(cached?cached.teams:current.id?[current]:[],cached?'':'Cargando equipos…');
      menu.querySelector('[aria-checked="true"]')?.focus();
      if(cached)return;
      const index=await window.JCollab.loadCatalog({refresh:true});
      if (ticket!==menuVersion || !expanded || host!==target) return;
      menuGrant={data:index,at:Date.now()};
      const focused=menu.contains(document.activeElement);
      draw(index.teams);
      if (focused) menu.querySelector('[aria-checked="true"]')?.focus();
    } catch(error) {
      if (ticket===menuVersion && expanded) draw([],error.message || 'No se pudo cargar la lista.');
    }
  }

  function mount(target,options) {
    host=target;callbacks=options;
    host.innerHTML='<button type="button" class="ws-current" data-space-toggle aria-haspopup="menu" aria-expanded="false" aria-controls="ws-options"><span class="ws-glyph" data-space-glyph></span><span data-space-name></span>'+window.JUI.icon('chevron-down',14)+'</button><div id="ws-options" class="ws-options" data-space-options role="menu" aria-label="Cambiar espacio" hidden></div>';
    paint();
    host.onclick=e=>{
      const item=e.target.closest('[data-choose-space]');
      if (item) {void select(item.dataset.chooseSpace);return;}
      if (e.target.closest('[data-space-toggle]')) {void openMenu();return;}
      if (e.target.closest('[data-space-manage]')) {closeMenu();options.manage();}
    };
    host.onkeydown=e=>{
      if(e.key==='Escape' && expanded){e.stopPropagation();e.preventDefault();closeMenu(true);return;}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      e.preventDefault();
      if(!expanded){void openMenu();return;}
      const items=[...host.querySelectorAll('[role^=menuitem]')],at=items.indexOf(document.activeElement);
      if(items.length) items[e.key==='Home'?0:e.key==='End'?items.length-1:(at+(e.key==='ArrowUp'?-1:1)+items.length)%items.length].focus();
    };
    host.onfocusout=e=>{if(e.relatedTarget && !host.contains(e.relatedTarget))closeMenu();};
  }
  document.addEventListener('pointerdown',e=>{if(expanded && !host?.contains(e.target))closeMenu();});
  window.JSpaces=Object.freeze({current:()=>current,version:()=>generation,reset,mount,select,openMenu,closeMenu});
})();
