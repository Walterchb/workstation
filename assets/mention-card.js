/* La mención identifica una entrada de un directorio concreto. El texto visible puede ser histórico. */
(() => {
  'use strict';
  const selector='mark[data-mention-ref]';
  const byName=(a,b)=>a.name.localeCompare(b.name,'es-PE');
  const esc=text=>window.JUI.esc(String(text || ''));
  const icon=(name,size)=>window.JUI.icon(name,size);
  const types={person:'Persona',subarea:'Subárea',area:'Área'};

  function identity(tag,viewer,activeTeam) {
    const data=tag.dataset, teamId=data.mentionTeam || activeTeam || '';
    if (activeTeam && teamId!==activeTeam) return null;
    let id=data.mentionRef, ownerId=data.mentionOwner || (!teamId ? viewer : null);
    if (id.startsWith('[')) {
      try {
        const pair=JSON.parse(id);
        if (Array.isArray(pair) && pair.length===2 && pair.every(value=>typeof value==='string' && value.length)) {
          [ownerId,id]=pair;
        }
      } catch { /* Los identificadores históricos también pueden ser texto literal. */ }
    }
    if (!types[data.mentionKind] || !id || (teamId && !ownerId)) return null;
    return {teamId,ownerId,kind:data.mentionKind,id};
  }

  function areaCard(directory,kind,id) {
    if (!directory) return null;
    const {areas=[],subareas=[],people=[]}=directory;
    const target=(kind==='area'?areas:kind==='subarea'?subareas:people).find(item=>item.id===id);
    if (!target) return null;
    const area=kind==='area'?target:areas.find(a=>a.id===target.areaId);
    if (!area) return null;
    const branches=subareas.filter(s=>s.areaId===area.id && (!s.archived || s===target || s.id===target.subareaId)).sort(byName);
    const members=people.filter(p=>p.areaId===area.id && (!p.archived || p===target));
    const highlighted=kind==='subarea'?id:kind==='person'?target.subareaId:null;
    // La rama seleccionada queda a la vista incluso cuando el organigrama es extenso.
    branches.sort((a,b)=>Number(b.id===highlighted)-Number(a.id===highlighted));
    const groups=new Map(branches.map(s=>[s.id,{name:s.name,selected:kind==='subarea' && s.id===id,people:[]}]));
    const direct={name:'',people:[]};
    for (const p of members.sort(byName)) {
      const group=p.subareaId?groups.get(p.subareaId):direct;
      if (!group) continue;
      const person={name:p.name,role:p.role,selected:kind==='person' && p.id===id};
      if (person.selected) group.people.unshift(person);
      else group.people.push(person);
    }
    const tree=[...groups.values()];
    if (direct.people.length) {
      if (kind==='person' && !target.subareaId) tree.unshift(direct);
      else tree.push(direct);
    }
    return {kind,name:target.name,role:target.role,detail:target.detail,archived:target.archived,
      scope:area.scope || 'internal',area:area.name,tree};
  }

  function markup(card) {
    const makePerson=p=>'<li class="jm-card-person"'+(p.selected?' data-current':'')+'>'+icon('user',12)+'<span>'+
      esc(p.name)+(p.role?'<small>'+esc(p.role)+'</small>':'')+'</span></li>';
    const groups=card.tree.map(branch=>{
      const people=branch.people.map(makePerson).join('');
      if (!branch.name) return people;
      return '<li><span class="jm-card-branch"'+(branch.selected?' data-current':'')+'>'+icon('org-chart',13)+esc(branch.name)+'</span>'+
        (people?'<ul>'+people+'</ul>':'')+'</li>';
    }).join('');
    return '<div class="jm-card-head"><small>'+types[card.kind]+(card.archived?' · Archivada':'')+'</small><strong>'+esc(card.name)+
      '</strong>'+(card.role?'<span>'+esc(card.role)+'</span>':'')+'</div>'+
      (card.detail?'<p class="jm-card-detail">'+esc(card.detail)+'</p>':'')+
      '<div class="jm-card-tree"><div class="jm-card-root">'+icon('building',14)+'<strong>'+esc(card.area)+'</strong>'+
      '<small>'+ (card.scope==='external'?'Externa':'Interna')+'</small></div>'+
      (groups?'<ul>'+groups+'</ul>':'<p>Sin integrantes ni subáreas registrados.</p>')+'</div>';
  }

  function bind(getContext) {
    let anchor=null, panel=null, timer, hideTimer, refreshTimer, observer, describedNode=null, described=null;
    const cache=new Map(), ttl=20000;
    function close() {
      clearTimeout(timer);clearTimeout(hideTimer);clearTimeout(refreshTimer);
      if (panel) {
        panel.remove();panel=null;
        if (described) describedNode.setAttribute('aria-describedby',described);
        else describedNode.removeAttribute('aria-describedby');
      }
      observer?.disconnect();observer=null;
      anchor=null;describedNode=null;described=null;
    }
    function reset() {cache.clear();close();}
    function place() {
      if (!panel || !anchor?.isConnected) return close();
      const a=anchor.getBoundingClientRect(), b=panel.getBoundingClientRect(), pad=9;
      const viewport=window.visualViewport, left=viewport?.offsetLeft || 0, top=viewport?.offsetTop || 0;
      const w=viewport?.width || document.documentElement.clientWidth, h=viewport?.height || window.innerHeight;
      const x=Math.max(left+pad,Math.min(a.left,left+w-pad-b.width));
      const below=a.bottom+6;
      const y=below+b.height+pad <= top+h ? below : Math.max(top+pad,a.top-b.height-6);
      panel.style.left=x+'px';panel.style.top=y+'px';
    }
    async function lookup(ref,ctx) {
      if (!ref.teamId && ref.ownerId===(ctx.user?.id || '')) {
        return areaCard(window.JTeamModel.directory(ctx.state),ref.kind,ref.id);
      }
      if (!ctx.user?.id || window.JStore.activeOwner()!==ctx.user.id || window.navigator.onLine===false) return null;
      const key=JSON.stringify([ctx.user.id,ref.teamId,ref.ownerId,ref.kind,ref.id]);
      const cached=cache.get(key);
      if (cached && cached.until>Date.now()) return cached.promise;
      for (const [id,c] of cache) if (c.until<=Date.now()) cache.delete(id);
      const promise=window.JStore.mentionArea(ref.teamId,ref.ownerId,ref.kind,ref.id).then(result=>result?.area
        ? areaCard({areas:[result.area],subareas:result.subareas,people:result.people},ref.kind,ref.id) : null);
      cache.set(key,{until:Date.now()+ttl,promise});
      try {return await promise;}
      catch(error){if (cache.get(key)?.promise===promise) cache.delete(key);throw error;}
    }
    async function show(tag) {
      if (anchor!==tag || !tag.isConnected) return;
      const ctx=getContext(), viewer=ctx?.user?.id || '', activeTeam=ctx?.space?.id || '';
      if (!ctx) return close();
      const ref=identity(tag,viewer,activeTeam);
      if (!ref) return close();
      if (!panel) {
        panel=document.createElement('aside');panel.className='jm-card';
        panel.id='jm-directory-tip';panel.setAttribute('role','tooltip');panel.setAttribute('popover','manual');
        panel.textContent='Consultando el directorio…';
        const button=tag.closest('button');
        describedNode=button && document.activeElement===button?button:tag;
        described=describedNode.getAttribute('aria-describedby');
        describedNode.setAttribute('aria-describedby',[described,panel.id].filter(Boolean).join(' '));
        (tag.closest('dialog[open]') || document.body).append(panel);
        panel.showPopover?.();
        place();
        observer=new MutationObserver(()=>{if (!tag.isConnected || !panel?.isConnected) close();});
        observer.observe(document.body,{subtree:true,childList:true});
      }
      const current=()=>anchor===tag && tag.isConnected && (getContext()?.user?.id || '')===viewer &&
        (getContext()?.space?.id || '')===activeTeam && ctx.isCurrentSpace?.()!==false;
      try {
        const card=await lookup(ref,ctx);
        if (!current()) {if (anchor===tag) close();return;}
        if (card) panel.innerHTML=markup(card);
        else panel.textContent='Esta mención no tiene una ficha disponible en este espacio.';
        if (ref.teamId || ref.ownerId!==viewer) {
          clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{if (anchor===tag) void show(tag);},ttl+50);
        }
      } catch {
        if (!current()) {if (anchor===tag) close();return;}
        panel.textContent='No se pudo consultar el directorio.';
      }
      place();
    }
    function open(tag,immediate=false) {
      clearTimeout(hideTimer);
      if (anchor===tag && panel) return;
      close();anchor=tag;
      if (immediate) void show(tag);
      else timer=setTimeout(()=>void show(tag),180);
    }
    function tagOf(el) {return el?.closest?.(selector);}
    function leave() {
      clearTimeout(hideTimer);
      hideTimer=setTimeout(close,220);
    }
    document.addEventListener('pointerover',event=>{
      if (panel?.contains(event.target)) {clearTimeout(hideTimer);return;}
      const tag=tagOf(event.target);if(tag && event.pointerType!=='touch')open(tag);
    });
    document.addEventListener('pointerout',event=>{
      if (!anchor || event.pointerType==='touch' || (!anchor.contains(event.target) && !panel?.contains(event.target))) return;
      if (anchor.contains(event.relatedTarget) || panel?.contains(event.relatedTarget)) return;
      leave();
    });
    document.addEventListener('focusin',event=>{
      const target=event.target;
      const tag=tagOf(target) || (target.matches('button[data-week-detail],button[data-jd-detail]') && target.querySelector(selector));
      if(tag)open(tag,true);else if(anchor && !panel?.contains(target))close();
    });
    document.addEventListener('focusout',event=>{
      if (anchor && event.target.contains(anchor) && !panel?.contains(event.relatedTarget)) leave();
    });
    document.addEventListener('pointerdown',event=>{if(anchor && !tagOf(event.target) && !panel?.contains(event.target)) close();},true);
    document.addEventListener('click',event=>{
      const tag=tagOf(event.target);if(!tag)return;
      event.preventDefault();event.stopPropagation();open(tag,true);
    },true);
    document.addEventListener('keydown',event=>{
      if (event.key==='Escape' && anchor) {event.preventDefault();event.stopImmediatePropagation();close();}
      else if (panel && event.target===describedNode && panel.scrollHeight>panel.clientHeight && ['ArrowDown','ArrowUp','PageDown','PageUp'].includes(event.key)) {
        event.preventDefault();event.stopPropagation();
        const step=event.key.startsWith('Page')?panel.clientHeight:32;
        panel.scrollTop+=event.key.endsWith('Down')?step:-step;
      } else if ((event.key==='Enter' || event.key===' ') && tagOf(event.target)) {
        event.preventDefault();event.stopPropagation();open(tagOf(event.target),true);
      }
    },true);
    document.addEventListener('scroll',event=>{if(anchor && !panel?.contains(event.target))close();},true);
    window.addEventListener('resize',close);
    for(const name of ['workance:space-changed','workance:teams-changed','workance:space-data-changed','pagehide','offline'])
      window.addEventListener(name,reset);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();});
    document.addEventListener('close',event=>{if(anchor && event.target.contains(anchor))close();},true);
  }
  window.JMentionCard={identity,areaCard,markup,bind};
})();
