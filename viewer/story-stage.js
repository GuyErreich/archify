    /* ============================================================
       Story Layout — unified full-canvas stage. The diagram is the
       whole view. Camera, explanation card, typed panel, floating
       callout, and the bottom step bar share one overlay host.
       ============================================================ */
    Archify.storyLayouts = Archify.storyLayouts || {};
    Archify.storyLayouts.stage = (function () {
      var HEADER_INSET = 92;
      var STEP_BAR_INSET = 88;
      var OVERLAY_GAP = 20;
      var REGION_MIN = 80;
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
      var pane = null;
      var paneBody = null;
      var paneFoot = null;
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
      var pulseOwnerToken = 0;
      var unsubCamera = null;
      var motionObserver = null;
      var viewObserver = null;
      var lastMotionState = null;
      var cameraSettled = true;
      var frameGeneration = 0;
      var calloutRaf = 0;
      var resizeRaf = 0;
      var lastPose = { x: 0, y: 0, scale: 1, mode: 'overview' };
      var sheetModeFlag = false;
      var userHeldCamera = false;
      var SAFE_MARGIN = 32;
      var sheetStack = null;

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

      function storyView() {
        var view = document.documentElement.getAttribute('data-story-view');
        if (view === 'deck') view = 'dock';
        return view === 'split' || view === 'dock' ? view : 'stage';
      }

      function dockedDesktop() {
        return !sheetMode() && storyView() !== 'stage';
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
        return Array.prototype.find.call(svg.querySelectorAll('[data-edge-from][data-edge-to]:not([data-ambient-flow-overlay]), [data-edge-id]'), function (edge) {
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

      function finiteNumber(value) {
        return typeof value === 'number' && Number.isFinite(value);
      }

      function directorBoxes(stateId) {
        if (!stateId || !window.ArchifyDirector || typeof ArchifyDirector.getStateBoxes !== 'function') return null;
        return ArchifyDirector.getStateBoxes(stateId);
      }

      function directorPayload() {
        var node = document.getElementById('archify-states-data');
        if (!node) return null;
        try { return JSON.parse(node.textContent || '{}'); } catch (_) { return null; }
      }

      function cameraFrameName(step) {
        var camera = (step && step.camera) || {};
        if (camera.frame) return camera.frame;
        if (camera.mode === 'overview') return 'overview';
        if (camera.keepInView && camera.keepInView.length) return 'balanced';
        if (step && (step.state || (step.switchOptions && step.switchOptions.length))) return 'balanced';
        return null;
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

      function cameraTargets(step, compiled) {
        var camera = (step && step.camera) || {};
        var mode = camera.mode || 'auto';
        var frame = cameraFrameName(step);
        var keep = Array.isArray(camera.keepInView) ? camera.keepInView.slice() : [];
        var ids = [];
        function add(list) {
          (list || []).forEach(function (id) { if (id && ids.indexOf(id) === -1) ids.push(id); });
        }
        if (frame === 'overview' || mode === 'overview') {
          return { mode: 'overview', frame: 'overview', boxes: overviewBox() ? [overviewBox()] : [], ids: [], keep: keep, focusBoxes: [] };
        }
        if (mode === 'focus' && Array.isArray(camera.targets) && camera.targets.length) add(camera.targets);
        else {
          if (Array.isArray(step && step.focus)) add(step.focus);
          else add(step && step.focus && step.focus.nodes);
          add(step && step.highlight);
          add(step && step.trace && step.trace.edges);
          if (!ids.length) add(idsOf(step));
          if (!ids.length && compiled) {
            add(Object.keys(compiled.nodes || {}));
            add(Object.keys(compiled.frames || {}));
          }
        }
        var focusBoxes = boxesForIds(ids, compiled);
        var keepBoxes = boxesForIds(keep, compiled);
        var unionIds = ids.slice();
        keep.forEach(function (id) { if (id && unionIds.indexOf(id) === -1) unionIds.push(id); });
        return {
          mode: mode,
          frame: frame,
          boxes: boxesForIds(unionIds, compiled),
          ids: ids,
          keep: keep,
          focusBoxes: focusBoxes,
          keepBoxes: keepBoxes
        };
      }

      function overviewBox() {
        var box = viewBox();
        if (!box || box.width <= 0 || box.height <= 0) return null;
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      }

      function boxesForIds(ids, compiled) {
        return (ids || []).map(function (id) {
          var box;
          if (compiled) {
            box = (compiled.nodes && compiled.nodes[id]) || (compiled.frames && compiled.frames[id]);
            if (box && finiteNumber(box.x) && finiteNumber(box.y)) return box;
          }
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

      function makeRect(left, top, right, bottom) {
        return {
          left: left,
          top: top,
          right: right,
          bottom: bottom,
          width: right - left,
          height: bottom - top
        };
      }

      function growRect(box, gap) {
        if (!box) return null;
        return makeRect(box.left - gap, box.top - gap, box.right + gap, box.bottom + gap);
      }

      function visibleRect(node) {
        if (!node || node.hidden) return null;
        try {
          if (getComputedStyle(node).display === 'none') return null;
        } catch (_) { return null; }
        var r = node.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) return null;
        return makeRect(r.left, r.top, r.right, r.bottom);
      }

      function uniqueSorted(values) {
        var copy = values.filter(function (value) { return Number.isFinite(value); });
        copy.sort(function (a, b) { return a - b; });
        var out = [];
        copy.forEach(function (value) {
          if (!out.length || value - out[out.length - 1] > 0.5) out.push(value);
        });
        return out;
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

      function sheetChromeTop() {
        var top = window.innerHeight;
        [cardEl, panelEl, calloutEl, bar, drawer].forEach(function (el) {
          if (!el || el.hidden) return;
          var rect = el.getBoundingClientRect();
          if (rect.width < 8 || rect.height < 8) return;
          try {
            if (getComputedStyle(el).display === 'none') return;
          } catch (_) { return; }
          top = Math.min(top, rect.top);
        });
        if (top >= window.innerHeight - 48) {
          return window.innerHeight - Math.round(window.innerHeight * 0.42);
        }
        return top;
      }

      function sheetBottomInset() {
        var chrome = window.innerHeight - sheetChromeTop() + 12;
        var maxBottom = Math.max(160, window.innerHeight - 220);
        return Math.max(STEP_BAR_INSET, Math.min(maxBottom, Math.round(chrome)));
      }

      function usableInsets(anchor, options) {
        options = options || {};
        var hasPanel = options.hasPanel;
        var hasCallout = options.hasCallout;
        var card = measuredCard();
        var panel = hasPanel ? (measuredPanel() || { width: PANEL_W, height: PANEL_H }) : null;
        var insets = {
          top: HEADER_INSET,
          bottom: STEP_BAR_INSET,
          left: 24,
          right: 24
        };
        if (dockedDesktop()) {
          return { top: 24, bottom: 24, left: 24, right: 24 };
        }
        if (sheetMode()) {
          insets.top = 24;
          insets.bottom = sheetBottomInset();
          return insets;
        }
        if (anchor === 'top-right') insets.right += card.width + OVERLAY_GAP;
        if (anchor === 'top-left') insets.left += card.width + OVERLAY_GAP;
        if (anchor === 'bottom-right') insets.right += card.width + OVERLAY_GAP;
        if (anchor === 'bottom-left' && !panel) insets.left += card.width + OVERLAY_GAP;
        if (panel) insets.left += panel.width + OVERLAY_GAP;
        if (hasCallout) {
          var callout = calloutSize();
          insets.top = Math.max(insets.top, HEADER_INSET + 16);
          insets.bottom = Math.max(insets.bottom, STEP_BAR_INSET + Math.round(callout.height * 0.45));
        }
        return insets;
      }

      function shiftPoseClearingPartialLeft(pose) {
        var m = metrics();
        var vb = viewBox();
        var origin = containerRect();
        if (!m || !vb || !pose || !svg) return pose;
        var kinds = svg.querySelectorAll('[data-legend-kind]');
        if (!kinds.length) return pose;
        var pad = 16;
        var shift = 0;
        Array.prototype.forEach.call(kinds, function (node) {
          var box = boxOf(node);
          if (!box) return;
          var projected = projectBox(box, pose, m, origin, vb);
          if (projected.right > origin.left + 4 && projected.left < origin.left + pad) {
            var need = origin.left + pad - projected.left;
            if (need > shift) shift = need;
          }
        });
        if (shift <= 0) return pose;
        return {
          x: pose.x + shift,
          y: pose.y,
          scale: pose.scale,
          mode: pose.mode,
          overscan: pose.overscan
        };
      }

      function toolbarSlot() {
        var live = visibleRect(document.querySelector('.toolbar'));
        if (live) return live;
        return makeRect(window.innerWidth - 280, 12, window.innerWidth - 12, HEADER_INSET);
      }

      function cardRectFor(anchor) {
        var live = visibleRect(cardEl);
        if (live && anchor === currentAnchor) return live;
        return cardSlot(anchor, measuredCard());
      }

      function panelRectFor() {
        var live = visibleRect(panelEl);
        if (live) return live;
        var size = measuredPanel();
        return size ? panelSlot(size) : null;
      }

      function safeViewport(hasCallout) {
        var bar = barSlot();
        var top = 16;
        var bottom = Math.min(window.innerHeight - STEP_BAR_INSET, bar.top - 12);
        if (hasCallout) {
          var callout = calloutSize();
          top = Math.max(top, 24);
          bottom = Math.min(bottom, window.innerHeight - STEP_BAR_INSET - Math.round(callout.height * 0.45));
        }
        if (bottom - top < REGION_MIN) {
          top = 16;
          bottom = window.innerHeight - STEP_BAR_INSET;
        }
        return makeRect(16, top, window.innerWidth - 16, bottom);
      }

      function hudSlot() {
        return visibleRect(document.querySelector('.diagram-nav'))
          || visibleRect(document.querySelector('[data-view="reset"]'));
      }

      function chromeRects(anchor, hasPanel, margin) {
        var gap = finiteNumber(margin) ? margin : OVERLAY_GAP;
        var rects = [
          growRect(cardRectFor(anchor), gap),
          growRect(toolbarSlot(), 12),
          growRect(barSlot(), 12),
          growRect(hudSlot(), 12)
        ];
        if (hasPanel) {
          var panel = panelRectFor() || panelSlot(measuredPanel() || { width: PANEL_W, height: PANEL_H });
          if (panel) rects.push(growRect(panel, gap));
        }
        return rects.filter(Boolean);
      }

      function regionClear(region, obstacles) {
        if (!region || region.width < REGION_MIN || region.height < REGION_MIN) return false;
        var i;
        for (i = 0; i < obstacles.length; i += 1) {
          if (obstacles[i] && overlapArea(region, obstacles[i]) > 1) return false;
        }
        return true;
      }

      function pushRegion(list, left, top, right, bottom, safe, obstacles) {
        var region = makeRect(
          Math.max(left, safe.left),
          Math.max(top, safe.top),
          Math.min(right, safe.right),
          Math.min(bottom, safe.bottom)
        );
        if (regionClear(region, obstacles)) list.push(region);
      }

      function candidateRegions(anchor, hasPanel, hasCallout, margin) {
        var gap = finiteNumber(margin) ? margin : OVERLAY_GAP;
        var safe = safeViewport(hasCallout);
        var card = growRect(cardRectFor(anchor), gap);
        var panel = null;
        if (hasPanel) {
          panel = growRect(panelRectFor() || panelSlot(measuredPanel() || { width: PANEL_W, height: PANEL_H }), gap);
        }
        var toolbar = growRect(toolbarSlot(), 12);
        var hud = growRect(hudSlot(), 12);
        var obstacles = [card, panel, toolbar, hud].filter(Boolean);
        var regions = [];
        pushRegion(regions, safe.left, safe.top, safe.right, safe.bottom, safe, obstacles);
        var xs = uniqueSorted([safe.left, safe.right].concat(obstacles.map(function (box) { return box.left; }), obstacles.map(function (box) { return box.right; })));
        var ys = uniqueSorted([safe.top, safe.bottom].concat(obstacles.map(function (box) { return box.top; }), obstacles.map(function (box) { return box.bottom; })));
        xs = xs.filter(function (value) { return value >= safe.left && value <= safe.right; });
        ys = ys.filter(function (value) { return value >= safe.top && value <= safe.bottom; });
        var i;
        var j;
        var k;
        var l;
        for (i = 0; i < xs.length; i += 1) {
          for (j = i + 1; j < xs.length; j += 1) {
            for (k = 0; k < ys.length; k += 1) {
              for (l = k + 1; l < ys.length; l += 1) {
                pushRegion(regions, xs[i], ys[k], xs[j], ys[l], safe, obstacles);
              }
            }
          }
        }
        return regions.length ? regions : [safe];
      }

      function insetsFromRegion(region, padding) {
        return {
          left: region.left,
          top: region.top,
          right: window.innerWidth - region.right,
          bottom: window.innerHeight - region.bottom,
          padding: padding
        };
      }

      function poseForBox(box, insets, zoom, options) {
        options = options || {};
        var m = metrics();
        var vb = viewBox();
        var origin = containerRect();
        if (!m || !vb || !box) return { x: 0, y: 0, scale: 1, mode: 'overview' };
        var content = contentPoint(box, m, vb);
        var padding = Number(insets.padding) > 0 ? Number(insets.padding) : 36;
        var left;
        var top;
        var right;
        var bottom;
        if (dockedDesktop()) {
          var splitPad = options.frame ? 32 : 44;
          var dockPad = options.frame ? 28 : 28;
          var edge = storyView() === 'split' ? splitPad : dockPad;
          left = edge;
          top = edge === 32 ? 32 : 24;
          right = m.width - (options.frame ? 32 : 24);
          bottom = m.height - (options.frame ? (storyView() === 'dock' ? 28 : 32) : 24);
        } else {
          left = Math.max(0, insets.left - origin.left);
          top = Math.max(0, insets.top - origin.top);
          right = Math.min(m.width, (window.innerWidth - insets.right) - origin.left);
          bottom = Math.min(m.height, (window.innerHeight - insets.bottom) - origin.top);
        }
        if (options.expandTiny !== false) {
          if (right - left < 160) {
            left = 16;
            right = m.width - 16;
          }
          if (bottom - top < 160) {
            top = Math.max(16, bottom - 220);
            if (bottom - top < 160) {
              bottom = Math.min(m.height - 16, top + 220);
            }
          }
        }
        var availW = Math.max(1, right - left);
        var availH = Math.max(1, bottom - top);
        var fit = Math.min(availW / (content.width + padding * 2), availH / (content.height + padding * 2));
        if (!Number.isFinite(fit) || fit <= 0) fit = ZOOM_MIN;
        var scale = zoom != null ? zoom : fit;
        if (options.frame === 'overview') scale = Math.min(1, scale);
        else if (options.frame === 'tight') scale = Math.max(1.1, Math.min(1.6, scale));
        else if (options.frame === 'wide') scale = Math.max(ZOOM_MIN, Math.min(1.2, scale));
        else if (options.frame === 'balanced') scale = Math.max(0.85, Math.min(1.35, scale));
        if (finiteNumber(options.minScale)) scale = Math.max(options.minScale, scale);
        scale = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, scale));
        var center = options.centerBox ? contentPoint(options.centerBox, m, vb) : content;
        var cx = center.x + center.width / 2;
        var cy = center.y + center.height / 2;
        var x = (left + right) / 2 - cx * scale;
        var y = (top + bottom) / 2 - cy * scale;
        if (options.centerViewport) {
          var desiredX = window.innerWidth / 2 - origin.left - cx * scale;
          var desiredY = window.innerHeight / 2 - origin.top - cy * scale;
          var minX = left + padding - content.x * scale;
          var maxX = right - padding - (content.x + content.width) * scale;
          var minY = top + padding - content.y * scale;
          var maxY = bottom - padding - (content.y + content.height) * scale;
          if (Number.isFinite(minX) && Number.isFinite(maxX) && minX <= maxX) x = Math.max(minX, Math.min(maxX, desiredX));
          if (Number.isFinite(minY) && Number.isFinite(maxY) && minY <= maxY) y = Math.max(minY, Math.min(maxY, desiredY));
        }
        return { x: x, y: y, scale: scale, mode: 'semantic' };
      }

      function scoreFraming(pose, union, m, origin, vb) {
        var projected = projectBox(union, pose, m, origin, vb);
        var dx = projected.left + projected.width / 2 - window.innerWidth / 2;
        var dy = projected.top + projected.height / 2 - window.innerHeight / 2;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (!Number.isFinite(dist)) dist = 0;
        return pose.scale * 1000 - dist * 0.55;
      }

      function pickFraming(union, nodeBoxes, anchor, hasPanel, hasCallout, zoom, padding, m, origin, vb, frame, poseOptions) {
        var gap = frame ? SAFE_MARGIN : OVERLAY_GAP;
        var chrome = chromeRects(anchor, hasPanel, gap);
        var regions = candidateRegions(anchor, hasPanel, hasCallout, gap);
        var best = null;
        var bestScore = -1e12;
        poseOptions = poseOptions || {};
        regions.forEach(function (region) {
          var pose = poseForBox(union, insetsFromRegion(region, padding), zoom, {
            expandTiny: false,
            centerViewport: true,
            frame: frame,
            minScale: poseOptions.minScale,
            centerBox: poseOptions.centerBox
          });
          pose.overscan = true;
          if (overlayHit(pose, nodeBoxes, chrome, m, origin, vb) > 1) return;
          var score = scoreFraming(pose, union, m, origin, vb);
          if (score > bestScore) {
            bestScore = score;
            best = pose;
          }
        });
        if (best) return best;
        var insets = usableInsets(anchor, { hasPanel: hasPanel, hasCallout: hasCallout });
        insets.padding = padding;
        var fallback = poseForBox(union, insets, zoom, {
          frame: frame,
          minScale: poseOptions.minScale,
          centerBox: poseOptions.centerBox
        });
        fallback.overscan = true;
        if (overlayHit(fallback, nodeBoxes, chrome, m, origin, vb) > 1) {
          fallback = biasPose(fallback, chrome, nodeBoxes, m, origin, vb);
        }
        return fallback;
      }

      function overlayHit(pose, nodeBoxes, overlayRects, m, origin, vb) {
        var hit = 0;
        (overlayRects || []).forEach(function (rect) {
          if (!rect) return;
          nodeBoxes.forEach(function (box) {
            hit += overlapArea(rect, projectBox(box, pose, m, origin, vb));
          });
        });
        return hit;
      }

      function biasPose(pose, overlayRects, nodeBoxes, m, origin, vb) {
        var shifted = { x: pose.x, y: pose.y, scale: pose.scale, mode: pose.mode, overscan: true };
        var leftWeight = 0;
        var rightWeight = 0;
        var topWeight = 0;
        var bottomWeight = 0;
        var midX = window.innerWidth / 2;
        var midY = window.innerHeight / 2;
        (overlayRects || []).forEach(function (rect) {
          if (!rect) return;
          if (rect.left + rect.width / 2 < midX) leftWeight += rect.width;
          else rightWeight += rect.width;
          if (rect.top + rect.height / 2 < midY) topWeight += rect.height;
          else bottomWeight += rect.height;
        });
        var i;
        for (i = 0; i < 12; i += 1) {
          if (overlayHit(shifted, nodeBoxes, overlayRects, m, origin, vb) <= 1) return shifted;
          if (rightWeight >= leftWeight) shifted.x -= 28;
          else shifted.x += 28;
          if (topWeight >= bottomWeight) shifted.y += 20;
          else shifted.y -= 20;
        }
        return shifted;
      }

      function applyAnchor(anchor) {
        currentAnchor = anchor || 'top-right';
        if (!cardEl) return;
        cardEl.setAttribute('data-story-anchor', currentAnchor);
        if (sheetMode() || dockedDesktop()) {
          cardEl.style.top = '';
          cardEl.style.left = '';
          cardEl.style.right = '';
          cardEl.style.bottom = '';
          return;
        }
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
        if (userHeldCamera && options.force !== true) {
          cameraSettled = true;
          return;
        }
        var stateId = options.stateId || (api && typeof api.directorState === 'function' ? api.directorState() : null)
          || (step && step.state) || null;
        var compiled = directorBoxes(stateId);
        var target = cameraTargets(step, compiled);
        var union = unionBoxes(target.boxes);
        if (!union) {
          cameraSettled = true;
          if (typeof Archify.view.reset === 'function') Archify.view.reset({ automatic: true });
          return;
        }
        var hasPanel = Boolean(step && (step.panel || (step.statePanels && stateId && step.statePanels[stateId])));
        var hasCallout = Boolean(step && step.floatingCallout);
        var insetOptions = { hasPanel: hasPanel, hasCallout: hasCallout };
        var m = metrics();
        var vb = viewBox();
        var origin = containerRect();
        var zoom = step && step.camera && step.camera.zoom != null
          ? Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number(step.camera.zoom)))
          : null;
        var padding = step && step.camera && step.camera.padding != null ? Number(step.camera.padding) : 36;
        var preferred = preferredAnchor(step);
        var docked = dockedDesktop();
        var frame = target.frame;
        var poseOpts = {
          frame: frame,
          minScale: sheetMode() && target.ids.length ? 0.72 : null,
          centerBox: frame === 'wide' && target.focusBoxes && target.focusBoxes.length
            ? unionBoxes(target.focusBoxes)
            : null
        };
        var pose;
        var choice;
        var panelRect = hasPanel && !sheetMode() && !docked
          ? (panelRectFor() || panelSlot(measuredPanel() || { width: PANEL_W, height: PANEL_H }))
          : null;
        if (sheetMode()) {
          var sheetInsets = usableInsets(preferred, insetOptions);
          sheetInsets.padding = padding;
          if (frame) {
            sheetInsets.left = Math.max(sheetInsets.left, origin.left + 16);
            sheetInsets.right = Math.max(sheetInsets.right, window.innerWidth - origin.right + 16);
          }
          pose = poseForBox(union, sheetInsets, zoom, poseOpts);
          choice = { anchor: preferred, score: 0 };
        } else if (docked) {
          var dockInsets = usableInsets(preferred, insetOptions);
          dockInsets.padding = padding;
          pose = poseForBox(union, dockInsets, zoom, poseOpts);
          pose.overscan = false;
          pose = shiftPoseClearingPartialLeft(pose);
          choice = { anchor: preferred, score: 0 };
        } else {
          pose = pickFraming(union, target.boxes, preferred, hasPanel, hasCallout, zoom, padding, m, origin, vb, frame, poseOpts);
          choice = chooseAnchor(step, pose, target.boxes, panelRect, m, origin, vb);
          if (choice.anchor !== preferred) {
            pose = pickFraming(union, target.boxes, choice.anchor, hasPanel, hasCallout, zoom, padding, m, origin, vb, frame, poseOpts);
          }
          pose.overscan = true;
        }

        applyAnchor(choice.anchor);
        var directorLock = Boolean(stateId && window.ArchifyDirector);
        var duration = step && step.camera && step.camera.durationMs != null
          ? Number(step.camera.durationMs)
          : (directorLock ? 550 : 520);
        if (!finiteNumber(duration) || duration < 0) duration = directorLock ? 550 : 520;
        var generation = ++frameGeneration;
        cameraSettled = false;
        userHeldCamera = false;
        var transaction = Archify.view.frameTo(pose, {
          duration: duration,
          easing: directorLock ? 'easeOutCubic' : 'easeInOutCubic',
          instant: options.instant === true || reducedMotion() || document.documentElement.getAttribute('data-motion') === 'still',
          padding: padding,
          overscan: !docked
        });
        if (transaction && transaction.finished) {
          if (transaction.settled) cameraSettled = true;
          else {
            transaction.finished.then(function () {
              if (generation !== frameGeneration) return;
              cameraSettled = !Archify.view || typeof Archify.view.settled !== 'function' || Archify.view.settled();
            });
          }
        } else cameraSettled = true;
      }

      function shapeLength(shape) {
        try {
          if (typeof shape.getTotalLength === 'function') return shape.getTotalLength();
        } catch (_) {}
        return 0;
      }

      function motionLive() {
        if (document.hidden || reducedMotion()) return false;
        if (document.documentElement.getAttribute('data-motion') === 'still') return false;
        if (Archify.motionGovernor && Archify.motionGovernor.capable &&
            document.documentElement.getAttribute('data-motion') !== 'live') return false;
        return !(Archify.motionGovernor && Archify.motionGovernor.isPaused());
      }

      function releasePulseOwner(options) {
        options = options || {};
        if (pulseOwnerToken && options.release !== false && Archify.motionGovernor) {
          var token = pulseOwnerToken;
          pulseOwnerToken = 0;
          Archify.motionGovernor.release(token);
        } else if (options.release === false) pulseOwnerToken = 0;
      }

      function stopPulses(options) {
        if (pulseRaf) cancelAnimationFrame(pulseRaf);
        pulseRaf = 0;
        pulseEdges = [];
        releasePulseOwner(options);
        if (!svg) return;
        Array.prototype.forEach.call(svg.querySelectorAll('[data-story-pulse-overlay]'), function (node) {
          if (node.parentNode) node.parentNode.removeChild(node);
        });
      }

      function startPulses(step) {
        stopPulses();
        if (!svg || !step || !step.trace || step.trace.pulse === false) return;
        if (!motionLive()) return;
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
        if (Archify.motionGovernor && Archify.motionGovernor.capable) {
          pulseOwnerToken = Archify.motionGovernor.claim('story', function () {
            stopPulses({ release: false });
          });
        }
        var tick = function (now) {
          if (!motionLive() || !pulseEdges.length) {
            pulseRaf = 0;
            stopPulses();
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

      function activeNodeRects(step) {
        var ids = [];
        function add(list) {
          (list || []).forEach(function (id) {
            if (id && ids.indexOf(id) === -1) ids.push(id);
          });
        }
        if (Array.isArray(step && step.focus)) add(step.focus);
        else add(step && step.focus && step.focus.nodes);
        add(step && step.highlight);
        add(step && step.camera && step.camera.targets);
        add(step && step.visible);
        var rects = [];
        ids.forEach(function (id) {
          var node = findNode(id);
          if (!node) return;
          var rect = node.getBoundingClientRect();
          if (rect.width >= 4 && rect.height >= 4) {
            rects.push({
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height
            });
          }
        });
        return rects;
      }

      function placeCallout(step) {
        if (!calloutEl || calloutEl.hidden || sheetMode()) return;
        var callout = step && step.floatingCallout;
        var anchor = screenAnchor(callout);
        if (!anchor) return;
        var size = calloutSize();
        var gap = 18;
        var docked = dockedDesktop();
        var canvas = docked && container ? containerRect() : null;
        var minLeft = canvas ? canvas.left + 16 : 16;
        var maxLeft = canvas ? canvas.right - size.width - 16 : window.innerWidth - size.width - 16;
        var minTop = canvas ? canvas.top + 16 : HEADER_INSET;
        var maxTop = canvas ? canvas.bottom - size.height - 16 : window.innerHeight - STEP_BAR_INSET - size.height;
        var preferred = callout.side && callout.side !== 'auto' ? callout.side : 'right';
        var order = [preferred, 'right', 'left', 'top', 'bottom'].filter(function (side, index, list) {
          return list.indexOf(side) === index;
        });
        var chromeObstacles = docked ? [] : [cardSlot(currentAnchor, measuredCard()), barSlot()];
        var panelRect = !docked && measuredPanel() ? panelSlot(measuredPanel()) : null;
        if (panelRect) chromeObstacles.push(panelRect);
        if (anchor.rect) chromeObstacles.push(anchor.rect);
        var nodeObstacles = activeNodeRects(step);
        function clampRect(left, top, side) {
          left = Math.max(minLeft, Math.min(maxLeft, left));
          top = Math.max(minTop, Math.min(maxTop, top));
          return { left: left, top: top, right: left + size.width, bottom: top + size.height, width: size.width, height: size.height, side: side };
        }
        function rectFor(side) {
          var left = anchor.x - size.width / 2;
          var top = anchor.y - size.height / 2;
          if (side === 'right') { left = anchor.x + gap; top = anchor.y - size.height / 2; }
          if (side === 'left') { left = anchor.x - gap - size.width; top = anchor.y - size.height / 2; }
          if (side === 'top') { left = anchor.x - size.width / 2; top = anchor.y - gap - size.height; }
          if (side === 'bottom') { left = anchor.x - size.width / 2; top = anchor.y + gap; }
          return clampRect(left, top, side);
        }
        function nudgeClear(rect) {
          var shifted = {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
            side: rect.side
          };
          var i;
          for (i = 0; i < 16; i += 1) {
            var pushX = 0;
            var pushY = 0;
            var hit = 0;
            nodeObstacles.forEach(function (node) {
              var a = overlapArea(shifted, node);
              if (a <= 0) return;
              hit += a;
              if (rect.side === 'right') pushX = Math.max(pushX, node.right + gap - shifted.left);
              else if (rect.side === 'left') pushX = Math.min(pushX, node.left - gap - shifted.right);
              else if (rect.side === 'top') pushY = Math.min(pushY, node.top - gap - shifted.bottom);
              else pushY = Math.max(pushY, node.bottom + gap - shifted.top);
            });
            if (hit <= 1) return shifted;
            if (rect.side === 'top' || rect.side === 'bottom') {
              shifted = clampRect(shifted.left, shifted.top + (pushY || (rect.side === 'top' ? -24 : 24)), rect.side);
            } else {
              shifted = clampRect(shifted.left + (pushX || (rect.side === 'right' ? 24 : -24)), shifted.top, rect.side);
            }
          }
          return shifted;
        }
        var best = nudgeClear(rectFor(preferred));
        var bestHit = 1e12;
        order.forEach(function (side) {
          var rect = nudgeClear(rectFor(side));
          var hit = 0;
          chromeObstacles.forEach(function (obstacle) { hit += overlapArea(rect, obstacle); });
          nodeObstacles.forEach(function (obstacle) { hit += overlapArea(rect, obstacle) * 8; });
          if (side === preferred) hit -= 1;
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

      function schedulePlaceCallout() {
        if (calloutRaf) return;
        calloutRaf = requestAnimationFrame(function () {
          calloutRaf = 0;
          var step = api && typeof api.step === 'function' ? api.step() : null;
          placeCallout(step);
        });
      }

      function applyView() {
        if (!host || !pane) return;
        var view = dockedDesktop() ? storyView() : 'stage';
        pane.setAttribute('data-story-view-pane', view);
        pane.setAttribute('data-story-panel', panelEl && !panelEl.hidden ? 'true' : 'false');
        if (view === 'stage') {
          if (bar && bar.parentNode !== host) host.appendChild(bar);
          if (pane.parentNode) pane.parentNode.removeChild(pane);
          pane.hidden = true;
          placeSheetStack();
        } else {
          if (sheetStack) sheetStack.hidden = true;
          var root = document.querySelector('.container') || document.body;
          if (pane.parentNode !== root) root.appendChild(pane);
          pane.hidden = false;
          if (cardEl && paneBody) paneBody.appendChild(cardEl);
          if (panelEl && paneBody) paneBody.appendChild(panelEl);
          if (bar && paneFoot) paneFoot.appendChild(bar);
          if (cardEl) {
            cardEl.style.top = '';
            cardEl.style.left = '';
            cardEl.style.right = '';
            cardEl.style.bottom = '';
          }
          if (panelEl) {
            panelEl.style.top = '';
            panelEl.style.left = '';
            panelEl.style.right = '';
            panelEl.style.bottom = '';
          }
        }
      }

      function onViewChange() {
        applyView();
        placeSheet();
        if (!api) return;
        renderOverlays(snapshotState());
        frameStep(api.step && api.step(), { instant: true, force: true });
      }

      function placeSheetStack() {
        if (!sheetStack || !host || !cardEl) return;
        if (dockedDesktop()) {
          sheetStack.hidden = true;
          return;
        }
        if (sheetMode()) {
          sheetStack.hidden = false;
          if (cardEl.parentNode !== sheetStack) sheetStack.appendChild(cardEl);
          if (panelEl && !panelEl.hidden) {
            if (panelEl.parentNode !== sheetStack) sheetStack.appendChild(panelEl);
          } else if (panelEl && panelEl.parentNode === sheetStack) {
            host.insertBefore(panelEl, sheetStack.nextSibling);
          }
          if (sheetStack.parentNode !== host) host.insertBefore(sheetStack, calloutEl || drawer || bar);
          cardEl.style.top = '';
          cardEl.style.left = '';
          cardEl.style.right = '';
          cardEl.style.bottom = '';
          if (panelEl) {
            panelEl.style.top = '';
            panelEl.style.left = '';
            panelEl.style.right = '';
            panelEl.style.bottom = '';
          }
          return;
        }
        sheetStack.hidden = true;
        if (cardEl.parentNode !== host) host.insertBefore(cardEl, sheetStack);
        if (panelEl && panelEl.parentNode !== host) host.insertBefore(panelEl, sheetStack);
      }

      function placeSheet() {
        var mobile = sheetMode();
        sheetModeFlag = mobile;
        if (!host) return;
        if (mobile) host.setAttribute('data-story-sheet-mode', 'true');
        else host.removeAttribute('data-story-sheet-mode');
        document.documentElement.toggleAttribute('data-story-sheet-mode', mobile);
        placeSheetStack();
        if (!drawer) return;
        if (mobile && !drawer.hidden) {
          if (drawer.parentNode !== document.body) document.body.appendChild(drawer);
          drawer.setAttribute('data-story-sheet', 'true');
        } else if (!mobile) {
          if (host && drawer.parentNode !== host) host.appendChild(drawer);
          drawer.removeAttribute('data-story-sheet');
        }
      }

      function directorStateRecord(id) {
        var payload = directorPayload();
        var n;
        if (!payload || !Array.isArray(payload.states) || !id) return null;
        for (n = 0; n < payload.states.length; n += 1) {
          if (payload.states[n] && payload.states[n].id === id) return payload.states[n];
        }
        return null;
      }

      function boxMoved(a, b) {
        if (!a || !b) return false;
        return a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height;
      }

      function countDiff(fromId, toId) {
        var from = directorStateRecord(fromId);
        var to = directorStateRecord(toId);
        var added = 0;
        var removed = 0;
        var moved = 0;
        function walk(fromMap, toMap) {
          var id;
          fromMap = fromMap || {};
          toMap = toMap || {};
          for (id in toMap) {
            if (!Object.prototype.hasOwnProperty.call(toMap, id)) continue;
            if (!fromMap[id]) added += 1;
            else if (boxMoved(fromMap[id], toMap[id])) moved += 1;
          }
          for (id in fromMap) {
            if (!Object.prototype.hasOwnProperty.call(fromMap, id)) continue;
            if (!toMap[id]) removed += 1;
          }
        }
        if (!from || !to) return { added: 0, moved: 0, removed: 0 };
        walk(from.nodes, to.nodes);
        walk(from.frames, to.frames);
        walk(from.edges, to.edges);
        return { added: added, moved: moved, removed: removed };
      }

      function activePanel(step, stateId) {
        if (step && step.statePanels && stateId && step.statePanels[stateId]) return step.statePanels[stateId];
        return step && step.panel ? step.panel : null;
      }

      function directorChrome(step, stateId) {
        var payload = directorPayload();
        var options = [];
        var mode = payload && payload.mode === 'switch' ? 'switch' : 'diff';
        var ids = step && Array.isArray(step.switchOptions) ? step.switchOptions : [];
        var current = directorStateRecord(stateId);
        var baseline = payload && payload.defaultState;
        var summaryLine = '';
        if (!ids.length) return null;
        ids.forEach(function (id) {
          var record = directorStateRecord(id);
          options.push({
            id: id,
            label: record && record.label ? record.label : id,
            pressed: id === stateId
          });
        });
        if (current && current.summary) summaryLine = current.summary;
        else if (current && current.tradeoffs) summaryLine = current.tradeoffs;
        return {
          mode: mode,
          options: options,
          replayIcon: true,
          diff: mode === 'diff' && stateId && stateId !== baseline ? countDiff(baseline, stateId) : null,
          summaryLine: mode === 'switch' ? summaryLine : '',
          chips: mode === 'switch' && overlays() ? overlays().metricChips(current && current.metrics) : []
        };
      }

      function renderOverlays(state) {
        var step = (state && state.steps && state.steps[state.stepIndex]) || (api && api.step && api.step()) || {};
        var stateId = api && typeof api.directorState === 'function' ? api.directorState() : (step.state || null);
        var panel = activePanel(step, stateId);
        var chrome = directorChrome(step, stateId);
        var replay = Boolean(step.state && !(step.switchOptions && step.switchOptions.length) && window.ArchifyDirector);
        if (overlays()) {
          overlays().renderExplanationCard(cardEl, {
            title: step.title,
            body: step.body,
            stepIndex: state.stepIndex || 0,
            stepCount: (state.steps || []).length || 1,
            replay: replay,
            directorChrome: chrome
          });
          overlays().renderPanel(panelEl, panel);
          overlays().renderFloatingCallout(calloutEl, step.floatingCallout || null);
        }
        if (panelEl) {
          if (stateId) panelEl.setAttribute('data-story-panel-state', stateId);
          else panelEl.removeAttribute('data-story-panel-state');
        }
        if (cardEl) cardEl.hidden = sheetMode() && Boolean(state && state.nodeId);
        if (panelEl) panelEl.hidden = !panel || (sheetMode() && Boolean(state && state.nodeId));
        if (calloutEl) calloutEl.hidden = !step.floatingCallout || (sheetMode() && Boolean(state && state.nodeId));
        applyView();
        applyAnchor(currentAnchor);
        if (sheetMode()) {
          if (calloutEl) {
            calloutEl.style.left = '';
            calloutEl.style.top = '';
            calloutEl.removeAttribute('data-story-callout-side');
          }
        } else placeCallout(step);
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
          if (i === index) {
            btn.setAttribute('data-story-active-step', '');
            requestAnimationFrame(function () {
              if (typeof btn.scrollIntoView === 'function') {
                try { btn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' }); }
                catch (_) { btn.scrollIntoView(false); }
              }
            });
          }
          btn.addEventListener('click', function () { api.goto(i); });
          segments.appendChild(btn);
        });
      }

      function onCameraFrame(pose) {
        lastPose = pose || lastPose;
        if (pose && pose.mode === 'manual') userHeldCamera = true;
        schedulePlaceCallout();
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
        paneBody = el('div', { class: 'story-view-body', 'data-story-view-body': '' });
        paneFoot = el('div', { class: 'story-view-foot', 'data-story-view-foot': '' });
        pane = el('div', {
          class: 'story-view-pane no-print',
          'data-story-view-pane': '',
          hidden: true
        }, [paneBody, paneFoot]);
        sheetStack = el('div', {
          class: 'story-sheet-stack',
          'data-story-sheet-stack': '',
          hidden: true
        });
        host.appendChild(cardEl);
        host.appendChild(panelEl);
        host.appendChild(sheetStack);
        host.appendChild(calloutEl);
        host.appendChild(drawer);
        host.appendChild(bar);
        (root.body || document.body).appendChild(host);
        prevBtn.addEventListener('click', function () { api.prev(); });
        nextBtn.addEventListener('click', function () { api.next(); });
        cardEl.addEventListener('click', function (event) {
          var option = event.target && event.target.closest && event.target.closest('[data-story-director-option]');
          if (option && api && typeof api.selectDirectorOption === 'function') {
            event.preventDefault();
            api.selectDirectorOption(option.getAttribute('data-story-director-option'));
            return;
          }
          if (event.target && event.target.closest && event.target.closest('[data-story-director-replay]')
              && api && typeof api.replayDirector === 'function') {
            event.preventDefault();
            api.replayDirector();
          }
        });
        window.addEventListener('resize', onResize);
        if (Archify.view && typeof Archify.view.onFrame === 'function') {
          unsubCamera = Archify.view.onFrame(onCameraFrame);
        }
        document.addEventListener('visibilitychange', onVisibility);
        lastMotionState = document.documentElement.getAttribute('data-motion');
        if (typeof MutationObserver !== 'undefined') {
          motionObserver = new MutationObserver(onMotionChange);
          motionObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
          viewObserver = new MutationObserver(onViewChange);
          viewObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-story-view'] });
        }
        document.addEventListener('archify:story-view-change', onViewChange);
        applyView();
        placeSheet();
        return host;
      }

      function onMotionChange() {
        var next = document.documentElement.getAttribute('data-motion');
        if (next === lastMotionState) return;
        lastMotionState = next;
        var step = api && typeof api.step === 'function' ? api.step() : null;
        if (motionLive() && step && !pulseRaf) startPulses(step);
        else if (!motionLive()) stopPulses();
      }

      function onVisibility() {
        var step = api && typeof api.step === 'function' ? api.step() : null;
        if (!motionLive()) stopPulses();
        else if (step) startPulses(step);
      }

      function onResize() {
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(function () {
          resizeRaf = 0;
          if (!api) return;
          var state = snapshotState();
          renderOverlays(state);
          if (userHeldCamera) return;
          frameStep(api.step && api.step(), { instant: true, force: true });
        });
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
        if (motionObserver) {
          motionObserver.disconnect();
          motionObserver = null;
        }
        if (viewObserver) {
          viewObserver.disconnect();
          viewObserver = null;
        }
        document.removeEventListener('archify:story-view-change', onViewChange);
        if (typeof unsubCamera === 'function') unsubCamera();
        if (calloutRaf) cancelAnimationFrame(calloutRaf);
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        calloutRaf = 0;
        resizeRaf = 0;
        frameGeneration += 1;
        lastStepId = null;
        lastMotionState = null;
        stopPulses();
        if (drawer && drawer.parentNode) drawer.parentNode.removeChild(drawer);
        if (pane && pane.parentNode) pane.parentNode.removeChild(pane);
        if (host && host.parentNode) host.parentNode.removeChild(host);
        document.documentElement.removeAttribute('data-story-sheet-mode');
        host = pane = paneBody = paneFoot = cardEl = panelEl = calloutEl = bar = prevBtn = nextBtn = countEl = segments = drawer = info = api = svg = container = sheetStack = null;
      }

      function sync(state) {
        if (!host) return;
        syncBar(state);
        renderOverlays(state);
        var step = (state.steps || [])[state.stepIndex] || null;
        var stepId = step && step.id;
        if (stepId !== lastStepId) {
          lastStepId = stepId;
          userHeldCamera = false;
          frameStep(step, { instant: false, force: true });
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
        var sid = api && typeof api.directorState === 'function' ? api.directorState() : (step && step.state);
        var resolvedPanel = activePanel(step, sid);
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
            panel: resolvedPanel ? { type: resolvedPanel.type } : null,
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
        applyView: applyView,
        inspect: inspect
      };
    })();
