(() => {
  'use strict';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  document.querySelectorAll('[data-zelador-animation]').forEach(host => {
    const image = host.querySelector('img');
    if (!image) return;
    const name = 'zelador.me';
    const slot = document.createElement('span');
    slot.className = 'zelador-animated-slot';
    if (host.hasAttribute('aria-label')) slot.setAttribute('aria-hidden', 'true');
    else { slot.setAttribute('role', 'img'); slot.setAttribute('aria-label', name); }
    const lockup = document.createElement('span'); lockup.className = 'zelador-animated-lockup';
    lockup.setAttribute('aria-hidden', 'true');
    const symbol = image.cloneNode(); symbol.className = 'zelador-animated-symbol'; symbol.alt = '';
    const word = document.createElement('span'); word.className = 'zelador-animated-word';
    const letters = [...name].map((text,index) => {
      const letter = document.createElement('span'); letter.className = 'zelador-animated-letter' + (index >= 7 ? ' is-suffix' : '');
      const content = document.createElement('span'); content.textContent = text; letter.append(content); word.append(letter); return letter;
    });
    const underbar = document.createElement('span'); underbar.className = 'zelador-animated-underbar'; word.append(underbar);
    lockup.append(symbol, word); slot.append(lockup); host.replaceChildren(slot);
    const timers = new Set();
    let ended = false;
    function schedule(fn, delay) { const id = window.setTimeout(() => { timers.delete(id); fn(); }, delay); timers.add(id); }
    function reserveSpace() {
      const styles = getComputedStyle(host);
      const logoSize = parseFloat(styles.getPropertyValue('--animated-logo-size')) || 33;
      const gap = parseFloat(styles.getPropertyValue('--animated-gap')) || 9;
      const width = letters.reduce((sum,letter) => sum + letter.firstElementChild.getBoundingClientRect().width,0);
      slot.style.width = Math.ceil(logoSize + gap + width) + 'px';
    }
    function finish() {
      ended = true; timers.forEach(clearTimeout); timers.clear();
      lockup.classList.remove('is-playing');
      letters.forEach(letter => { letter.style.width = ''; letter.classList.add('is-visible'); });
      word.classList.add('is-started', 'is-finished'); reserveSpace();
    }
    function play() {
      reserveSpace();
      if (reducedMotion.matches) { finish(); return; }
      lockup.classList.add('is-playing');
      letters.forEach((letter,index) => schedule(() => {
        if (index === 0) word.classList.add('is-started');
        letter.classList.add('is-visible');
        letter.style.width = letter.firstElementChild.getBoundingClientRect().width + 'px';
      }, 740 + index * 75));
      schedule(() => word.classList.add('is-finished'), 740 + (letters.length - 1) * 75 + 200);
      schedule(finish, 2100);
    }
    play();
    // Alterações de fonte/tamanho não devem deixar letras cortadas ou deslocar a navegação.
    if (document.fonts) document.fonts.ready.then(() => { if (ended) reserveSpace(); });
    window.addEventListener('resize', () => { if (!ended) finish(); else reserveSpace(); }, {passive:true});
    reducedMotion.addEventListener('change', finish);
    window.addEventListener('pagehide', () => { timers.forEach(clearTimeout); timers.clear(); }, {once:true});
  });
})();
