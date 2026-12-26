// One cache-buster per visit: a re-rendered video is fetched fresh on the next visit,
// but within a visit each video is downloaded once and then reused from the cache
var VIDEO_CB = window.VIDEO_CB || (window.VIDEO_CB = Date.now());

// Slow, eased scrolling on every sheet (the same feel as reveal.js's slowScrollToShow):
// any smooth scrollIntoView or element.scrollTo call made by a sheet's own script glides
// over SLOW_SCROLL_MS with an ease in and out, instead of the browser's quick smooth
// scroll. It scrolls the nearest scrolling box (e.g. a qa-scroll area under a pinned
// figure), or the window. Instant scrolls are left alone, and any manual scroll by the
// reader stops the glide.
(function () {
    'use strict';
    const SLOW_SCROLL_MS = 1100;
    const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const running = new Map(); // scroller -> animation frame id

    function stopAll() { running.forEach(id => cancelAnimationFrame(id)); running.clear(); }
    ['wheel', 'touchstart'].forEach(ev => window.addEventListener(ev, stopAll, { passive: true }));

    function glide(scroller, targetTop) {
        const isWin = scroller === window;
        const startTop = isWin ? window.scrollY : scroller.scrollTop;
        const maxTop = isWin
            ? Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
            : Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const target = Math.min(maxTop, Math.max(0, targetTop));
        if (running.has(scroller)) cancelAnimationFrame(running.get(scroller));
        if (Math.abs(target - startTop) < 1) { running.delete(scroller); return; }
        const t0 = performance.now();
        (function step(now) {
            const t = Math.min(1, (now - t0) / SLOW_SCROLL_MS);
            const y = startTop + (target - startTop) * easeInOutCubic(t);
            if (isWin) window.scrollTo(0, y); else scroller.scrollTop = y;
            if (t < 1) running.set(scroller, requestAnimationFrame(step));
            else running.delete(scroller);
        })(t0);
    }

    // Every box between the element and the window that can scroll vertically, innermost
    // first, then the window (like the browser's own scrollIntoView)
    function scrollersOf(el) {
        const list = [];
        for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
            const oy = getComputedStyle(p).overflowY;
            if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) list.push(p);
        }
        list.push(window);
        return list;
    }

    const nativeScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (opts) {
        if (!opts || typeof opts !== 'object' || opts.behavior !== 'smooth') {
            return nativeScrollIntoView.apply(this, arguments);
        }
        const r = this.getBoundingClientRect();
        let shift = 0; // how far the inner scrolls will already have moved the element up
        scrollersOf(this).forEach(scroller => {
            let viewTop, viewH, current, maxTop;
            if (scroller === window) {
                const pad = getComputedStyle(document.documentElement);
                const padTop = parseFloat(pad.scrollPaddingTop) || 0;
                const padBottom = parseFloat(pad.scrollPaddingBottom) || 0;
                viewTop = padTop; viewH = window.innerHeight - padTop - padBottom; current = window.scrollY;
                maxTop = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            } else {
                const b = scroller.getBoundingClientRect();
                viewTop = b.top + scroller.clientTop; viewH = scroller.clientHeight; current = scroller.scrollTop;
                maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
            }
            const top = r.top - shift - viewTop, bottom = top + r.height;
            let delta;
            switch (opts.block || 'start') {
                case 'center': delta = top + r.height / 2 - viewH / 2; break;
                case 'end': delta = bottom - viewH; break;
                case 'nearest':
                    delta = top < 0 ? top : bottom > viewH ? (r.height > viewH ? top : bottom - viewH) : 0;
                    break;
                default: delta = top; // 'start'
            }
            const target = Math.min(maxTop, Math.max(0, current + delta));
            glide(scroller, target);
            shift += target - current;
        });
    };

    const nativeElementScrollTo = Element.prototype.scrollTo;
    Element.prototype.scrollTo = function (opts) {
        if (!opts || typeof opts !== 'object' || opts.behavior !== 'smooth' || opts.top === undefined) {
            return nativeElementScrollTo.apply(this, arguments);
        }
        glide(this, opts.top);
    };
}());

// Page navigation script for Insight Mathematics worksheets
// MASTER COPY lives in static/shared/ - edit it there, then run `npm run sync:worksheets`.
// Handles page-by-page navigation, keyboard controls, and UI interactions

let currentPage = 1;
let totalPages = 21; // Will be set dynamically for each worksheet
let currentAudio = null;
let audioSessionPrimed = false;
let audioEnabled = false;

