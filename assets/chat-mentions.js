/* Referencias del borrador del chat. Los identificadores solo provienen de una opción elegida. */
(() => {
  'use strict';
  const marker = {person:'@',goal:'/',activity:'//'};
  const names = {person:'Personas',goal:'Objetivos',activity:'Actividades'};
  const glyph = {person:'user',goal:'target',activity:'clipboard'};
  const limit = 8;
  const boundary = /[\s(\[«¿¡]/u;
  const word = /[\p{L}\p{M}\p{N}_]/u;

  function trigger(text,start,end,refs=[]) {
    if (start!==end || !Number.isInteger(start) || refs.some(r=>r.start<start && start<=r.end)) return null;
    const prefix=text.slice(0,start);
    if (prefix.endsWith('\n')) return null;
    const match=/(?:^|[\s(\[«¿¡])(\/\/|\/|@)([\p{L}\p{M}\p{N}_][^\n!?¿¡:;@/]{0,79}|)$/u.exec(prefix);
    if (!match) return null;
    const [,sign,query]=match, from=start-sign.length-query.length;
    if (refs.some(r=>r.start===from) || (sign!=='@' && (!query || /^\d/.test(query)) && /\d\s*$/u.test(text.slice(0,from)))) return null;
    const suffix=text.slice(end).match(/^[\p{L}\p{M}\p{N}_-]+/u);
    return {kind:sign==='@'?'person':sign==='/'?'goal':'activity',query:query.trim(),start:from,end:end+(suffix?.[0].length || 0)};
  }

  function valid(text,r) {
    return Object.hasOwn(marker,r.kind) && text.slice(r.start,r.end)===marker[r.kind]+r.label &&
      (!r.start || boundary.test(text[r.start-1])) && (r.end===text.length || !word.test(text[r.end]));
  }

  // Desplaza las referencias posteriores a una edición y suelta únicamente las que toca.
  function rebase(previous,next,refs,edit) {
    if (!refs?.length || previous===next) return refs || [];
    let start=0, oldEnd=previous.length, newEnd=next.length;
    const delta=next.length-previous.length, kept=[];
    if (edit) {
      let a=edit.start, b=edit.end;
      if (a===b && delta<0) {
        if (edit.type?.endsWith('Backward')) a+=delta;
        if (edit.type?.endsWith('Forward')) b-=delta;
      }
      if (a>=0 && a<=b && b<=previous.length && b+delta>=a &&
          previous.slice(0,a)===next.slice(0,a) && previous.slice(b)===next.slice(b+delta)) {
        start=a;oldEnd=b;newEnd=b+delta;
      } else edit=null;
    }
    if (!edit) {
      while (start<oldEnd && start<newEnd && previous[start]===next[start]) start++;
      while (oldEnd>start && newEnd>start && previous[oldEnd-1]===next[newEnd-1]) { oldEnd--; newEnd--; }
    }
    for (let item of refs) {
      if (item.end>start) {
        if (item.start<oldEnd) continue;
        item={...item,start:item.start+delta,end:item.end+delta};
      }
      if (valid(next,item)) kept.push(item);
    }
    return kept;
  }

  function keys(refs) {
    const unique=new Map();
    for (const {id,kind} of refs) unique.set(kind+'/'+id,{kind,id});
    return [...unique.values()];
  }

  function insert(value,refs,part,option,maxLength) {
    const {kind,id,label}=option;
    if (kind!==part.kind || !Object.hasOwn(marker,kind) || !id || !label) return null;
    const token=marker[kind]+label, right=value.slice(part.end);
    const space=!right || word.test(right[0])?' ':'';
    const next=value.slice(0,part.start)+token+space+right;
    if (next.length>maxLength) return null;
    const retained=refs.filter(r=>r.end<=part.start || r.start>=part.end)
      .map(r=>r.start>=part.end?{...r,start:r.start+next.length-value.length,end:r.end+next.length-value.length}:r);
    if (retained.some(r=>r.kind===kind && r.id===id)) return null;
    retained.push({kind,id,label,detail:option.detail || '',start:part.start,end:part.start+token.length});
    retained.sort((a,b)=>a.start-b.start);
    if (keys(retained).length>limit) return null;
    return {value:next,refs:retained,caret:part.start+token.length+(space.length || Number(right.startsWith(' ')))};
  }

  function markup(text,refs) {
    const esc=window.JUI.esc;
    let result='',offset=0;
    for (const r of refs || []) {
      if (r.start<offset || !valid(text,r)) continue;
      const hint=esc(r.detail || names[r.kind]);
      result+=esc(text.slice(offset,r.start))+'<mark class="jmention-tag" data-mention-kind="'+r.kind+'" aria-description="'+
        hint+'" title="'+hint+'">'+esc(text.slice(r.start,r.end))+'</mark>';
      offset=r.end;
    }
    return result+esc(text.slice(offset));
  }

  function mount(form,{draft,context,onChoose}) {
    const input=form.querySelector('textarea'), panel=form.querySelector('[data-mention-panel]');
    const title=panel.querySelector('[data-mention-title]'), list=panel.querySelector('[role="listbox"]');
    const status=panel.querySelector('[role="status"]');
    const events=new AbortController(), options={signal:events.signal};
    const colors=window.JMentions.textHighlighter(form);
    function paint(refs) {
      const value=input.value;
      colors.paint(input,refs.filter(ref=>valid(value,ref)),()=>markup(value,refs));
    }
    let part=null, results=[], index=-1, version=0, timer, scope, loading=false;
    function close() {
      version++;clearTimeout(timer);part=null;loading=false;results=[];index=-1;scope=null;
      input.setAttribute('aria-expanded','false');
      input.removeAttribute('aria-activedescendant');
      panel.hidden=true;
      list.replaceChildren();
    }

    function highlight(n,scroll=false) {
      if (!results.length) return;
      index=(n+results.length)%results.length;
      [...list.children].forEach((el,i)=>el.setAttribute('aria-selected',String(i===index)));
      const choice=list.children[index];
      input.setAttribute('aria-activedescendant',choice.id);
      if (scroll) choice.scrollIntoView({block:'nearest'});
    }

    function refresh() {
      const state=draft(), next=trigger(input.value,input.selectionStart,input.selectionEnd,rebase(state.draft,input.value,state.mentions));
      if (!next || input.readOnly || document.activeElement!==input || !form.isConnected) {close();return;}
      if (scope===state && part && part.kind===next.kind && part.start===next.start && part.end===next.end && part.query===next.query) return;
      close();
      part=next;scope=state;
      const ticket=version;
      panel.hidden=false;
      input.setAttribute('aria-expanded','true');
      title.textContent=names[next.kind];
      list.setAttribute('aria-label',names[next.kind]);
      const optionsContext=context();
      if (!optionsContext.teamId && !window.JChatReferenceData.supports(optionsContext.scope,next.kind)) {
        status.textContent='Elige «Todo Workance» en «Consultar en» para usar esta referencia.';
        return;
      }
      loading=true;status.textContent='Buscando…';
      timer=setTimeout(async()=>{
        try {
          const found=await window.JChatReferenceData.search({...optionsContext,kind:next.kind,query:next.query});
          if (version!==ticket || scope!==draft() || !form.isConnected) return;
          loading=false;
          const selected=new Set(scope.mentions.filter(r=>r.kind===next.kind).map(r=>r.id));
          const choices=new Map();
          for (const r of found) {
            if (r.kind===next.kind && typeof r.id==='string' && r.id && typeof r.label==='string' && r.label.trim()) choices.set(r.id,r);
          }
          results=[...choices.values()].filter(r=>!selected.has(r.id)).slice(0,12);
          list.replaceChildren(...results.map((r,i)=>{
            const el=document.createElement('li'), label=document.createElement('strong');
            const icon=document.createElement('span'), copy=document.createElement('span');
            el.id=list.id+'-'+i;el.dataset.choice=i;el.setAttribute('role','option');
            el.dataset.mentionKind=r.kind;
            icon.className='jmention-glyph';icon.setAttribute('aria-hidden','true');icon.innerHTML=window.JUI.icon(glyph[r.kind],15);
            copy.className='jmention-choice';
            label.textContent=r.label;copy.append(label);
            el.append(icon,copy);
            if (r.detail) {const detail=document.createElement('small');detail.textContent=r.detail;copy.append(detail);}
            return el;
          }));
          status.textContent=results.length?'':choices.size?'Las coincidencias ya están en tu mensaje.':'Sin coincidencias en este espacio.';
          if (results.length) highlight(0);
        } catch {
          if (ticket===version) {loading=false;status.textContent='No se pudieron cargar las coincidencias.';}
        }
      },110);
    }

    function choose(n) {
      const t=draft(), p=trigger(input.value,input.selectionStart,input.selectionEnd,t.mentions), item=results[n];
      if (!item || !p || t!==scope || input.readOnly || p.start!==part.start || p.end!==part.end || p.query!==part.query || p.kind!==part.kind) {close();return;}
      const result=insert(input.value,t.mentions,part,item,input.maxLength);
      if (!result) {
        status.textContent=keys(t.mentions).length>=limit?'Puedes incluir hasta ocho referencias por consulta.':'El título excede el espacio disponible en la consulta.';
        return;
      }
      close();
      input.value=result.value;
      input.focus({preventScroll:true});
      input.setSelectionRange(result.caret,result.caret);
      onChoose(result);
    }

    list.addEventListener('mousedown',event=>event.preventDefault(),options);
    list.addEventListener('click',event=>{
      const row=event.target.closest('[data-choice]');
      if (row) choose(Number(row.dataset.choice));
    },options);
    input.addEventListener('input',event=>{if (event.isComposing) close();else refresh();},options);
    input.addEventListener('compositionend',refresh,options);
    input.addEventListener('click',refresh,options);
    input.addEventListener('keyup',event=>{if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) refresh();},options);
    input.addEventListener('keydown',event=>{
      if (!part || event.isComposing || event.keyCode===229) return;
      if (event.key==='Escape') close();
      else if (event.key==='ArrowDown' || event.key==='ArrowUp') highlight(index+(event.key==='ArrowDown'?1:-1),true);
      else if (event.key==='Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        if (results.length) choose(index);
        else if (!loading) {close();return;}
      } else if (event.key==='Tab') {close();return;}
      else return;
      event.preventDefault();event.stopImmediatePropagation();
    },options);
    document.addEventListener('pointerdown',event=>{if (!panel.hidden && !panel.contains(event.target) && event.target!==input) close();},{...options,capture:true});
    input.addEventListener('blur',event=>{if (event.relatedTarget && !panel.contains(event.relatedTarget)) close();},options);
    return {close,paint,destroy(){close();colors.destroy();events.abort();}};
  }

  window.JChatMentions=Object.freeze({trigger,rebase,insert,keys,markup,mount});
})();
