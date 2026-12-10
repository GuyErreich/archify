    /* ============================================================
       Story Layout A — stepper. A docked bar below the canvas plus an
       explanation/Passport drawer between the canvas and the stepper.
       ============================================================ */
    Archify.storyLayouts = Archify.storyLayouts || {};
    Archify.storyLayouts.stepper = (function () {
      var host = null;
      var drawer = null;
      var info = null;
      var bar = null;
      var prevBtn = null;
      var nextBtn = null;
      var countEl = null;
      var segments = null;
      var caption = null;
      var api = null;
      var SHEET = 720;

      function text(key, values) {
        return typeof viewerText === 'function' ? viewerText(key, values) : key;
      }

      function el(tag, attrs, children) {
        var node = document.createElement(tag);
        var key;
        attrs = attrs || {};
        for (key in attrs) {
          if (!Object.prototype.hasOwnProperty.call(attrs, key) || attrs[key] == null || attrs[key] === false) continue;
          if (key === 'text') node.textContent = String(attrs[key]);
          else if (attrs[key] === true) node.setAttribute(key, '');
          else node.setAttribute(key, String(attrs[key]));
        }
        (children || []).forEach(function (child) {
          if (child) node.appendChild(child);
        });
        return node;
      }

      function pad(value) {
        var n = Number(value) + 1;
        return (n < 10 ? '0' : '') + n;
      }

      function sheetMode() {
        return window.innerWidth < SHEET;
      }

      function placeSheet() {
        if (!drawer || !host) return;
        if (sheetMode() && drawer.parentNode !== document.body) {
          document.body.appendChild(drawer);
          drawer.setAttribute('data-story-sheet', 'true');
        } else if (!sheetMode() && drawer.parentNode !== host) {
          host.insertBefore(drawer, bar);
          drawer.removeAttribute('data-story-sheet');
        }
      }

      function mount(controller, root) {
        api = controller;
        var container = root.querySelector('.container') || document.body;
        var diagram = root.querySelector('.diagram-container');
        host = el('div', {
          class: 'story-chrome story-stepper-host no-print',
          'data-story-chrome': 'stepper'
        });
        caption = el('div', {
          class: 'story-step-caption',
          'data-story-caption': ''
        }, [
          el('span', { class: 'story-step-caption-index', 'data-story-caption-index': '' }),
          el('strong', { class: 'story-step-caption-title', 'data-story-caption-title': '' })
        ]);
        drawer = el('aside', {
          class: 'story-drawer',
          'data-story-drawer': '',
          hidden: true,
          role: 'region',
          'aria-label': text('viewer.story.info')
        }, [
          el('div', { class: 'story-sheet-handle', 'aria-hidden': 'true' }),
          info = el('div', { class: 'story-drawer-body', 'data-story-info-host': '' })
        ]);
        prevBtn = el('button', {
          type: 'button',
          class: 'story-nav-btn story-nav-prev',
          'data-story-action': 'prev',
          text: text('viewer.story.prev')
        });
        nextBtn = el('button', {
          type: 'button',
          class: 'story-nav-btn story-nav-next',
          'data-story-action': 'next',
          text: text('viewer.story.nextStep')
        });
        countEl = el('span', { class: 'story-step-count', 'data-story-counter': '', 'aria-live': 'polite' });
        segments = el('div', {
          class: 'story-step-segments',
          role: 'tablist',
          'aria-label': text('viewer.story.steps')
        });
        bar = el('nav', {
          class: 'story-stepper',
          'data-story-stepper': '',
          role: 'navigation',
          'aria-label': text('viewer.story.steps')
        }, [
          el('div', { class: 'story-stepper-row' }, [
            prevBtn,
            countEl,
            nextBtn,
            segments
          ]),
          el('p', { class: 'story-stepper-hint', text: text('viewer.story.hint') })
        ]);
        if (diagram && diagram.parentNode) {
          diagram.appendChild(caption);
          container.insertBefore(host, diagram.nextSibling);
        } else {
          container.appendChild(host);
        }
        host.appendChild(drawer);
        host.appendChild(bar);
        prevBtn.addEventListener('click', function () { api.prev(); });
        nextBtn.addEventListener('click', function () { api.next(); });
        window.addEventListener('resize', placeSheet);
        placeSheet();
        return host;
      }

      function unmount() {
        window.removeEventListener('resize', placeSheet);
        if (caption && caption.parentNode) caption.parentNode.removeChild(caption);
        if (drawer && drawer.parentNode) drawer.parentNode.removeChild(drawer);
        if (host && host.parentNode) host.parentNode.removeChild(host);
        host = drawer = info = bar = prevBtn = nextBtn = countEl = segments = caption = api = null;
      }

      function sync(state) {
        if (!bar) return;
        var steps = state.steps || [];
        var index = state.stepIndex || 0;
        var step = steps[index] || {};
        countEl.textContent = pad(index) + ' / ' + String(steps.length).padStart(2, '0');
        prevBtn.disabled = index <= 0;
        nextBtn.disabled = index >= steps.length - 1;
        while (segments.firstChild) segments.removeChild(segments.firstChild);
        steps.forEach(function (entry, i) {
          var btn = el('button', {
            type: 'button',
            class: 'story-step-segment',
            role: 'tab',
            'data-story-step-index': String(i),
            'aria-selected': i === index ? 'true' : 'false'
          }, [
            el('span', { class: 'story-step-segment-n', text: pad(i) }),
            el('span', { class: 'story-step-segment-title', text: entry.title || '' })
          ]);
          if (i === index) btn.setAttribute('data-story-active-step', '');
          btn.addEventListener('click', function () { api.goto(i); });
          segments.appendChild(btn);
        });
        if (caption) {
          caption.querySelector('[data-story-caption-index]').textContent = text('viewer.story.captionIndex', {
            current: pad(index),
            total: String(steps.length).padStart(2, '0')
          });
          caption.querySelector('[data-story-caption-title]').textContent = step.title || '';
        }
        placeSheet();
      }

      function showInfo(payload) {
        if (!drawer || !Archify.storyInfoRenderer) return;
        drawer.hidden = false;
        Archify.storyInfoRenderer.render(info, payload);
        placeSheet();
      }

      function hideInfo() {
        if (!drawer) return;
        drawer.hidden = true;
        if (info && Archify.storyInfoRenderer) Archify.storyInfoRenderer.clear(info);
      }

      return {
        name: 'stepper',
        mount: mount,
        unmount: unmount,
        sync: sync,
        showInfo: showInfo,
        hideInfo: hideInfo,
        infoHost: function () { return info; }
      };
    })();
    Archify.storyLayouts.stage = Archify.storyLayouts.stepper;