const FADE = 180; // ms for each half of the page transition (fade-out, then fade-in)
let transitioning = false;

let navPrompt = null;
let navPromptTimer = null;

// Captured before any worksheet script can override window.changePage
const _forceChangePage = changePage;
function forceNextPage() { _forceChangePage(1); }

function hideNavPromptTemporarily() {
    if (!navPrompt) return;
    clearTimeout(navPromptTimer);
    navPrompt.style.transition = 'opacity 0.2s ease';
    navPrompt.style.animation = 'none';
    navPrompt.style.opacity = '0';
    navPrompt.style.pointerEvents = 'none';
    navPromptTimer = setTimeout(function() {
        navPrompt.style.transition = 'opacity 0.6s ease';
        navPrompt.style.opacity = '0.1';
        navPromptTimer = setTimeout(function() {
            navPrompt.style.animation = '';
            navPrompt.style.opacity = '';
            navPrompt.style.transition = '';
            navPrompt.style.pointerEvents = '';
        }, 600);
    }, 2000);
}

function showPage(pageNum) {
    if (window.closeVideoLightbox) window.closeVideoLightbox();
    if (nav) nav.classList.remove('visible');
    // Stop audio from the previous page
    if (currentAudio) {
        currentAudio.pause();
        currentAudio.currentTime = 0;
        currentAudio = null;
    }

    const page = document.getElementById('page-' + pageNum);
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.page video').forEach(video => {
        if (!page || !page.contains(video)) video.pause();
    });

    if (page) {
        // Start at opacity 0 before making the page visible, so the fade-in begins cleanly
        page.style.opacity = '0';
        page.style.transition = 'none';
        page.classList.add('active');
        currentPage = pageNum;

        document.getElementById('pageInput').value = currentPage;

        document.getElementById('firstBtn').disabled = (currentPage === 1);
        document.getElementById('prevBtn').disabled = (currentPage === 1);
        document.getElementById('nextBtn').disabled = (currentPage === totalPages);
        document.getElementById('lastBtn').disabled = (currentPage === totalPages);

        const sidePrev = document.querySelector('.side-nav-prev');
        const sideNext = document.querySelector('.side-nav-next');
        if (sidePrev) sidePrev.disabled = (currentPage === 1);
        if (sideNext) sideNext.disabled = (currentPage === totalPages);

        if (window.MathJax && window.MathJax.typesetPromise) {
            MathJax.typesetPromise([page]);
        }

        // Reset any videos on this page to the beginning (or custom start time)
        const videos = page.querySelectorAll('video');
        videos.forEach(video => {
            // A video carried over from the previous page by a worksheet script keeps playing as is
            if (video.hasAttribute('data-carried')) { video.removeAttribute('data-carried'); return; }
            let source = video.querySelector('source');
            const dataSrc = video.getAttribute('data-src');

            if (!source && dataSrc) {
                // Lazy-loaded video: inject source element now so the browser
                // never pre-buffers stale content from the initial HTML parse.
                source = document.createElement('source');
                source.type = 'video/mp4';
                video.appendChild(source);
            }

            if (source) {
                const rawSrc = dataSrc || (source.getAttribute('src') || '').replace(/[?#].*$/, '');
                source.setAttribute('src', rawSrc + '?cb=' + VIDEO_CB);
                const isCustomStart = video.id === 'video-page9' || video.id === 'video-page10';
                video.addEventListener('loadedmetadata', function() {
                    video.currentTime = isCustomStart ? 11 : 0;
                }, { once: true });
                video.load();
                video.play().catch(() => {});
            } else {
                if (video.id === 'video-page9' || video.id === 'video-page10') {
                    video.currentTime = 11;
                } else {
                    video.currentTime = 0;
                }
            }
        });

        // Play audio on this page if present.
        // Safari/Chrome: audio.play() works from any user gesture in the call stack.
        // Firefox: only whitelists spacebar as a media trigger on first interaction.
        // Fallback: if play() is blocked, intercept the next spacebar in capture phase
        // to unlock audio without advancing the page; subsequent gestures then work freely.
        const audio = page.querySelector('audio:not([data-trigger])');
        if (audio && audioEnabled) {
            currentAudio = audio;
            audio.play().catch(() => {
                let unlockHandler = null;
                unlockHandler = function(e) {
                    if (e.key === ' ') {
                        e.stopImmediatePropagation();
                        e.preventDefault();
                        audio.play().catch(() => {});
                        document.removeEventListener('keydown', unlockHandler, true);
                    }
                };
                document.addEventListener('keydown', unlockHandler, true);
            });
        }

        window.scrollTo(0, 0);
        updateScrollIndicator();

        // Fade in: force a reflow so the browser paints opacity:0 before the transition starts
        page.offsetHeight;
        page.style.transition = 'opacity ' + FADE + 'ms ease';
        page.style.opacity = '1';
        setTimeout(function () { page.style.transition = ''; page.style.opacity = ''; }, FADE + 50);
    }
}

function updateScrollIndicator() {
    const indicator = document.querySelector('.scroll-down-indicator');
    if (!indicator) return;
    const canScroll = document.body.scrollHeight > window.innerHeight + 20;
    const atBottom = (window.scrollY + window.innerHeight) >= document.body.scrollHeight - 20;
    if (canScroll && !atBottom) {
        indicator.classList.remove('hidden');
    } else {
        indicator.classList.add('hidden');
    }
}

// Handle video-page9 and video-page10 looping back to 11s instead of 0
document.addEventListener('DOMContentLoaded', function() {
    const backNav = document.querySelector('.back-nav');
    if (backNav && window.location.protocol === 'file:') {
        // Opened from Finder: point the site-relative back link at the live site
        const backHref = backNav.getAttribute('href') || '';
        if (backHref.startsWith('/')) backNav.href = 'https://mathsinsight.co.uk' + backHref;
    }

    // Set total pages based on actual page count
    const pages = document.querySelectorAll('.page');
    if (pages.length > 0) {
        totalPages = pages.length;
        const pageInput = document.getElementById('pageInput');
        if (pageInput) {
            pageInput.max = totalPages;
        }
        // Update page indicator
        const pageIndicator = document.querySelector('.page-indicator');
        if (pageIndicator) {
            const newText = pageIndicator.innerHTML.replace(/of \d+/, 'of ' + totalPages);
            pageIndicator.innerHTML = newText;
        }
    }

    const videoPage9 = document.getElementById('video-page9');
    const videoPage10 = document.getElementById('video-page10');

    if (videoPage9) {
        videoPage9.addEventListener('timeupdate', function() {
            if (this.currentTime < 11) {
                this.currentTime = 11;
            }
        });
    }

    if (videoPage10) {
        videoPage10.addEventListener('timeupdate', function() {
            if (this.currentTime < 11) {
                this.currentTime = 11;
            }
        });
    }

    // Pulsing logo + arrow nav prompt
    navPrompt = document.createElement('div');
    navPrompt.className = 'nav-prompt';
    var promptLogo = document.createElement('img');
    promptLogo.src = new URL('darklogo_circle_small.png', window.location.href).href;
    promptLogo.className = 'nav-prompt__logo';
    promptLogo.alt = '';
    var promptArrow = document.createElement('span');
    promptArrow.className = 'nav-prompt__arrow';
    promptArrow.textContent = '▶';
    navPrompt.appendChild(promptLogo);
    navPrompt.appendChild(promptArrow);
    navPrompt.addEventListener('click', function() {
        if (window.closeVideoLightbox) window.closeVideoLightbox();
        hideNavPromptTemporarily();
        changePage(1);
    });
    document.body.appendChild(navPrompt);

    const nextBtnEl = document.getElementById('nextBtn');
    if (nextBtnEl) nextBtnEl.onclick = forceNextPage;

    showPage(1);
});

function toggleAudio(btn) {
    audioEnabled = !audioEnabled;
    if (audioEnabled) {
        // Prime Firefox's autoplay gate on this click gesture if not already done
        if (!audioSessionPrimed) {
            const firstAudio = document.querySelector('audio');
            if (firstAudio) {
                const primer = new Audio(firstAudio.src);
                primer.muted = true;
                primer.play().then(() => { primer.pause(); audioSessionPrimed = true; }).catch(() => {});
            }
        }
        // Play audio on the current page if it has one
        const page = document.getElementById('page-' + currentPage);
        if (page) {
            const audio = page.querySelector('audio:not([data-trigger])');
            if (audio) {
                currentAudio = audio;
                audio.currentTime = 0;
                audio.play().catch(() => {});
            }
        }
        if (btn) {
            btn.textContent = '🔊 Audio on';
            btn.classList.add('audio-on');
        }
    } else {
        if (currentAudio) {
            currentAudio.pause();
            currentAudio.currentTime = 0;
            currentAudio = null;
        }
        if (btn) {
            btn.textContent = '🔇 Audio off';
            btn.classList.remove('audio-on');
        }
    }
}

function changePage(delta) {
    if (nav) nav.classList.remove('visible');
    // On first forward navigation away from page 1, prime Firefox's audio autoplay gate.
    // A throwaway Audio object (not in the DOM) primes the session without touching the
    // real audio elements, so there is no volume/timing conflict.
    // Only when audio is switched on, and muted (not volume 0: iPhones ignore a page's
    // volume setting, so the "silent" primer was heard at full volume).
    if (delta > 0 && currentPage === 1 && !audioSessionPrimed && audioEnabled) {
        audioSessionPrimed = true;
        const firstAudio = document.querySelector('audio');
        if (firstAudio) {
            const primer = new Audio(firstAudio.src);
            primer.muted = true;
            primer.play().then(() => primer.pause()).catch(() => {});
        }
    }
    const newPage = currentPage + delta;
    if (newPage >= 1 && newPage <= totalPages) {
        const fromEl = document.querySelector('.page.active');
        if (fromEl && !transitioning) {
            transitioning = true;
            fromEl.style.transition = 'opacity ' + FADE + 'ms ease';
            fromEl.style.opacity = '0';
            setTimeout(function () { transitioning = false; showPage(newPage); }, FADE);
        } else if (!transitioning) {
            showPage(newPage);
        }
    }
}

function goToPage(pageNum) {
    if (nav) nav.classList.remove('visible');
    const num = parseInt(pageNum);
    if (num >= 1 && num <= totalPages) {
        showPage(num);
    } else {
        document.getElementById('pageInput').value = currentPage;
    }
}

// Keyboard navigation
document.addEventListener('keydown', function(e) {
    if (e.key === ' ' || e.key === 'ArrowRight') {
        e.preventDefault();
        hideNavPromptTemporarily();
        changePage(1);
    } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        changePage(-1);
    }
});

