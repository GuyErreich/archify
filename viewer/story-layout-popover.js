    /* ============================================================
       Story Layout B — popover. A floating step dock plus an anchored
       popover beside the open node. Below 720px the card becomes a
       bottom sheet mounted on document.body.
       ============================================================ */
    Archify.storyLayouts = Archify.storyLayouts || {};
    Archify.storyLayouts.popover = (function () {
      var host = null;
      var popover = null;
      var info = null;
      var dock = null;
      var prevBtn = null;
      var nextBtn = null;
      var countEl = null;
      var caption = null;
      var menu = null;
      var api = null;
      var anchorId = null;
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
        if (!popover) return;
        if (sheetMode()) {
          if (popover.parentNode !== document.body) document.body.appendChild(popover);
          popover.setAttribute('data-story-sheet', 'true');
          popover.style.left = '';
          popover.style.top = '';
          return;
        }
        var diagram = document.querySelector('.diagram-container');
        if (diagram && popover.parentNode !== diagram) diagram.appendChild(popover);
        popover.removeAttribute('data-story-sheet');
        position();
      }

      function position() {
        if (!popover || popover.hidden || sheetMode() || !anchorId) return;
        var node = Array.prototype.find.call(document.querySelectorAll('[data-node-id]'), function (entry) {
          return entry.getAttribute('data-node-id') === anchorId;
        }) || null;
        var diagram = document.querySelector('.diagram-container');
        if (!node || !diagram) return;
        var nodeRect = node.getBoundingClientRect();
        var box = diagram.getBoundingClientRect();
        var width = popover.offsetWidth || 340;
        var height = popover.offsetHeight || 220;
        var left = nodeRect.right + 12;
        if (left + width > box.right - 8) left = nodeRect.left - width - 12;
        if (left < box.left + 8) left = box.left + 8;
        var top = nodeRect.top;
        if (top + height > box.bottom - 8) top = Math.max(box.top + 8, box.bottom - height - 8);
        popover.style.left = Math.round(left - box.left) + 'px';
        popover.style.top = Math.round(top - box.top) + 'px';
      }

      function mount(controller, root) {
        api = controller;
        var diagram = root.querySelector('.diagram-container');
        var container = root.querySelector('.container') || document.body;
        caption = el('div', { class: 'story-step-caption', 'data-story-caption': '' }, [
          el('span', { class: 'story-step-caption-index', 'data-story-caption-index': '' }),
          el('strong', { class: 'story-step-caption-title', 'data-story-caption-title': '' })
        ]);
        popover = el('aside', {
          class: 'story-popover',
          'data-story-popover': '',
          hidden: true,
          role: 'region',
          'aria-label': text('viewer.story.info')
        }, [
          el('div', { class: 'story-sheet-handle', 'aria-hidden': 'true' }),
          info = el('div', { class: 'story-popover-body', 'data-story-info-host': '' })
        ]);
        prevBtn = el('button', { type: 'button', class: 'story-dock-btn', 'data-story-action': 'prev', 'aria-label': text('viewer.story.prev'), text: '←' });
        nextBtn = el('button', { type: 'button', class: 'story-dock-btn story-dock-next', 'data-story-action': 'next', 'aria-label': text('viewer.story.nextStep'), text: '→' });
        countEl = el('span', { class: 'story-step-count', 'data-story-counter': '', 'aria-live': 'polite' });
        menu = el('div', { class: 'story-dock-menu', hidden: true, role: 'menu', 'aria-label': text('viewer.story.steps') });
        var stepsToggle = el('button', {
          type: 'button',
          class: 'story-dock-steps',
          'data-story-action': 'steps',
          'aria-expanded': 'false',
          text: text('viewer.story.stepsToggle')
        });
        dock = el('nav', {
          class: 'story-dock no-print',
          'data-story-dock': '',
          role: 'navigation',
          'aria-label': text('viewer.story.steps')
        }, [
          prevBtn,
          countEl,
          nextBtn,
          el('span', { class: 'story-dock-rule', 'aria-hidden': 'true' }),
          stepsToggle,
          menu
        ]);
        host = el('div', { class: 'story-chrome story-popover-host no-print', 'data-story-chrome': 'popover' });
        if (diagram) {
          diagram.appendChild(caption);
          diagram.appendChild(popover);
        }
        (container).appendChild(host);
        host.appendChild(dock);
        prevBtn.addEventListener('click', function () { api.prev(); });
        nextBtn.addEventListener('click', function () { api.next(); });
        stepsToggle.addEventListener('click', function () {
          var open = menu.hidden;
          menu.hidden = !open;
          stepsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
        window.addEventListener('resize', placeSheet);
        placeSheet();
        return host;
      }

      function unmount() {
        window.removeEventListener('resize', placeSheet);
        if (caption && caption.parentNode) caption.parentNode.removeChild(caption);
        if (popover && popover.parentNode) popover.parentNode.removeChild(popover);
        if (host && host.parentNode) host.parentNode.removeChild(host);
        host = popover = info = dock = prevBtn = nextBtn = countEl = caption = menu = api = null;
        anchorId = null;
      }

      function sync(state) {
        if (!dock) return;
        var steps = state.steps || [];
        var index = state.stepIndex || 0;
        var step = steps[index] || {};
        countEl.textContent = pad(index) + ' / ' + String(steps.length).padStart(2, '0');
        prevBtn.disabled = index <= 0;
        nextBtn.disabled = index >= steps.length - 1;
        while (menu.firstChild) menu.removeChild(menu.firstChild);
        steps.forEach(function (entry, i) {
          var item = el('button', {
            type: 'button',
            role: 'menuitem',
            class: 'story-dock-item',
            'data-story-step-index': String(i),
            'aria-current': i === index ? 'step' : null,
            text: pad(i) + '  ' + (entry.title || '')
          });
          item.addEventListener('click', function () {
            menu.hidden = true;
            api.goto(i);
          });
          menu.appendChild(item);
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
        if (!popover || !Archify.storyInfoRenderer) return;
        anchorId = payload.element && payload.element.id;
        popover.hidden = false;
        Archify.storyInfoRenderer.render(info, payload);
        placeSheet();
        requestAnimationFrame(position);
      }

      function hideInfo() {
        if (!popover) return;
        popover.hidden = true;
        anchorId = null;
        if (info && Archify.storyInfoRenderer) Archify.storyInfoRenderer.clear(info);
      }

      return {
        name: 'popover',
        mount: mount,
        unmount: unmount,
        sync: sync,
        showInfo: showInfo,
        hideInfo: hideInfo,
        infoHost: function () { return info; }
      };
    })();
