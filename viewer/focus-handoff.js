    /* ============================================================
       Focus Handoff — shared step / guided-view focus, visibility, and
       camera-reveal primitives. Separate from Archify.focus (Semantic
       Passport) so Passport selection layers on top and closing Passport
       restores this layer. Guided Views and StepController share this
       module; chapter shortcuts, trail UI, and click-to-exit stay in
       their owners.
       ============================================================ */
    Archify.focusHandoff = (function () {
      var svg = document.querySelector('.diagram-container svg');
      var activeIds = [];
      var hideUnmatched = false;
      var currentHandoff = null;
      var handoffGeneration = 0;
      var ATTR_ACTIVE = 'data-step-focus-active';
      var ATTR_MATCH = 'data-step-focus-match';
      var ATTR_SELECTED = 'data-step-focus-selected';
      var ATTR_HIDDEN = 'data-step-focus-hidden';
      var ATTR_ARIA = 'data-step-focus-aria';
      var ATTR_HANDOFF = 'data-step-handoff';
      var ATTR_HANDOFF_ANCHOR = 'data-step-handoff-anchor';
      var ATTR_HANDOFF_ROLE = 'data-step-handoff-role';
      var ATTR_HANDOFF_OVERLAY = 'data-step-handoff-overlay';

      function reducedMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      }

      function nodes() {
        if (!svg) return [];
        return Array.prototype.slice.call(svg.querySelectorAll('[data-node-id]'));
      }

      function edges() {
        if (!svg) return [];
        return Array.prototype.slice.call(svg.querySelectorAll('[data-edge-from][data-edge-to]:not([data-ambient-flow-overlay]), [data-edge-id]'));
      }

      function findNode(id) {
        if (!svg || !id) return null;
        return Array.prototype.find.call(svg.querySelectorAll('[data-node-id]'), function (node) {
          return node.getAttribute('data-node-id') === id;
        }) || null;
      }

      function idSet(ids) {
        var set = Object.create(null);
        (ids || []).forEach(function (id) {
          if (id) set[id] = true;
        });
        return set;
      }

      function copyIds(ids) {
        var seen = Object.create(null);
        var copy = [];
        (ids || []).forEach(function (id) {
          if (!id || seen[id]) return;
          seen[id] = true;
          copy.push(id);
        });
        return copy;
      }

      function sameIds(left, right) {
        if (!left || !right || left.length !== right.length) return false;
        return left.every(function (id, index) { return id === right[index]; });
      }

      function delta(previousIds, nextIds) {
        previousIds = previousIds || [];
        nextIds = nextIds || [];
        var previous = idSet(previousIds);
        var next = idSet(nextIds);
        return {
          stay: previousIds.filter(function (id) { return next[id]; }),
          enter: nextIds.filter(function (id) { return !previous[id]; }),
          leave: previousIds.filter(function (id) { return !next[id]; })
        };
      }

      function motionAllowed() {
        if (!svg || document.hidden || reducedMotion()) return false;
        if (document.documentElement.getAttribute('data-embed') === 'true') return false;
        if (window.matchMedia && window.matchMedia('print').matches) return false;
        return !(Archify.motionGovernor && Archify.motionGovernor.capable && Archify.motionGovernor.isPaused());
      }

      function markHidden(el) {
        if (!el.hasAttribute(ATTR_HIDDEN)) {
          el.setAttribute(ATTR_ARIA, el.hasAttribute('aria-hidden') ? el.getAttribute('aria-hidden') : '');
        }
        el.setAttribute(ATTR_HIDDEN, '');
        el.setAttribute('aria-hidden', 'true');
      }

      function unmarkHidden(el) {
        if (!el.hasAttribute(ATTR_HIDDEN)) return;
        var previous = el.getAttribute(ATTR_ARIA);
        el.removeAttribute(ATTR_HIDDEN);
        el.removeAttribute(ATTR_ARIA);
        if (previous) el.setAttribute('aria-hidden', previous);
        else el.removeAttribute('aria-hidden');
      }

      function clearPresentation() {
        if (!svg) return;
        nodes().forEach(function (node) {
          node.removeAttribute(ATTR_MATCH);
          node.removeAttribute(ATTR_SELECTED);
          unmarkHidden(node);
        });
        edges().forEach(function (edge) {
          edge.removeAttribute(ATTR_MATCH);
          unmarkHidden(edge);
        });
        svg.removeAttribute(ATTR_ACTIVE);
      }

      function apply(ids, options) {
        options = options || {};
        if (!svg) return false;
        var normalized = copyIds(ids).filter(function (id) { return findNode(id); });
        hideUnmatched = options.hideUnmatched === true;
        activeIds = normalized;
        clearPresentation();
        if (!normalized.length) return false;
        var selected = idSet(normalized);
        edges().forEach(function (edge) {
          var from = edge.getAttribute('data-edge-from');
          var to = edge.getAttribute('data-edge-to');
          var match = selected[from] && selected[to];
          if (match) {
            edge.setAttribute(ATTR_MATCH, '');
            unmarkHidden(edge);
            return;
          }
          if (hideUnmatched) markHidden(edge);
        });
        nodes().forEach(function (node) {
          var nodeId = node.getAttribute('data-node-id');
          if (selected[nodeId]) {
            node.setAttribute(ATTR_MATCH, '');
            node.setAttribute(ATTR_SELECTED, '');
            unmarkHidden(node);
            return;
          }
          if (hideUnmatched) markHidden(node);
        });
        svg.setAttribute(ATTR_ACTIVE, normalized.join(' '));
        if (reducedMotion()) svg.setAttribute('data-step-focus-motion', 'instant');
        else svg.removeAttribute('data-step-focus-motion');
        return true;
      }

      function clear(options) {
        options = options || {};
        if (options.cancelHandoff !== false) cancelHandoff(options.reason || 'cleared');
        activeIds = [];
        hideUnmatched = false;
        clearPresentation();
        if (svg) svg.removeAttribute('data-step-focus-motion');
        if (options.resetView === true && Archify.view && typeof Archify.view.reset === 'function') {
          Archify.view.reset({ automatic: true });
        }
        return true;
      }

      function reveal(ids, options) {
        options = options || {};
        var targets = copyIds(ids || activeIds);
        if (!Archify.view || typeof Archify.view.reveal !== 'function') return false;
        return Archify.view.reveal(targets, {
          reason: options.reason || 'step-focus',
          duration: options.duration,
          instant: options.instant === true || reducedMotion(),
          padding: options.padding,
          maxScale: options.maxScale
        });
      }

      function restoreView(options) {
        if (!activeIds.length) return false;
        return reveal(activeIds, options || { reason: 'step-restore', instant: true });
      }

      function classifyHandoff(handoffDelta, anchor, options) {
        options = options || {};
        if (!svg) return;
        var roleAttr = options.roleAttr || ATTR_HANDOFF_ROLE;
        var roles = Object.create(null);
        handoffDelta.stay.forEach(function (id) { roles[id] = 'stay'; });
        handoffDelta.enter.forEach(function (id) { roles[id] = 'enter'; });
        handoffDelta.leave.forEach(function (id) { roles[id] = 'leave'; });
        nodes().forEach(function (node) {
          var role = roles[node.getAttribute('data-node-id')] || '';
          if (role) node.setAttribute(roleAttr, role);
          else node.removeAttribute(roleAttr);
        });
        svg.setAttribute(options.svgHandoffAttr || ATTR_HANDOFF, anchor ? 'anchor' : 'no-anchor');
        if (anchor) svg.setAttribute(options.svgAnchorAttr || ATTR_HANDOFF_ANCHOR, anchor);
        else svg.removeAttribute(options.svgAnchorAttr || ATTR_HANDOFF_ANCHOR);
      }

      function drawHandoffAnchor(id, options) {
        options = options || {};
        var node = findNode(id);
        if (!node || !svg) return null;
        var box;
        try { box = node.getBBox(); } catch (_) { return null; }
        var overlay = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        var ring = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        overlay.setAttribute('class', options.overlayClass || 'step-handoff-overlay');
        overlay.setAttribute(ATTR_HANDOFF_OVERLAY, '');
        overlay.setAttribute('aria-hidden', 'true');
        ring.setAttribute('class', options.anchorClass || 'step-handoff-anchor');
        ring.setAttribute('x', String(box.x - 8));
        ring.setAttribute('y', String(box.y - 8));
        ring.setAttribute('width', String(box.width + 16));
        ring.setAttribute('height', String(box.height + 16));
        ring.setAttribute('rx', '10');
        overlay.appendChild(ring);
        svg.appendChild(overlay);
        return overlay;
      }

      function clearHandoffPresentation(options) {
        options = options || {};
        if (!svg) return;
        svg.removeAttribute(options.svgHandoffAttr || ATTR_HANDOFF);
        svg.removeAttribute(options.svgAnchorAttr || ATTR_HANDOFF_ANCHOR);
        Array.prototype.forEach.call(svg.querySelectorAll('[' + ATTR_HANDOFF_OVERLAY + ']'), function (overlay) {
          overlay.remove();
        });
        var roleAttr = options.roleAttr || ATTR_HANDOFF_ROLE;
        Array.prototype.forEach.call(svg.querySelectorAll('[' + roleAttr + ']'), function (node) {
          node.removeAttribute(roleAttr);
        });
        if (typeof options.onClear === 'function') options.onClear();
      }

      function completeHandoff(handoff, outcome) {
        if (!handoff || currentHandoff !== handoff) return false;
        if (handoff.holdTimer) clearTimeout(handoff.holdTimer);
        handoff.holdTimer = null;
        currentHandoff = null;
        clearHandoffPresentation(handoff.presentation);
        if (handoff.ownerToken && Archify.motionGovernor) Archify.motionGovernor.release(handoff.ownerToken);
        if (typeof handoff.onComplete === 'function') handoff.onComplete(handoff, outcome || 'complete');
        handoff.resolve({ id: handoff.id, state: outcome || 'complete', anchor: handoff.anchor || null });
        return true;
      }

      function settleHandoff(reason) {
        var handoff = currentHandoff;
        if (!handoff) return false;
        if (handoff.holdTimer) clearTimeout(handoff.holdTimer);
        handoff.holdTimer = null;
        if (handoff.camera && handoff.camera.cancel) handoff.camera.cancel(reason || 'settled', true);
        else reveal(handoff.focus, { instant: true, reason: reason || 'settled' });
        completeHandoff(handoff, reason || 'settled');
        return true;
      }

      function cancelHandoff(reason) {
        var handoff = currentHandoff;
        if (!handoff) return false;
        if (handoff.holdTimer) clearTimeout(handoff.holdTimer);
        handoff.holdTimer = null;
        if (handoff.camera && handoff.camera.cancel) handoff.camera.cancel(reason || 'manual', false);
        completeHandoff(handoff, reason || 'manual');
        return true;
      }

      function afterHandoff(callback) {
        if (!currentHandoff) { callback(); return; }
        currentHandoff.finished.then(callback);
      }

      function beginHandoff(previousIds, nextIds, options) {
        options = options || {};
        var destination = copyIds(nextIds);
        var previous = copyIds(previousIds);
        if (!Archify.view || !Archify.view.reveal) return null;
        if (!previous.length || sameIds(previous, destination)) {
          reveal(destination, { reason: options.reason, instant: options.instant === true });
          return null;
        }
        var handoffDelta = delta(previous, destination);
        var anchor = options.anchor || '';
        if (!motionAllowed() || options.instant === true) {
          reveal(destination, { instant: true, reason: options.reason });
          return null;
        }
        var resolver;
        var presentation = {
          roleAttr: options.roleAttr,
          svgHandoffAttr: options.svgHandoffAttr,
          svgAnchorAttr: options.svgAnchorAttr,
          overlayClass: options.overlayClass,
          anchorClass: options.anchorClass,
          onClear: options.onClear
        };
        var handoff = {
          id: ++handoffGeneration,
          mode: anchor ? 'holding' : 'no-anchor',
          anchor: anchor,
          focus: destination.slice(),
          holdTimer: null,
          camera: null,
          ownerToken: 0,
          presentation: presentation,
          onComplete: options.onComplete,
          finished: new Promise(function (resolve) { resolver = resolve; }),
          resolve: resolver
        };
        currentHandoff = handoff;
        classifyHandoff(handoffDelta, anchor, presentation);
        if (typeof options.onClassify === 'function') options.onClassify(handoffDelta, anchor, handoff);
        if (anchor && options.drawOverlay !== false) drawHandoffAnchor(anchor, presentation);
        if (typeof options.onHold === 'function') options.onHold(handoff, handoffDelta);
        if (Archify.motionGovernor) {
          handoff.ownerToken = Archify.motionGovernor.claim('handoff', function () {
            if (currentHandoff === handoff) settleHandoff('preempted');
          });
        }
        var startCamera = function () {
          if (currentHandoff !== handoff) return;
          handoff.holdTimer = null;
          handoff.mode = 'settling';
          if (svg) svg.setAttribute(presentation.svgHandoffAttr || ATTR_HANDOFF, anchor ? 'settling' : 'no-anchor');
          handoff.camera = reveal(destination, {
            reason: options.reason,
            duration: options.duration || 420
          });
          if (handoff.camera && handoff.camera.finished) {
            handoff.camera.finished.then(function (outcome) {
              if (currentHandoff === handoff) completeHandoff(handoff, outcome && outcome.state || 'complete');
            });
          } else {
            completeHandoff(handoff, 'complete');
          }
        };
        if (anchor) handoff.holdTimer = setTimeout(startCamera, options.holdMs || 110);
        else startCamera();
        return handoff;
      }

      return {
        delta: delta,
        apply: apply,
        clear: clear,
        reveal: reveal,
        restoreView: restoreView,
        beginHandoff: beginHandoff,
        cancelHandoff: cancelHandoff,
        settleHandoff: settleHandoff,
        afterHandoff: afterHandoff,
        classifyHandoff: classifyHandoff,
        drawHandoffAnchor: drawHandoffAnchor,
        reducedMotion: reducedMotion,
        motionAllowed: motionAllowed,
        active: function () { return activeIds.length ? activeIds.slice() : null; },
        handoff: function () {
          return currentHandoff
            ? { id: currentHandoff.id, mode: currentHandoff.mode, anchor: currentHandoff.anchor || null }
            : null;
        }
      };
    })();