// Show/hide navigation on mouse proximity
const nav = document.querySelector('.navigation');
if (nav) {
    document.addEventListener('mousemove', function(e) {
        const threshold = 100;
        const distanceFromBottom = window.innerHeight - e.clientY;
        const canScroll = document.body.scrollHeight > window.innerHeight + 20;
        const atBottom = (window.scrollY + window.innerHeight) >= document.body.scrollHeight - 20;
        if (distanceFromBottom < threshold && (!canScroll || atBottom)) {
            nav.classList.add('visible');
        } else {
            nav.classList.remove('visible');
        }
    });

    nav.addEventListener('mouseenter', function() {
        nav.classList.add('visible');
    });
}

// Touch device: side arrow buttons and swipe navigation
(function() {
    const isTouchDevice = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    if (!isTouchDevice) return;

    document.body.classList.add('touch-device');

    const prevArrow = document.createElement('button');
    prevArrow.className = 'side-nav-prev';
    prevArrow.innerHTML = '&#x25C4;';
    prevArrow.setAttribute('aria-label', 'Previous page');
    prevArrow.addEventListener('click', function() { changePage(-1); });

    const nextArrow = document.createElement('button');
    nextArrow.className = 'side-nav-next';
    nextArrow.innerHTML = '&#x25BA;';
    nextArrow.setAttribute('aria-label', 'Next page');
    nextArrow.addEventListener('click', forceNextPage);

    document.body.appendChild(prevArrow);
    document.body.appendChild(nextArrow);

    // The bottom bar's Previous/Next become single arrows (first/last are hidden by the CSS)
    const prevBtn = document.getElementById('prevBtn');
    const nextBtn = document.getElementById('nextBtn');
    if (prevBtn) { prevBtn.innerHTML = '&#x25C0;'; prevBtn.setAttribute('aria-label', 'Previous page'); }
    if (nextBtn) { nextBtn.innerHTML = '&#x25B6;'; nextBtn.setAttribute('aria-label', 'Next page'); }

    // (The bouncing scroll-down arrow at the bottom of the screen has been retired)

    window.addEventListener('scroll', updateScrollIndicator, { passive: true });

    // Swipe gesture detection
    let touchStartX = 0;
    let touchStartY = 0;

    document.addEventListener('touchstart', function(e) {
        touchStartX = e.changedTouches[0].clientX;
        touchStartY = e.changedTouches[0].clientY;
    }, { passive: true });

    document.addEventListener('touchend', function(e) {
        const deltaX = e.changedTouches[0].clientX - touchStartX;
        const deltaY = e.changedTouches[0].clientY - touchStartY;
        const minSwipeDistance = 50;

        if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > minSwipeDistance) {
            if (deltaX < 0) {
                if (window.closeVideoLightbox) window.closeVideoLightbox();
                hideNavPromptTemporarily();
                changePage(1);   // Swipe left → next page
            } else {
                changePage(-1);  // Swipe right → previous page
            }
        }
    }, { passive: true });
})();

