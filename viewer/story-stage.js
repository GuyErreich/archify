    /* ============================================================
       Story Layout — unified full-canvas stage. The diagram is the
       whole view. Camera, explanation card, typed panel, floating
       callout, and the bottom step bar share one overlay host.
       ============================================================ */
    Archify.storyLayouts = Archify.storyLayouts || {};
    Archify.storyLayouts.stage = (function () {
      var HEADER_INSET = 92;
      var STEP_BAR_INSET = 88;
      var ZOOM_MIN = 0.6;
      var ZOOM_MAX = 2.2;
      var SHEET = 720;
      var CARD_W = 470;
      var CARD_H = 210;
      var PANEL_W = 480;
      var PANEL_H = 280;
      var CALLOUT_W = 430;
      var CALLOUT_H = 170;
      var CARD_ORDER = ['top-right', 'bottom-left', 'top-left', 'bottom-right'];

      var host = null;
      var cardEl = null;
      var panelEl = null;
      var calloutEl = null;
      var bar = null;
      var prevBtn = null;
      var nextBtn = null;
      var countEl = null;
      var segments = null;
      var drawer = null;
      var info = null;
      var api = null;
      var svg = null;
      var container = null;
      var lastStepId = null;
      var currentAnchor = 'top-right';
      var currentCalloutSide = 'right';
      var pulseRaf = 0;
      var pulseEdges = [];
      var unsubCamera = null;
      var cameraSettled = true;
      var lastPose = { x: 0, y: 0, scale: 1, mode: 'overview' };
      var sheetModeFlag = false;

      function overlays() {
        return Archify.storyOverlays;
      }

      function text(key, values) {
        return overlays() ? overlays().text(key, values) : key;
      }

      function el(tag, attrs, children) {
        return overlays().el(tag, attrs, children);
      }

      function pad(value) {
        return overlays().pad(value);
      }

      function reducedMotion() {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      }

      function sheetMode() {
        return window.innerWidth < SHEET;
      }

      function viewBox() {
        return svg && svg.viewBox && svg.viewBox.baseVal;
      }

      function findNode(id) {
        if (!svg || !id) return null;
        return Array.prototype.find.call(svg.querySelectorAll('[data-node-id]'), function (node) {
          return node.getAttribute('data-node-id') === id;
        }) || null;
      }

      function findEdge(id) {
        if (!svg || !id) return null;
        return Array.prototype.find.call(svg.querySelectorAll('[data-edge-from][data-edge-to], [data-edge-id]'), function (edge) {
          var edgeId = edge.getAttribute('data-edge-id') || edge.getAttribute('data-edge-key') || '';
          var pair = (edge.getAttribute('data-edge-from') || '') + '~' + (edge.getAttribute('data-edge-to') || '');
          return edgeId === id || pair === id || ('edge:' + pair) === id;
        }) || null;
      }

      function edgeShapes(edge) {
        if (!edge) return [];
        if (/^(path|line|polyline)$/i.test(edge.tagName)) return [edge];
        return Array.prototype.slice.call(edge.querySelectorAll('path:not([data-story-pulse-overlay]):not([data-ambient-flow-overlay]), line, polyline'));
      }

      function boxOf(node) {
        if (!node) return null;
        try { return node.getBBox(); } catch (_) { return null; }
      }

      function unionBoxes(boxes) {
        var valid = boxes.filter(Boolean);
        if (!valid.length) return null;
        var minX = Math.min.apply(Math, valid.map(function (box) { return box.x; }));
        var minY = Math.min.apply(Math, valid.map(function (box) { return box.y; }));
        var maxX = Math.max.apply(Math, valid.map(function (box) { return box.x + box.width; }));
        var maxY = Math.max.apply(Math, valid.map(function (box) { return box.y + box.height; }));
        return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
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
        add(step.camera && step.camera.targets);
        return ids;
      }

      function cameraTargets(step) {
        var camera = (step && step.camera) || {};
        var mode = camera.mode || 'auto';
        if (mode === 'overview') return { mode: mode, boxes: overviewBox() ? [overviewBox()] : [], ids: [] };
        if (mode === 'focus' && Array.isArray(camera.targets) && camera.targets.length) {
          return { mode: mode, boxes: boxesForIds(camera.targets), ids: camera.targets.slice() };
        }
        var ids = [];
        function add(list) {
          (list || []).forEach(function (id) { if (id && ids.indexOf(id) === -1) ids.push(id); });
        }
        add(step && step.focus && step.focus.nodes);
        add(step && step.highlight);
        add(step && step.trace && step.trace.edges);
        if (!ids.length) add(idsOf(step));
        return { mode: mode, boxes: boxesForIds(ids), ids: ids };
      }

      function overviewBox() {
        var box = viewBox();
        if (!box || box.width <= 0 || box.height <= 0) return null;
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      }

      function boxesForIds(ids) {
        return (ids || []).map(function (id) {
          return boxOf(findNode(id)) || boxOf(findEdge(id));
        }).filter(Boolean);
      }

      function metrics() {
        if (Archify.view && typeof Archify.view.contentMetrics === 'function') return Archify.view.contentMetrics();
        var box = viewBox();
        if (!svg || !box || box.width <= 0) return null;
        var width = svg.clientWidth || 1;
        var height = svg.clientHeight || 1;
        var scale = Math.min(width / box.width, height / box.height);
        return {
          width: width,
          height: height,
          scale: scale,
          offsetX: (width - box.width * scale) / 2,
          offsetY: (height - box.height * scale) / 2
        };
      }

      function containerRect() {
        return (container || svg).getBoundingClientRect();
      }

      function contentPoint(box, m, vb) {
        return {
          x: m.offsetX + (box.x - vb.x) * m.scale,
          y: m.offsetY + (box.y - vb.y) * m.scale,
          width: Math.max(1, box.width * m.scale),
          height: Math.max(1, box.height * m.scale)
        };
      }

      function projectBox(box, pose, m, origin, vb) {
        var content = contentPoint(box, m, vb);
        var left = origin.left + pose.x + content.x * pose.scale;
        var top = origin.top + pose.y + content.y * pose.scale;
        var width = content.width * pose.scale;
        var height = content.height * pose.scale;
        return { left: left, top: top, right: left + width, bottom: top + height, width: width, height: height };
      }

      function overlapArea(a, b) {
        if (!a || !b) return 0;
        var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return w > 0 && h > 0 ? w * h : 0;
      }

      function cardSlot(anchor, size) {
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var width = size && size.width || CARD_W;
        var height = size && size.height || CARD_H;
        var top = 112;
        var bottomGap = 118;
        if (anchor === 'top-left') return { left: 30, top: top, right: 30 + width, bottom: top + height, width: width, height: height };
        if (anchor === 'bottom-left') {
          var blTop = vh - bottomGap - height;
          return { left: 40, top: blTop, right: 40 + width, bottom: blTop + height, width: width, height: height };
        }
        if (anchor === 'bottom-right') {
          var brLeft = vw - 30 - width;
          var brTop = vh - bottomGap - height;
          return { left: brLeft, top: brTop, right: brLeft + width, bottom: brTop + height, width: width, height: height };
        }
        var trLeft = vw - 30 - width;
        return { left: trLeft, top: top, right: trLeft + width, bottom: top + height, width: width, height: height };
      }

      function panelSlot(size) {
        if (!size) return null;
        var vh = window.innerHeight;
        var width = size.width || PANEL_W;
        var height = size.height || PANEL_H;
        var top = vh - 118 - height;
        return { left: 40, top: top, right: 40 + width, bottom: top + height, width: width, height: height };
      }

      function barSlot() {
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var width = bar ? Math.max(280, bar.getBoundingClientRect().width) : 640;
        var height = 64;
        var left = (vw - width) / 2;
        var top = vh - 24 - height;
        return { left: left, top: top, right: left + width, bottom: vh - 16, width: width, height: height };
      }

      function measuredCard() {
        if (!cardEl || cardEl.hidden) return { width: CARD_W, height: CARD_H };
        var rect = cardEl.getBoundingClientRect();
        return {
          width: Math.max(320, rect.width || CARD_W),
          height: Math.max(120, rect.height || CARD_H)
        };
      }

      function measuredPanel() {
        if (!panelEl || panelEl.hidden) return null;
        var rect = panelEl.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8) return { width: PANEL_W, height: PANEL_H };
        return { width: rect.width, height: rect.height };
      }

      function preferredAnchor(step) {
        var anchor = step && step.card && step.card.anchor;
        if (anchor && anchor !== 'auto' && CARD_ORDER.indexOf(anchor) !== -1) return anchor;
        return 'top-right';
      }

      function scoreAnchor(anchor, pose, nodeBoxes, panelRect, m, origin, vb) {
        var slot = cardSlot(anchor, measuredCard());
        var score = 0;
        nodeBoxes.forEach(function (box) {
          score += overlapArea(slot, projectBox(box, pose, m, origin, vb));
        });
        if (panelRect) score += overlapArea(slot, panelRect) * 1.4;
        score += overlapArea(slot, barSlot()) * 2;
        return score;
      }

      function chooseAnchor(step, pose, nodeBoxes, panelRect, m, origin, vb) {
        var preferred = preferredAnchor(step);
        var order = [preferred].concat(CARD_ORDER.filter(function (name) { return name !== preferred; }));
        var best = preferred;
        var bestScore = 1e12;
        order.forEach(function (anchor) {
          var score = scoreAnchor(anchor, pose, nodeBoxes, panelRect, m, origin, vb);
          if (anchor === preferred) score -= 1;
          if (score < bestScore) {
            bestScore = score;
            best = anchor;
          }
        });
        return { anchor: best, score: bestScore };
      }

      function usableInsets(anchor, hasPanel) {
        var card = measuredCard();
        var panel = hasPanel ? (measuredPanel() || { width: PANEL_W, height: PANEL_H }) : null;
        var insets = {
          top: HEADER_INSET,
          bottom: STEP_BAR_INSET,
          left: 24,
          right: 24
        };
        if (sheetMode()) {
          insets.top = 24;
          insets.bottom = Math.max(STEP_BAR_INSET, Math.round(window.innerHeight * 0.42));
          return insets;
        }
        if (anchor === 'top-right') insets.right += card.width + 20;
        if (anchor === 'top-left') insets.left += card.width + 20;
        if (anchor === 'bottom-right') insets.right += card.width + 20;
        if (anchor === 'bottom-left' && !panel) insets.left += card.width + 20;
        if (panel) insets.left += panel.width + 20;
        return insets;
      }

      function poseForBox(box, insets, zoom) {
        var m = metrics();
        var vb = viewBox();
        var origin = containerRect();
        if (!m || !vb || !box) return { x: 0, y: 0, scale: 1, mode: 'overview' };
        var content = contentPoint(box, m, vb);
        var padding = Number(insets.padding) > 0 ? Number(insets.padding) : 36;
        var left = Math.max(0, insets.left - origin.left);
        var top = Math.max(0, insets.top - origin.top);
        var right = Math.min(m.width, (window.innerWidth - insets.right) - origin.left);
        var bottom = Math.min(m.height, (window.innerHeight - insets.bottom) - origin.top);
        if (right - left < 160) {
          left = 16;
          right = m.width - 16;
        }
        if (bottom - top < 160) {
          top = 16;
          bottom = m.height - 16;
        }
        var fit = Math.min((right - left) / (content.width + padding * 2), (bottom - top) / (content.height + padding * 2));
        var scale = zoom != null ? zoom : fit;
        scale = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, scale));
        return {
          x: (left + right) / 2 - (content.x + content.width / 2) * scale,
          y: (top + bottom) / 2 - (content.y + content.height / 2) * scale,
          scale: scale,
          mode: 'semantic'
        };
      }

      function biasPose(pose, anchor, nodeBoxes, cardRect, m, origin, vb) {
        var shifted = { x: pose.x, y: pose.y, scale: pose.scale, mode: pose.mode };
        var i;
        for (i = 0; i < 8; i += 1) {
          var hit = 0;
          nodeBoxes.forEach(function (box) {
            hit += overlapArea(cardRect, projectBox(box, shifted, m, origin, vb));
          });
          if (hit <= 1) return shifted;
          if (anchor === 'top-right' || anchor === 'bottom-right') shifted.x -= 28;
          else shifted.x += 28;
          if (anchor === 'top-right' || anchor === 'top-left') shifted.y += 20;
          else shifted.y -= 20;
        }
        return shifted;
      }

      function applyAnchor(anchor) {
        currentAnchor = anchor || 'top-right';
        if (!cardEl) return;
        cardEl.setAttribute('data-story-anchor', currentAnchor);
        if (sheetMode()) return;
        var slot = cardSlot(currentAnchor, measuredCard());
        cardEl.style.top = slot.top + 'px';
        cardEl.style.left = slot.left + 'px';
        cardEl.style.right = 'auto';
        cardEl.style.bottom = 'auto';
      }

      function frameStep(step, options) {
        options = options || {};
        if (!Archify.view || typeof Archify.view.frameTo !== 'function') {
          cameraSettled = true;
          return;
        }
        if (sheetMode()) {
          var mobileIds = cameraTargets(step).ids.filter(function (id) { return findNode(id); });
          if (mobileIds.length && typeof Archify.view.reveal === 'function') {
            cameraSettled = false;
            var mobile = Archify.view.reveal(mobileIds, { instant: reducedMotion() || options.instant === true, padding: 32 });
            if (mobile && mobile.finished) {
              mobile.finished.then(function () { cameraSettled = true; });
            } else cameraSettled = true;
          } else cameraSettled = true;
          return;
        }
        var target = cameraTargets(step);
        var union = unionBoxes(target.boxes);
        if (!union) {
          cameraSettled = true;
          if (typeof Archify.view.reset === 'function') Archify.view.reset({ automatic: true });
          return;
        }
        var hasPanel = Boolean(step && step.panel);
        var m = metrics();
        var vb = viewBox();
        var origin = containerRect();
        var zoom = step && step.camera && step.camera.zoom != null
          ? Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number(step.camera.zoom)))
          : null;
        var padding = step && step.camera && step.camera.padding != null ? Number(step.camera.padding) : 36;
        var firstInsets = usableInsets(preferredAnchor(step), hasPanel);
        firstInsets.padding = padding;
        var pose = poseForBox(union, firstInsets, zoom);
        var panelRect = hasPanel ? panelSlot(measuredPanel() || { width: PANEL_W, height: PANEL_H }) : null;
        var choice = chooseAnchor(step, pose, target.boxes, panelRect, m, origin, vb);
        var insets = usableInsets(choice.anchor, hasPanel);
        insets.padding = padding;
        pose = poseForBox(union, insets, zoom);
        var slot = cardSlot(choice.anchor, measuredCard());
        if (choice.score > 1) pose = biasPose(pose, choice.anchor, target.boxes, slot, m, origin, vb);
        applyAnchor(choice.anchor);
        var duration = step && step.camera && step.camera.durationMs != null
          ? Number(step.camera.durationMs)
          : 520;
        cameraSettled = false;
        var transaction = Archify.view.frameTo(pose, {
          duration: duration,
          easing: 'easeInOutCubic',
          instant: options.instant === true || reducedMotion(),
          padding: padding
        });
        if (transaction && transaction.finished) {
          transaction.finished.then(function () { cameraSettled = true; });
        } else cameraSettled = true;
      }

      function shapeLength(shape) {
        try {
          if (typeof shape.getTotalLength === 'function') return shape.getTotalLength();
        } catch (_) {}
        return 0;
      }

      function stopPulses() {
        if (pulseRaf) cancelAnimationFrame(pulseRaf);
        pulseRaf = 0;
        pulseEdges = [];
        if (!svg) return;
        Array.prototype.forEach.call(svg.querySelectorAll('[data-story-pulse-overlay]'), function (node) {
          if (node.parentNode) node.parentNode.removeChild(node);
        });
      }

      function startPulses(step) {
        stopPulses();
        if (!svg || !step || !step.trace || step.trace.pulse === false) return;
        if (reducedMotion()) return;
        var ids = Array.isArray(step.trace.edges) ? step.trace.edges : [];
        if (!ids.length) return;
        var overlay = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        overlay.setAttribute('data-story-pulse-overlay', '');
        overlay.setAttribute('class', 'story-pulse-overlay');
        overlay.setAttribute('pointer-events', 'none');
        svg.appendChild(overlay);
        ids.forEach(function (id) {
          var edge = findEdge(id);
          if (!edge) return;
          edgeShapes(edge).forEach(function (shape) {
            var len = shapeLength(shape);
            if (len <= 0) return;
            var glow = shape.cloneNode(false);
            var march = shape.cloneNode(false);
            if (shape.getAttribute('data-motion-path')) {
              glow.setAttribute('d', shape.getAttribute('data-motion-path'));
              march.setAttribute('d', shape.getAttribute('data-motion-path'));
            }
            glow.setAttribute('fill', 'none');
            glow.setAttribute('class', 'story-pulse-glow');
            glow.removeAttribute('marker-end');
            glow.removeAttribute('marker-start');
            march.setAttribute('fill', 'none');
            march.setAttribute('class', 'story-pulse-march');
            march.setAttribute('stroke-dasharray', '11 9');
            march.removeAttribute('marker-end');
            var dots = [0, 1].map(function () {
              var group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
              group.setAttribute('class', 'story-pulse-dot');
              var halo = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
              halo.setAttribute('r', '9');
              halo.setAttribute('class', 'story-pulse-halo');
              var core = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
              core.setAttribute('r', '3.6');
              core.setAttribute('class', 'story-pulse-core');
              group.appendChild(halo);
              group.appendChild(core);
              return group;
            });
            overlay.appendChild(glow);
            overlay.appendChild(march);
            dots.forEach(function (dot) { overlay.appendChild(dot); });
            pulseEdges.push({ shape: shape, glow: glow, march: march, dots: dots, len: len });
          });
        });
        if (!pulseEdges.length) return;
        var tick = function (now) {
          if (document.hidden || reducedMotion() || !pulseEdges.length) {
            pulseRaf = 0;
            return;
          }
          var t = now / 1000;
          pulseEdges.forEach(function (entry) {
            entry.march.setAttribute('stroke-dashoffset', String((-t * 26).toFixed(2)));
            entry.dots.forEach(function (dot, index) {
              var pos = (((t * 220 + index * entry.len / 2) % entry.len) + entry.len) % entry.len;
              try {
                var point = entry.shape.getPointAtLength(pos);
                dot.setAttribute('transform', 'translate(' + point.x + ',' + point.y + ')');
              } catch (_) {}
            });
          });
          pulseRaf = requestAnimationFrame(tick);
        };
        pulseRaf = requestAnimationFrame(tick);
      }

      function screenAnchor(callout) {
        if (!callout) return null;
        if (callout.targetType === 'node') {
          var node = findNode(callout.targetId);
          if (!node) return null;
          var nodeRect = node.getBoundingClientRect();
          return { x: nodeRect.left + nodeRect.width / 2, y: nodeRect.top + nodeRect.height / 2, rect: nodeRect };
        }
        var edge = findEdge(callout.targetId);
        if (!edge) return null;
        var shapes = edgeShapes(edge);
        var shape = shapes[0];
        if (shape && typeof shape.getTotalLength === 'function' && typeof shape.getPointAtLength === 'function') {
          try {
            var len = shape.getTotalLength();
            var mid = shape.getPointAtLength(len / 2);
            var ctm = shape.getScreenCTM();
            if (ctm) {
              return {
                x: ctm.a * mid.x + ctm.c * mid.y + ctm.e,
                y: ctm.b * mid.x + ctm.d * mid.y + ctm.f,
                rect: edge.getBoundingClientRect()
              };
            }
          } catch (_) {}
        }
        var edgeRect = edge.getBoundingClientRect();
        return { x: edgeRect.left + edgeRect.width / 2, y: edgeRect.top + edgeRect.height / 2, rect: edgeRect };
      }

      function calloutSize() {
        if (!calloutEl || calloutEl.hidden) return { width: CALLOUT_W, height: CALLOUT_H };
        var rect = calloutEl.getBoundingClientRect();
        return {
          width: Math.max(280, rect.width || CALLOUT_W),
          height: Math.max(96, rect.height || CALLOUT_H)
        };
      }

      function placeCallout(step) {
        if (!calloutEl || calloutEl.hidden || sheetMode()) return;
        var callout = step && step.floatingCallout;
        var anchor = screenAnchor(callout);
        if (!anchor) return;
        var size = calloutSize();
        var gap = 18;
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var preferred = callout.side && callout.side !== 'auto' ? callout.side : 'right';
        var order = [preferred, 'right', 'left', 'top', 'bottom'].filter(function (side, index, list) {
          return list.indexOf(side) === index;
        });
        var obstacles = [cardSlot(currentAnchor, measuredCard()), barSlot()];
        var panelRect = measuredPanel() ? panelSlot(measuredPanel()) : null;
        if (panelRect) obstacles.push(panelRect);
        if (anchor.rect) obstacles.push(anchor.rect);
        function rectFor(side) {
          var left = anchor.x - size.width / 2;
          var top = anchor.y - size.height / 2;
          if (side === 'right') { left = anchor.x + gap; top = anchor.y - size.height / 2; }
          if (side === 'left') { left = anchor.x - gap - size.width; top = anchor.y - size.height / 2; }
          if (side === 'top') { left = anchor.x - size.width / 2; top = anchor.y - gap - size.height; }
          if (side === 'bottom') { left = anchor.x - size.width / 2; top = anchor.y + gap; }
          left = Math.max(16, Math.min(vw - size.width - 16, left));
          top = Math.max(HEADER_INSET, Math.min(vh - STEP_BAR_INSET - size.height, top));
          return { left: left, top: top, right: left + size.width, bottom: top + size.height, width: size.width, height: size.height, side: side };
        }
        var best = rectFor(preferred);
        var bestHit = 1e12;
        order.forEach(function (side) {
          var rect = rectFor(side);
          var hit = 0;
          obstacles.forEach(function (obstacle) { hit += overlapArea(rect, obstacle); });
          if (hit < bestHit) {
            bestHit = hit;
            best = rect;
          }
        });
        currentCalloutSide = best.side;
        calloutEl.setAttribute('data-story-callout-side', currentCalloutSide);
        calloutEl.style.left = best.left + 'px';
        calloutEl.style.top = best.top + 'px';
      }

      function placeSheet() {
        var mobile = sheetMode();
        sheetModeFlag = mobile;
        if (!host) return;
        if (mobile) host.setAttribute('data-story-sheet-mode', 'true');
        else host.removeAttribute('data-story-sheet-mode');
        document.documentElement.toggleAttribute('data-story-sheet-mode', mobile);
        if (!drawer) return;
        if (mobile && !drawer.hidden) {
          if (drawer.parentNode !== document.body) document.body.appendChild(drawer);
          drawer.setAttribute('data-story-sheet', 'true');
        } else if (!mobile) {
          if (host && drawer.parentNode !== host) host.appendChild(drawer);
          drawer.removeAttribute('data-story-sheet');
        }
      }

      function renderOverlays(state) {
        var step = (state && state.steps && state.steps[state.stepIndex]) || (api && api.step && api.step()) || {};
        if (overlays()) {
          overlays().renderExplanationCard(cardEl, {
            title: step.title,
            body: step.body,
            stepIndex: state.stepIndex || 0,
            stepCount: (state.steps || []).length || 1
          });
          overlays().renderPanel(panelEl, step.panel || null);
          overlays().renderFloatingCallout(calloutEl, step.floatingCallout || null);
        }
        if (cardEl) cardEl.hidden = sheetMode() && Boolean(state && state.nodeId);
        if (panelEl) panelEl.hidden = !step.panel || (sheetMode() && Boolean(state && state.nodeId));
        if (calloutEl) calloutEl.hidden = !step.floatingCallout || sheetMode();
        applyAnchor(currentAnchor);
        placeCallout(step);
        placeSheet();
      }

      function syncBar(state) {
        if (!bar) return;
        var steps = state.steps || [];
        var index = state.stepIndex || 0;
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
          if (i < index) btn.setAttribute('data-story-done-step', '');
          if (i === index) btn.setAttribute('data-story-active-step', '');
          btn.addEventListener('click', function () { api.goto(i); });
          segments.appendChild(btn);
        });
      }

      function onCameraFrame(pose) {
        lastPose = pose || lastPose;
        if (Archify.view && typeof Archify.view.settled === 'function') {
          cameraSettled = Archify.view.settled();
        }
        var step = api && typeof api.step === 'function' ? api.step() : null;
        placeCallout(step);
      }

      function mount(controller, root) {
        api = controller;
        svg = root.querySelector('.diagram-container svg');
        container = root.querySelector('.diagram-container');
        host = el('div', {
          class: 'story-chrome story-stage no-print',
          'data-story-chrome': 'stage',
          'data-story-stage': ''
        });
        cardEl = el('aside', {
          class: 'story-card',
          'data-story-card': '',
          'data-story-overlay': 'card'
        });
        panelEl = el('aside', {
          class: 'story-panel',
          'data-story-panel': '',
          'data-story-overlay': 'panel',
          hidden: true
        });
        calloutEl = el('aside', {
          class: 'story-callout',
          'data-story-callout': '',
          'data-story-overlay': 'callout',
          hidden: true
        });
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
        countEl = el('span', {
          class: 'story-step-count',
          'data-story-counter': '',
          'aria-live': 'polite'
        });
        segments = el('div', {
          class: 'story-step-segments',
          role: 'tablist',
          'aria-label': text('viewer.story.steps')
        });
        bar = el('nav', {
          class: 'story-stepper story-stage-bar',
          'data-story-stepper': '',
          role: 'navigation',
          'aria-label': text('viewer.story.steps')
        }, [
          el('div', { class: 'story-stepper-row' }, [prevBtn, countEl, segments, nextBtn])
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
        host.appendChild(cardEl);
        host.appendChild(panelEl);
        host.appendChild(calloutEl);
        host.appendChild(drawer);
        host.appendChild(bar);
        (root.body || document.body).appendChild(host);
        prevBtn.addEventListener('click', function () { api.prev(); });
        nextBtn.addEventListener('click', function () { api.next(); });
        window.addEventListener('resize', onResize);
        if (container) {
          container.addEventListener('wheel', onUserCamera, { passive: true });
        }
        if (Archify.view && typeof Archify.view.onFrame === 'function') {
          unsubCamera = Archify.view.onFrame(onCameraFrame);
        }
        document.addEventListener('visibilitychange', onVisibility);
        placeSheet();
        return host;
      }

      function onUserCamera() {
        if (Archify.view && typeof Archify.view.interrupt === 'function') Archify.view.interrupt('manual');
        cameraSettled = true;
      }

      function onVisibility() {
        var step = api && typeof api.step === 'function' ? api.step() : null;
        if (document.hidden) {
          if (pulseRaf) cancelAnimationFrame(pulseRaf);
          pulseRaf = 0;
        } else if (step) startPulses(step);
      }

      function onResize() {
        if (!api) return;
        var state = snapshotState();
        renderOverlays(state);
        frameStep(api.step && api.step(), { instant: true });
      }

      function snapshotState() {
        return {
          steps: api && api.document && api.document() ? api.document().steps : [],
          stepIndex: api && api.stepIndex ? api.stepIndex() : 0,
          nodeId: api && api.nodeId ? api.nodeId() : null
        };
      }

      function unmount() {
        window.removeEventListener('resize', onResize);
        document.removeEventListener('visibilitychange', onVisibility);
        if (container) {
          container.removeEventListener('wheel', onUserCamera);
        }
        if (typeof unsubCamera === 'function') unsubCamera();
        stopPulses();
        if (drawer && drawer.parentNode) drawer.parentNode.removeChild(drawer);
        if (host && host.parentNode) host.parentNode.removeChild(host);
        document.documentElement.removeAttribute('data-story-sheet-mode');
        host = cardEl = panelEl = calloutEl = bar = prevBtn = nextBtn = countEl = segments = drawer = info = api = svg = container = null;
      }

      function sync(state) {
        if (!host) return;
        syncBar(state);
        renderOverlays(state);
        var step = (state.steps || [])[state.stepIndex] || null;
        var stepId = step && step.id;
        if (stepId !== lastStepId) {
          lastStepId = stepId;
          frameStep(step, { instant: false });
          startPulses(step);
        } else {
          placeCallout(step);
        }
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
        placeSheet();
      }

      function inspect() {
        var step = api && typeof api.step === 'function' ? api.step() : null;
        var sample = Archify.view && typeof Archify.view.sample === 'function'
          ? Archify.view.sample()
          : lastPose;
        return {
          camera: {
            x: sample && sample.x,
            y: sample && sample.y,
            tx: sample && sample.x,
            ty: sample && sample.y,
            scale: sample && sample.scale,
            mode: sample && sample.mode,
            settled: cameraSettled && (!Archify.view || typeof Archify.view.settled !== 'function' || Archify.view.settled())
          },
          cameraSettled: cameraSettled && (!Archify.view || typeof Archify.view.settled !== 'function' || Archify.view.settled()),
          overlays: {
            card: cardEl && !cardEl.hidden ? { anchor: currentAnchor } : null,
            panel: step && step.panel ? { type: step.panel.type } : null,
            floatingCallout: step && step.floatingCallout
              ? { targetId: step.floatingCallout.targetId, targetType: step.floatingCallout.targetType, side: currentCalloutSide }
              : null
          }
        };
      }

      return {
        name: 'stage',
        mount: mount,
        unmount: unmount,
        sync: sync,
        showInfo: showInfo,
        hideInfo: hideInfo,
        infoHost: function () { return info; },
        frame: frameStep,
        inspect: inspect
      };
    })();
