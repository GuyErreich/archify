    /* ============================================================
       Story Controller — boots when #archify-story-data is present.
       Owns step index, layout adapters, keyboard guards, and the
       isolation layer between step visibility and Semantic Passport.
       ============================================================ */
    Archify.storyController = (function () {
      var api = {
        active: function () { return false; },
        layout: function () { return null; },
        stepIndex: function () { return -1; },
        stepId: function () { return null; },
        step: function () { return null; },
        nodeId: function () { return null; },
        face: function () { return null; },
        document: function () { return null; },
        snapshot: function () { return { active: false, focus: 'other' }; },
        goto: function () { return false; },
        next: function () { return false; },
        prev: function () { return false; },
        first: function () { return false; },
        last: function () { return false; },
        openNode: function () { return false; },
        closeInfo: function () { return false; },
        setFace: function () { return false; }
      };

      function start() {
      var dataNode = document.getElementById('archify-story-data');
      if (!dataNode) return;

      var html = document.documentElement;
      var svg = document.querySelector('.diagram-container svg');
      var container = document.querySelector('.diagram-container');
      var documentPayload = null;
      var layoutName = 'stepper';
      var steps = [];
      var elements = {};
      var stepIndex = 0;
      var openNodeId = null;
      var face = null;
      var adapter = null;
      var badges = [];
      var LAYOUTS = { stepper: true, popover: true, rail: true };

      try { documentPayload = JSON.parse(dataNode.textContent || '{}'); } catch (_) { documentPayload = null; }
      if (!documentPayload || !Array.isArray(documentPayload.steps) || !documentPayload.steps.length) {
        return;
      }

      layoutName = LAYOUTS[html.getAttribute('data-story-layout')]
        ? html.getAttribute('data-story-layout')
        : (LAYOUTS[documentPayload.layout] ? documentPayload.layout : 'stepper');
      steps = documentPayload.steps;
      elements = documentPayload.elements && typeof documentPayload.elements === 'object'
        ? documentPayload.elements
        : {};

      html.setAttribute('data-story-layout', layoutName);
      html.setAttribute('data-story-active', 'true');
      disableGuidedViews();

      adapter = (Archify.storyLayouts && Archify.storyLayouts[layoutName]) || (Archify.storyLayouts && Archify.storyLayouts.stepper) || null;
      if (adapter && typeof adapter.mount === 'function') adapter.mount(publicApi(), document);

      goto(0, { instant: true, restore: true });
      bind();

      function disableGuidedViews() {
        var panel = document.getElementById('guided-views');
        if (panel) {
          panel.hidden = true;
          panel.setAttribute('data-story-disabled', '');
        }
        if (Archify.guidedViews && typeof Archify.guidedViews.showAll === 'function') {
          try { Archify.guidedViews.showAll({ updateUrl: false, restore: true }); } catch (_) {}
        }
      }

      function pad(index) {
        var n = Number(index) + 1;
        return (n < 10 ? '0' : '') + n;
      }

      function currentStep() {
        return steps[stepIndex] || null;
      }

      function idsOf(step) {
        if (!step) return [];
        var seen = Object.create(null);
        var ids = [];
        function add(list) {
          (list || []).forEach(function (id) {
            if (!id || seen[id]) return;
            seen[id] = true;
            ids.push(id);
          });
        }
        add(step.visible);
        add(step.highlight);
        add(step.focus && step.focus.nodes);
        add(step.detail && step.detail.nodes);
        add(step.inspect && step.inspect.nodes);
        return ids;
      }

      function visibleIds(step) {
        if (step && Array.isArray(step.visible) && step.visible.length) return step.visible.slice();
        return idsOf(step);
      }

      function highlightIds(step) {
        if (step && Array.isArray(step.highlight) && step.highlight.length) return step.highlight.slice();
        if (step && step.focus && Array.isArray(step.focus.nodes)) return step.focus.nodes.slice();
        return visibleIds(step);
      }

      function findNode(id) {
        if (!svg || !id) return null;
        return Array.prototype.find.call(svg.querySelectorAll('[data-node-id]'), function (node) {
          return node.getAttribute('data-node-id') === id;
        }) || null;
      }

      function clearHighlights() {
        if (!svg) return;
        Array.prototype.forEach.call(svg.querySelectorAll('[data-story-highlight]'), function (node) {
          node.removeAttribute('data-story-highlight');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-story-trace]'), function (edge) {
          edge.removeAttribute('data-story-trace');
        });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-story-open-node]'), function (node) {
          node.removeAttribute('data-story-open-node');
        });
      }

      function clearBadges() {
        badges.forEach(function (badge) {
          if (badge.parentNode) badge.parentNode.removeChild(badge);
        });
        badges = [];
      }

      function drawBadges(ids, index) {
        clearBadges();
        if (!svg) return;
        var label = pad(index);
        ids.forEach(function (id) {
          var node = findNode(id);
          if (!node) return;
          var box;
          try { box = node.getBBox(); } catch (_) { return; }
          var overlay = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          var pill = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          var textNode = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          overlay.setAttribute('class', 'story-step-badge');
          overlay.setAttribute('data-story-step-badge', '');
          overlay.setAttribute('aria-hidden', 'true');
          pill.setAttribute('x', String(box.x + box.width - 10));
          pill.setAttribute('y', String(box.y - 8));
          pill.setAttribute('width', '22');
          pill.setAttribute('height', '14');
          pill.setAttribute('rx', '7');
          textNode.setAttribute('x', String(box.x + box.width + 1));
          textNode.setAttribute('y', String(box.y + 2));
          textNode.setAttribute('text-anchor', 'middle');
          textNode.textContent = label;
          overlay.appendChild(pill);
          overlay.appendChild(textNode);
          svg.appendChild(overlay);
          badges.push(overlay);
        });
      }

      function markTrace(step) {
        if (!svg || !step || !step.trace || !Array.isArray(step.trace.edges)) return;
        var wanted = Object.create(null);
        step.trace.edges.forEach(function (id) { if (id) wanted[id] = true; });
        Array.prototype.forEach.call(svg.querySelectorAll('[data-edge-from][data-edge-to], [data-edge-id]'), function (edge) {
          var id = edge.getAttribute('data-edge-id') || edge.getAttribute('data-edge-key') || '';
          var pair = (edge.getAttribute('data-edge-from') || '') + '~' + (edge.getAttribute('data-edge-to') || '');
          if (wanted[id] || wanted[pair] || wanted['edge:' + pair]) edge.setAttribute('data-story-trace', '');
        });
      }

      function applyStep(step, options) {
        options = options || {};
        var visible = visibleIds(step).filter(function (id) { return findNode(id); });
        var highlighted = highlightIds(step).filter(function (id) { return findNode(id); });
        var hide = Array.isArray(step.visible) && step.visible.length > 0;
        var previous = Archify.focusHandoff && typeof Archify.focusHandoff.active === 'function'
          ? (Archify.focusHandoff.active() || [])
          : [];
        clearHighlights();
        if (Archify.focusHandoff && typeof Archify.focusHandoff.apply === 'function') {
          Archify.focusHandoff.apply(visible.length ? visible : highlighted, { hideUnmatched: hide });
        }
        highlighted.forEach(function (id) {
          var node = findNode(id);
          if (node) node.setAttribute('data-story-highlight', '');
        });
        markTrace(step);
        drawBadges(highlighted, stepIndex);
        if (Archify.focusHandoff && typeof Archify.focusHandoff.beginHandoff === 'function' && !options.instant) {
          Archify.focusHandoff.beginHandoff(previous, visible.length ? visible : highlighted, {
            reason: 'story-step',
            anchor: highlighted[0] || visible[0] || '',
            instant: options.instant === true
          });
        } else if (Archify.focusHandoff && typeof Archify.focusHandoff.reveal === 'function') {
          Archify.focusHandoff.reveal(visible.length ? visible : highlighted, {
            reason: 'story-step',
            instant: options.instant === true
          });
        }
      }

      function writeDom() {
        var step = currentStep();
        html.setAttribute('data-story-layout', layoutName);
        html.setAttribute('data-story-active', 'true');
        html.setAttribute('data-story-step', step ? step.id : '');
        html.setAttribute('data-story-step-index', String(stepIndex));
        html.setAttribute('data-story-step-count', String(steps.length));
        if (openNodeId) html.setAttribute('data-story-node', openNodeId);
        else html.removeAttribute('data-story-node');
        if (face) html.setAttribute('data-story-face', face);
        else html.removeAttribute('data-story-face');
        html.setAttribute('data-story-passport', passportOpen() ? 'open' : 'closed');
        if (svg) {
          svg.setAttribute('data-story-step', step ? step.id : '');
          if (openNodeId) svg.setAttribute('data-story-open-node', openNodeId);
          else svg.removeAttribute('data-story-open-node');
        }
        if (openNodeId) {
          var node = findNode(openNodeId);
          if (node) node.setAttribute('data-story-open-node', '');
        }
      }

      function state() {
        return {
          layout: layoutName,
          steps: steps,
          stepIndex: stepIndex,
          stepId: currentStep() && currentStep().id,
          nodeId: openNodeId,
          face: face,
          passportOpen: passportOpen()
        };
      }

      function syncAdapter() {
        if (adapter && typeof adapter.sync === 'function') adapter.sync(state());
      }

      function passportOpen() {
        return Boolean(Archify.focus && typeof Archify.focus.active === 'function' && Archify.focus.active());
      }

      function closePassport() {
        if (Archify.focus && typeof Archify.focus.clear === 'function' && passportOpen()) {
          Archify.focus.clear({ restoreFocus: false, updateUrl: false });
        }
      }

      function dimForDetails(id) {
        if (!id || layoutName === 'rail') return;
        if (Archify.focus && typeof Archify.focus.setMany === 'function') {
          Archify.focus.setMany([id], { toggle: false, hideChip: true, updateUrl: false });
        }
      }

      function restoreStepView(options) {
        options = options || {};
        applyStep(currentStep(), { instant: options.instant !== false });
        if (Archify.focusHandoff && typeof Archify.focusHandoff.restoreView === 'function') {
          Archify.focusHandoff.restoreView({ reason: 'story-restore', instant: true });
        }
      }

      function goto(index, options) {
        options = options || {};
        if (index < 0 || index >= steps.length) return false;
        if (options.keepInfo !== true) closeInfo({ silent: true });
        stepIndex = index;
        applyStep(currentStep(), options);
        writeDom();
        syncAdapter();
        return true;
      }

      function isVisible(id) {
        var node = findNode(id);
        return Boolean(node && !node.hasAttribute('data-step-focus-hidden'));
      }

      function openNode(id, options) {
        options = options || {};
        var node = findNode(id);
        if (!node || node.hasAttribute('data-step-focus-hidden')) return false;
        var element = elements[id] || {
          id: id,
          label: node.getAttribute('data-node-label') || id,
          kind: node.getAttribute('data-node-kind') || 'node',
          tag: node.getAttribute('data-node-tag') || '',
          relationships: { incoming: [], outgoing: [] }
        };
        var step = currentStep() || {};
        var nextFace = options.face;
        if (!nextFace) {
          nextFace = Archify.storyInfoRenderer && Archify.storyInfoRenderer.hasExplanation(element, step.id)
            ? 'explanation'
            : 'details';
        }
        openNodeId = id;
        face = nextFace;
        Array.prototype.forEach.call(svg.querySelectorAll('[data-story-open-node]'), function (el) {
          el.removeAttribute('data-story-open-node');
        });
        node.setAttribute('data-story-open-node', '');
        writeDom();
        if (face === 'details') dimForDetails(id);
        else closePassport();
        if (adapter && typeof adapter.showInfo === 'function') {
          adapter.showInfo({
            element: element,
            step: step,
            stepIndex: stepIndex,
            face: face,
            onDetails: function () { openNode(id, { face: 'details' }); },
            onExplanation: function () { openNode(id, { face: 'explanation' }); },
            onClose: function () { closeInfo(); }
          });
        }
        syncAdapter();
        return true;
      }

      function closeInfo(options) {
        options = options || {};
        var hadPassport = passportOpen();
        openNodeId = null;
        face = null;
        if (adapter && typeof adapter.hideInfo === 'function') adapter.hideInfo();
        closePassport();
        if (svg) {
          Array.prototype.forEach.call(svg.querySelectorAll('[data-story-open-node]'), function (el) {
            el.removeAttribute('data-story-open-node');
          });
        }
        writeDom();
        if (hadPassport) restoreStepView({ instant: true });
        if (!options.silent) syncAdapter();
        return true;
      }

      function setFace(next) {
        if (!openNodeId) return false;
        return openNode(openNodeId, { face: next });
      }

      function typingTarget(target) {
        if (!target) return false;
        var tag = target.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
      }

      function chromeTarget(target) {
        if (!target || typeof target.closest !== 'function') return false;
        return Boolean(target.closest('.toolbar, .focus-chip, .diagram-guide, .node-finder, .semantic-lens, .route-probe, .overview-map, .export-menu, .preset-menu, [role="dialog"], [role="menu"], [role="listbox"]'));
      }

      function storyChromeTarget(target) {
        if (!target || typeof target.closest !== 'function') return false;
        return Boolean(target.closest('[data-story-chrome], [data-story-drawer], [data-story-popover], [data-story-sheet], [data-story-info-host], [data-story-info-card]'));
      }

      function diagramTarget(target) {
        if (!target || typeof target.closest !== 'function') return false;
        if (typingTarget(target) || chromeTarget(target) || storyChromeTarget(target)) return false;
        if (target.closest('[data-node-id]')) return true;
        if (target.closest('.diagram-container') || target === svg) return true;
        return target === document.body || target === html;
      }

      function focusKind() {
        var target = document.activeElement;
        if (typingTarget(target)) return 'input';
        if (chromeTarget(target) && target.closest && target.closest('.focus-chip')) return 'passport';
        if (chromeTarget(target) && target.closest && target.closest('.toolbar')) return 'toolbar';
        if (storyChromeTarget(target)) return 'info';
        if (target && target.closest && target.closest('[data-node-id]')) return 'node';
        if (target && target.closest && target.closest('.diagram-container')) return 'canvas';
        return 'other';
      }

      function onKeydown(event) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === 'Escape') {
          if (openNodeId || passportOpen()) {
            event.preventDefault();
            if (passportOpen() && layoutName !== 'rail' && face === 'details') closePassport();
            closeInfo();
          }
          return;
        }
        if (event.key === 'Enter') {
          var focusedNode = event.target && event.target.closest && event.target.closest('[data-node-id]');
          if (focusedNode && !chromeTarget(event.target) && !storyChromeTarget(event.target)) {
            event.preventDefault();
            event.stopPropagation();
            openNode(focusedNode.getAttribute('data-node-id'));
          }
          return;
        }
        if (!diagramTarget(event.target)) return;
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          goto(Math.min(steps.length - 1, stepIndex + 1));
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          goto(Math.max(0, stepIndex - 1));
        } else if (event.key === 'Home') {
          event.preventDefault();
          goto(0);
        } else if (event.key === 'End') {
          event.preventDefault();
          goto(steps.length - 1);
        } else if (/^[1-9]$/.test(event.key)) {
          var jump = Number(event.key) - 1;
          if (jump < steps.length) {
            event.preventDefault();
            goto(jump);
          }
        }
      }

      function onClick(event) {
        if (container && container.getAttribute('data-just-panned') === 'true') return;
        var node = event.target.closest && event.target.closest('[data-node-id]');
        if (node && svg && svg.contains(node)) {
          if (event.ctrlKey || event.metaKey) return;
          event.preventDefault();
          event.stopPropagation();
          openNode(node.getAttribute('data-node-id'));
          return;
        }
        if (openNodeId && event.target.closest && !event.target.closest('[data-story-chrome], [data-story-popover], [data-story-drawer], [data-story-sheet], .focus-chip')) {
          if (container && container.contains(event.target)) closeInfo();
        }
      }

      function bind() {
        document.addEventListener('keydown', onKeydown, true);
        if (svg) {
          svg.addEventListener('click', onClick, true);
          var passportWasOpen = passportOpen();
          var observer = new MutationObserver(function () {
            var open = passportOpen();
            writeDom();
            if (passportWasOpen && !open) restoreStepView({ instant: true });
            passportWasOpen = open;
          });
          observer.observe(svg, { attributes: true, attributeFilter: ['data-focus-active'] });
        }
        window.addEventListener('hashchange', function () {
          writeDom();
        });
      }

      function snapshot() {
        var step = currentStep();
        return {
          layout: layoutName,
          stepIndex: stepIndex,
          stepId: step ? step.id : null,
          stepCount: steps.length,
          nodeId: openNodeId,
          face: face,
          passportOpen: passportOpen(),
          focus: focusKind(),
          active: true
        };
      }

      function publicApi() {
        return {
          active: function () { return true; },
          layout: function () { return layoutName; },
          stepIndex: function () { return stepIndex; },
          stepId: function () { return currentStep() ? currentStep().id : null; },
          step: function () { return currentStep(); },
          nodeId: function () { return openNodeId; },
          face: function () { return face; },
          document: function () { return documentPayload; },
          snapshot: snapshot,
          goto: function (index) { return goto(index); },
          next: function () { return goto(Math.min(steps.length - 1, stepIndex + 1)); },
          prev: function () { return goto(Math.max(0, stepIndex - 1)); },
          first: function () { return goto(0); },
          last: function () { return goto(steps.length - 1); },
          openNode: function (id) { return openNode(id); },
          closeInfo: closeInfo,
          setFace: setFace
        };
      }

      var exported = publicApi();
      html.setAttribute('data-story-ready', 'true');
      writeDom();
      syncAdapter();
      Object.keys(exported).forEach(function (key) { api[key] = exported[key]; });
      }

      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
      else start();
      return api;
    })();
