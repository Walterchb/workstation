/* Dictado sobre el borrador del compositor compartido por el chat y su widget. */
(() => {
  'use strict';
  function controls(icon) {
    const bars = '<i></i>'.repeat(15);
    return '<div class="jchat-dictating" data-voice-strip hidden>'+
      '<span class="jchat-wave" data-voice-wave aria-hidden="true">'+bars+'</span>'+
      '<span class="jchat-voice-label" data-voice-label role="status" aria-atomic="true"></span>'+
      '<button class="icon-btn" type="button" data-voice-cancel aria-label="Cancelar dictado" title="Cancelar dictado">'+icon('x',16)+'</button>'+
      '<button class="btn" type="button" data-voice-finish aria-label="Terminar dictado" title="Terminar dictado">'+icon('check',15)+' Listo</button></div>'+
      '<button type="button" class="icon-btn jchat-mic" data-chat-mic aria-label="Dictar consulta" title="Dictar consulta">'+icon('mic',17)+'</button>';
  }

  function separator(left,right) {
    return /[\p{L}\p{N}.,!?:;)\]»”]$/u.test(left) && /^[\p{L}\p{N}¿¡(«“]/u.test(right) ? ' ' : '';
  }

  function insert(draft, spoken, maxLength) {
    const text = spoken.trim();
    const unchanged = {value:draft.value, start:draft.start, end:draft.end, clipped:!!text};
    if (!text) return unchanged;
    const before = draft.value.slice(0,draft.start), after = draft.value.slice(draft.end);
    const lead = separator(before,text), tail = separator(text,after);
    const room = maxLength - before.length - after.length - lead.length - tail.length;
    if (room <= 0) return unchanged;
    // No cortar un par UTF-16 cuando el reconocimiento alcanza el límite del campo.
    const chunk = text.slice(0,room).replace(/[\uD800-\uDBFF]$/u,'').trimEnd();
    if (!chunk) return unchanged;
    const end = before.length + lead.length + chunk.length;
    return {value:before+lead+chunk+tail+after, start:end, end, clipped:chunk.length < text.length};
  }

  function mount(form,refresh,commit,onPreview) {
    const get = s => form.querySelector(s);
    const input = get('textarea'), mic = get('[data-chat-mic]'), strip = get('[data-voice-strip]');
    const finish = get('[data-voice-finish]'), discard = get('[data-voice-cancel]');
    const wave = get('[data-voice-wave]'), label = get('[data-voice-label]'), feedback = get('[data-voice-feedback]');
    let current;

    function preview(t,spoken) {
      const result = insert(t,spoken,input.maxLength);
      input.value = result.value;
      input.setSelectionRange(result.start,result.end);
      onPreview?.(result.value,{start:t.start,end:t.end});
      return result;
    }

    function settle(message,focus) {
      current = null;
      form.classList.remove('is-dictating');
      strip.hidden = true;
      label.textContent = '';
      wave.dataset.signal = 'quiet';
      feedback.textContent = message;
      refresh();
      if (focus && form.isConnected) input.focus({preventScroll:true});
    }

    function cancel(focus = false) {
      const t = current;
      if (!t) return;
      current = null;
      t.handle?.cancel();
      preview(t,'');
      settle('',focus);
    }

    mic.onclick = () => {
      if (current || input.readOnly) return;
      const t = {value:input.value,start:input.selectionStart,end:input.selectionEnd};
      feedback.textContent = '';
      if (t.value.length - (t.end-t.start) >= input.maxLength) {
        feedback.textContent = 'La consulta ya llegó a '+input.maxLength+' caracteres. Selecciona el texto que quieras reemplazar.';
        input.focus({preventScroll:true});
        return;
      }
      current = t;
      strip.hidden = false;
      finish.disabled = true;
      wave.dataset.signal = 'quiet';
      form.classList.add('is-dictating');
      label.textContent = 'Activando micrófono…';
      refresh();
      discard.focus({preventScroll:true});
      try {
        t.handle = window.WorkanceDictation.start({
          onState(state) {
            if (current !== t) return;
            label.textContent = state === 'listening' ? 'Escuchando…' : state === 'stopping' ? 'Terminando…' : 'Activando micrófono…';
            finish.disabled = state !== 'listening';
          },
          onLevel(level) {
            if (current !== t) return;
            const signal = level >= .6 ? 'speech' : level > 0 ? 'sound' : 'quiet';
            if (wave.dataset.signal !== signal) wave.dataset.signal = signal;
          },
          onText(text) { if (current === t) preview(t,text); },
          onEnd({text,error,cancelled}) {
            if (current !== t) return;
            const result = preview(t,cancelled ? '' : text || '');
            commit(result.value,{start:t.start,end:t.end});
            const limit = result.clipped ? 'Se alcanzó el límite de '+input.maxLength+' caracteres.' : '';
            settle([error,limit].filter(Boolean).join(' '),true);
          }
        });
      } catch {
        preview(t,'');
        settle('No se pudo iniciar el dictado. Puedes volver a intentarlo o usar el dictado del teclado.',true);
      }
    };
    finish.onclick = () => {
      if (!current?.handle || finish.disabled) return;
      finish.disabled = true;
      current.handle.stop();
    };
    discard.onclick = () => cancel(true);
    form.addEventListener('keydown',event => {
      if (current && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel(true);
      }
    });
    return {
      get active() { return !!current; },
      sync(pending) { mic.hidden = pending || !!current; },
      clearMessage() { feedback.textContent = ''; },
      cancel
    };
  }
  window.JChatDictation = Object.freeze({controls,mount});
})();
