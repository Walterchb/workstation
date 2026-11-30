/* Dictado del navegador. El único consumidor del micrófono es el reconocedor. */
(() => {
  'use strict';

  let active = null;

  function supported() {
    return window.isSecureContext !== false && typeof (window.SpeechRecognition || window.webkitSpeechRecognition) === 'function';
  }

  function keyboardHint() {
    const platform = window.navigator?.userAgentData?.platform || window.navigator?.platform || '';
    return /win/i.test(platform)
      ? 'También puedes dictar en el cuadro de texto con Windows + H.'
      : 'También puedes usar el dictado del teclado en el cuadro de texto.';
  }

  function errorMessage(code) {
    switch (code) {
      case 'insecure': return 'Abre Workance mediante HTTPS para usar el micrófono.';
      case 'unsupported': return 'Este navegador no ofrece reconocimiento de voz. ' + keyboardHint();
      case 'not-allowed': return 'El navegador no permitió el dictado. Revisa el permiso de micrófono para Workance. ' + keyboardHint();
      case 'service-not-allowed': {
        const hint = /Apple/i.test(window.navigator?.vendor || '') ? ' Comprueba que Siri esté activado.' : '';
        return 'El navegador no permitió acceder a su servicio de dictado.' + hint + ' ' + keyboardHint();
      }
      case 'audio-capture': return 'No se pudo acceder al micrófono. Comprueba que esté conectado y habilitado.';
      case 'no-speech': return 'No se detectaron palabras. Puedes volver a dictar.';
      case 'network': return 'No se pudo conectar con el servicio de dictado del navegador. ' + keyboardHint();
      case 'language-not-supported': return 'El servicio de dictado no tiene disponible el español. ' + keyboardHint();
      case 'timeout': return 'El navegador no inició el dictado. Revisa el permiso del micrófono e inténtalo otra vez.';
      default: return 'El dictado se interrumpió. ' + keyboardHint();
    }
  }

  function resultText(results) {
    // Los resultados provisionales pueden ser reemplazados o retirados por el navegador.
    const parts = Array.from(results, result => (result[0]?.transcript || '').trim()).filter(Boolean);
    return parts.join(' ').replace(/\s+([,.;:!?…])/g, '$1');
  }

  function start(callbacks = {}) {
    active?.cancel();
    let recognizer;
    let ended = false, stopping = false, sound = false, speaking = false;
    let text = '', watchdog, pulse;
    const session = {stop, cancel};
    active = session;

    function notify(name, value) {
      queueMicrotask(() => {
        if (!ended) callbacks[name]?.(value);
      });
    }

    function finish(error = '', cancelled = false, abort = false) {
      if (ended) return;
      ended = true;
      clearTimeout(watchdog);
      clearTimeout(pulse);
      if (active === session) active = null;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', cancel);
      if (recognizer) {
        recognizer.onresult = recognizer.onerror = recognizer.onend = recognizer.onstart = null;
        recognizer.onspeechstart = recognizer.onspeechend = recognizer.onsoundstart = recognizer.onsoundend = null;
        if (abort) {
          try { recognizer.abort(); } catch { /* El servicio ya terminó. */ }
        }
      }
      const outcome = {text:cancelled ? '' : text, error, cancelled};
      queueMicrotask(() => callbacks.onEnd?.(outcome));
    }

    function cancel() {
      finish('', true, true);
    }

    function onVisibility() {
      if (document.hidden) cancel();
    }

    function stop() {
      if (ended || stopping) return;
      stopping = true;
      clearTimeout(watchdog);
      clearTimeout(pulse);
      notify('onLevel', 0);
      notify('onState', 'stopping');
      const accept = () => finish(text ? '' : errorMessage('no-speech'), false, true);
      watchdog = setTimeout(accept, 3500);
      try { recognizer.stop(); } catch { accept(); }
    }

    function level() {
      if (!stopping) notify('onLevel', speaking ? 1 : sound ? 0.35 : 0);
    }

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', cancel);
    if (!supported()) {
      finish(errorMessage(window.isSecureContext === false ? 'insecure' : 'unsupported'));
      return session;
    }

    try {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      recognizer = new Recognition();
      recognizer.lang = 'es-PE';
      recognizer.continuous = true;
      recognizer.interimResults = true;
      recognizer.onstart = () => {
        if (stopping) return;
        clearTimeout(watchdog);
        notify('onState', 'listening');
      };
      recognizer.onsoundstart = () => { sound = true; level(); };
      recognizer.onsoundend = () => { sound = false; speaking = false; level(); };
      recognizer.onspeechstart = () => { speaking = true; level(); };
      recognizer.onspeechend = () => { speaking = false; level(); };
      recognizer.onresult = event => {
        const next = resultText(event.results);
        if (next === text) return;
        text = next;
        notify('onText', text);
        if (text && !stopping && !speaking) {
          // Algunos motores sólo notifican palabras, sin los eventos de inicio y fin de voz.
          notify('onLevel', 1);
          clearTimeout(pulse);
          pulse = setTimeout(level, 420);
        }
      };
      recognizer.onerror = event => {
        const stoppedWithText = text && (event.error === 'no-speech' || (stopping && event.error === 'aborted'));
        finish(stoppedWithText ? '' : errorMessage(event.error), false, true);
      };
      recognizer.onend = () => finish(text ? '' : errorMessage('no-speech'));
      notify('onState', 'starting');
      // Safari necesita que start() se invoque desde la acción que pulsó la persona.
      watchdog = setTimeout(() => finish(errorMessage('timeout'), false, true), 60000);
      recognizer.start();
    } catch (error) {
      const denied = ['NotAllowedError','SecurityError'].includes(error?.name);
      finish(errorMessage(denied ? 'not-allowed' : 'unavailable'), false, true);
    }
    return session;
  }

  window.WorkanceDictation = {supported, start};
})();
