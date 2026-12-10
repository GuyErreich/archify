    /* ============================================================
       Story Layout C — rail. A chapter list beside the canvas with an
       inline explanation/details drill-in. Semantic Passport does not
       open on the left while this layout is active.
       ============================================================ */
    Archify.storyLayouts = Archify.storyLayouts || {};
    Archify.storyLayouts.rail = (function () {
      var host = null;
      var list = null;
      var drill = null;
      var info = null;
      var backBtn = null;
      var indexEl = null;
      var prevBtn = null;
      var nextBtn = null;
      var countEl = null;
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
        if (!host) return;
        if (sheetMode() && host.parentNode !== document.body) {
          document.body.appendChild(host);
          host.setAttribute('data-story-sheet', 'true');
        } else if (!sheetMode()) {
          var container = document.querySelector('.container');
          var diagram = document.querySelector('.diagram-container');
          if (container && diagram && host.parentNode !== container) {
            container.insertBefore(host, diagram.nextSibling);
          }
          host.removeAttribute('data-story-sheet');
        }
      }

      function mount(controller, root) {
        api = controller;
        var container = root.querySelector('.container') || document.body;
        var diagram = root.querySelector('.diagram-container');
        backBtn = el('button', {
          type: 'button',
          class: 'story-rail-back',
          'data-story-action': 'all-steps',
          hidden: true,
          text: text('viewer.story.allSteps')
        });
        indexEl = el('span', { class: 'story-rail-index', 'data-story-caption-index': '' });
        list = el('div', { class: 'story-rail-list', role: 'list', 'aria-label': text('viewer.story.steps') });
        info = el('div', { class: 'story-rail-info', 'data-story-info-host': '' });
        drill = el('div', { class: 'story-rail-drill', hidden: true }, [info]);
        prevBtn = el('button', { type: 'button', class: 'story-nav-btn story-nav-prev', 'data-story-action': 'prev', text: text('viewer.story.prev') });
        nextBtn = el('button', { type: 'button', class: 'story-nav-btn story-nav-next', 'data-story-action': 'next', text: text('viewer.story.nextStep') });
        countEl = el('span', { class: 'story-step-count', 'data-story-counter': '', 'aria-live': 'polite' });
        host = el('aside', {
          class: 'story-chrome story-rail no-print',
          'data-story-chrome': 'rail',
          'data-story-rail': '',
          role: 'navigation',
          'aria-label': text('viewer.story.steps')
        }, [
          el('div', { class: 'story-sheet-handle', 'aria-hidden': 'true' }),
          el('div', { class: 'story-rail-head' }, [backBtn, indexEl]),
          list,
          drill,
          el('div', { class: 'story-rail-footer' }, [
            el('div', { class: 'story-rail-nav' }, [prevBtn, countEl, nextBtn]),
            el('p', { class: 'story-stepper-hint', text: text('viewer.story.hintShort') })
          ])
        ]);
        if (diagram && diagram.parentNode) diagram.parentNode.insertBefore(host, diagram.nextSibling);
        else container.appendChild(host);
        backBtn.addEventListener('click', function () { api.closeInfo(); });
        prevBtn.addEventListener('click', function () { api.prev(); });
        nextBtn.addEventListener('click', function () { api.next(); });
        window.addEventListener('resize', placeSheet);
        placeSheet();
        return host;
      }

      function unmount() {
        window.removeEventListener('resize', placeSheet);
        if (host && host.parentNode) host.parentNode.removeChild(host);
        host = list = drill = info = backBtn = indexEl = prevBtn = nextBtn = countEl = api = null;
      }

      function sync(state) {
        if (!host) return;
        var steps = state.steps || [];
        var index = state.stepIndex || 0;
        countEl.textContent = pad(index) + ' / ' + String(steps.length).padStart(2, '0');
        indexEl.textContent = text('viewer.story.captionIndex', {
          current: pad(index),
          total: String(steps.length).padStart(2, '0')
        });
        prevBtn.disabled = index <= 0;
        nextBtn.disabled = index >= steps.length - 1;
        while (list.firstChild) list.removeChild(list.firstChild);
        steps.forEach(function (entry, i) {
          var item = el('button', {
            type: 'button',
            class: 'story-rail-item',
            role: 'listitem',
            'data-story-step-index': String(i),
            'aria-current': i === index ? 'step' : null
          }, [
            el('span', { class: 'story-step-segment-n', text: pad(i) }),
            el('span', { class: 'story-rail-item-copy' }, [
              el('strong', { text: entry.title || '' }),
              entry.body ? el('small', { text: entry.body }) : null
            ])
          ]);
          if (i === index) item.setAttribute('data-story-active-step', '');
          item.addEventListener('click', function () { api.goto(i); });
          list.appendChild(item);
        });
        var drilling = Boolean(state.nodeId);
        list.hidden = drilling;
        drill.hidden = !drilling;
        backBtn.hidden = !drilling;
        host.setAttribute('data-story-rail-mode', drilling ? 'drill' : 'list');
        placeSheet();
      }

      function showInfo(payload) {
        if (!drill || !Archify.storyInfoRenderer) return;
        drill.hidden = false;
        list.hidden = true;
        backBtn.hidden = false;
        if (host) host.setAttribute('data-story-rail-mode', 'drill');
        Archify.storyInfoRenderer.render(info, payload);
        placeSheet();
      }

      function hideInfo() {
        if (!drill) return;
        drill.hidden = true;
        list.hidden = false;
        backBtn.hidden = true;
        if (host) host.setAttribute('data-story-rail-mode', 'list');
        if (info && Archify.storyInfoRenderer) Archify.storyInfoRenderer.clear(info);
      }

      return {
        name: 'rail',
        mount: mount,
        unmount: unmount,
        sync: sync,
        showInfo: showInfo,
        hideInfo: hideInfo,
        infoHost: function () { return info; }
      };
    })();
