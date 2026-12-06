/* Realism v56.1 mobile helper: auto full screen, landscape lock, browser-bar hiding, iOS Add to Home Screen tip. */
(function(){
  'use strict';
  var ua = navigator.userAgent || '';
  var isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  var isMobile = isTouch && (/Android|iPhone|iPad|iPod|Mobile|CrOS/i.test(ua) || Math.min(screen.width, screen.height) < 820);
  var isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var standalone = (window.matchMedia && matchMedia('(display-mode: fullscreen)').matches) ||
                   (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var root = document.documentElement;
  if (isMobile) root.classList.add('rr-mobile');
  if (isIOS) root.classList.add('rr-ios');
  if (standalone) root.classList.add('rr-standalone');

  // Real viewport height (works around 100vh including the browser bars).
  function setVh(){
    var h = (window.visualViewport ? window.visualViewport.height : window.innerHeight);
    root.style.setProperty('--rr-vh', (h * 0.01) + 'px');
    root.style.setProperty('--rr-h', h + 'px');
  }
  setVh();
  window.addEventListener('resize', setVh);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', setVh);
  window.addEventListener('orientationchange', function(){ setTimeout(setVh, 250); setTimeout(hideBars, 400); });

  // Older mobile browsers hide the URL bar after a 1px scroll.
  function hideBars(){
    if (!isMobile || isFs()) return;
    try { window.scrollTo(0, 1); } catch(e){}
  }
  function isFs(){ return !!(document.fullscreenElement || document.webkitFullscreenElement); }

  function goFullscreen(){
    if (!isMobile || isFs()) return;
    var el = document.documentElement;
    var req = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen || el.msRequestFullscreen;
    if (req) {
      try {
        var p = req.call(el, { navigationUI: 'hide' });
        if (p && p.then) p.then(lockLandscape).catch(function(){});
        else lockLandscape();
      } catch(e){}
    }
    hideBars();
  }
  function lockLandscape(){
    try {
      if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function(){});
    } catch(e){}
  }
  // Browsers only allow full screen from a user gesture, so arm it on every touch until it sticks.
  function onGesture(){ goFullscreen(); }
  if (isMobile) {
    document.addEventListener('touchend', onGesture, { passive: true });
    document.addEventListener('click', onGesture, { passive: true });
    document.addEventListener('fullscreenchange', function(){ root.classList.toggle('rr-fs', isFs()); setVh(); });
    document.addEventListener('webkitfullscreenchange', function(){ root.classList.toggle('rr-fs', isFs()); setVh(); });
    // Stop pinch / double-tap zoom and pull-to-refresh from stealing game input.
    document.addEventListener('gesturestart', function(e){ e.preventDefault(); });
    var lastTap = 0;
    document.addEventListener('touchend', function(e){
      var now = Date.now();
      if (now - lastTap < 300 && e.target && e.target.tagName === 'CANVAS') e.preventDefault();
      lastTap = now;
    }, { passive: false });
    window.addEventListener('load', function(){ setTimeout(hideBars, 100); });
  }

  // iOS Safari can't go true full screen: show a one-time Add to Home Screen tip.
  function iosTip(){
    if (!isIOS || standalone) return;
    try { if (localStorage.getItem('rr_ios_tip_v55')) return; } catch(e){}
    var d = document.createElement('div');
    d.id = 'rr-ios-tip';
    d.innerHTML = '<b>Play full screen</b><br>Tap <span class="rr-share">Share</span> then <b>Add to Home Screen</b>, and open Realism RP from your home screen.<button type="button">Got it</button>';
    document.body.appendChild(d);
    d.querySelector('button').addEventListener('click', function(ev){
      ev.stopPropagation();
      try { localStorage.setItem('rr_ios_tip_v55', '1'); } catch(e){}
      d.parentNode && d.parentNode.removeChild(d);
    });
    setTimeout(function(){ if (d.parentNode) d.parentNode.removeChild(d); }, 15000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iosTip); else iosTip();

  window.RealismMobile = { isMobile: isMobile, isIOS: isIOS, fullscreen: goFullscreen, standalone: standalone };
  if (isMobile) console.log('[Realism] mobile helper v56.1 ready (ios=' + isIOS + ', standalone=' + standalone + ')');
})();