// Tap-to-expand lightbox for images and videos on touch devices
(function () {
    document.addEventListener('DOMContentLoaded', function () {
        if (!document.body.classList.contains('touch-device')) return;

        var overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.88);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity 0.25s ease;pointer-events:none;';

        var closeBtn = document.createElement('button');
        closeBtn.innerHTML = '&#x2715;';
        closeBtn.style.cssText = 'position:absolute;top:16px;right:16px;background:none;border:none;color:white;font-size:2em;cursor:pointer;line-height:1;padding:4px 10px;-webkit-tap-highlight-color:transparent;';
        overlay.appendChild(closeBtn);

        var inner = document.createElement('div');
        inner.className = 'lightbox-holder';
        inner.style.cssText = 'position:relative;max-width:95vw;max-height:90vh;display:flex;align-items:center;justify-content:center;';
        overlay.appendChild(inner);
        document.body.appendChild(overlay);

        // A video is not copied: the page's own video is lifted into the overlay and put
        // back when it closes, so it keeps its place in the film, its pause points, stop
        // and start times, its speed, and the page's rules about when Next works
        var lifted = null;   // { video, marker, style }

        function putVideoBack() {
            if (!lifted) return;
            var L = lifted;
            lifted = null;
            if (L.marker.parentNode) L.marker.parentNode.replaceChild(L.video, L.marker);
            if (L.style === null) L.video.removeAttribute('style'); else L.video.setAttribute('style', L.style);
            L.video.dispatchEvent(new Event('playing')); // video-controls.js: put its button back too
        }

        function openLightbox(el) {
            putVideoBack();
            inner.innerHTML = '';
            if (el.tagName === 'VIDEO') {
                var marker = document.createComment('video shown full screen');
                lifted = { video: el, marker: marker, style: el.getAttribute('style') };
                el.parentNode.replaceChild(marker, el);
                el.setAttribute('style', 'display:block;width:auto;height:auto;max-width:95vw;max-height:85vh;' +
                    'margin:0;padding:0;border:0;border-radius:8px;box-shadow:none;background:transparent;object-fit:contain;');
                inner.appendChild(el);
                el.play().catch(function () {});   // carries on from where it was
                el.dispatchEvent(new Event('playing'));
            } else {
                var img = document.createElement('img');
                img.src = el.src;
                img.alt = el.alt || '';
                img.style.cssText = 'max-width:95vw;max-height:90vh;border-radius:8px;object-fit:contain;';
                inner.appendChild(img);
            }
            overlay.style.pointerEvents = 'all';
            overlay.offsetHeight;
            overlay.style.opacity = '1';
        }

        function closeLightbox() {
            overlay.style.opacity = '0';
            overlay.style.pointerEvents = 'none';
            putVideoBack();
            setTimeout(function () { if (!lifted) inner.innerHTML = ''; }, 250);
        }
        // a page change closes it first, so the video goes back to its own page
        window.closeVideoLightbox = function () { if (lifted) closeLightbox(); };

        closeBtn.addEventListener('click', function (e) { e.stopPropagation(); closeLightbox(); });
        overlay.addEventListener('click', closeLightbox);

        document.addEventListener('click', function (e) {
            if (overlay.contains(e.target)) return;
            var el = e.target;
            while (el && el !== document.body) {
                if (el.tagName === 'IMG' || el.tagName === 'VIDEO') {
                    if (!el.classList.contains('welcome-logo') && !el.closest('.back-nav') && !el.closest('.nav-prompt')) {
                        openLightbox(el);
                    }
                    return;
                }
                el = el.parentElement;
            }
        });
    });
}());

// Disable keyboard shortcuts for saving/printing
document.addEventListener('keydown', function(e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'p')) {
        e.preventDefault();
        return false;
    }
});
