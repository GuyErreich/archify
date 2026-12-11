    /* ============================================================
       Story Overlays — pure DOM renderers for the unified stage.
       Explanation card, typed panels, and floating callouts are
       written with textContent / createElement only; this module
       never assigns innerHTML.
       ============================================================ */
    Archify.storyOverlays = (function () {
      function text(key, values) {
        return typeof viewerText === 'function' ? viewerText(key, values) : key;
      }

      function clip(value) {
        return String(value == null ? '' : value).trim();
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
        if (!host) return;
        while (host.firstChild) host.removeChild(host.firstChild);
      }

      function pad(value) {
        var n = Number(value) + 1;
        return (n < 10 ? '0' : '') + n;
      }

      function toneOf(tone, badge) {
        var key = clip(tone || badge).toLowerCase();
        if (key === 'wins' || key === 'added' || key === 'accent' || key === 'success') return 'accent';
        if (key === 'floor' || key === 'removed' || key === 'danger') return 'floor';
        if (key === 'layered' || key === 'modified' || key === 'neutral') return 'layered';
        return 'neutral';
      }

      var TOKEN = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|#\w+|\b(?:true|false|null|undefined)\b|-?\d+(?:\.\d+)?|[A-Za-z_][\w.-]*|\s+|.)/g;

      function tintCode(line) {
        var host = el('span', { class: 'story-diff-code' });
        var source = String(line == null ? '' : line);
        if (!source) return host;
        var match;
        TOKEN.lastIndex = 0;
        while ((match = TOKEN.exec(source))) {
          var token = match[0];
          var kind = 'plain';
          if (/^\s+$/.test(token)) kind = 'ws';
          else if (token.charAt(0) === '"' || token.charAt(0) === "'") kind = 'str';
          else if (token.indexOf('//') === 0) kind = 'cmt';
          else if (/^-?\d/.test(token)) kind = 'num';
          else if (token === 'true' || token === 'false' || token === 'null' || token === 'undefined') kind = 'kw';
          else if (token.charAt(0) === '#') kind = 'kw';
          else if (/^[A-Za-z_]/.test(token)) {
            var rest = source.slice(match.index + token.length);
            kind = /^\s*:/.test(rest) ? 'key' : 'id';
          } else kind = 'punc';
          host.appendChild(el('span', { class: 'story-syn story-syn-' + kind, text: token }));
        }
        return host;
      }

      function metricChips(metrics) {
        var chips = [];
        var key;
        if (!metrics || typeof metrics !== 'object') return chips;
        for (key in metrics) {
          if (!Object.prototype.hasOwnProperty.call(metrics, key) || chips.length >= 3) continue;
          if (metrics[key] == null || metrics[key] === '') continue;
          chips.push(clip(key) + ': ' + clip(metrics[key]));
        }
        return chips;
      }

      function renderDirectorChrome(chrome) {
        chrome = chrome || {};
        var options = Array.isArray(chrome.options) ? chrome.options : [];
        var wrap = el('div', {
          class: 'story-director-chrome',
          'data-story-director-chrome': '',
          'data-story-director-mode': chrome.mode || 'diff',
          'data-story-director-count': String(options.length)
        });
        var pills = el('div', {
          class: 'story-director-pills',
          role: 'tablist',
          'aria-label': 'Diagram states'
        });
        options.forEach(function (option) {
          var pressed = option && option.pressed === true;
          pills.appendChild(el('button', {
            type: 'button',
            class: 'story-director-pill',
            role: 'tab',
            'data-story-director-option': option && option.id,
            'aria-pressed': pressed ? 'true' : 'false',
            'aria-selected': pressed ? 'true' : 'false',
            text: clip(option && (option.label || option.id))
          }));
        });
        if (chrome.replayIcon) {
          pills.appendChild(el('button', {
            type: 'button',
            class: 'story-director-replay-icon',
            'data-story-director-replay': '',
            title: 'Replay',
            'aria-label': 'Replay',
            text: '↻'
          }));
        }
        wrap.appendChild(pills);
        if (chrome.diff && (chrome.diff.added || chrome.diff.moved || chrome.diff.removed)) {
          wrap.appendChild(el('div', { class: 'story-director-summary', 'data-story-director-summary': 'diff' }, [
            el('span', { class: 'story-director-chip is-added', text: '+ ' + String(chrome.diff.added || 0) + ' added' }),
            el('span', { class: 'story-director-chip is-moved', text: '~ ' + String(chrome.diff.moved || 0) + ' moved' }),
            el('span', { class: 'story-director-chip is-removed', text: '− ' + String(chrome.diff.removed || 0) + ' removed' })
          ]));
        } else if (chrome.summaryLine || (chrome.chips && chrome.chips.length)) {
          var row = el('div', { class: 'story-director-summary', 'data-story-director-summary': 'switch' });
          if (chrome.summaryLine) {
            row.appendChild(el('span', { class: 'story-director-line', text: chrome.summaryLine }));
          }
          (chrome.chips || []).forEach(function (chip) {
            row.appendChild(el('span', { class: 'story-director-chip is-metric', text: chip }));
          });
          wrap.appendChild(row);
        }
        return wrap;
      }

      function renderExplanationCard(host, options) {
        options = options || {};
        clear(host);
        var index = options.stepIndex || 0;
        var count = options.stepCount || 1;
        var title = clip(options.title);
        var body = clip(options.body);
        var dots = el('span', { class: 'story-card-dots', 'aria-hidden': 'true' });
        var i;
        var header = [
          el('span', {
            class: 'story-card-step',
            'data-story-card-step': '',
            text: text('viewer.story.captionIndex', {
              current: pad(index),
              total: String(count).padStart(2, '0')
            })
          }),
          dots
        ];
        for (i = 0; i < count; i += 1) {
          dots.appendChild(el('b', i === index ? { class: 'on' } : {}));
        }
        if (options.replay) {
          header.push(el('button', {
            type: 'button',
            class: 'story-director-replay',
            'data-story-director-replay': '',
            title: 'Replay',
            text: '↻ Replay'
          }));
        }
        host.appendChild(el('div', { class: 'story-card-row' }, header));
        host.appendChild(el('h2', {
          class: 'story-card-title',
          'data-story-caption-title': '',
          text: title
        }));
        host.appendChild(el('p', {
          class: 'story-card-body',
          'data-story-card-body': '',
          text: body
        }));
        if (options.directorChrome) host.appendChild(renderDirectorChrome(options.directorChrome));
        host.hidden = !title && !body && !options.directorChrome && !options.replay;
        return host;
      }

      function renderCodeDiff(host, panel) {
        var file = clip(panel.file);
        var title = clip(panel.title) || file;
        var badge = clip(panel.badge);
        var lines = Array.isArray(panel.lines) ? panel.lines : [];
        var headerLabel = title;
        if (file && title && title.indexOf(file) === -1) headerLabel = title + ' · ' + file;
        var body = el('div', { class: 'story-diff-code-body' });
        lines.forEach(function (line, index) {
          var kind = line && line.kind === 'add' ? 'add' : (line && line.kind === 'del' ? 'del' : 'ctx');
          var marker = kind === 'add' ? '+' : (kind === 'del' ? '−' : ' ');
          var num = line && line.num != null ? String(line.num) : String(index + 1);
          body.appendChild(el('div', { class: 'story-diff-line story-diff-' + kind }, [
            el('span', { class: 'story-diff-n', text: num }),
            el('span', { class: 'story-diff-m', text: marker }),
            tintCode(line && line.text)
          ]));
        });
        host.appendChild(el('div', { class: 'story-panel-hd' }, [
          el('span', { class: 'story-panel-title', text: headerLabel }),
          badge ? el('em', { class: 'story-panel-badge', text: badge }) : null
        ]));
        host.appendChild(body);
      }

      function renderPrecedence(host, panel) {
        var items = Array.isArray(panel.items) ? panel.items : [];
        host.appendChild(el('div', { class: 'story-panel-hd' }, [
          el('span', { class: 'story-panel-title', text: clip(panel.title) }),
          panel.subtitle ? el('em', { class: 'story-panel-sub', text: clip(panel.subtitle) }) : null
        ]));
        items.forEach(function (item) {
          var tone = toneOf(item && item.tone, item && item.badge);
          host.appendChild(el('div', {
            class: 'story-rank',
            'data-tone': tone
          }, [
            el('div', { class: 'story-rank-no', text: String(item && item.rank != null ? item.rank : '') }),
            el('div', { class: 'story-rank-tx' }, [
              el('span', { text: clip(item && item.label) }),
              item && item.detail ? el('small', { text: clip(item.detail) }) : null
            ]),
            item && item.badge ? el('div', { class: 'story-rank-tag', text: clip(item.badge) }) : null
          ]));
        });
      }

      function renderData(host, panel) {
        var rows = Array.isArray(panel.rows) ? panel.rows : [];
        host.appendChild(el('div', { class: 'story-panel-hd' }, [
          el('span', { class: 'story-panel-title', text: clip(panel.title) }),
          panel.subtitle ? el('em', { class: 'story-panel-sub', text: clip(panel.subtitle) }) : null
        ]));
        rows.forEach(function (row) {
          var tone = toneOf(row && row.tone, row && row.badge);
          host.appendChild(el('div', {
            class: 'story-data-row',
            'data-tone': tone
          }, [
            el('span', { class: 'story-data-key', text: clip(row && row.key) }),
            el('span', { class: 'story-data-value', text: clip(row && row.value) }),
            row && row.badge ? el('span', { class: 'story-data-tag', text: clip(row.badge) }) : null
          ]));
        });
      }

      function renderPanel(host, panel) {
        clear(host);
        if (!panel || !panel.type) {
          host.hidden = true;
          host.removeAttribute('data-story-panel-type');
          return host;
        }
        host.hidden = false;
        host.setAttribute('data-story-panel-type', panel.type);
        if (panel.type === 'code-diff') renderCodeDiff(host, panel);
        else if (panel.type === 'precedence') renderPrecedence(host, panel);
        else if (panel.type === 'data') renderData(host, panel);
        else host.hidden = true;
        return host;
      }

      function renderFloatingCallout(host, callout) {
        clear(host);
        if (!callout) {
          host.hidden = true;
          return host;
        }
        host.hidden = false;
        var chips = Array.isArray(callout.chips) ? callout.chips : [];
        var chipRow = chips.length ? el('div', { class: 'story-callout-chips' }) : null;
        chips.forEach(function (chip) {
          chipRow.appendChild(el('span', { text: clip(chip) }));
        });
        host.appendChild(el('div', { class: 'story-callout-heading', text: clip(callout.heading) }));
        host.appendChild(el('div', { class: 'story-callout-summary', text: clip(callout.summary) }));
        if (callout.routeLabel) {
          host.appendChild(el('div', { class: 'story-callout-route', text: clip(callout.routeLabel) }));
        }
        if (chipRow) host.appendChild(chipRow);
        return host;
      }

      return {
        el: el,
        clear: clear,
        text: text,
        pad: pad,
        renderExplanationCard: renderExplanationCard,
        renderDirectorChrome: renderDirectorChrome,
        metricChips: metricChips,
        renderPanel: renderPanel,
        renderFloatingCallout: renderFloatingCallout
      };
    })();
