// Shared video controls for the worksheets. Load it in the page's <head>, before
// navigation.js:   <script src="video-controls.js"></script>
//
// 1. Speed button
//    A small "1×" button in the top-right corner of every video (or the S key) doubles
//    every video's speed; click again for normal. The choice is remembered on later
//    visits and on other sheets. Each video keeps the speed the page sets for it
//    (data-playback-rate, data-fast-until and so on): the button doubles that.
//    Safari only plays smoothly up to 2× in all, so a video the page already plays
//    faster than 1× can jump about at double that in Safari.
//
// 2. Timing
//    Timed pauses and reveals listen for 'timeupdate', which the browser sends only about
//    four times a second (half a second late at double speed). While a video plays, one is
//    also sent on every frame, so they land on time at any speed.
//
// 3. Next only when the video has stopped
//    While a video on the page is playing, the pulsing logo on the right is hidden, and
//    the right arrow / space bar, swipe left and the touch-screen side arrow do nothing.
//    They come back when it pauses or ends. Looping background animations don't count,
//    but a looping video with pause points (data-pause-at or data-stop) does. The page buttons
//    in the bar at the bottom always work, as a way out.
//
// 4. Logos
//    data-logo on a video: the usual logo in its bottom-left corner.
//    data-logo="cover": an opaque logo laid exactly over one Manim drew into the film.
//
// The video elements themselves are left exactly as they are: the button and logos are
// laid over each video's picture and follow it if it moves or changes size.

