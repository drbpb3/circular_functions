// Block-by-block reveal for Insight Mathematics worksheets.
// MASTER COPY lives in static/shared/ - edit it there, then run `npm run sync:worksheets`.
// Load after navigation.js: it wraps showPage/changePage.
// Each Next press reveals the next block on the page, then moves to the next
// page once everything is showing.
(function () {
    'use strict';
    const ANIMATABLE = 'div.exercise, div.intro, div.key-concept, div.answer, div.nav-gated';
    let revealQueue = [];
    let goingBackward = false;

    // Videos inside reveal blocks start when their block is revealed,
    // not when the page is first shown
    function playVideosIn(el) {
        el.querySelectorAll('video').forEach(v => {
            v.currentTime = 0;
            v.play().catch(() => {});
        });
    }

    function initPageReveal(page, revealAll) {
        revealQueue = [];
        if (page.hasAttribute('data-no-reveal')) { return; }
        const selectorParts = [ANIMATABLE];
        if (page.hasAttribute('data-reveal-steps')) selectorParts.push('div.step');
        const selector = selectorParts.join(', ');
        const animatable = Array.from(page.querySelectorAll(selector))
            .filter(div => !div.classList.contains('reveal-instant'));
        animatable.forEach(div => {
            if (div.classList.contains('step')) {
                div.classList.add('step-hidden');
            } else {
                div.classList.add('div-hidden');
            }
        });
        if (revealAll) {
            animatable.forEach(div => {
                div.classList.remove('div-hidden');
                div.classList.remove('step-hidden');
                playVideosIn(div);
            });
            return;
        }
        if (animatable.length > 0) {
            animatable[0].classList.remove('div-hidden');
            animatable[0].classList.remove('step-hidden');
            revealQueue = animatable.slice(1);
        }
    }

    const _origShowPage   = window.showPage;
    const _origChangePage = window.changePage;

    function revealNextOrAdvance() {
        if (revealQueue.length > 0) {
            const next = revealQueue.shift();
            next.classList.remove(next.classList.contains('step') ? 'step-hidden' : 'div-hidden');
            next.classList.add('div-revealed');
            setTimeout(() => next.classList.remove('div-revealed'), 400);
            playVideosIn(next);
            // display:contents blocks (nav-gated, steps inside an aligned-eq-block)
            // have no box of their own, so scroll to their first child instead
            const hasNoBox = getComputedStyle(next).display === 'contents';
            const scrollTarget = hasNoBox ? (next.firstElementChild || next) : next;
            scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
            _origChangePage(1);
        }
    }

    window.showPage = function (pageNum, revealAll) {
        _origShowPage(pageNum);
        const page = document.getElementById('page-' + pageNum);
        if (page) {
            initPageReveal(page, revealAll || goingBackward);
        }
        goingBackward = false;
    };

    window.changePage = function (delta) {
        if (delta > 0) {
            revealNextOrAdvance();
        } else {
            goingBackward = true;
            _origChangePage(delta);
        }
    };
}());
