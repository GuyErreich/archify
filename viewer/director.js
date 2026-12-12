    /* ============================================================
       ArchifyDirector — multi-state FLIP + arrow morph engine.
       Boots only when #archify-states-data is present.
       ============================================================ */
    window.ArchifyDirector = {
      goTo: function () { return false; },
      next: function () { return false; },
      prev: function () { return false; },
      replay: function () { return false; },
      getStateBoxes: function () { return null; },
      state: function () {
        return { mode: null, current: null, states: [], transitioning: false, settled: true };
      }
    };

    Archify.director = (function () {
      var dataNode = document.getElementById('archify-states-data');
      if (!dataNode) return { active: function () { return false; } };

      var html = document.documentElement;
      var svg = document.querySelector('.diagram-container svg');
      var payload = null;
      try { payload = JSON.parse(dataNode.textContent || '{}'); } catch (_) { payload = null; }
      if (!payload || !Array.isArray(payload.states) || payload.states.length < 2 || !svg) {
        return { active: function () { return false; } };
      }

      var states = payload.states;
      var stateById = {};
      var stateIds = [];
      var i;
      for (i = 0; i < states.length; i += 1) {
        stateById[states[i].id] = states[i];
        stateIds.push(states[i].id);
      }
      var mode = payload.mode === 'switch' ? 'switch' : 'diff';
      var defaultState = stateById[payload.defaultState] ? payload.defaultState : stateIds[0];
      var currentId = defaultState;
      var lastFrom = null;
      var transitioning = false;
      var settled = true;
      var transitionId = 0;
      var raf = 0;
      var badgesOn = mode === 'diff';
      var DURATION = 850;
      var EDGE_EXIT_END = 140;
      var EXIT_END = 450;
      var FLIP_START = 140;
      var FLIP_END = 0.90 * DURATION;
      var ENTER_START = 0.28 * DURATION;
      var MARKER_ENTER = 0.85;
      var DASH_SCALE = 0.85;
      var SAMPLE_COUNT = 24;
      var PRESETS = {
        standard: true,
        'insert-between': true,
        'swap-in-place': true,
        'expand-fanout': true,
        'collapse-merge': true,
        instant: true
      };
      var liveNodes = {};
      var liveEdges = {};
      var liveLabels = {};
      var restNodes = {};
      var restFrames = {};
      var restEdges = {};
      var restLabels = {};
      var switcher = null;
      var badgeLayer = null;
      var canvas = document.querySelector('.diagram-container');

      function setTransitioning(active) {
        transitioning = !!active;
        if (transitioning) html.setAttribute('data-director-transitioning', 'true');
        else html.removeAttribute('data-director-transitioning');
      }

      function finiteNumber(value) {
        return typeof value === 'number' && Number.isFinite(value);
      }

      function clamp01(value) {
        if (!finiteNumber(value)) return 0;
        if (value <= 0) return 0;
        if (value >= 1) return 1;
        return value;
      }

      function ease(t) {
        var x = clamp01(t);
        return x * x * x * (x * (x * 6 - 15) + 10);
      }

      function easeOutCubic(t) {
        var x = 1 - clamp01(t);
        return 1 - x * x * x;
      }

      function phase(now, start, end) {
        if (now <= start) return 0;
        if (now >= end) return 1;
        return clamp01((now - start) / (end - start));
      }

      function prefersStill() {
        if (html.getAttribute('data-motion') === 'still') return true;
        try {
          return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        } catch (_) {
          return false;
        }
      }

      function queryState() {
        try {
          var params = new URLSearchParams(window.location.search);
          var requested = params.get('state');
          if (requested && stateById[requested]) return requested;
        } catch (_) {}
        return null;
      }

      function ownsState(el, id) {
        var raw = el.getAttribute('data-director-states') || '';
        var parts = raw.split(/\s+/);
        var n;
        for (n = 0; n < parts.length; n += 1) {
          if (parts[n] === id) return true;
        }
        return false;
      }

      function edgeEndpointsInState(el, stateId) {
        var from = el.getAttribute('data-director-from') || el.getAttribute('data-edge-from');
        var to = el.getAttribute('data-director-to') || el.getAttribute('data-edge-to');
        var state;
        if (!from && !to) return true;
        state = stateById[stateId];
        if (!state || !state.nodes) return false;
        if (from && !state.nodes[from]) return false;
        if (to && !state.nodes[to]) return false;
        return true;
      }

      function edgeActiveInState(el, stateId) {
        return ownsState(el, stateId) && edgeEndpointsInState(el, stateId);
      }

      function nodeEls() {
        return svg.querySelectorAll('[data-director-el="node"][data-node-id]');
      }

      function frameEls() {
        return svg.querySelectorAll('[data-director-el="frame"]');
      }

      function edgeEls() {
        return svg.querySelectorAll('[data-director-el="edge"]');
      }

      function labelEls() {
        return svg.querySelectorAll('[data-director-el="edge-label"]');
      }

      function restBox(kind, id) {
        var table = kind === 'frame' ? restFrames : restNodes;
        return table[id];
      }

      function captureRest() {
        var nodes = nodeEls();
        var frames = frameEls();
        var edges = edgeEls();
        var n;
        var el;
        var id;
        var def = stateById[defaultState];
        for (n = 0; n < nodes.length; n += 1) {
          el = nodes[n];
          id = el.getAttribute('data-node-id');
          if (!id) continue;
          restNodes[id] = (def.nodes && def.nodes[id]) || firstBox(id, 'nodes');
        }
        for (n = 0; n < frames.length; n += 1) {
          el = frames[n];
          id = el.getAttribute('data-director-frame');
          if (!id) continue;
          restFrames[id] = (def.frames && def.frames[id]) || firstBox(id, 'frames');
        }
        for (n = 0; n < edges.length; n += 1) {
          el = edges[n];
          id = el.getAttribute('data-director-key');
          if (!id) continue;
          restEdges[id] = (def.edges && def.edges[id]) || firstEdge(id);
        }
        var labels = labelEls();
        for (n = 0; n < labels.length; n += 1) {
          el = labels[n];
          id = el.getAttribute('data-director-key');
          if (!id) continue;
          restLabels[id] = restEdges[id] || firstEdge(id);
        }
      }

      function firstBox(id, field) {
        var s;
        for (s = 0; s < states.length; s += 1) {
          if (states[s][field] && states[s][field][id]) return states[s][field][id];
        }
        return { x: 0, y: 0, width: 0, height: 0 };
      }

      function firstEdge(id) {
        var s;
        for (s = 0; s < states.length; s += 1) {
          if (states[s].edges && states[s].edges[id]) return states[s].edges[id];
        }
        return { points: [], from: '', to: '' };
      }

      function pointsPath(points) {
        if (!points || !points.length) return '';
        var d = 'M ' + points[0][0] + ' ' + points[0][1];
        var n;
        for (n = 1; n < points.length; n += 1) d += ' L ' + points[n][0] + ' ' + points[n][1];
        return d;
      }

      function lerp(a, b, t) {
        return a + (b - a) * t;
      }

      function lerpPoints(fromPts, toPts, t) {
        var count = SAMPLE_COUNT;
        var out = [];
        var n;
        var a;
        var b;
        var src = fromPts && fromPts.length ? fromPts : [[0, 0]];
        var dst = toPts && toPts.length ? toPts : src;
        for (n = 0; n < count; n += 1) {
          a = src[Math.min(n, src.length - 1)];
          b = dst[Math.min(n, dst.length - 1)];
          out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
        }
        return out;
      }

      function setShift(el, dx, dy, scale, box) {
        var x = finiteNumber(dx) ? dx : 0;
        var y = finiteNumber(dy) ? dy : 0;
        var s = finiteNumber(scale) ? scale : 1;
        var w;
        var h;
        var parts = [];
        if (box && Math.abs(s - 1) > 0.001) {
          w = finiteNumber(box.width) ? box.width : 0;
          h = finiteNumber(box.height) ? box.height : 0;
          x += (1 - s) * w / 2;
          y += (1 - s) * h / 2;
        }
        if (Math.abs(x) > 0.01 || Math.abs(y) > 0.01) parts.push('translate(' + x + 'px, ' + y + 'px)');
        if (Math.abs(s - 1) > 0.001) parts.push('scale(' + s + ')');
        el.style.transform = parts.join(' ');
      }

      function setOpacity(el, value) {
        var next = clamp01(value);
        if (next >= 0.995) el.style.opacity = '';
        else el.style.opacity = String(next);
      }

      function overlayNodes(el) {
        var out = [];
        var key = el && el.getAttribute('data-director-key');
        var nodes = svg.querySelectorAll('[data-ambient-flow-overlay]');
        var node;
        var n;
        for (n = 0; n < nodes.length; n += 1) {
          node = nodes[n];
          if (node.__archifySourceEdge === el) out.push(node);
          else if (key && node.__archifyDirectorKey === key) out.push(node);
        }
        if (out.length) return out;
        node = el && el.nextElementSibling;
        while (node && node.hasAttribute && node.hasAttribute('data-ambient-flow-overlay')) {
          out.push(node);
          node = node.nextElementSibling;
        }
        return out;
      }

      function paintOverlay(node, hidden) {
        if (hidden || transitioning) {
          node.classList.add('director-flow-hidden');
          node.style.display = 'none';
          node.style.animationPlayState = 'paused';
        } else {
          node.classList.remove('director-flow-hidden');
          node.style.display = '';
          node.style.animationPlayState = '';
        }
      }

      function freezeLiveOverlays() {
        var nodes = svg.querySelectorAll('.ambient-edge-flow');
        var n;
        for (n = 0; n < nodes.length; n += 1) paintOverlay(nodes[n], true);
      }

      function markerVisible(el, show) {
        var stored = el.__archifyMarkerEnd;
        var current = el.getAttribute('marker-end');
        if (!show) {
          if (current && current !== 'none') el.__archifyMarkerEnd = current;
          if (current && current !== 'none') el.setAttribute('marker-end', 'none');
          return;
        }
        if (stored) {
          el.setAttribute('marker-end', stored);
          el.__archifyMarkerEnd = '';
        }
      }

      function liveBox(id) {
        var rest = restNodes[id];
        var live = liveNodes[id];
        var dx;
        var dy;
        var s;
        var w;
        var h;
        var x;
        var y;
        if (!rest) return null;
        dx = live && finiteNumber(live.dx) ? live.dx : 0;
        dy = live && finiteNumber(live.dy) ? live.dy : 0;
        s = live && finiteNumber(live.scale) ? live.scale : 1;
        w = finiteNumber(rest.width) ? rest.width : 0;
        h = finiteNumber(rest.height) ? rest.height : 0;
        x = (finiteNumber(rest.x) ? rest.x : 0) + dx;
        y = (finiteNumber(rest.y) ? rest.y : 0) + dy;
        if (s < 0.999 || s > 1.001) {
          x += (1 - s) * w / 2;
          y += (1 - s) * h / 2;
          w *= s;
          h *= s;
        }
        if (!(w > 0) || !(h > 0)) return null;
        return { x: x, y: y, width: w, height: h };
      }

      function boxBorderPoint(box, toward) {
        var cx;
        var cy;
        var dx;
        var dy;
        var adx;
        var ady;
        var hw;
        var hh;
        var t;
        if (!box || !toward) return null;
        cx = box.x + box.width / 2;
        cy = box.y + box.height / 2;
        dx = toward[0] - cx;
        dy = toward[1] - cy;
        adx = dx < 0 ? -dx : dx;
        ady = dy < 0 ? -dy : dy;
        hw = box.width / 2;
        hh = box.height / 2;
        if (adx < 0.001 && ady < 0.001) return [cx, cy];
        if (adx * hh > ady * hw) t = hw / adx;
        else t = hh / ady;
        if (!finiteNumber(t)) return [cx, cy];
        return [cx + dx * t, cy + dy * t];
      }

      function authoredNodeBox(stateId, id) {
        var state = id && stateId ? stateById[stateId] : null;
        var box = state && state.nodes ? state.nodes[id] : null;
        var w;
        var h;
        if (!box) return null;
        w = finiteNumber(box.width) ? box.width : 0;
        h = finiteNumber(box.height) ? box.height : 0;
        if (!(w > 0) || !(h > 0)) return null;
        return box;
      }

      function portUV(authored, box) {
        var rw;
        var rh;
        var rx;
        var ry;
        var u;
        var v;
        if (!box || !authored || !finiteNumber(authored[0]) || !finiteNumber(authored[1])) return null;
        rw = finiteNumber(box.width) ? box.width : 0;
        rh = finiteNumber(box.height) ? box.height : 0;
        rx = finiteNumber(box.x) ? box.x : 0;
        ry = finiteNumber(box.y) ? box.y : 0;
        if (!(rw > 0) || !(rh > 0)) return null;
        u = (authored[0] - rx) / rw;
        v = (authored[1] - ry) / rh;
        if (!finiteNumber(u) || !finiteNumber(v) || u < 0 || u > 1 || v < 0 || v > 1) return null;
        return [u, v];
      }

      function applyPortUV(live, uv) {
        return [
          live.x + uv[0] * live.width,
          live.y + uv[1] * live.height
        ];
      }

      function mapPort(id, authored, toward, stateId) {
        var live = liveBox(id);
        var uv;
        if (!live) return null;
        uv = portUV(authored, authoredNodeBox(stateId, id));
        if (!uv) return boxBorderPoint(live, toward || authored);
        return applyPortUV(live, uv);
      }

      function mapPortLerp(id, fromAuthored, toAuthored, fromId, toId, flipT, toward) {
        var live = liveBox(id);
        var fromUV;
        var toUV;
        var uv;
        if (!live) return null;
        fromUV = portUV(fromAuthored, authoredNodeBox(fromId, id));
        toUV = portUV(toAuthored, authoredNodeBox(toId, id));
        if (!fromUV || !toUV) return boxBorderPoint(live, toward || toAuthored || fromAuthored);
        uv = [lerp(fromUV[0], toUV[0], flipT), lerp(fromUV[1], toUV[1], flipT)];
        return applyPortUV(live, uv);
      }

      function pinEdgeEnds(pts, el, kind, fromId, toId, flipT, fromPts, toPts) {
        var out;
        var from;
        var to;
        var start;
        var end;
        var last;
        var towardStart;
        var towardEnd;
        var fromStart;
        var fromEnd;
        var toStart;
        var toEnd;
        if (!pts || pts.length < 2) return pts;
        out = pts.slice();
        last = out.length - 1;
        from = el.getAttribute('data-director-from') || el.getAttribute('data-edge-from');
        to = el.getAttribute('data-director-to') || el.getAttribute('data-edge-to');
        towardStart = out[1];
        towardEnd = out[last - 1];
        fromStart = fromPts && fromPts.length > 1 ? fromPts[0] : out[0];
        fromEnd = fromPts && fromPts.length > 1 ? fromPts[fromPts.length - 1] : out[last];
        toStart = toPts && toPts.length > 1 ? toPts[0] : out[0];
        toEnd = toPts && toPts.length > 1 ? toPts[toPts.length - 1] : out[last];
        if (kind === 'persist') {
          start = mapPortLerp(from, fromStart, toStart, fromId, toId, flipT, towardStart);
          end = mapPortLerp(to, fromEnd, toEnd, fromId, toId, flipT, towardEnd);
        } else if (kind === 'enter') {
          start = mapPort(from, toStart, towardStart, toId);
          end = mapPort(to, toEnd, towardEnd, toId);
        } else {
          start = mapPort(from, fromStart, towardStart, fromId);
          end = mapPort(to, fromEnd, towardEnd, fromId);
        }
        if (start) out[0] = start;
        if (end) out[last] = end;
        return out;
      }

      function nodeScale(id) {
        var live = id ? liveNodes[id] : null;
        if (live && finiteNumber(live.scale)) return live.scale;
        return 1;
      }

      function endpointsReady(el, record) {
        var from = (record && record.from) || (el && (el.getAttribute('data-director-from') || el.getAttribute('data-edge-from')));
        var to = (record && record.to) || (el && (el.getAttribute('data-director-to') || el.getAttribute('data-edge-to')));
        return nodeScale(from) >= DASH_SCALE && nodeScale(to) >= DASH_SCALE;
      }

      function syncLiveMotion(stateId) {
        var motion = Archify.motionGovernor;
        if (!motion || typeof motion.syncDirectorState !== 'function') return;
        motion.syncDirectorState(stateId || currentId);
      }

      function edgeFamily(el) {
        var host = el && el.parentNode;
        var role = host && host.getAttribute && host.getAttribute('data-graph-role');
        var edges;
        var kids;
        var out;
        var n;
        if (!host || host === svg) return [el];
        edges = host.querySelectorAll('[data-director-el="edge"]');
        if (role !== 'automatic-crossover' && edges.length !== 1) return [el];
        kids = host.querySelectorAll('path, line, polyline');
        out = [];
        for (n = 0; n < kids.length; n += 1) {
          if (kids[n].hasAttribute && kids[n].hasAttribute('data-ambient-flow-overlay')) continue;
          out.push(kids[n]);
        }
        return out.length ? out : [el];
      }

      function paintEdgeFamily(el, opacity, hidden, d) {
        var family = edgeFamily(el);
        var overlays = overlayNodes(el);
        var n;
        var node;
        var host = el && el.parentNode;
        var role = host && host.getAttribute && host.getAttribute('data-graph-role');
        var revealed = false;
        var wasHidden;
        var freezeOverlays = transitioning;
        var grouped = !!(host && (role === 'automatic-crossover' || host.querySelectorAll('[data-director-el="edge"]').length === 1));
        var hostWasHidden = !!(host && host.style && host.style.visibility === 'hidden');
        for (n = 0; n < family.length; n += 1) {
          node = family[n];
          if (d) node.setAttribute('d', d);
          setOpacity(node, opacity);
          if (hidden) {
            node.style.visibility = 'hidden';
            node.style.pointerEvents = 'none';
          } else {
            node.style.visibility = '';
            node.style.pointerEvents = '';
          }
          if (!freezeOverlays) markerVisible(node, true);
        }
        if (grouped) {
          if (hidden) {
            host.style.visibility = 'hidden';
            host.style.pointerEvents = 'none';
          } else {
            if (hostWasHidden) revealed = true;
            host.style.visibility = '';
            host.style.pointerEvents = '';
          }
        }
        if (!grouped || freezeOverlays || !hidden) {
          for (n = 0; n < overlays.length; n += 1) {
            wasHidden = overlays[n].classList.contains('director-flow-hidden');
            paintOverlay(overlays[n], hidden || freezeOverlays);
            if (!hidden && !freezeOverlays && wasHidden) revealed = true;
          }
        }
        if (revealed) syncLiveMotion(currentId);
      }

      function boxCentroid(box) {
        if (!box) return null;
        var x = finiteNumber(box.cx) ? box.cx : (box.x || 0) + (box.width || 0) / 2;
        var y = finiteNumber(box.cy) ? box.cy : (box.y || 0) + (box.height || 0) / 2;
        if (!finiteNumber(x) || !finiteNumber(y)) return null;
        return { x: x, y: y };
      }

      function resolvePreset(fromId, toId, options) {
        var named = options && options.transition;
        if (named && PRESETS[named]) return named;
        var pair = transitionFor(fromId, toId);
        named = pair && pair.preset;
        if (named && PRESETS[named]) return named;
        return 'standard';
      }

      function sharedAnchor(fromId, toId, kind) {
        var wanted = kind === 'enter' ? 'added' : 'removed';
        var transition = transitionFor(fromId, toId);
        var state = stateById[kind === 'enter' ? toId : fromId];
        if (!transition || !transition.nodes || !state || !state.edges) return null;
        var ids = {};
        var id;
        for (id in transition.nodes) {
          if (transition.nodes[id] === wanted) ids[id] = true;
        }
        var counts = {};
        var key;
        var edge;
        for (key in state.edges) {
          edge = state.edges[key];
          if (!edge) continue;
          if (ids[edge.to] && !ids[edge.from]) counts[edge.from] = (counts[edge.from] || 0) + 1;
          else if (ids[edge.from] && !ids[edge.to]) counts[edge.to] = (counts[edge.to] || 0) + 1;
        }
        var best = null;
        var n = 0;
        for (id in counts) {
          if (counts[id] > n) {
            best = id;
            n = counts[id];
          }
        }
        if (!best) return null;
        return boxCentroid((state.nodes && state.nodes[best]) || firstBox(best, 'nodes'));
      }

      function restShiftToPoint(rest, point) {
        if (!rest || !point) return { dx: 0, dy: 0 };
        var cx = (rest.x || 0) + (rest.width || 0) / 2;
        var cy = (rest.y || 0) + (rest.height || 0) / 2;
        return { dx: point.x - cx, dy: point.y - cy };
      }

      function statusOf(transition, field, id) {
        if (!transition || !transition[field]) return 'unchanged';
        return transition[field][id] || 'unchanged';
      }

      function transitionFor(fromId, toId) {
        if (!payload.transitions) return null;
        return payload.transitions[fromId + '>' + toId] || null;
      }

      function applyVisibility(stateId) {
        var groups = [nodeEls(), frameEls(), edgeEls(), labelEls()];
        var g;
        var n;
        var el;
        var visible;
        var key;
        var rec;
        for (g = 0; g < groups.length; g += 1) {
          for (n = 0; n < groups[g].length; n += 1) {
            el = groups[g][n];
            visible = ownsState(el, stateId);
            if (el.getAttribute('data-director-el') === 'edge') {
              visible = visible && edgeEndpointsInState(el, stateId);
            }
            if (visible) el.removeAttribute('data-director-hidden');
            else el.setAttribute('data-director-hidden', 'true');
            if (el.getAttribute('data-director-el') === 'edge') {
              key = el.getAttribute('data-director-key');
              rec = key ? edgeRecord(stateId, key) : null;
              el.style.strokeDasharray = '';
              el.style.strokeDashoffset = '';
              markerVisible(el, true);
              paintEdgeFamily(el, visible ? 1 : 0, !visible, visible && rec ? pointsPath(rec.points) : '');
            }
          }
        }
      }

      function copyBoxes(source) {
        var out = {};
        var id;
        var box;
        for (id in (source || {})) {
          box = source[id];
          if (!box) continue;
          out[id] = {
            id: id,
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height
          };
        }
        return out;
      }

      function getStateBoxes(stateId) {
        var state = stateById[stateId];
        if (!state) return null;
        return { nodes: copyBoxes(state.nodes), frames: copyBoxes(state.frames) };
      }

      function poseFromBoxes(boxes) {
        var metrics = Archify.view && typeof Archify.view.contentMetrics === 'function'
          ? Archify.view.contentMetrics()
          : null;
        var vb = svg.viewBox && svg.viewBox.baseVal;
        var minX = null;
        var minY = null;
        var maxX = null;
        var maxY = null;
        var n;
        var box;
        var x;
        var y;
        var width;
        var height;
        var bounds;
        var padding;
        var left;
        var right;
        var top;
        var bottom;
        var targetScale;
        if (!metrics || !vb || !(vb.width > 0) || !(vb.height > 0)) return null;
        for (n = 0; n < boxes.length; n += 1) {
          box = boxes[n];
          if (!box) continue;
          x = box.x;
          y = box.y;
          width = box.width;
          height = box.height;
          if (!finiteNumber(x) || !finiteNumber(y) || !finiteNumber(width) || !finiteNumber(height)) continue;
          if (minX === null) {
            minX = x;
            minY = y;
            maxX = x + width;
            maxY = y + height;
          } else {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x + width > maxX) maxX = x + width;
            if (y + height > maxY) maxY = y + height;
          }
        }
        if (minX === null) return null;
        bounds = {
          x: metrics.offsetX + (minX - vb.x) * metrics.scale,
          y: metrics.offsetY + (minY - vb.y) * metrics.scale,
          width: Math.max(1, (maxX - minX) * metrics.scale),
          height: Math.max(1, (maxY - minY) * metrics.scale)
        };
        padding = 48;
        left = padding;
        right = metrics.width - padding;
        top = padding;
        bottom = metrics.height - Math.max(padding, 72);
        if (!(right > left) || !(bottom > top) || !(bounds.width > 0) || !(bounds.height > 0)) {
          return { x: 0, y: 0, scale: 1, mode: 'semantic' };
        }
        targetScale = Math.min((right - left) / bounds.width, (bottom - top) / bounds.height) * 0.9;
        if (!finiteNumber(targetScale) || targetScale < 1.08) targetScale = 1;
        if (targetScale > 2.15) targetScale = 2.15;
        return {
          scale: Math.round(targetScale * 100) / 100,
          x: (left + right) / 2 - (bounds.x + bounds.width / 2) * targetScale,
          y: (top + bottom) / 2 - (bounds.y + bounds.height / 2) * targetScale,
          mode: 'semantic'
        };
      }

      function frameStateCamera(stateId, instant) {
        var state;
        var boxes;
        var id;
        var pose;
        var current;
        if (storyOwnsChrome()) return;
        if (!Archify.view || typeof Archify.view.frameTo !== 'function') return;
        state = stateById[stateId];
        if (!state) return;
        boxes = [];
        for (id in (state.nodes || {})) {
          if (state.nodes[id]) boxes.push(state.nodes[id]);
        }
        for (id in (state.frames || {})) {
          if (state.frames[id]) boxes.push(state.frames[id]);
        }
        pose = poseFromBoxes(boxes);
        if (!pose) return;
        // Instant / Still snaps must not schedule camera rAF. Animated goTo
        // still interpolates through Archify.view.frameTo unless the camera
        // is already on the target pose.
        if (instant || prefersStill()) return;
        current = Archify.view.sample && Archify.view.sample();
        if (current && poseClose(current, pose)) return;
        Archify.view.frameTo(pose, {
          duration: DURATION,
          easing: 'smootherstep',
          instant: false
        });
      }

      function poseClose(current, pose) {
        var scale = Number(current.scale);
        var x = Number(current.x);
        var y = Number(current.y);
        if (!finiteNumber(scale) || !finiteNumber(x) || !finiteNumber(y)) return false;
        if (Math.abs(scale - pose.scale) >= 0.005) return false;
        if (Math.abs(x - pose.x) >= 0.5) return false;
        if (Math.abs(y - pose.y) >= 0.5) return false;
        return true;
      }

      function clearMarks(el) {
        el.removeAttribute('data-director-mark');
        el.removeAttribute('data-director-phase');
      }

      function boxDelta(rest, target) {
        if (!rest || !target) return { dx: 0, dy: 0 };
        return {
          dx: (target.x || 0) - (rest.x || 0),
          dy: (target.y || 0) - (rest.y || 0)
        };
      }

      function edgePointsFor(stateId, key) {
        var state = stateById[stateId];
        if (state && state.edges && state.edges[key] && state.edges[key].points) {
          return state.edges[key].points;
        }
        if (restEdges[key] && restEdges[key].points) return restEdges[key].points;
        return [[0, 0]];
      }

      function edgeRecord(stateId, key) {
        var state = stateById[stateId];
        if (state && state.edges && state.edges[key]) return state.edges[key];
        return restEdges[key] || firstEdge(key);
      }

      function setLabelText(el, text) {
        var node = el.querySelector('text');
        if (!node) return;
        var value = text == null ? '' : String(text);
        if (node.textContent !== value) node.textContent = value;
      }

      function dashDraw(el, t) {
        var length;
        try { length = el.getTotalLength(); } catch (_) { length = 0; }
        if (!finiteNumber(length) || length <= 0) {
          el.style.strokeDasharray = '';
          el.style.strokeDashoffset = '';
          return;
        }
        el.style.strokeDasharray = String(length);
        el.style.strokeDashoffset = String(length * (1 - clamp01(t)));
        if (t >= 1) {
          el.style.strokeDasharray = '';
          el.style.strokeDashoffset = '';
        }
      }

      function snapshotLive() {
        var nodes = nodeEls();
        var frames = frameEls();
        var edges = edgeEls();
        var n;
        var el;
        var id;
        var live;
        for (n = 0; n < nodes.length; n += 1) {
          el = nodes[n];
          id = el.getAttribute('data-node-id');
          live = liveNodes[id] || { dx: 0, dy: 0, opacity: 1, scale: 1 };
          liveNodes[id] = {
            dx: finiteNumber(live.dx) ? live.dx : 0,
            dy: finiteNumber(live.dy) ? live.dy : 0,
            opacity: finiteNumber(live.opacity) ? live.opacity : 1,
            scale: finiteNumber(live.scale) ? live.scale : 1
          };
        }
        for (n = 0; n < frames.length; n += 1) {
          el = frames[n];
          id = el.getAttribute('data-director-frame');
          live = liveNodes['frame:' + id] || { dx: 0, dy: 0, opacity: 1, scale: 1 };
          liveNodes['frame:' + id] = {
            dx: finiteNumber(live.dx) ? live.dx : 0,
            dy: finiteNumber(live.dy) ? live.dy : 0,
            opacity: finiteNumber(live.opacity) ? live.opacity : 1,
            scale: finiteNumber(live.scale) ? live.scale : 1
          };
        }
        for (n = 0; n < edges.length; n += 1) {
          el = edges[n];
          id = el.getAttribute('data-director-key');
          live = liveEdges[id] || { t: 0, opacity: 1, from: currentId, to: currentId };
          liveEdges[id] = {
            t: finiteNumber(live.t) ? live.t : 0,
            opacity: finiteNumber(live.opacity) ? live.opacity : 1,
            from: live.from || currentId,
            to: live.to || currentId
          };
        }
        var labels = labelEls();
        for (n = 0; n < labels.length; n += 1) {
          el = labels[n];
          id = el.getAttribute('data-director-key');
          live = liveLabels[id] || { dx: 0, dy: 0, opacity: 1 };
          liveLabels[id] = {
            dx: finiteNumber(live.dx) ? live.dx : 0,
            dy: finiteNumber(live.dy) ? live.dy : 0,
            opacity: finiteNumber(live.opacity) ? live.opacity : 1
          };
        }
      }

      function paintFrame(fromId, toId, t, instant, preset) {
        var transition = transitionFor(fromId, toId);
        var toState = stateById[toId];
        var fromState = stateById[fromId];
        preset = preset && PRESETS[preset] ? preset : resolvePreset(fromId, toId);
        var exitEnd = EXIT_END;
        var edgeExitEnd = EDGE_EXIT_END;
        var flipStart = FLIP_START;
        var flipEnd = FLIP_END;
        var enterStart = ENTER_START;
        if (preset === 'insert-between') {
          exitEnd = 0.35 * DURATION;
          flipStart = 0.06 * DURATION;
          flipEnd = 0.88 * DURATION;
          enterStart = 0.38 * DURATION;
        } else if (preset === 'swap-in-place') {
          flipStart = 0;
          flipEnd = 0.22 * DURATION;
          enterStart = 0.10 * DURATION;
          exitEnd = 0.78 * DURATION;
        } else if (preset === 'expand-fanout') {
          enterStart = 0.08 * DURATION;
          flipStart = 0.08 * DURATION;
          flipEnd = 0.92 * DURATION;
        } else if (preset === 'collapse-merge') {
          exitEnd = 0.90 * DURATION;
          flipStart = 0.12 * DURATION;
          flipEnd = 0.92 * DURATION;
        }
        if (flipStart < EDGE_EXIT_END) {
          var flipBump = EDGE_EXIT_END - flipStart;
          flipStart = EDGE_EXIT_END;
          flipEnd += flipBump;
          if (enterStart < flipStart && preset !== 'expand-fanout') enterStart += flipBump;
        }
        if (edgeExitEnd > flipStart) edgeExitEnd = flipStart;
        var exitT = instant ? 1 : easeOutCubic(phase(t, 0, exitEnd));
        var edgeExitT = instant ? 1 : easeOutCubic(phase(t, 0, edgeExitEnd));
        var flipT = instant ? 1 : ease(phase(t, flipStart, flipEnd));
        var enterT = instant ? 1 : ease(phase(t, enterStart, DURATION));
        var enterOrigin = (!instant && preset === 'expand-fanout') ? sharedAnchor(fromId, toId, 'enter') : null;
        var exitOrigin = (!instant && preset === 'collapse-merge') ? sharedAnchor(fromId, toId, 'exit') : null;
        var nodes = nodeEls();
        var frames = frameEls();
        var edges = edgeEls();
        var n;
        var el;
        var id;
        var status;
        var rest;
        var target;
        var delta;
        var live;
        var fromPts;
        var toPts;
        var pts;
        var inFrom;
        var inTo;
        var dx;
        var dy;
        var scale;
        var opacity;
        var labels;
        var fromEdge;
        var toEdge;
        var restLabel;
        var targetLabel;
        var hasToLabel;
        var hasFromLabel;

        function paintBox(element, boxId, field, liveKey) {
          inFrom = ownsState(element, fromId);
          inTo = ownsState(element, toId);
          status = statusOf(transition, field, boxId);
          rest = restBox(field === 'frames' ? 'frame' : 'node', boxId);
          target = toState[field] && toState[field][boxId];
          if (!target && fromState[field]) target = fromState[field][boxId];
          delta = boxDelta(rest, target || rest);
          live = liveNodes[liveKey] || { dx: 0, dy: 0, opacity: inFrom ? 1 : 0, scale: 1 };
          if (!inFrom && !inTo) {
            element.setAttribute('data-director-hidden', 'true');
            setOpacity(element, 0);
            liveNodes[liveKey] = { dx: 0, dy: 0, opacity: 0, scale: 1 };
            return;
          }
          element.removeAttribute('data-director-hidden');
          if (inFrom && !inTo) {
            opacity = lerp(live.opacity, 0, exitT);
            dx = live.dx;
            dy = live.dy;
            scale = 1;
            if (preset === 'collapse-merge' && exitOrigin) {
              var collapse = restShiftToPoint(rest, exitOrigin);
              dx = lerp(live.dx, collapse.dx, exitT);
              dy = lerp(live.dy, collapse.dy, exitT);
              scale = lerp(live.scale || 1, 0.2, exitT);
            } else if (preset === 'swap-in-place') {
              scale = lerp(live.scale || 1, 0.86, exitT);
            } else if (preset === 'standard') {
              scale = lerp(live.scale || 1, 0.96, exitT);
            }
            element.setAttribute('data-director-phase', 'exit');
            element.setAttribute('data-director-mark', mode === 'diff' ? 'removed' : 'exit');
          } else if (!inFrom && inTo) {
            opacity = lerp(live.opacity, 1, enterT);
            scale = lerp(live.scale || 0.94, 1, enterT);
            dx = lerp(live.dx, delta.dx, flipT);
            dy = lerp(live.dy, delta.dy, flipT);
            if (preset === 'swap-in-place') {
              if (live.opacity < 0.05) {
                live.dx = delta.dx;
                live.dy = delta.dy;
                live.scale = 0.86;
              }
              dx = lerp(live.dx, delta.dx, enterT);
              dy = lerp(live.dy, delta.dy, enterT);
              scale = lerp(live.scale || 0.86, 1, enterT);
            } else if (preset === 'expand-fanout' && enterOrigin) {
              var radiate = restShiftToPoint(rest, enterOrigin);
              if (live.opacity < 0.05) {
                live.dx = radiate.dx;
                live.dy = radiate.dy;
                live.scale = 0.2;
              }
              dx = lerp(live.dx, delta.dx, enterT);
              dy = lerp(live.dy, delta.dy, enterT);
              scale = lerp(live.scale || 0.2, 1, enterT);
            }
            element.setAttribute('data-director-phase', 'enter');
            element.setAttribute('data-director-mark', mode === 'diff' ? 'added' : 'enter');
          } else {
            opacity = 1;
            scale = 1;
            dx = lerp(live.dx, delta.dx, flipT);
            dy = lerp(live.dy, delta.dy, flipT);
            element.removeAttribute('data-director-phase');
            if (mode === 'diff' && (status === 'moved' || status === 'modified')) {
              element.setAttribute('data-director-mark', status === 'modified' ? 'modified' : 'moved');
            } else if (mode === 'switch') {
              element.removeAttribute('data-director-mark');
            } else {
              element.removeAttribute('data-director-mark');
            }
          }
          setShift(element, dx, dy, scale, rest);
          setOpacity(element, opacity);
          liveNodes[liveKey] = { dx: dx, dy: dy, opacity: opacity, scale: scale };
        }

        for (n = 0; n < nodes.length; n += 1) {
          el = nodes[n];
          id = el.getAttribute('data-node-id');
          paintBox(el, id, 'nodes', id);
        }
        for (n = 0; n < frames.length; n += 1) {
          el = frames[n];
          id = el.getAttribute('data-director-frame');
          paintBox(el, id, 'frames', 'frame:' + id);
        }

        for (n = 0; n < edges.length; n += 1) {
          el = edges[n];
          id = el.getAttribute('data-director-key');
          inFrom = edgeActiveInState(el, fromId);
          inTo = edgeActiveInState(el, toId);
          status = statusOf(transition, 'edges', id);
          live = liveEdges[id] || { t: 0, opacity: inFrom ? 1 : 0 };
          fromPts = edgePointsFor(fromId, id);
          toPts = edgePointsFor(toId, id);
          if (!inFrom && !inTo) {
            el.setAttribute('data-director-hidden', 'true');
            paintEdgeFamily(el, 0, true);
            liveEdges[id] = { t: 0, opacity: 0 };
            continue;
          }
          el.removeAttribute('data-director-hidden');
          if (inFrom && !inTo) {
            opacity = lerp(live.opacity, 0, edgeExitT);
            pts = instant ? fromPts : pinEdgeEnds(fromPts, el, 'exit', fromId, toId, flipT, fromPts, toPts);
            el.setAttribute('data-director-phase', 'exit');
            el.setAttribute('data-director-mark', mode === 'diff' ? 'removed' : 'exit');
            if (preset === 'collapse-merge') dashDraw(el, 1 - edgeExitT);
            else {
              el.style.strokeDasharray = '';
              el.style.strokeDashoffset = '';
            }
            markerVisible(el, opacity >= 0.02);
            paintEdgeFamily(el, opacity, opacity < 0.02, pointsPath(pts));
          } else if (!inFrom && inTo) {
            var enterReady = instant || endpointsReady(el, edgeRecord(toId, id));
            opacity = enterReady ? lerp(live.opacity, 1, enterT) : 0;
            pts = instant ? toPts : pinEdgeEnds(toPts, el, 'enter', fromId, toId, flipT, fromPts, toPts);
            el.setAttribute('data-director-phase', 'enter');
            el.setAttribute('data-director-mark', mode === 'diff' ? 'added' : 'enter');
            paintEdgeFamily(el, opacity, !enterReady, pointsPath(pts));
            if (enterReady) dashDraw(el, enterT);
            else dashDraw(el, 0);
            markerVisible(el, enterReady && enterT >= MARKER_ENTER);
          } else {
            opacity = 1;
            pts = lerpPoints(fromPts, toPts, flipT);
            if (!instant) pts = pinEdgeEnds(pts, el, 'persist', fromId, toId, flipT, fromPts, toPts);
            el.removeAttribute('data-director-phase');
            if (mode === 'diff' && (status === 'rewired' || status === 'modified')) {
              el.setAttribute('data-director-mark', 'moved');
            } else {
              el.removeAttribute('data-director-mark');
            }
            el.style.strokeDasharray = '';
            el.style.strokeDashoffset = '';
            markerVisible(el, true);
            paintEdgeFamily(el, opacity, false, pointsPath(pts));
          }
          liveEdges[id] = { t: flipT, opacity: opacity };
        }

        labels = labelEls();
        for (n = 0; n < labels.length; n += 1) {
          el = labels[n];
          id = el.getAttribute('data-director-key');
          inFrom = ownsState(el, fromId);
          inTo = ownsState(el, toId);
          fromEdge = edgeRecord(fromId, id);
          toEdge = edgeRecord(toId, id);
          restLabel = (restLabels[id] && restLabels[id].labelPos) || fromEdge.labelPos;
          targetLabel = (toEdge && toEdge.labelPos) || restLabel;
          hasFromLabel = inFrom && !!(fromEdge && fromEdge.label);
          hasToLabel = inTo && !!(toEdge && toEdge.label);
          live = liveLabels[id] || { dx: 0, dy: 0, opacity: hasFromLabel ? 1 : 0 };
          if (!hasFromLabel && !hasToLabel) {
            el.setAttribute('data-director-hidden', 'true');
            setOpacity(el, 0);
            liveLabels[id] = { dx: live.dx, dy: live.dy, opacity: 0 };
            continue;
          }
          el.removeAttribute('data-director-hidden');
          if (hasFromLabel && !hasToLabel) {
            opacity = lerp(live.opacity, 0, edgeExitT);
            dx = live.dx;
            dy = live.dy;
            el.setAttribute('data-director-phase', 'exit');
            setLabelText(el, fromEdge.label);
          } else if (!hasFromLabel && hasToLabel) {
            var labelReady = instant || endpointsReady(el, toEdge);
            opacity = labelReady ? lerp(live.opacity, 1, enterT) : 0;
            dx = lerp(live.dx, (targetLabel ? targetLabel[0] : 0) - (restLabel ? restLabel[0] : 0), flipT);
            dy = lerp(live.dy, (targetLabel ? targetLabel[1] : 0) - (restLabel ? restLabel[1] : 0), flipT);
            el.setAttribute('data-director-phase', 'enter');
            setLabelText(el, toEdge.label);
          } else {
            opacity = 1;
            dx = lerp(live.dx, (targetLabel ? targetLabel[0] : 0) - (restLabel ? restLabel[0] : 0), flipT);
            dy = lerp(live.dy, (targetLabel ? targetLabel[1] : 0) - (restLabel ? restLabel[1] : 0), flipT);
            el.removeAttribute('data-director-phase');
            setLabelText(el, enterT >= 1 ? toEdge.label : (fromEdge.label || toEdge.label));
          }
          if (!finiteNumber(dx)) dx = 0;
          if (!finiteNumber(dy)) dy = 0;
          setShift(el, dx, dy, 1);
          setOpacity(el, opacity);
          liveLabels[id] = { dx: dx, dy: dy, opacity: opacity };
        }
      }

      function commitVisual(toId) {
        applyVisibility(toId);
        html.setAttribute('data-director-ready', 'true');
        html.setAttribute('data-director-state', toId);
        syncSwitcher();
        syncBadges();
        syncLiveMotion(toId);
      }

      function emitDirectorEvent(name, fromId, toId, instant, preset) {
        document.dispatchEvent(new CustomEvent(name, {
          detail: { mode: mode, from: fromId, to: toId, instant: !!instant, preset: preset || 'standard' }
        }));
      }

      function finish(toId, fromId, instant, preset) {
        setTransitioning(false);
        settled = true;
        commitVisual(toId);
        emitDirectorEvent('archify:state-settled', fromId, toId, instant, preset);
      }

      function goTo(stateId, options) {
        options = options || {};
        if (!stateById[stateId]) return false;
        var fromId = currentId;
        if (options.replay && lastFrom && lastFrom !== stateId) fromId = lastFrom;
        if (options.replay && fromId === stateId) {
          var idx = stateIds.indexOf(stateId);
          fromId = stateIds[(idx - 1 + stateIds.length) % stateIds.length];
        }
        if (fromId === stateId && !options.replay) {
          applyVisibility(stateId);
          html.setAttribute('data-director-state', stateId);
          html.setAttribute('data-director-ready', 'true');
          settled = true;
          setTransitioning(false);
          syncSwitcher();
          syncLiveMotion(stateId);
          return true;
        }
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        snapshotLive();
        transitionId += 1;
        var localId = transitionId;
        lastFrom = fromId;
        currentId = stateId;
        var preset = resolvePreset(fromId, stateId, options);
        var instant = !!options.instant || prefersStill() || preset === 'instant';
        html.setAttribute('data-director-state', stateId);
        setTransitioning(!instant);
        settled = instant;
        if (transitioning) freezeLiveOverlays();
        syncSwitcher();
        frameStateCamera(stateId, instant);
        if (instant) {
          paintFrame(fromId, stateId, DURATION, true, preset);
          setTransitioning(false);
          settled = true;
          commitVisual(stateId);
          emitDirectorEvent('archify:state-change', fromId, stateId, true, preset);
          emitDirectorEvent('archify:state-settled', fromId, stateId, true, preset);
          return true;
        }
        emitDirectorEvent('archify:state-change', fromId, stateId, false, preset);
        var started = 0;
        function tick(now) {
          if (localId !== transitionId) return;
          if (!started) started = now;
          var elapsed = now - started;
          paintFrame(fromId, stateId, elapsed, false, preset);
          if (elapsed >= DURATION) {
            raf = 0;
            finish(stateId, fromId, false, preset);
            return;
          }
          raf = requestAnimationFrame(tick);
        }
        raf = requestAnimationFrame(tick);
        return true;
      }

      function next() {
        var idx = stateIds.indexOf(currentId);
        return goTo(stateIds[(idx + 1) % stateIds.length]);
      }

      function prev() {
        var idx = stateIds.indexOf(currentId);
        return goTo(stateIds[(idx - 1 + stateIds.length) % stateIds.length]);
      }

      function replay() {
        return goTo(currentId, { replay: true });
      }

      function snapshot() {
        return {
          mode: mode,
          current: currentId,
          states: stateIds.slice(),
          transitioning: transitioning,
          settled: settled
        };
      }

      function storyDocumentPresent() {
        return Boolean(document.getElementById('archify-story-data'));
      }

      function clearBadgeLayer() {
        if (!badgeLayer) return;
        badgeLayer.textContent = '';
        if (badgeLayer.parentNode) badgeLayer.parentNode.removeChild(badgeLayer);
        badgeLayer = null;
      }

      function ensureBadgeLayer() {
        if (badgeLayer || mode !== 'diff' || storyDocumentPresent()) return;
        var host = document.querySelector('.diagram-container');
        if (!host) return;
        badgeLayer = document.createElement('div');
        badgeLayer.setAttribute('data-director-badge-layer', '');
        host.appendChild(badgeLayer);
      }

      function syncBadges() {
        if (mode !== 'diff') return;
        if (storyDocumentPresent()) {
          clearBadgeLayer();
          return;
        }
        ensureBadgeLayer();
        if (!badgeLayer) return;
        badgeLayer.textContent = '';
        if (!badgesOn) return;
        var host = badgeLayer.parentNode;
        if (!host) return;
        var hostBox = host.getBoundingClientRect();
        var nodes = nodeEls();
        var n;
        var el;
        var mark;
        var box;
        var chip;
        var glyph;
        for (n = 0; n < nodes.length; n += 1) {
          el = nodes[n];
          if (el.getAttribute('data-director-hidden') === 'true') continue;
          mark = el.getAttribute('data-director-mark');
          if (mark !== 'added' && mark !== 'moved' && mark !== 'modified' && mark !== 'removed') continue;
          try { box = el.getBoundingClientRect(); } catch (_) { continue; }
          chip = document.createElement('span');
          chip.setAttribute('data-director-badge', mark);
          glyph = mark === 'added' ? '+' : (mark === 'removed' ? '−' : '~');
          chip.textContent = glyph;
          chip.style.left = (box.right - hostBox.left - 8) + 'px';
          chip.style.top = (box.top - hostBox.top - 8) + 'px';
          badgeLayer.appendChild(chip);
        }
      }

      function syncSwitcher() {
        if (!switcher) return;
        var buttons = switcher.querySelectorAll('[data-director-state]');
        var n;
        var btn;
        for (n = 0; n < buttons.length; n += 1) {
          btn = buttons[n];
          btn.setAttribute('aria-pressed', btn.getAttribute('data-director-state') === currentId ? 'true' : 'false');
        }
        var badge = switcher.querySelector('[data-director-badges]');
        if (badge) badge.setAttribute('aria-pressed', badgesOn ? 'true' : 'false');
      }

      function storyOwnsChrome() {
        if (payload.showGlobalSwitcher === true) return false;
        if (!storyDocumentPresent()) return false;
        try {
          var doc = JSON.parse(document.getElementById('archify-story-data').textContent || '{}');
          if (doc.showGlobalSwitcher === true) return false;
        } catch (_) {}
        return true;
      }

      function mountSwitcher() {
        if (html.getAttribute('data-embed') === 'true') return;
        if (storyOwnsChrome()) {
          html.removeAttribute('data-director-global');
          return;
        }
        html.setAttribute('data-director-global', 'true');
        switcher = document.createElement('div');
        switcher.setAttribute('data-director-switcher', '');
        switcher.setAttribute('role', 'group');
        switcher.setAttribute('aria-label', 'Diagram states');
        var n;
        var btn;
        for (n = 0; n < states.length; n += 1) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('data-director-state', states[n].id);
          btn.setAttribute('aria-pressed', states[n].id === currentId ? 'true' : 'false');
          btn.textContent = states[n].label;
          btn.addEventListener('click', function (event) {
            goTo(event.currentTarget.getAttribute('data-director-state'));
          });
          switcher.appendChild(btn);
        }
        var replayBtn = document.createElement('button');
        replayBtn.type = 'button';
        replayBtn.setAttribute('data-director-replay', '');
        replayBtn.setAttribute('title', 'Replay');
        replayBtn.textContent = '↻ Replay';
        replayBtn.addEventListener('click', function () { replay(); });
        switcher.appendChild(replayBtn);
        if (mode === 'diff') {
          var badgeBtn = document.createElement('button');
          badgeBtn.type = 'button';
          badgeBtn.setAttribute('data-director-badges', '');
          badgeBtn.setAttribute('aria-pressed', badgesOn ? 'true' : 'false');
          badgeBtn.textContent = 'Badges';
          badgeBtn.addEventListener('click', function () {
            badgesOn = !badgesOn;
            html.setAttribute('data-director-badges', badgesOn ? 'on' : 'off');
            syncSwitcher();
            syncBadges();
          });
          switcher.appendChild(badgeBtn);
        }
        var hint = document.createElement('span');
        hint.setAttribute('data-director-hint', '');
        hint.setAttribute('aria-hidden', 'true');
        hint.textContent = 'D';
        switcher.appendChild(hint);
        if (mode === 'diff') html.setAttribute('data-director-badges', badgesOn ? 'on' : 'off');
        placeSwitcher();
      }

      function desktopSwitcher() {
        try {
          return window.matchMedia('(min-width: 640px)').matches;
        } catch (_) {
          return true;
        }
      }

      function placeSwitcher() {
        if (!switcher || !canvas) return;
        var parent = canvas.parentNode;
        if (!parent) return;
        if (desktopSwitcher()) {
          if (switcher.parentNode !== canvas) canvas.insertBefore(switcher, canvas.firstChild);
          return;
        }
        if (switcher.nextSibling !== canvas) parent.insertBefore(switcher, canvas);
      }

      function typingTarget(el) {
        if (!el || el === document.body) return false;
        var tag = (el.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
        if (el.isContentEditable) return true;
        return false;
      }

      function onKeydown(event) {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
        if (typingTarget(event.target)) return;
        if (html.getAttribute('data-story-layout') && html.getAttribute('data-director-global') !== 'true') return;
        if (event.key === 'd' || event.key === 'D') {
          event.preventDefault();
          next();
        } else if (event.key === '[') {
          event.preventDefault();
          prev();
        } else if (event.key === ']') {
          event.preventDefault();
          next();
        }
      }

      captureRest();
      currentId = queryState() || defaultState;
      html.setAttribute('data-director-mode', mode);
      html.setAttribute('data-director-state', currentId);
      if (mode === 'diff') html.setAttribute('data-director-badges', badgesOn ? 'on' : 'off');
      else html.removeAttribute('data-director-badges');
      paintFrame(defaultState, currentId, DURATION, true);
      applyVisibility(currentId);
      syncLiveMotion(currentId);
      html.setAttribute('data-director-ready', 'true');
      mountSwitcher();
      syncBadges();
      frameStateCamera(currentId, true);
      document.addEventListener('keydown', onKeydown, true);
      try { window.addEventListener('resize', placeSwitcher); } catch (_) {}

      window.ArchifyDirector = {
        goTo: goTo,
        next: next,
        prev: prev,
        replay: replay,
        getStateBoxes: getStateBoxes,
        state: snapshot
      };

      return { active: function () { return true; } };
    })();