(function () {
    'use strict';

    // ── 1. speed ──
    const KEY = 'insight-video-fast';
    let mult = 1;
    try { mult = localStorage.getItem(KEY) === '1' ? 2 : 1; } catch (e) {}

    // Scripts set playbackRate as usual; the video actually plays at that speed times the
    // button's multiplier, and reading playbackRate gives back the page's own speed
    // (if a browser won't allow this, the speed button is left out and everything else still works)
    const proto = HTMLMediaElement.prototype;
    let native = null;
    const base = new WeakMap();
    try {
        const d = Object.getOwnPropertyDescriptor(proto, 'playbackRate');
        if (d && d.get && d.set && d.configurable) {
            Object.defineProperty(proto, 'playbackRate', {
                configurable: true,
                get() { return base.has(this) ? base.get(this) : d.get.call(this); },
                set(v) { base.set(this, v); d.set.call(this, v * mult); }
            });
            native = d;
        }
    } catch (e) { native = null; }
    // load() puts a video back to its default speed
    document.addEventListener('loadstart', function (e) {
        const v = e.target;
        if (v.tagName !== 'VIDEO' || !native) return;
        base.set(v, v.defaultPlaybackRate);
        native.set.call(v, v.defaultPlaybackRate * mult);
    }, true);

    const tracked = []; // { video, btn, logo }

    function applySpeed() {
        if (native) document.querySelectorAll('video').forEach(function (v) {
            const b = base.has(v) ? base.get(v) : native.get.call(v);
            base.set(v, b);
            native.set.call(v, b * mult);
        });
        tracked.forEach(function (t) {
            const fast = mult === 2;
            t.btn.textContent = fast ? '2×' : '1×';
            t.btn.classList.toggle('fast', fast);
            t.btn.setAttribute('aria-pressed', fast ? 'true' : 'false');
            t.btn.title = fast ? 'Playing at double speed: click (or press S) for normal speed'
                               : 'Click (or press S) for double speed';
        });
    }
    function toggleSpeed() {
        mult = mult === 2 ? 1 : 2;
        try { localStorage.setItem(KEY, mult === 2 ? '1' : '0'); } catch (e) {}
        applySpeed();
    }

    // ── laying the button and logos over the picture ──
    // The picture's box inside the video element, relative to the element's offsetParent
    // (inside any border and padding, and allowing for letterboxing by object-fit: contain)
    function pictureBox(v) {
        const cs = getComputedStyle(v);
        const padL = parseFloat(cs.paddingLeft) || 0, padT = parseFloat(cs.paddingTop) || 0;
        const padR = parseFloat(cs.paddingRight) || 0, padB = parseFloat(cs.paddingBottom) || 0;
        let x = v.offsetLeft + v.clientLeft + padL, y = v.offsetTop + v.clientTop + padT;
        let w = v.clientWidth - padL - padR, h = v.clientHeight - padT - padB;
        if (v.videoWidth && v.videoHeight && w > 0 && h > 0 && cs.objectFit !== 'fill') {
            const ar = v.videoWidth / v.videoHeight;
            if (w / h > ar) { const pw = h * ar; x += (w - pw) / 2; w = pw; }
            else { const ph = w / ar; y += (h - ph) / 2; h = ph; }
        }
        return { x, y, w, h };
    }
    function place(t) {
        const v = t.video, parent = v.parentNode;
        if (!parent) return;
        // a video moved to another place (a page hand-over): its button and logo follow it
        [t.btn, t.logo].forEach(function (el) {
            if (el && el.parentNode !== parent) parent.appendChild(el);
        });
        if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
        const shown = v.offsetWidth > 0 && v.offsetHeight > 0 && getComputedStyle(v).display !== 'none';
        [t.btn, t.logo].forEach(function (el) { if (el) el.style.display = shown ? '' : 'none'; });
        if (!shown) return;
        // a video cross-fading in sits over the outgoing one: so do its button and logo
        const z = String(Math.max(3, (parseInt(getComputedStyle(v).zIndex, 10) || 0) + 1));
        const p = pictureBox(v);
        t.btn.style.zIndex = z;
        t.btn.style.left = (p.x + p.w - 8) + 'px';
        // On phones the Next icon sits in the screen's top-right corner, so the button
        // goes to the picture's bottom-right corner instead, out of its way
        const phone = document.body.classList.contains('touch-device') && window.matchMedia('(max-width: 600px)').matches;
        t.btn.style.top = (phone ? p.y + p.h - 8 - (t.btn.offsetHeight || 26) : p.y + 8) + 'px';
        if (t.logo) {
            t.logo.style.zIndex = z;
            if (t.logo.classList.contains('video-logo-cover')) {
                // Manim's logo: centred 7.89% across and 85.8% down, 8.3% of the width across
                const d = p.w * 0.0875;
                t.logo.style.width = d + 'px';
                t.logo.style.left = (p.x + p.w * 0.0789 - d / 2) + 'px';
                t.logo.style.top = (p.y + p.h * 0.858 - d / 2) + 'px';
            } else {
                const d = Math.max(28, Math.min(48, p.w * 0.09));
                t.logo.style.width = d + 'px';
                t.logo.style.left = (p.x + 8) + 'px';
                t.logo.style.top = (p.y + p.h - 8 - d) + 'px';
            }
        }
    }
    function placeAll() { tracked.forEach(place); }

    function track(v) {
        if (!native || v.closest('.no-video-controls') || v.hasAttribute('data-no-speed')) {
            trackTiming(v);
            return;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'speed-btn';
        btn.addEventListener('click', function (e) { e.stopPropagation(); e.preventDefault(); toggleSpeed(); btn.blur(); });
        let logo = null;
        if (v.hasAttribute('data-logo')) {
            logo = document.createElement('span');
            logo.className = v.dataset.logo === 'cover' ? 'video-logo-mark video-logo-cover' : 'video-logo-mark';
        }
        const t = { video: v, btn, logo };
        tracked.push(t);
        if (window.ResizeObserver) new ResizeObserver(function () { place(t); }).observe(v);
        ['loadedmetadata', 'play', 'playing', 'seeked'].forEach(function (ev) {
            v.addEventListener(ev, function () { place(t); });
        });
        place(t);
        trackTiming(v);
    }

    // ── 2. timing: a 'timeupdate' on every frame while it plays ──
    function trackTiming(v) {
        if (v.requestVideoFrameCallback) {
            let ticking = false;
            const tick = function () {
                if (v.paused || v.ended) { ticking = false; return; }
                v.dispatchEvent(new Event('timeupdate'));
                v.requestVideoFrameCallback(tick);
            };
            v.addEventListener('play', function () {
                if (!ticking) { ticking = true; v.requestVideoFrameCallback(tick); }
            });
        }
    }

    // ── 3. Next only when the video has stopped ──
    function videoPlaying() {
        // (a video shown full screen on a phone counts too)
        return Array.from(document.querySelectorAll('.page.active video, .lightbox-holder video')).some(function (v) {
            const background = v.loop && !v.hasAttribute('data-pause-at') && !v.hasAttribute('data-stop');
            return !v.paused && !v.ended && !background && v.offsetWidth > 0;
        });
    }
    function updatePlaying() {
        if (document.body) document.body.classList.toggle('video-playing', videoPlaying());
    }
    ['play', 'playing', 'pause', 'ended', 'emptied', 'abort'].forEach(function (ev) {
        document.addEventListener(ev, function (e) {
            if (e.target.tagName === 'VIDEO') { updatePlaying(); placeAll(); }
        }, true);
    });
    // Keys: runs before navigation.js's own handler (window capture comes first)
    window.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
        if (!typing && (e.key === 's' || e.key === 'S') && tracked.length && native) { e.preventDefault(); toggleSpeed(); return; }
        if (!typing && (e.key === ' ' || e.key === 'ArrowRight') && videoPlaying()) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }, true);
    // The pulsing logo, the touch-screen side arrow and the phone bottom bar's single arrow
    window.addEventListener('click', function (e) {
        if (!videoPlaying()) return;
        if (e.target.closest && e.target.closest('.nav-prompt, .side-nav-next, .touch-device #nextBtn')) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }, true);
    // Swipe left
    let touchX = 0, touchY = 0;
    window.addEventListener('touchstart', function (e) {
        touchX = e.changedTouches[0].clientX; touchY = e.changedTouches[0].clientY;
    }, { capture: true, passive: true });
    window.addEventListener('touchend', function (e) {
        const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
        if (dx < -50 && Math.abs(dx) > Math.abs(dy) && videoPlaying()) e.stopImmediatePropagation();
    }, { capture: true, passive: true });

    document.addEventListener('DOMContentLoaded', function () {
        document.querySelectorAll('.page video').forEach(function (v) {
            try { track(v); } catch (e) { console.error('video-controls:', e); }
        });
        try { applySpeed(); } catch (e) { console.error('video-controls:', e); }
        updatePlaying();
        window.addEventListener('resize', placeAll);
        // pages fade in and boxes reveal: settle positions once they have
        document.addEventListener('transitionend', placeAll, true);
        document.addEventListener('animationend', placeAll, true);
    });
})();
