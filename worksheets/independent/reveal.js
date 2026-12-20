// Block-by-block reveal for Insight Mathematics worksheets.
// MASTER COPY lives in static/shared/ - edit it there, then run `npm run sync:worksheets`.
// Load after navigation.js: it wraps showPage/changePage.
// Each Next press reveals the next block on the page, then moves to the next
// page once everything is showing.
//
// Revealed blocks fade in slowly and the page eases gently to show them.
//
// Optional extras, all switched on by markup:
//   Pages
//     data-no-reveal           on a .page: show everything at once
//     data-reveal-steps        on a .page: also reveal div.step one at a time
//   Blocks
//     .reveal-instant          shown straight away, not queued
//     data-scroll-top          scroll the block to the top of the screen, not the centre
//     .figure-reveal           revealed together with the block before it
//     <audio data-trigger="on-reveal"> inside a block: plays when the block is revealed
//   Image cross-fades
//     <div class="crossfade-step" data-cf-to="id" [data-cf-from="id"] [data-cf-duration="1.5s"]
//          [data-cf-from-duration] [data-cf-from-scale] [data-cf-box="id" data-cf-box-width="82%"
//          data-cf-box-duration]>  fades image #to in (and #from out) instead of showing itself
//   Pinned videos (see .sticky-video in worksheet-styles.css)
//     <div class="sticky-video"><figure><video ...></figure></div>
//                              keeps the video at the top while blocks scroll under it
//     data-pause-at="11 14"    on the video: pause at each time (s); Next resumes it
//                              (or jumps to the next pause if it is still playing)
//     .video-cue data-cue="11" on a block: revealed when the video reaches that time
//     data-start="47"          on the video: start (and loop back) there instead of 0
//     data-fast-until="30"     on the video: play at double speed until 30 s, then normal speed
//                              (data-fast-rate="3" for a different speed)
//     data-continue            on the next page's video: carry on without a blink. Same file:
//                              the playing video moves to the next page. Different file:
//                              it cross-fades (data-xfade="800" ms on that video, default 0).
(function () {
    'use strict';
    const ANIMATABLE = 'div.exercise, div.intro, div.key-concept, div.answer, div.nav-gated, div.crossfade-step, div.figure-reveal';
    let revealQueue = [];
    let goingBackward = false;

    const _origShowPage   = window.showPage;
    const _origChangePage = window.changePage;

    // ── gentle reveal: slow fade-in and eased scroll ──
    const SLOW_REVEAL_MS = 1000;   // fade-in length (matches .div-revealed-slow in worksheet-styles.css)
    const SLOW_SCROLL_MS = 1100;   // scroll length
    const SCROLL_BOTTOM_GAP = 80;  // matches html { scroll-padding-bottom }
    let slowScrollRaf = 0;
    const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    // block: 'center' | 'start' | 'end'. 'end' brings the block's bottom up to just above
    // the bottom of the screen, and only scrolls down if it isn't already fully in view.
    function slowScrollToShow(el, block) {
        cancelAnimationFrame(slowScrollRaf);
        const rect = el.getBoundingClientRect();
        const startY = window.scrollY;
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        let wanted;
        if (block === 'end') wanted = startY + rect.bottom - (window.innerHeight - SCROLL_BOTTOM_GAP);
        else if (block === 'start') wanted = startY + rect.top;
        else wanted = startY + rect.top + rect.height / 2 - window.innerHeight / 2;
        const targetY = Math.min(maxY, Math.max(0, wanted));
        if (block === 'end' ? targetY <= startY + 1 : Math.abs(targetY - startY) < 1) return;
        const t0 = performance.now();
        (function step(now) {
            const t = Math.min(1, (now - t0) / SLOW_SCROLL_MS);
            window.scrollTo(0, startY + (targetY - startY) * easeInOutCubic(t));
            if (t < 1) slowScrollRaf = requestAnimationFrame(step);
        })(t0);
    }
    // Let the reader take over: any manual scroll stops the animation
    ['wheel', 'touchstart'].forEach(ev => window.addEventListener(ev, () => cancelAnimationFrame(slowScrollRaf), { passive: true }));

    // ── image cross-fades ──
    // Remember each crossfade box's starting max-width so it can grow on reveal and reset on revisit
    document.querySelectorAll('.crossfade-step[data-cf-box]').forEach(function (step) {
        const boxEl = document.getElementById(step.dataset.cfBox);
        if (boxEl) boxEl.dataset.cfBaseWidth = boxEl.style.maxWidth;
    });

    function setCrossfadeState(page, revealed) {
        page.querySelectorAll('.crossfade-step[data-cf-to]').forEach(function (step) {
            const toEl = document.getElementById(step.dataset.cfTo);
            const fromEl = step.dataset.cfFrom ? document.getElementById(step.dataset.cfFrom) : null;
            const boxEl = step.dataset.cfBox ? document.getElementById(step.dataset.cfBox) : null;
            if (toEl) { toEl.style.transition = 'none'; toEl.style.opacity = revealed ? '1' : '0'; }
            if (fromEl) {
                fromEl.style.transition = 'none';
                fromEl.style.opacity = revealed ? '0' : '1';
                fromEl.style.transform = revealed ? `scale(${step.dataset.cfFromScale || '1'})` : 'scale(1)';
            }
            if (boxEl) {
                const width = revealed ? step.dataset.cfBoxWidth : boxEl.dataset.cfBaseWidth;
                if (width) { boxEl.style.transition = 'none'; boxEl.style.maxWidth = width; }
            }
        });
    }

    function runCrossfade(div) {
        const duration = div.dataset.cfDuration || '1.5s';
        const fromDuration = div.dataset.cfFromDuration || duration;
        const toEl = div.dataset.cfTo ? document.getElementById(div.dataset.cfTo) : null;
        const fromEl = div.dataset.cfFrom ? document.getElementById(div.dataset.cfFrom) : null;
        const fromScale = div.dataset.cfFromScale || null;
        const boxEl = div.dataset.cfBox ? document.getElementById(div.dataset.cfBox) : null;
        if (toEl) {
            toEl.style.transition = `opacity ${duration} ease`;
            toEl.offsetHeight; // force reflow so the transition registers before the change
            toEl.style.opacity = '1';
        }
        if (fromEl) {
            fromEl.style.transition = fromScale ? `opacity ${fromDuration} ease, transform ${fromDuration} ease` : `opacity ${fromDuration} ease`;
            fromEl.style.opacity = '0';
            if (fromScale) fromEl.style.transform = `scale(${fromScale})`;
        }
        if (boxEl && div.dataset.cfBoxWidth) {
            boxEl.style.transition = `max-width ${div.dataset.cfBoxDuration || duration} ease`;
            boxEl.offsetHeight;
            boxEl.style.maxWidth = div.dataset.cfBoxWidth;
        }
    }

    // ── audio ──
    function playOnRevealAudio(el) {
        const audio = el.querySelector('audio[data-trigger="on-reveal"]');
        if (!audio || !audioEnabled) return false;
        if (currentAudio && currentAudio !== audio) { currentAudio.pause(); currentAudio.currentTime = 0; }
        currentAudio = audio;
        audio.currentTime = 0;
        audio.play().catch(() => {});
        return true;
    }

    // Videos inside reveal blocks start when their block is revealed,
    // not when the page is first shown
    function playVideosIn(el) {
        el.querySelectorAll('video').forEach(v => {
            v.currentTime = 0;
            v.play().catch(() => {});
        });
    }

    // ── page set-up ──
    function initPageReveal(page, revealAll) {
        revealQueue = [];
        if (page.hasAttribute('data-no-reveal')) { return; }
        const selectorParts = [ANIMATABLE];
        if (page.hasAttribute('data-reveal-steps')) selectorParts.push('div.step');
        const animatable = Array.from(page.querySelectorAll(selectorParts.join(', ')))
            .filter(div => !div.classList.contains('reveal-instant'));
        animatable.forEach(div => div.classList.add(div.classList.contains('step') ? 'step-hidden' : 'div-hidden'));
        if (revealAll) {
            animatable.forEach(div => {
                div.classList.remove('div-hidden');
                div.classList.remove('step-hidden');
                playVideosIn(div);
            });
            setCrossfadeState(page, true);
            return;
        }
        setCrossfadeState(page, false);
        // .video-cue blocks are revealed by their video, not by the Next queue
        // (a cue block whose data-cue is still blank is revealed by Next instead)
        const hasCueTime = div => div.classList.contains('video-cue') &&
            (div.dataset.cue || '').trim() !== '' && !isNaN(Number(div.dataset.cue));
        const queued = animatable.filter(div => !hasCueTime(div));
        const hasVideoCues = !!page.querySelector('video[data-pause-at]');
        if (queued.length > 0 && !hasVideoCues) {
            queued[0].classList.remove('div-hidden');
            queued[0].classList.remove('step-hidden');
            revealQueue = queued.slice(1);
        } else {
            revealQueue = queued;
        }
    }

    function revealDiv(div) {
        // Crossfade sentinel: trigger the image transition instead of showing itself
        if (div.classList.contains('crossfade-step')) { runCrossfade(div); return; }

        div.classList.remove(div.classList.contains('step') ? 'step-hidden' : 'div-hidden');
        div.classList.add('div-revealed-slow');
        setTimeout(() => div.classList.remove('div-revealed-slow'), SLOW_REVEAL_MS + 50);
        playVideosIn(div);

        // display:contents blocks (nav-gated, steps inside an aligned-eq-block)
        // have no box of their own, so scroll to their first child instead
        const hasNoBox = getComputedStyle(div).display === 'contents';
        const scrollTarget = hasNoBox ? (div.firstElementChild || div) : div;
        // Under a pinned video, bring the block up to the bottom of the screen rather than
        // the centre (where it would sit behind the video)
        const page = div.closest('.page');
        const underStickyVideo = !!(page && page.querySelector('.sticky-video'));
        const block = div.hasAttribute('data-scroll-top') ? 'start' : (underStickyVideo ? 'end' : 'center');
        slowScrollToShow(scrollTarget, block);

        playOnRevealAudio(div);
    }

    function revealNextOrAdvance() {
        if (revealQueue.length > 0) {
            revealDiv(revealQueue.shift());
            // Reveal a paired figure-reveal together with the block before it
            if (revealQueue.length > 0 && revealQueue[0].classList.contains('figure-reveal')) {
                revealDiv(revealQueue.shift());
            }
        } else if (!continueVideoAdvance()) {
            _origChangePage(1);
        }
    }

    // ── fast-forward: data-fast-until ──
    // Read live from the element on every time update, so it also follows a carried video
    // onto the next page. Only videos it has sped up are put back to normal speed, so a
    // speed chosen with the video's own controls is otherwise left alone.
    function applyFastForward(e) {
        const v = e.target;
        if (!(v instanceof HTMLVideoElement)) return;
        const until = Number(v.dataset.fastUntil);
        const fast = !!until && v.currentTime < until;
        if (fast) {
            const rate = Number(v.dataset.fastRate) || 2;
            if (v.playbackRate !== rate) v.playbackRate = rate;
            v.dataset.fastOn = '1';
        } else if (v.dataset.fastOn) {
            v.playbackRate = 1;
            delete v.dataset.fastOn;
        }
    }
    ['timeupdate', 'play', 'seeked'].forEach(type => document.addEventListener(type, applyFastForward, true));

    // ── video pause points and cues ──
    let videoCue = null;

    function initVideoCues(page, revealAll) {
        if (videoCue) { cancelAnimationFrame(videoCue.raf); videoCue = null; }
        const video = page.querySelector('video[data-pause-at], video[data-start]');
        if (!video) return;
        // data-start: read live from the element, since a carried video swaps its attributes between pages
        const startOf = v => Number(v.dataset.start) || 0;
        if (startOf(video)) {
            video.addEventListener('loadedmetadata', function () { video.currentTime = startOf(video); }, { once: true });
            if (!video.dataset.startBound) {
                video.dataset.startBound = '1';
                video.addEventListener('timeupdate', function () {
                    const s = startOf(video);
                    if (s && video.currentTime < s - 0.5) video.currentTime = s;
                });
            }
        }
        const points = (video.dataset.pauseAt || '').split(/[\s,]+/).filter(Boolean).map(Number)
            .filter(n => !isNaN(n)).sort((a, b) => a - b);
        if (revealAll) {
            if (!points.length) return;
            // Coming back to the page: show the final paused frame
            video.addEventListener('loadedmetadata', function () {
                video.pause();
                video.currentTime = points[points.length - 1];
            }, { once: true });
            return;
        }
        // Cue blocks still to reveal, in time order (any time, not only pause points)
        const reveals = Array.from(page.querySelectorAll('.video-cue[data-cue]'))
            .filter(div => div.dataset.cue.trim() !== '')
            .map(div => ({ div, time: Number(div.dataset.cue) }))
            .filter(r => !isNaN(r.time))
            .sort((a, b) => a.time - b.time);
        const cue = { video, page, points, reveals, waiting: false, raf: 0 };
        videoCue = cue;
        (function tick() {
            if (videoCue !== cue) return;
            if (!cue.waiting && cue.points.length && video.currentTime >= cue.points[0]) {
                pauseAtNextCue(cue);
            } else {
                revealCuesUpTo(cue, video.currentTime);
            }
            cue.raf = requestAnimationFrame(tick);
        }());
    }

    function pauseAtNextCue(cue) {
        const t = cue.points.shift();
        cue.video.pause();
        cue.video.currentTime = t;
        cue.waiting = true;
        revealCuesUpTo(cue, t);
    }

    function revealCuesUpTo(cue, t) {
        while (cue.reveals.length && cue.reveals[0].time <= t + 0.001) {
            revealDiv(cue.reveals.shift().div);
        }
    }

    // Returns true if the Next press was used by the video
    function advanceVideoCue() {
        if (!videoCue || !videoCue.points.length) return false;
        if (videoCue.waiting) {
            videoCue.waiting = false;
            videoCue.video.play().catch(() => {});
        } else if (videoCue.video.paused || videoCue.video.ended) {
            // stopped somewhere other than a pause point: carry on playing
            videoCue.video.play().catch(() => {});
        }
        // while it plays, Next does nothing: it waits for the next pause point
        return true;
    }

    // ── video hand-over between pages ──
    const XFADE_DEFAULT = 0; // ms for a cross-fade between different videos (override with data-xfade)
    const CARRIED_ATTRS = ['id', 'data-pause-at', 'data-start', 'data-fast-until', 'data-fast-rate', 'data-continue', 'data-xfade', 'controls', 'loop'];
    const baseSrc = v => { const s = v.querySelector('source'); return ((s && s.getAttribute('src')) || v.getAttribute('src') || v.getAttribute('data-src') || '').replace(/[?#].*$/, ''); };

    function swapVideos(a, b) {
        const mark = document.createComment('');
        a.replaceWith(mark);
        b.replaceWith(a);
        mark.replaceWith(b);
        CARRIED_ATTRS.forEach(function (name) {
            const av = a.getAttribute(name), bv = b.getAttribute(name);
            if (bv === null) a.removeAttribute(name); else a.setAttribute(name, bv);
            if (av === null) b.removeAttribute(name); else b.setAttribute(name, av);
        });
    }

    function fadeOutTextOf(page) {
        const others = Array.from(page.children).filter(el => !el.classList.contains('sticky-video'));
        others.forEach(el => { el.style.transition = 'opacity ' + FADE + 'ms ease'; el.style.opacity = '0'; });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return function restore() { others.forEach(el => { el.style.transition = ''; el.style.opacity = ''; }); };
    }

    function showWithoutPageFade(to, nextNum) {
        window.showPage(nextNum);
        to.style.transition = 'none'; // no page fade-in: the video is already showing
        to.style.opacity = '1';
    }

    // A still of a video's current frame, taken just before it moves to the next page.
    // The browser can take a frame or so to paint a video in its new place, which shows
    // as a blink; the still covers it until the video has drawn itself again.
    function takeStill(video) {
        if (!video || !video.videoWidth) return null;
        const c = document.createElement('canvas');
        c.width = video.videoWidth; c.height = video.videoHeight;
        try { c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); } catch (e) { return null; }
        c.style.cssText = 'position:absolute;pointer-events:none;z-index:2;';
        return c;
    }
    function coverUntilDrawn(video, still) {
        if (!still || !video.parentNode) return;
        const parent = video.parentNode;
        if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
        // over the picture itself, allowing for padding and letterboxing (object-fit: contain)
        const cs = getComputedStyle(video);
        const padL = parseFloat(cs.paddingLeft) || 0, padT = parseFloat(cs.paddingTop) || 0;
        let x = video.offsetLeft + video.clientLeft + padL, y = video.offsetTop + video.clientTop + padT;
        let w = video.clientWidth - padL - (parseFloat(cs.paddingRight) || 0);
        let h = video.clientHeight - padT - (parseFloat(cs.paddingBottom) || 0);
        const ar = still.width / still.height;
        if (w / h > ar) { const pw = h * ar; x += (w - pw) / 2; w = pw; } else { const ph = w / ar; y += (h - ph) / 2; h = ph; }
        Object.assign(still.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', borderRadius: cs.borderRadius });
        parent.appendChild(still);
        // Remove it once the video has drawn two frames of its own, and not before 100 ms
        const t0 = performance.now();
        let done = false;
        function remove() {
            if (done) return; done = true;
            const wait = Math.max(0, 100 - (performance.now() - t0));
            setTimeout(() => requestAnimationFrame(() => still.remove()), wait);
        }
        if (video.requestVideoFrameCallback) {
            video.requestVideoFrameCallback(() => video.requestVideoFrameCallback(remove));
        } else {
            video.addEventListener('timeupdate', remove, { once: true });
        }
        setTimeout(remove, 800);
    }

    // Returns true if it has taken over the move to the next page
    function continueVideoAdvance() {
        if (transitioning) return true;
        const from = document.querySelector('.page.active');
        const nextNum = currentPage + 1;
        const to = document.getElementById('page-' + nextNum);
        if (!from || !to) return false;
        const fromV = from.querySelector('.sticky-video video');
        const toV = to.querySelector('.sticky-video video[data-continue]');
        if (!fromV || !toV) return false;
        if (baseSrc(fromV) !== baseSrc(toV)) return crossfadeVideoAdvance(from, to, nextNum, fromV, toV);

        // Same file: move the playing video into the next page
        transitioning = true;
        const restore = fadeOutTextOf(from);
        setTimeout(function () {
            transitioning = false;
            restore();
            const still = takeStill(fromV);
            swapVideos(fromV, toV);
            fromV.setAttribute('data-carried', ''); // tells navigation.js not to reload it
            showWithoutPageFade(to, nextNum);
            coverUntilDrawn(fromV, still);
            fromV.play().catch(() => {});
        }, FADE);
        return true;
    }

    // Different file: load the incoming video, lay it over the outgoing one and fade it in,
    // then hand it to the next page already playing
    function crossfadeVideoAdvance(from, to, nextNum, fromV, toV) {
        transitioning = true;
        const restore = fadeOutTextOf(from);
        const xfade = toV.hasAttribute('data-xfade') ? Number(toV.dataset.xfade) || 0 : XFADE_DEFAULT;

        // Use the copy preloaded while the previous page was showing, or load it now
        // (either way navigation.js will be told not to reload it)
        const preloaded = toV.dataset.preloaded === '1';
        delete toV.dataset.preloaded;
        if (!preloaded) loadFresh(toV);

        // No cross-fade: leave the incoming video where it is (moving a video makes Safari
        // blank it for a moment). A still of the outgoing frame covers it while the pages
        // swap, and it starts playing underneath.
        if (!xfade) {
            let swapped = false;
            const swapNow = function () {
                if (swapped) return;
                swapped = true;
                const start = Number(toV.dataset.start) || 0;
                if (Math.abs(toV.currentTime - start) > 0.05) toV.currentTime = start;
                const still = takeStill(fromV);
                transitioning = false;
                restore();
                toV.setAttribute('data-carried', ''); // tells navigation.js not to reload it
                showWithoutPageFade(to, nextNum);
                coverUntilDrawn(toV, still);
                toV.play().catch(() => {});
            };
            // HAVE_CURRENT_DATA or better: a frame is ready to show
            if (toV.readyState >= 2) swapNow();
            else toV.addEventListener('loadeddata', swapNow, { once: true });
            setTimeout(swapNow, 5000); // don't hang for ever if the video never loads
            return true;
        }

        // Lay it over the outgoing video, invisible to start with
        const home = toV.parentNode, homeNext = toV.nextSibling;
        toV.classList.add('xfade-overlay');
        toV.style.transition = 'none';
        toV.style.opacity = '0';
        fromV.closest('figure').appendChild(toV);

        let started = false;
        function begin() {
            if (started) return;
            started = true;
            const start = Number(toV.dataset.start) || 0;
            if (Math.abs(toV.currentTime - start) > 0.05) toV.currentTime = start;
            toV.play().catch(() => {});
            toV.offsetHeight; // force reflow so the fade registers
            toV.style.transition = 'opacity ' + xfade + 'ms ease';
            toV.style.opacity = '1';
            setTimeout(finish, xfade);
        }
        function finish() {
            transitioning = false;
            restore();
            const still = takeStill(toV);
            home.insertBefore(toV, homeNext);
            toV.classList.remove('xfade-overlay');
            toV.style.transition = '';
            toV.style.opacity = '';
            toV.setAttribute('data-carried', ''); // tells navigation.js not to reload it
            showWithoutPageFade(to, nextNum);
            coverUntilDrawn(toV, still);
        }
        // HAVE_CURRENT_DATA or better: a frame is ready to show
        if (toV.readyState >= 2) begin();
        else toV.addEventListener('loadeddata', begin, { once: true });
        setTimeout(begin, 5000); // don't hang for ever if the video never loads
        return true;
    }

    function loadFresh(video) {
        let source = video.querySelector('source');
        if (!source && !video.hasAttribute('src') && video.hasAttribute('data-src')) {
            source = document.createElement('source');
            source.type = 'video/mp4';
            video.appendChild(source);
        }
        const fresh = baseSrc(video) + '?cb=' + (window.VIDEO_CB || Date.now());
        if (source) source.setAttribute('src', fresh); else video.setAttribute('src', fresh);
        video.load();
    }

    // Start loading the next page's other videos in the background, so they are ready
    // when the page is shown. Videos with data-src are not loaded at all until then,
    // so a sheet with many videos doesn't download them all at once when it opens.
    function warmNextPageVideos(pageNum) {
        const from = document.getElementById('page-' + pageNum);
        const to = document.getElementById('page-' + (pageNum + 1));
        if (!to) return;
        const fromV = from && from.querySelector('.sticky-video video');
        to.querySelectorAll('video').forEach(function (v) {
            if (v.dataset.preloaded === '1') return;
            const base = baseSrc(v);
            if (!base) return;
            const s = v.querySelector('source');
            if (!s && !v.hasAttribute('data-src')) return; // src-attribute videos rely on autoplay
            const cur = (s && s.getAttribute('src')) || v.getAttribute('src') || '';
            if (cur.indexOf('cb=') !== -1) return; // already loaded during this visit
            // a continuing video takes over the playing one, so it needs no loading
            if (v.hasAttribute('data-continue') && fromV && baseSrc(fromV) === base) return;
            v.autoplay = false; // showPage plays it when its page appears
            v.preload = 'auto';
            loadFresh(v);
        });
    }

    // While a page is showing, quietly load the next page's hand-over video (if it is a
    // different file), paused at its start, so the hand-over can happen without a gap
    function preloadNextVideo(pageNum) {
        const from = document.getElementById('page-' + pageNum);
        const to = document.getElementById('page-' + (pageNum + 1));
        if (!from || !to) return;
        const fromV = from.querySelector('.sticky-video video');
        const toV = to.querySelector('.sticky-video video[data-continue]');
        if (!fromV || !toV || baseSrc(fromV) === baseSrc(toV)) return;
        toV.autoplay = false; // stay paused until the hand-over plays it
        toV.preload = 'auto';
        loadFresh(toV);
        toV.dataset.preloaded = '1';
        const start = Number(toV.dataset.start) || 0;
        if (start) toV.addEventListener('loadedmetadata', function () { toV.currentTime = start; }, { once: true });
    }

    // ── navigation hooks ──
    window.showPage = function (pageNum, revealAll) {
        _origShowPage(pageNum);
        const page = document.getElementById('page-' + pageNum);
        if (page) {
            const wasRevealing = revealAll || goingBackward;
            initPageReveal(page, wasRevealing);
            initVideoCues(page, wasRevealing);
            // Going backward (everything shown at once): if the page has no page-level
            // audio playing, play its first on-reveal audio so it isn't silent
            if (wasRevealing && !currentAudio) playOnRevealAudio(page);
            preloadNextVideo(pageNum);
            warmNextPageVideos(pageNum);
        }
        goingBackward = false;
    };

    window.changePage = function (delta) {
        if (delta > 0) {
            if (advanceVideoCue()) return;
            revealNextOrAdvance();
        } else {
            goingBackward = true;
            _origChangePage(delta);
        }
    };
}());
