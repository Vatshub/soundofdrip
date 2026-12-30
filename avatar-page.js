// THE AVATAR BUBBLE'S MANNERS ON A PAGE (used by all five pages of the site)
// avatar-bubble.js is the bubble itself. This small file only makes the PAGE behave around it:
//   1. When a visitor presses CALL, everything on the page that makes sound goes quiet.
//      Otherwise the avatar would hear the site's music through the visitor's microphone.
//   2. When "Talk to my AI avatar" is pressed inside a slide-up sheet, the sheet closes first.
//      A sheet lies on top of the bubble, so the bubble would open unseen behind it.
// It must be loaded BEFORE avatar-bubble.js, so that it hears each click first.
(() => {
  'use strict';

  // 1. Silence. Each step is skipped when a page does not have that kind of sound.
  function hushThePage() {
    // The site's own music: its Sound button shows "on", so press it to switch it off.
    const sound = document.getElementById('sound');
    if (sound && sound.getAttribute('aria-pressed') === 'true') sound.click();
    // The home page's other players (beat pads, cassette, clips): its own rule "one voice at a time" stops them all.
    try { if (typeof claimVoice === 'function') claimVoice(null); } catch (_) { /* a page without that rule */ }
    // Any video still speaking: press its own sound button, so the button tells the truth, then make sure.
    document.querySelectorAll('video').forEach((video) => {
      if (video.muted) return;
      const button = video.parentElement && video.parentElement.querySelector('button[aria-pressed="true"]');
      if (button) button.click();
      video.muted = true;
    });
  }

  document.addEventListener('click', (event) => {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    if (target.closest('#sod-avatar .av-callpad')) { hushThePage(); return; }

    // 2. A "Talk to my AI avatar" button inside a sheet: close the sheet. Then the bubble, which hears
    // the same click a moment later, opens. If the bubble's file did not load, or the visitor holds
    // Ctrl, Cmd or Shift, nothing is done here and the link simply goes to its own address (WhatsApp).
    const opener = target.closest('[data-sod-avatar-open]');
    if (!opener || typeof SodAvatar === 'undefined') return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const sheet = opener.closest('.hs');
    const closer = sheet && sheet.querySelector('[data-hs-close]');
    if (closer) closer.click();
  }, true);
})();
