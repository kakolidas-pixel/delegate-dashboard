/* @ds-bundle: {"format":4,"namespace":"Secretariat","components":[{"name":"ChamberDisplay"},{"name":"Console"},{"name":"DelegatePortal"},{"name":"Placard"},{"name":"Button"},{"name":"Gavel"},{"name":"TimeField"},{"name":"Ballot"},{"name":"Paper"},{"name":"Amendment"},{"name":"Pencil"},{"name":"Field"},{"name":"OrderBar"},{"name":"CommandLine"},{"name":"Queue"},{"name":"Notice"},{"name":"Glyphs"},{"name":"Motion"}]} */
(function () {
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var still = function () { return matchMedia('(prefers-reduced-motion: reduce)').matches; };

  // One state, one placard: every card is the same size, and the name's WIDTH axis changes to fill it.
  function fitOne(b) {
    var box = b.parentElement, room = box.clientWidth * 0.88;
    if (!room) return;
    var set = function (w) { b.style.setProperty('--fit', w); return b.offsetWidth; };
    b.style.setProperty('--track', '0px'); b.style.fontSize = '';
    var lo = 50, hi = 150;
    if (set(150) <= room) {
      var n = b.textContent.length, gap = (room - b.offsetWidth) / Math.max(1, n - 1);
      b.style.setProperty('--track', Math.min(gap, parseFloat(getComputedStyle(b).fontSize) * 0.12) + 'px');
      return;
    }
    if (set(50) > room) { b.style.fontSize = parseFloat(getComputedStyle(b).fontSize) * room / b.offsetWidth + 'px'; return; }
    for (var i = 0; i < 7; i++) { var m = (lo + hi) / 2; if (set(m) <= room) lo = m; else hi = m; }
    set(lo);
  }
  function fit(root) {
    var go = function () { (root || document).querySelectorAll('.placard .face>b,[data-fit]>b').forEach(fitOne); };
    go(); if (document.fonts) { document.fonts.load('750 40px "Anybody"').then(go, go); document.fonts.ready.then(go); }
  }

  function placard(name, posture, o) {
    o = o || {}; var tag = o.button ? 'button type="button"' : 'span';
    var said = { absent: 'absent', present: 'present', voting: 'present and voting', raised: 'placard raised', floor: 'has the floor' }[posture || 'present'];
    return '<' + tag + ' class="placard" data-posture="' + (posture || 'present') + '" data-name="' + esc(o.full || name) + '"' + (o.w ? ' style="--w:' + o.w + '"' : '') +
      (o.button ? '' : ' role="img"') + ' aria-label="' + esc(o.full || name) + ', ' + said + '"><span class="down">' + esc(name) + '</span><span class="face"><b>' + esc(name) + '</b></span></' + tag.split(' ')[0] + '>';
  }
  function setPosture(el, p) {
    el.dataset.posture = p;
    el.setAttribute('aria-label', el.dataset.name + ', ' + { absent: 'absent', present: 'present', voting: 'present and voting', raised: 'placard raised', floor: 'has the floor' }[p]);
  }

  // Two knocks. The first arms for four seconds, the second acts.
  function gavel(el, act) {
    var span = el.querySelector('span'), first = span.textContent, t;
    var rest = function () { el.dataset.knock = 0; span.textContent = first; };
    el.addEventListener('click', function () {
      clearTimeout(t);
      if (el.dataset.knock === '1') { el.dataset.knock = 2; span.textContent = el.dataset.done || 'Done'; if (act) act(); t = setTimeout(rest, 2200); }
      else if (el.dataset.knock !== '2') { el.dataset.knock = 1; span.textContent = el.dataset.again || 'Press again'; t = setTimeout(rest, 4000); }
    });
    el.addEventListener('blur', function () { if (el.dataset.knock === '1') { clearTimeout(t); rest(); } });
  }

  var clock = function (s) { var a = Math.abs(Math.ceil(s)); return (s <= -1 ? '+' : '') + Math.floor(a / 60) + ':' + String(a % 60).padStart(2, '0'); };
  // Draws one timer state. The server owns the time; call this with what it says.
  function paintTime(el, left, total, paused) {
    var final = left <= 15 && total > 15, over = left <= 0;
    el.dataset.phase = over ? 'over' : paused ? 'paused' : final ? 'final' : 'open';
    // At fifteen seconds the field refills in signal and drains once more.
    el.style.setProperty('--left', Math.max(0, final && !paused ? left / 15 : left / total));
    el.querySelectorAll('.digits').forEach(function (d) { d.textContent = clock(left); });
  }
  // Preview clock only.
  function runTime(el, total, from) {
    var left = from == null ? total : from, on = !still(), last = performance.now(), id;
    var tick = function (now) { if (!el.isConnected) return; if (on) left -= (now - last) / 1000; last = now; paintTime(el, left, total, !on && left > 0 && api.held); id = requestAnimationFrame(tick); };
    var api = { held: false, get left() { return left; }, set: function (v) { left = v; paintTime(el, left, total); }, toggle: function () { on = !on; api.held = !on; return on; }, stop: function () { cancelAnimationFrame(id); } };
    paintTime(el, left, total); id = requestAnimationFrame(tick); return api;
  }

  function knock(el) { el.classList.remove('knocked'); void el.offsetWidth; el.classList.add('knocked'); }
  function turn(stage, html) {
    var old = stage.firstElementChild, next = document.createElement('div');
    next.className = 'view'; next.innerHTML = html; next.style.cssText = 'position:absolute;inset:0';
    stage.appendChild(next); fit(next);
    if (old && !still()) { next.classList.add('turning'); setTimeout(function () { old.remove(); next.classList.remove('turning'); }, 660); } else if (old) old.remove();
    return next;
  }

  var P = '<path d="M3 20 5 7h14l2 13z" ', G = {
    present: P + 'fill="none" stroke="currentColor" stroke-width="2"/>',
    voting: P + 'fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.6 16h16.8L21 20H3z" fill="currentColor"/>',
    absent: '<path d="M2 20l2-3h16l2 3z" fill="currentColor"/>',
    raised: '<path d="M4 3h16v11H4z" fill="currentColor"/><path d="M5 21h14" stroke="currentColor" stroke-width="2"/>',
    paper: '<path d="M5 3h14v18H5z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 8h8M8 12h8M8 16h5" stroke="currentColor" stroke-width="2"/>',
    slip: '<path d="M3 8h18v8H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 12h9" stroke="currentColor" stroke-width="2"/>',
    cord: '<path d="M4 5v6c0 7 16-5 16 3v5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M1 5h6M17 19h6" stroke="currentColor" stroke-width="3"/>',
    chit: '<path d="M3 5h18v14H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 12h18" stroke="currentColor" stroke-width="2"/>',
    wall: '<path d="M2 4h20v13H2z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 21h8" stroke="currentColor" stroke-width="2"/>',
    blank: '<path d="M2 4h20v13H2z" fill="currentColor"/><path d="M8 21h8" stroke="currentColor" stroke-width="2"/>',
    hold: '<path d="M8 4v16M16 4v16" stroke="currentColor" stroke-width="4"/>',
    resume: '<path d="M6 3v18l14-9z" fill="currentColor"/>',
    gavel: '<path d="M4 9h12v6H4z" fill="currentColor"/><path d="M16 12h6M3 21h14" stroke="currentColor" stroke-width="3"/>',
    record: '<path d="M4 6h16M4 12h16M4 18h9" stroke="currentColor" stroke-width="2"/><path d="M17 18h3" stroke="currentColor" stroke-width="4"/>',
    pencil: '<path d="M4 20l1.500-5L16 4l4 4L9 18.500z" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2"/>'
  };
  function glyph(n, size) { return '<svg aria-hidden="true" width="' + (size || 24) + '" height="' + (size || 24) + '" viewBox="0 0 24 24" style="flex:none;vertical-align:middle">' + G[n] + '</svg>'; }
  window.Secretariat = { placard: placard, setPosture: setPosture, fit: fit, gavel: gavel, paintTime: paintTime, runTime: runTime, clock: clock, knock: knock, turn: turn, glyph: glyph, glyphs: Object.keys(G), esc: esc, still: still };
})();
