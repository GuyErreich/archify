    /* ============================================================
       ArchifyDirector — multi-state FLIP + arrow morph engine.
       Boots only when #archify-states-data is present.
       ============================================================ */
    window.ArchifyDirector = {
      goTo: function () { return false; },
      next: function () { return false; },
      prev: function () { return false; },
      replay: function () { return false; },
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
      var DURATION = 550;
      var EXIT_END = 220;
      var FLIP_START = 60;
      var FLIP_END = 500;
      var ENTER_START = 180;
      var SAMPLE_COUNT = 24;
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
        return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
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

      function setShift(el, dx, dy, scale) {
        var x = finiteNumber(dx) ? dx : 0;
        var y = finiteNumber(dy) ? dy : 0;
        var s = finiteNumber(scale) ? scale : 1;
        var parts = [];
        if (Math.abs(x) > 0.01 || Math.abs(y) > 0.01) parts.push('translate(' + x + 'px, ' + y + 'px)');
        if (Math.abs(s - 1) > 0.001) parts.push('scale(' + s + ')');
        el.style.transform = parts.join(' ');
      }

      function setOpacity(el, value) {
        var next = clamp01(value);
        if (next >= 0.995) el.style.opacity = '';
        else el.style.opacity = String(next);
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
        for (g = 0; g < groups.length; g += 1) {
          for (n = 0; n < groups[g].length; n += 1) {
            el = groups[g][n];
            if (ownsState(el, stateId)) el.removeAttribute('data-director-hidden');
            else el.setAttribute('data-director-hidden', 'true');
          }
        }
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
          liveNodes[id] = live;
        }
        for (n = 0; n < frames.length; n += 1) {
          el = frames[n];
          id = el.getAttribute('data-director-frame');
          live = liveNodes['frame:' + id] || { dx: 0, dy: 0, opacity: 1, scale: 1 };
          liveNodes['frame:' + id] = live;
        }
        for (n = 0; n < edges.length; n += 1) {
          el = edges[n];
          id = el.getAttribute('data-director-key');
          live = liveEdges[id] || { t: 0, opacity: 1, from: currentId, to: currentId };
          liveEdges[id] = live;
        }
        var labels = labelEls();
        for (n = 0; n < labels.length; n += 1) {
          el = labels[n];
          id = el.getAttribute('data-director-key');
          live = liveLabels[id] || { dx: 0, dy: 0, opacity: 1 };
          liveLabels[id] = live;
        }
      }

      function paintFrame(fromId, toId, t, instant) {
        var transition = transitionFor(fromId, toId);
        var toState = stateById[toId];
        var fromState = stateById[fromId];
        var exitT = instant ? 1 : ease(phase(t, 0, EXIT_END));
        var flipT = instant ? 1 : ease(phase(t, FLIP_START, FLIP_END));
        var enterT = instant ? 1 : ease(phase(t, ENTER_START, DURATION));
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
            dx = lerp(live.dx, live.dx, 1);
            dy = lerp(live.dy, live.dy, 1);
            scale = 1;
            element.setAttribute('data-director-phase', 'exit');
            element.setAttribute('data-director-mark', mode === 'diff' ? 'removed' : 'exit');
          } else if (!inFrom && inTo) {
            opacity = lerp(live.opacity, 1, enterT);
            scale = lerp(live.scale || 0.94, 1, enterT);
            dx = lerp(live.dx, delta.dx, flipT);
            dy = lerp(live.dy, delta.dy, flipT);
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
          setShift(element, dx, dy, scale);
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
          inFrom = ownsState(el, fromId);
          inTo = ownsState(el, toId);
          status = statusOf(transition, 'edges', id);
          live = liveEdges[id] || { t: 0, opacity: inFrom ? 1 : 0 };
          fromPts = edgePointsFor(fromId, id);
          toPts = edgePointsFor(toId, id);
          if (!inFrom && !inTo) {
            el.setAttribute('data-director-hidden', 'true');
            setOpacity(el, 0);
            liveEdges[id] = { t: 0, opacity: 0 };
            continue;
          }
          el.removeAttribute('data-director-hidden');
          if (inFrom && !inTo) {
            opacity = lerp(live.opacity, 0, exitT);
            pts = fromPts;
            el.setAttribute('data-director-phase', 'exit');
            el.setAttribute('data-director-mark', mode === 'diff' ? 'removed' : 'exit');
            el.setAttribute('d', pointsPath(pts));
            el.style.strokeDasharray = '';
            el.style.strokeDashoffset = '';
          } else if (!inFrom && inTo) {
            opacity = lerp(live.opacity, 1, enterT);
            pts = toPts;
            el.setAttribute('data-director-phase', 'enter');
            el.setAttribute('data-director-mark', mode === 'diff' ? 'added' : 'enter');
            el.setAttribute('d', pointsPath(pts));
            dashDraw(el, enterT);
          } else {
            opacity = 1;
            pts = lerpPoints(fromPts, toPts, flipT);
            el.removeAttribute('data-director-phase');
            if (mode === 'diff' && (status === 'rewired' || status === 'modified')) {
              el.setAttribute('data-director-mark', 'moved');
            } else {
              el.removeAttribute('data-director-mark');
            }
            el.setAttribute('d', pointsPath(pts));
            el.style.strokeDasharray = '';
            el.style.strokeDashoffset = '';
          }
          setOpacity(el, opacity);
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
            opacity = lerp(live.opacity, 0, exitT);
            dx = live.dx;
            dy = live.dy;
            el.setAttribute('data-director-phase', 'exit');
            setLabelText(el, fromEdge.label);
          } else if (!hasFromLabel && hasToLabel) {
            opacity = lerp(live.opacity, 1, enterT);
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

      function finish(toId, fromId, instant) {
        transitioning = false;
        settled = true;
        applyVisibility(toId);
        html.setAttribute('data-director-ready', 'true');
        html.setAttribute('data-director-state', toId);
        syncSwitcher();
        syncBadges();
        document.dispatchEvent(new CustomEvent('archify:state-settled', {
          detail: { mode: mode, from: fromId, to: toId, instant: !!instant }
        }));
      }

      function goTo(stateId, options) {
        options = options || {};
        if (!stateById[stateId]) return false;
        var instant = !!options.instant || prefersStill();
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
          transitioning = false;
          syncSwitcher();
          return true;
        }
        snapshotLive();
        transitionId += 1;
        var localId = transitionId;
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        lastFrom = fromId;
        currentId = stateId;
        html.setAttribute('data-director-state', stateId);
        transitioning = !instant;
        settled = instant;
        syncSwitcher();
        document.dispatchEvent(new CustomEvent('archify:state-change', {
          detail: { mode: mode, from: fromId, to: stateId, instant: instant }
        }));
        if (instant) {
          paintFrame(fromId, stateId, DURATION, true);
          finish(stateId, fromId, true);
          return true;
        }
        var started = 0;
        function tick(now) {
          if (localId !== transitionId) return;
          if (!started) started = now;
          var elapsed = now - started;
          paintFrame(fromId, stateId, elapsed, false);
          if (elapsed >= DURATION) {
            raf = 0;
            finish(stateId, fromId, false);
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

      function ensureBadgeLayer() {
        if (badgeLayer || mode !== 'diff') return;
        var host = document.querySelector('.diagram-container');
        if (!host) return;
        badgeLayer = document.createElement('div');
        badgeLayer.setAttribute('data-director-badge-layer', '');
        host.appendChild(badgeLayer);
      }

      function syncBadges() {
        if (mode !== 'diff') return;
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

      function mountSwitcher() {
        if (html.getAttribute('data-embed') === 'true') return;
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
      html.setAttribute('data-director-ready', 'true');
      mountSwitcher();
      syncBadges();
      document.addEventListener('keydown', onKeydown, true);
      try { window.addEventListener('resize', placeSwitcher); } catch (_) {}

      window.ArchifyDirector = {
        goTo: goTo,
        next: next,
        prev: prev,
        replay: replay,
        state: snapshot
      };

      return { active: function () { return true; } };
    })();
