    /* ============================================================
       Story Info Renderer — explanation-first node card, then a compact
       Semantic Passport details face. Story strings are written with
       textContent only; this module never assigns innerHTML.
       ============================================================ */
    Archify.storyInfoRenderer = (function () {
      function text(key, values) {
        return typeof viewerText === 'function' ? viewerText(key, values) : key;
      }

      function clip(value) {
        return String(value == null ? '' : value).trim();
      }

      function storyNote(element, stepId) {
        if (!element || !element.storyNotes || !stepId) return '';
        return clip(element.storyNotes[stepId]);
      }

      function explanationOf(element) {
        return clip(element && element.explanation);
      }

      function hasExplanation(element, stepId) {
        return Boolean(explanationOf(element) || storyNote(element, stepId));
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

      function clear(host) {
        while (host.firstChild) host.removeChild(host.firstChild);
      }

      function paragraphs(container, value) {
        clip(value).split(/\n\s*\n/).forEach(function (block) {
          var trimmed = block.trim();
          if (!trimmed) return;
          container.appendChild(el('p', { text: trimmed }));
        });
      }

      function metaChip(kind, value) {
        if (!value) return null;
        return el('span', { 'data-story-meta': kind, text: value });
      }

      function outOfStepBadge(options) {
        if (!options || !options.outsideHighlight) return null;
        return el('span', {
          class: 'story-info-out-of-step',
          'data-story-not-in-step': '',
          text: text('viewer.story.notInStep')
        });
      }

      function renderExplanation(host, options) {
        var element = options.element;
        var step = options.step || {};
        var note = storyNote(element, step.id);
        var body = explanationOf(element);
        var stepIndex = options.stepIndex || 0;
        var label = clip(element.label || element.id);
        var close = el('button', {
          type: 'button',
          class: 'story-info-esc',
          'data-story-action': 'close',
          'aria-label': text('viewer.common.close'),
          text: text('viewer.story.esc')
        });
        var details = el('button', {
          type: 'button',
          class: 'story-info-details',
          'data-story-action': 'details',
          text: text('viewer.story.details')
        });
        close.addEventListener('click', function (event) {
          event.preventDefault();
          if (typeof options.onClose === 'function') options.onClose();
        });
        details.addEventListener('click', function (event) {
          event.preventDefault();
          if (typeof options.onDetails === 'function') options.onDetails();
        });
        var noteBox = null;
        if (note) {
          noteBox = el('div', { class: 'story-info-note', 'data-story-note': '' }, [
            el('span', { class: 'story-info-note-step', text: text('viewer.story.stepBadge', { n: String(stepIndex + 1).padStart(2, '0') }) }),
            el('strong', { text: clip(step.title) }),
            el('p', { text: note })
          ]);
        }
        host.appendChild(el('div', {
          class: 'story-info-card',
          'data-story-info-card': '',
          'data-story-face': 'explanation'
        }, [
          el('div', { class: 'story-info-head' }, [
            el('span', { class: 'story-info-eyebrow', text: text('viewer.passport.explanation') }),
            close
          ]),
          el('strong', { class: 'story-info-title', text: label }),
          outOfStepBadge(options),
          el('div', { class: 'story-info-body' }, body ? [] : null),
          noteBox,
          details
        ]));
        if (body) paragraphs(host.querySelector('.story-info-body'), body);
      }

      function relationshipList(title, items) {
        if (!items || !items.length) return null;
        var list = el('ul', { class: 'story-info-relations' });
        items.forEach(function (item) {
          var label = clip(item.nodeLabel || item.nodeId);
          var edge = clip(item.label);
          list.appendChild(el('li', {}, [
            el('span', { class: 'story-info-rel-label', text: label }),
            edge ? el('small', { text: edge }) : null
          ]));
        });
        return el('section', { class: 'story-info-section' }, [
          el('span', { class: 'story-info-section-label', text: title }),
          list
        ]);
      }

      function renderDetails(host, options) {
        var element = options.element;
        var label = clip(element.label || element.id);
        var rel = element.relationships || { incoming: [], outgoing: [] };
        var close = el('button', {
          type: 'button',
          class: 'story-info-esc',
          'data-story-action': 'close',
          'aria-label': text('viewer.common.close'),
          text: text('viewer.story.esc')
        });
        var back = hasExplanation(element, options.step && options.step.id)
          ? el('button', {
            type: 'button',
            class: 'story-info-back',
            'data-story-action': 'explanation',
            text: text('viewer.passport.explanation.backLink')
          })
          : null;
        close.addEventListener('click', function (event) {
          event.preventDefault();
          if (typeof options.onClose === 'function') options.onClose();
        });
        if (back) {
          back.addEventListener('click', function (event) {
            event.preventDefault();
            if (typeof options.onExplanation === 'function') options.onExplanation();
          });
        }
        var sources = Array.isArray(element.sources) ? element.sources : [];
        var sourceBlock = null;
        if (sources.length) {
          var sourceList = el('ul', { class: 'story-info-sources' });
          sources.forEach(function (source) {
            var path = clip(source.path);
            var line = source.line ? String(source.line) : '';
            sourceList.appendChild(el('li', { text: line ? path + ':' + line : path }));
          });
          sourceBlock = el('section', { class: 'story-info-section' }, [
            el('span', { class: 'story-info-section-label', text: text('viewer.passport.evidence') }),
            sourceList
          ]);
        }
        host.appendChild(el('div', {
          class: 'story-info-card story-info-card-details',
          'data-story-info-card': '',
          'data-story-face': 'details'
        }, [
          el('div', { class: 'story-info-head' }, [
            el('span', { class: 'story-info-eyebrow', text: text('viewer.passport.eyebrow') }),
            close
          ]),
          el('strong', { class: 'story-info-title', text: label }),
          outOfStepBadge(options),
          el('div', { class: 'story-info-meta' }, [
            metaChip('kind', clip(element.kind)),
            metaChip('tag', clip(element.tag)),
            metaChip('id', clip(element.id))
          ].filter(Boolean)),
          element.summary ? el('p', { class: 'story-info-summary', text: clip(element.summary) }) : null,
          sourceBlock,
          relationshipList(text('viewer.passport.relationship.group.out'), rel.outgoing),
          relationshipList(text('viewer.passport.relationship.group.in'), rel.incoming),
          back
        ]));
      }

      function render(host, options) {
        options = options || {};
        if (!host || !options.element) return false;
        clear(host);
        if (options.face === 'details') renderDetails(host, options);
        else renderExplanation(host, options);
        return true;
      }

      return {
        hasExplanation: hasExplanation,
        explanationOf: explanationOf,
        storyNote: storyNote,
        render: render,
        clear: clear
      };
    })();
