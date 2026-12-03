/* Acceso al mismo chat desde el espacio de trabajo y sus diálogos. */
(() => {
  'use strict';
  let widget = null;

  // Un diálogo modal vuelve inerte el resto del documento. El botón pertenece
  // al diálogo superior, pero el chat se abre como un diálogo independiente.
  function trackDialogs(w) {
    let stack = [...document.querySelectorAll('dialog[open]')];
    function place() {
      stack = stack.filter(box=>box.open && box.isConnected);
      if (w.dialog.open) return;
      const top = stack.at(-1);
      const parent = top || w.root;
      if (w.launcher.parentElement !== parent) parent.append(w.launcher);
    }
    const observer = new MutationObserver(records=>{
      let changed = false;
      for (const record of records) {
        const box = record.target;
        if (record.type !== 'attributes' || box.localName !== 'dialog' || box === w.dialog) continue;
        stack = stack.filter(item=>item!==box);
        if (box.open && box.isConnected) stack.push(box);
        changed = true;
      }
      // Algunos formularios se eliminan o reconstruyen mientras siguen abiertos.
      if (changed || !w.launcher.isConnected || (stack.length && !stack.at(-1).isConnected)) place();
    });
    observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open'],childList:true});
    place();
    return {place,stop:()=>observer.disconnect()};
  }

  function reset() {
    const w = widget;
    if (!w) return;
    widget = null;
    w.tracker.stop();
    w.stopViewport();
    if (w.dialog.open) w.dialog.close();
    window.JChat.detach(w.host);
    w.launcher.remove();
    w.root.remove();
  }

  function mount(ctx) {
    const root = document.createElement('div');
    root.setAttribute('data-jchat-widget','');
    root.innerHTML =
      '<button type="button" class="jchat-widget-launcher" data-chat-launcher aria-label="Abrir chat de Workance" aria-haspopup="dialog" aria-controls="jchat-widget-dialog" aria-expanded="false">'+
      ctx.icon('sparkles',20)+'<span class="jchat-widget-launcher-label">Chat</span></button>'+
      '<dialog id="jchat-widget-dialog" class="jchat-widget-dialog" data-chat-widget-dialog aria-labelledby="jchat-widget-heading">'+
      '<header class="jchat-widget-head"><span class="jchat-widget-mark" aria-hidden="true">'+ctx.icon('sparkles',19)+'</span>'+
      '<h2 class="jchat-widget-title" id="jchat-widget-heading" tabindex="-1">Chat de Workance</h2>'+
      (window.WorkStationChatBudget?.header('widget') || '')+
      '<div class="jchat-widget-actions"><button class="jchat-widget-icon" type="button" data-chat-widget-expand></button>'+
      '<button class="jchat-widget-icon" type="button" data-chat-widget-close aria-label="Cerrar chat" title="Cerrar chat">'+ctx.icon('x',18)+'</button></div></header>'+
      '<div class="jchat-widget-content" data-chat-widget-content></div></dialog>';
    document.body.append(root);
    const launcher = root.querySelector('[data-chat-launcher]');
    const dialog = root.querySelector('dialog');
    const host = root.querySelector('[data-chat-widget-content]');
    const expand = dialog.querySelector('[data-chat-widget-expand]');
    const w = {root,dialog,launcher,host,ctx,page:''};
    w.tracker = trackDialogs(w);
    const viewport = window.visualViewport;
    function fitKeyboard() {
      const covered = viewport && viewport.scale===1
        ? Math.max(0,Math.round(document.documentElement.clientHeight-viewport.offsetTop-viewport.height)) : 0;
      dialog.toggleAttribute('data-keyboard',covered > 0);
      for (const node of [launcher,dialog]) {
        if (covered) {
          node.style.setProperty('--jchat-covered',covered+'px');
          node.style.setProperty('--jchat-visible-height',Math.round(viewport.height)+'px');
        } else {
          node.style.removeProperty('--jchat-covered');
          node.style.removeProperty('--jchat-visible-height');
        }
      }
    }
    viewport?.addEventListener('resize',fitKeyboard);
    viewport?.addEventListener('scroll',fitKeyboard);
    w.stopViewport = () => {
      viewport?.removeEventListener('resize',fitKeyboard);
      viewport?.removeEventListener('scroll',fitKeyboard);
    };
    fitKeyboard();
    let underlying = null, previousFocus = null, caret = null, finished = true;

    function expansion() {
      const wide = dialog.hasAttribute('data-expanded');
      const label = underlying ? (wide ? 'Reducir chat' : 'Ampliar chat') : 'Abrir chat a página completa';
      expand.title = label;
      expand.setAttribute('aria-label',label);
      if (underlying) expand.setAttribute('aria-pressed',String(wide));
      else expand.removeAttribute('aria-pressed');
      expand.innerHTML = w.ctx.icon('arrow-up-right',18);
    }

    function finish(restoreFocus) {
      if (finished || widget!==w || dialog.open) return;
      finished = true;
      window.JChat.detach(host);
      host.replaceChildren();
      launcher.setAttribute('aria-expanded','false');
      dialog.removeAttribute('data-expanded');
      w.tracker.place();
      if (w.page==='chat') w.ctx.render();
      if (restoreFocus) {
        const target = previousFocus?.isConnected && (!underlying || underlying.open) ? previousFocus : launcher;
        target.focus({preventScroll:true});
        if (target === previousFocus && caret && target.value === caret.value) {
          target.setSelectionRange(caret.start,caret.end,caret.direction);
        }
      }
      underlying = previousFocus = caret = null;
    }
    function close(restoreFocus=true) {
      if (dialog.open) dialog.close();
      finish(restoreFocus);
    }
    w.renderChat = () => window.JChat.render(host,{...w.ctx,openChatSource(source) {
      const overDialog = Boolean(underlying?.open);
      close();
      w.ctx.openChatSource(source,{overDialog});
    }},{compact:true});

    // Al consultar desde una celda, el clic no termina su edición ni mueve el cursor.
    launcher.addEventListener('pointerdown',event=>{if (event.button===0) event.preventDefault();});
    launcher.addEventListener('focusin',event=>event.stopPropagation());
    launcher.addEventListener('click',event=>{
      event.stopPropagation();
      if (dialog.open || !w.ctx.isCurrentSpace()) return;
      underlying = launcher.closest('dialog[open]');
      previousFocus = underlying?.contains(document.activeElement) ? document.activeElement : launcher;
      caret = typeof previousFocus.selectionStart === 'number' ? {start:previousFocus.selectionStart,
        end:previousFocus.selectionEnd,direction:previousFocus.selectionDirection,value:previousFocus.value} : null;
      finished = false;
      expansion();
      dialog.showModal();
      launcher.setAttribute('aria-expanded','true');
      window.WorkStationChatBudget?.sync();
      w.renderChat();
      const target = window.matchMedia('(pointer: coarse)').matches ? dialog.querySelector('h2') : host.querySelector('textarea');
      target?.focus({preventScroll:true});
    });
    dialog.querySelector('[data-chat-widget-close]').onclick = () => close();
    expand.onclick = () => {
      if (underlying?.open) {
        dialog.toggleAttribute('data-expanded');
        expansion();
      } else {
        close(false);
        w.ctx.navigate('chat');
      }
    };
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    dialog.addEventListener('close',()=>finish(true));
    dialog.addEventListener('keydown',event=>{
      if (event.key !== 'Tab') return;
      const items = [...dialog.querySelectorAll('button,select,textarea,a[href],summary,[tabindex="0"]')]
        .filter(el=>!el.disabled && !el.closest('[hidden]') && el.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && first && (document.activeElement === first || document.activeElement === dialog.querySelector('h2'))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && last && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    });
    let backdropPressed = false;
    const outside = event => {
      if (event.target !== dialog) return false;
      const bounds = dialog.getBoundingClientRect();
      return event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom;
    };
    dialog.addEventListener('pointerdown',event=>{backdropPressed=outside(event);});
    dialog.addEventListener('click',event=>{
      if (backdropPressed && outside(event)) close();
      backdropPressed=false;
    });
    return w;
  }

  function update(view,ctx) {
    window.JChat.detach();
    window.WorkStationChatBudget?.setUser(ctx.user?.id || null);
    if (!ctx.user?.id) { reset(); return; }
    if (widget && (widget.ctx.user?.id !== ctx.user.id || widget.ctx.space?.id !== ctx.space?.id)) reset();
    if (!widget) widget = mount(ctx);
    widget.ctx = ctx;
    widget.page = view;
    widget.launcher.toggleAttribute('data-on-chat-page',view==='chat');
    if (widget.dialog.open) widget.renderChat();
  }

  window.JChatWidget = Object.freeze({update,reset});
})();
