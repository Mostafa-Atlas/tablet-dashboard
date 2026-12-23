const DisplayTabs = (() => {
  const deck = document.getElementById('display-deck');
  const views = ['dashboard', 'chatgpt'];
  const tabs = views.map(view => document.getElementById(`${view}-tab`));
  const panels = views.map(view => document.getElementById(`${view}-panel`));
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let active = 0;
  let finishTransition;
  let motionReady;
  let gesture;

  function updateHash(view) {
    const hash = view === 'chatgpt' ? '#chatgpt' : '';
    if (location.hash === hash || (hash === '' && location.hash !== '#chatgpt')) return;
    history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  }

  function select(view, focus = false) {
    const index = views.indexOf(view);
    if (index < 0) return Promise.resolve(false);
    if (index === active) {
      if (focus) tabs[index].focus({ preventScroll: true });
      return motionReady || Promise.resolve(true);
    }

    finishTransition?.(false);
    const outgoing = panels[active];
    const incoming = panels[index];
    const moveFocus = focus || outgoing.contains(document.activeElement);
    deck.dataset.direction = index > active ? 'forward' : 'back';
    active = index;
    incoming.hidden = false;
    incoming.inert = false;
    incoming.removeAttribute('aria-hidden');
    for (const [position, tab] of tabs.entries()) {
      tab.setAttribute('aria-selected', String(position === active));
      tab.tabIndex = position === active ? 0 : -1;
    }
    if (moveFocus) tabs[index].focus({ preventScroll: true });
    outgoing.inert = true;
    outgoing.setAttribute('aria-hidden', 'true');
    document.documentElement.scrollTop = 0;
    updateHash(view);

    if (reducedMotion.matches) {
      outgoing.hidden = true;
      return Promise.resolve(true);
    }

    motionReady = new Promise(resolve => {
      const onAnimation = event => { if (event.target === incoming) finishTransition?.(true); };
      const timeout = setTimeout(() => finishTransition?.(true), 330);
      finishTransition = complete => {
        clearTimeout(timeout);
        incoming.removeEventListener('animationend', onAnimation);
        outgoing.hidden = true;
        delete outgoing.dataset.motion;
        delete incoming.dataset.motion;
        finishTransition = null;
        motionReady = null;
        resolve(complete);
      };
      incoming.addEventListener('animationend', onAnimation);
      outgoing.dataset.motion = 'leave';
      incoming.dataset.motion = 'enter';
    });
    return motionReady;
  }

  for (const [index, tab] of tabs.entries()) tab.onclick = () => select(views[index]);
  document.getElementById('display-tabs').addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') select(views[1 - active], true);
    else if (event.key === 'Home') select(views[0], true);
    else if (event.key === 'End') select(views[1], true);
    else return;
    event.preventDefault();
  });

  deck.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || !event.isPrimary || event.target.closest('button,a,input,textarea,select,.response-body,pre')) return;
    gesture = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
  });
  deck.addEventListener('pointercancel', () => { gesture = null; });
  deck.addEventListener('pointerup', event => {
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture = null;
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) select(dx < 0 ? 'chatgpt' : 'dashboard');
  });

  const selectByHash = () => select(location.hash === '#chatgpt' ? 'chatgpt' : 'dashboard');
  window.addEventListener('hashchange', selectByHash);
  if (location.hash === '#chatgpt') selectByHash();
  return { select };
})();
