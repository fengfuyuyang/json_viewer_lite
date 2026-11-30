(function () {
  'use strict';

  // ─── 工具函数 ────────────────────────────────────────────────────────────────

  function matchJsonp(raw) {
    const m = raw.match(/^([$A-Z_a-z][$\w]*(?:\.[$A-Z_a-z][$\w]*)*)\s*\(([\s\S]*)\)\s*;?$/);
    if (m && m[1] && m[2]) return { rawText: m[2], jsonpFun: m[1] };
    return { rawText: raw, jsonpFun: null };
  }

  function getType(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  }

  function isUrl(s) {
    if (typeof s !== 'string' || !/^(https?|ftp):\/\//i.test(s) || /\s/.test(s)) return false;
    try {
      return !!new URL(s).hostname;
    } catch {
      return false;
    }
  }

  function isImageUrl(s) {
    if (typeof s !== 'string') return false;
    if (/^data:image\//i.test(s)) return true;
    if (!/\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)(?:[?#]|$)/i.test(s)) return false;
    try {
      const url = new URL(s, location.href);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      return /\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(url.pathname);
    } catch {
      return false;
    }
  }

  function isColor(s) {
    return typeof s === 'string' && (
      /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s) ||
      /^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+/.test(s)
    );
  }

  function debounce(fn, ms) {
    let timer = null;
    let pendingArgs;
    function run() {
      const args = pendingArgs;
      timer = null;
      pendingArgs = null;
      fn(...args);
    }
    function debounced(...args) {
      debounced.cancel();
      pendingArgs = args;
      timer = setTimeout(run, ms);
    }
    debounced.cancel = () => {
      clearTimeout(timer);
      timer = null;
      pendingArgs = null;
    };
    debounced.flush = () => {
      if (timer === null) return false;
      clearTimeout(timer);
      run();
      return true;
    };
    return debounced;
  }

  function sortObjectKeys(obj) {
    if (obj === null || typeof obj !== 'object') return obj;
    const sorted = Array.isArray(obj) ? [] : Object.create(null);
    const pending = [{ source: obj, target: sorted }];
    while (pending.length) {
      const { source, target } = pending.pop();
      const keys = Object.keys(source);
      if (!Array.isArray(source)) keys.sort((a, b) => a.localeCompare(b));
      for (const key of keys) {
        const value = source[key];
        if (value !== null && typeof value === 'object') {
          const child = Array.isArray(value) ? [] : Object.create(null);
          target[key] = child;
          pending.push({ source: value, target: child });
        } else {
          target[key] = value;
        }
      }
    }
    return sorted;
  }

  function childPath(path, key, isArray) {
    if (isArray) return `${path}[${key}]`;
    return /^[$A-Z_a-z][$\w]*$/.test(key)
      ? `${path}.${key}`
      : `${path}[${JSON.stringify(key)}]`;
  }

  function diffLineRanges(left, right) {
    if (left === right) return { left: [], right: [] };
    const n = left.length;
    const m = right.length;
    let suffix = 0;
    while (suffix < n && suffix < m &&
        left[n - suffix - 1] === right[m - suffix - 1]) suffix++;
    let prefix = 0;
    while (prefix < n - suffix && prefix < m - suffix &&
        left[prefix] === right[prefix]) prefix++;
    const leftMiddle = left.slice(prefix, n - suffix);
    const rightMiddle = right.slice(prefix, m - suffix);
    if (!leftMiddle.length || !rightMiddle.length ||
        (leftMiddle.length + 1) * (rightMiddle.length + 1) > 40000) {
      return {
        left: leftMiddle.length ? [{ start: prefix, end: n - suffix }] : [],
        right: rightMiddle.length ? [{ start: prefix, end: m - suffix }] : [],
      };
    }

    const leftLength = leftMiddle.length;
    const rightLength = rightMiddle.length;
    const cols = rightLength + 1;
    const table = new Uint16Array((leftLength + 1) * cols);
    for (let i = leftLength - 1; i >= 0; i--) {
      for (let j = rightLength - 1; j >= 0; j--) {
        const index = i * cols + j;
        table[index] = leftMiddle[i] === rightMiddle[j]
          ? table[(i + 1) * cols + j + 1] + 1
          : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
      }
    }

    const leftRanges = [];
    const rightRanges = [];
    let i = 0;
    let j = 0;
    let leftStart = null;
    let rightStart = null;
    const flush = () => {
      if (leftStart !== null && i > leftStart) leftRanges.push({ start: prefix + leftStart, end: prefix + i });
      if (rightStart !== null && j > rightStart) rightRanges.push({ start: prefix + rightStart, end: prefix + j });
      leftStart = null;
      rightStart = null;
    };
    while (i < leftLength || j < rightLength) {
      if (i < leftLength && j < rightLength && leftMiddle[i] === rightMiddle[j]) {
        flush();
        i++;
        j++;
      } else if (i < leftLength && (j >= rightLength || table[(i + 1) * cols + j] >= table[i * cols + j + 1])) {
        if (leftStart === null) leftStart = i;
        i++;
      } else {
        if (rightStart === null) rightStart = j;
        j++;
      }
    }
    flush();
    return { left: leftRanges, right: rightRanges };
  }

  function copyLegacy(text) {
    const activeElement = document.activeElement;
    const selection = window.getSelection();
    const ranges = [];
    if (selection) {
      for (let i = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i).cloneRange());
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
    } finally {
      textarea.remove();
      activeElement?.focus({ preventScroll: true });
      if (selection) {
        selection.removeAllRanges();
        ranges.forEach(range => selection.addRange(range));
      }
    }
  }

  async function copyText(text, message = '已复制到剪贴板') {
    try {
      if (typeof GM_setClipboard === 'function') {
        await GM_setClipboard(text, 'text');
      } else if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          copyLegacy(text);
        }
      } else {
        copyLegacy(text);
      }
      showToast(message);
      return true;
    } catch {
      showToast('复制失败，请手动复制');
      return false;
    }
  }

  function copyJson(value) {
    try {
      return copyText(JSON.stringify(value, null, 2));
    } catch {
      showToast('复制失败，JSON 层级过深');
      return Promise.resolve(false);
    }
  }

  // ─── 样式 ────────────────────────────────────────────────────────────────────



  // ─── JSON 渲染器 ─────────────────────────────────────────────────────────────

  const nodeValues = new WeakMap();
  const branchControls = new WeakMap();
  const collapsedNodes = new Set();
  let treeBranches = [];
  const MAX_RENDER_DEPTH = 100;
  const MAX_RENDER_NODES = 30000;

  function makeSpan(className, text, title) {
    const span = document.createElement('span');
    span.className = className;
    if (text !== undefined) span.textContent = text;
    if (title !== undefined) span.title = title;
    return span;
  }

  function buildKeyNode(key, path) {
    const span = makeSpan('jv-key', JSON.stringify(key),
      `点击复制 key: ${key}\nCtrl/Cmd+点击复制路径: ${path}`);
    span.dataset.key = key;
    span.dataset.path = path;
    return span;
  }

  function buildTree(value, path, isLast) {
    const tree = document.createElement('ul');
    const pending = [{ value, path, isLast, key: null, parent: tree, before: null, depth: 0 }];
    let renderedNodes = 0;
    let truncated = false;
    // Use an explicit stack so deeply nested JSON does not exhaust the call stack.
    while (pending.length) {
      const { value, path, isLast, key, parent, before, depth } = pending.pop();
      renderedNodes++;
      const type = getType(value);
      const isComplex = type === 'object' || type === 'array';
      const keys = isComplex ? Object.keys(value) : [];
      const count = keys.length;
      const depthLimited = isComplex && count > 0 && depth >= MAX_RENDER_DEPTH;
      const expandable = isComplex && count > 0 && !depthLimited;
      const commaText = isLast ? '' : ',';
      const closeText = (type === 'array' ? ']' : '}') + commaText;

      const li = document.createElement('li');
      li.className = 'jv-node';
      const inline = makeSpan('jv-inline');
      const control = expandable ? makeSpan('jv-toggle', '▾', '折叠') : makeSpan('jv-spacer');
      if (expandable) {
        control.setAttribute('role', 'button');
        control.setAttribute('tabindex', '0');
        control.setAttribute('aria-expanded', 'true');
        branchControls.set(li, { toggle: control, path });
        treeBranches.push(li);
      }
      inline.appendChild(control);

      if (key !== null) {
        inline.append(buildKeyNode(key, path), makeSpan('jv-colon', ':'));
      }

      if (isComplex) {
        nodeValues.set(inline, value);
        inline.appendChild(makeSpan('jv-bracket open', type === 'array' ? '[' : '{',
          'Ctrl/Cmd+点击复制 JSON'));
        if (count === 0) {
          inline.appendChild(makeSpan('jv-bracket', closeText, 'Ctrl/Cmd+点击复制 JSON'));
        } else {
          const label = type === 'array' ? 'item' : 'key';
          inline.appendChild(makeSpan(depthLimited ? 'jv-summary jv-depth-limit' : 'jv-summary',
            ` … ${count} ${label}${count > 1 ? 's' : ''} ${closeText}`,
            depthLimited ? `嵌套超过 ${MAX_RENDER_DEPTH} 层，已省略子节点显示`
              : '点击展开，Ctrl/Cmd+点击复制 JSON'));
        }
      } else {
        inline.appendChild(buildValueNode(value, type));
        if (commaText) inline.appendChild(makeSpan('jv-comma', commaText));
      }
      li.appendChild(inline);
      parent.insertBefore(li, before);

      if (expandable) {
        const ul = document.createElement('ul');
        ul.className = 'jv-tree jv-children';
        const closeLi = document.createElement('li');
        closeLi.className = 'jv-node jv-close';
        closeLi.appendChild(makeSpan('jv-bracket close', closeText));
        ul.appendChild(closeLi);
        li.appendChild(ul);
        const childCount = Math.min(count, MAX_RENDER_NODES - renderedNodes - pending.length);
        if (childCount < count) truncated = true;
        let childBefore = closeLi;
        if (childCount < count) {
          const omittedLi = document.createElement('li');
          omittedLi.className = 'jv-node jv-truncated-items';
          omittedLi.textContent = `… ${count - childCount} 个子节点未渲染`;
          ul.insertBefore(omittedLi, closeLi);
          childBefore = omittedLi;
        }
        for (let i = childCount - 1; i >= 0; i--) {
          const k = keys[i];
          pending.push({
            value: value[k], path: childPath(path, k, type === 'array'),
            isLast: i === count - 1, key: type === 'array' ? null : k,
            parent: ul, before: childBefore,
            depth: depth + 1,
          });
        }
      }
    }
    return { rootNode: tree.firstChild, truncated };
  }

  function buildValueNode(value, type) {
    const span = makeSpan(`jv-${type} jv-value`, undefined,
      type === 'string' ? 'Ctrl/Cmd+点击复制值（不含两侧引号）' : 'Ctrl/Cmd+点击复制值');
    nodeValues.set(span, value);
    if (type === 'string') {
      const imageUrl = isImageUrl(value);
      if (isUrl(value) || imageUrl) {
        span.title += '\n点击打开链接';
        const a = document.createElement('a');
        a.className = 'jv-link'; a.href = value; a.target = '_blank'; a.rel = 'noopener';
        a.draggable = false;
        a.textContent = JSON.stringify(value);
        if (imageUrl) a.classList.add('jv-image-link');
        span.appendChild(a);
        return span;
      }
      if (isColor(value)) {
        const swatch = makeSpan('jv-color-swatch');
        swatch.style.backgroundColor = value;
        span.appendChild(swatch);
      }
      span.appendChild(document.createTextNode(JSON.stringify(value)));
    } else {
      span.textContent = String(value);
    }
    return span;
  }

  let imagePreviewEl = null;
  let imagePreviewToken = 0;
  let imagePreviewPoint = { x: 0, y: 0 };
  let imagePreviewObjectUrl = null;
  let imagePreviewRequest = null;
  let imagePreviewFrame = null;

  function cancelImagePreviewRequest() {
    const request = imagePreviewRequest;
    imagePreviewRequest = null;
    try { request?.abort?.(); } catch { /* Some managers throw after a request completes. */ }
  }

  function ensureImagePreview() {
    if (imagePreviewEl) return imagePreviewEl;
    imagePreviewEl = document.createElement('div');
    imagePreviewEl.className = 'jv-image-preview';
    imagePreviewEl.setAttribute('aria-hidden', 'true');
    document.body.appendChild(imagePreviewEl);
    return imagePreviewEl;
  }

  function setImagePreviewMessage(text) {
    imagePreviewEl.replaceChildren(makeSpan('jv-image-preview-message', text));
    positionImagePreview();
  }

  function positionImagePreview() {
    if (!imagePreviewEl || !imagePreviewEl.classList.contains('is-visible')) return;

    const margin = 12;
    const width = imagePreviewEl.offsetWidth;
    const height = imagePreviewEl.offsetHeight;
    let x = imagePreviewPoint.x + 16;
    let y = Math.max(margin, imagePreviewPoint.y - height - 18);

    if (x + width + margin > window.innerWidth) {
      x = Math.max(margin, imagePreviewPoint.x - width - 16);
    }
    x = Math.min(x, Math.max(margin, window.innerWidth - width - margin));
    const toast = document.getElementById('jv-toast');
    if (toast?.style.opacity === '1') {
      const rect = toast.getBoundingClientRect();
      if (x < rect.right && x + width > rect.left && y < rect.bottom && y + height > rect.top) {
        y = Math.max(margin, rect.top - height - margin);
      }
    }

    imagePreviewEl.style.left = `${x}px`;
    imagePreviewEl.style.top = `${y}px`;
  }

  function loadPreviewImage(url, preview, token, onError) {
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('load', () => {
      if (token !== imagePreviewToken) return;
      preview.replaceChildren(img);
      positionImagePreview();
    });
    img.addEventListener('error', () => {
      if (token !== imagePreviewToken) return;
      onError();
    });
    img.src = url;
  }

  function showImagePreview(url, event) {
    imagePreviewPoint = { x: event.clientX, y: event.clientY };
    const preview = ensureImagePreview();
    const token = ++imagePreviewToken;
    cancelImagePreviewRequest();
    revokeImagePreviewObjectUrl();

    preview.classList.add('is-visible');
    setImagePreviewMessage('图片加载中...');
    loadPreviewImage(url, preview, token, () => loadImagePreviewWithGM(url, preview, token));
  }

  function revokeImagePreviewObjectUrl() {
    if (imagePreviewObjectUrl) {
      URL.revokeObjectURL(imagePreviewObjectUrl);
      imagePreviewObjectUrl = null;
    }
  }

  function getImagePreviewHeaders(url) {
    try {
      const { hostname } = new URL(url, location.href);
      if (/(^|\.)sinaimg\.cn$/.test(hostname) || /(^|\.)sina\.com\.cn$/.test(hostname)) {
        return { Referer: 'https://weibo.com/' };
      }
    } catch {
      // Keep the default request headers for invalid URLs.
    }
    return {};
  }

  function loadImagePreviewWithGM(url, preview, token) {
    if (typeof GM_xmlhttpRequest !== 'function') {
      setImagePreviewMessage('图片预览不可用');
      return;
    }

    setImagePreviewMessage('图片加载中...');
    try {
      imagePreviewRequest = GM_xmlhttpRequest({
        method: 'GET',
        url: new URL(url, location.href).href,
        responseType: 'blob',
        anonymous: true,
        headers: getImagePreviewHeaders(url),
        timeout: 15000,
        onload(response) {
          if (token !== imagePreviewToken) return;
          imagePreviewRequest = null;
          const blob = response.response;
          const isBlob = !!blob && typeof blob.size === 'number' && typeof blob.type === 'string';
          if (response.status < 200 || response.status >= 300 || !isBlob || !blob.size ||
              (blob.type && !blob.type.startsWith('image/') && blob.type !== 'application/octet-stream')) {
            setImagePreviewMessage(`图片预览不可用（HTTP ${response.status}）`);
            return;
          }

          showImagePreviewFromBlob(blob, preview, token);
        },
        onerror() {
          if (token !== imagePreviewToken) return;
          imagePreviewRequest = null;
          setImagePreviewMessage('图片预览不可用（网络错误）');
        },
        ontimeout() {
          if (token !== imagePreviewToken) return;
          imagePreviewRequest = null;
          setImagePreviewMessage('图片预览不可用（超时）');
        },
      });
    } catch {
      if (token === imagePreviewToken) setImagePreviewMessage('图片预览不可用（请求失败）');
    }
  }

  function showImagePreviewFromBlob(blob, preview, token) {
    if (typeof createImageBitmap === 'function') {
      Promise.resolve().then(() => createImageBitmap(blob)).then(bitmap => {
        if (token !== imagePreviewToken) {
          bitmap.close();
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        try {
          canvas.getContext('2d').drawImage(bitmap, 0, 0);
        } finally {
          bitmap.close();
        }
        preview.replaceChildren(canvas);
        positionImagePreview();
      }).catch(() => {
        if (token !== imagePreviewToken) return;
        showImagePreviewWithObjectUrl(blob, preview, token);
      });
      return;
    }

    showImagePreviewWithObjectUrl(blob, preview, token);
  }

  function showImagePreviewWithObjectUrl(blob, preview, token) {
    revokeImagePreviewObjectUrl();
    try {
      imagePreviewObjectUrl = URL.createObjectURL(blob);
    } catch {
      setImagePreviewMessage('图片预览不可用（图片数据无效）');
      return;
    }
    loadPreviewImage(imagePreviewObjectUrl, preview, token, () => setImagePreviewMessage('图片预览不可用'));
  }

  function moveImagePreview(event) {
    imagePreviewPoint = { x: event.clientX, y: event.clientY };
    if (imagePreviewFrame !== null) return;
    imagePreviewFrame = requestAnimationFrame(() => {
      imagePreviewFrame = null;
      positionImagePreview();
    });
  }

  function hideImagePreview() {
    imagePreviewToken++;
    cancelImagePreviewRequest();
    if (imagePreviewFrame !== null) {
      cancelAnimationFrame(imagePreviewFrame);
      imagePreviewFrame = null;
    }
    revokeImagePreviewObjectUrl();
    if (!imagePreviewEl) return;
    imagePreviewEl.classList.remove('is-visible');
    imagePreviewEl.replaceChildren();
  }

  function setNodeCollapsed(li, collapsed) {
    const control = branchControls.get(li);
    if (!control || collapsedNodes.has(li) === collapsed) return;
    li.classList.toggle('collapsed', collapsed);
    if (collapsed) collapsedNodes.add(li);
    else collapsedNodes.delete(li);
    control.toggle.textContent = collapsed ? '▸' : '▾';
    control.toggle.title = collapsed ? '展开' : '折叠';
    control.toggle.setAttribute('aria-expanded', String(!collapsed));
  }

  function toggleNode(li) {
    setNodeCollapsed(li, !collapsedNodes.has(li));
  }

  // ─── 搜索逻辑 ────────────────────────────────────────────────────────────────

  let searchMatches = [];
  let searchIndex = -1;
  let searchTextNodes = [];
  let searchKeyNodes = [];
  let highlightedNodes = [];
  let searchTruncated = false;
  const filterNodes = new Set();
  const MAX_SEARCH_MATCHES = 10000;

  function indexSearchText(content) {
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return node.matches('.jv-toggle, .jv-summary, .jv-render-limit, .jv-truncated-items')
            ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return node.data ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    searchTextNodes = [];
    let node;
    while ((node = walker.nextNode())) searchTextNodes.push({ node, text: node.data });
    searchKeyNodes = content.querySelectorAll('.jv-key');
  }

  function clearHighlights() {
    for (const record of highlightedNodes) {
      record.wrapper.replaceWith(record.node);
      record.wrapper = null;
    }
    highlightedNodes = [];
    searchMatches = [];
    searchIndex = -1;
    searchTruncated = false;
  }

  function clearKeyFilter(content) {
    content.classList.remove('key-filter-mode');
    for (const node of filterNodes) {
      node.classList.remove('kf-show', 'kf-ancestor', 'kf-subtree', 'kf-matched');
    }
    filterNodes.clear();
  }

  // Literal key filters accept comma-separated keywords; regexes remain intact.
  function applyKeyFilter(content, keyword, { caseSensitive, wholeWord, useRegex }) {
    const rawKeywords = useRegex ? [keyword] : keyword.split(',').map(k => k.trim()).filter(Boolean);
    if (rawKeywords.length === 0) return 0;

    // 构建匹配函数列表
    const matchers = rawKeywords.map(kw => {
      if (useRegex) {
        const re = new RegExp(kw, caseSensitive ? '' : 'i');
        return (text) => re.test(text);
      }
      const expected = caseSensitive ? kw : kw.toLowerCase();
      return (text) => {
        const actual = caseSensitive ? text : text.toLowerCase();
        return wholeWord ? actual === expected : actual.includes(expected);
      };
    });

    content.classList.add('key-filter-mode');
    let matchCount = 0;

    searchKeyNodes.forEach(keyEl => {
      const keyText = keyEl.dataset.key;
      const matched = matchers.some(fn => fn(keyText));
      if (!matched) return;
      keyEl.classList.add('kf-matched');
      filterNodes.add(keyEl);
      matchCount++;
      const nodeLi = keyEl.closest('.jv-node');
      if (!nodeLi) return;
      nodeLi.classList.add('kf-show', 'kf-subtree');
      filterNodes.add(nodeLi);
      setNodeCollapsed(nodeLi, false);
      let el = nodeLi.parentElement;
      while (el && el.id !== 'jv-content') {
        if (filterNodes.has(el)) break;
        if (el.classList.contains('jv-node')) {
          el.classList.add('kf-ancestor');
          setNodeCollapsed(el, false);
        }
        if (el.classList.contains('jv-tree') || el.classList.contains('jv-children')) el.classList.add('kf-show');
        filterNodes.add(el);
        el = el.parentElement;
      }
    });
    return matchCount;
  }

  // Keep original text nodes so clearing highlights needs no DOM scan or normalization.
  function highlightText(keyword, { caseSensitive, wholeWord, useRegex }) {
    if (!keyword) return;

    // 构建正则
    let pattern;
    if (useRegex) {
      pattern = new RegExp(keyword, caseSensitive ? 'g' : 'gi');
    } else {
      let escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wholeWord) escaped = `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`;
      pattern = new RegExp(escaped, caseSensitive ? 'gu' : 'giu');
    }

    for (const record of searchTextNodes) {
      const { node, text } = record;
      pattern.lastIndex = 0;
      let match;
      let frag;
      let last = 0;
      while ((match = pattern.exec(text)) !== null) {
        if (match[0].length === 0) {
          pattern.lastIndex++;
          continue;
        }
        if (searchMatches.length === MAX_SEARCH_MATCHES) {
          searchTruncated = true;
          break;
        }
        if (!frag) frag = document.createDocumentFragment();
        if (match.index > last) frag.appendChild(document.createTextNode(text.slice(last, match.index)));
        const mark = document.createElement('mark');
        mark.className = 'jv-highlight';
        mark.textContent = match[0];
        frag.appendChild(mark);
        searchMatches.push(mark);
        last = match.index + match[0].length;
      }
      if (frag) {
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        const wrapper = document.createElement('span');
        wrapper.appendChild(frag);
        node.replaceWith(wrapper);
        record.wrapper = wrapper;
        highlightedNodes.push(record);
      }
      if (searchTruncated) break;
    }
  }

  function navigateSearch(dir, countEl) {
    if (!searchMatches.length) return;
    if (searchIndex >= 0) searchMatches[searchIndex].classList.remove('current');
    searchIndex = searchIndex < 0
      ? (dir < 0 ? searchMatches.length - 1 : 0)
      : (searchIndex + dir + searchMatches.length) % searchMatches.length;
    const cur = searchMatches[searchIndex];
    cur.classList.add('current');
    let p = cur.parentElement;
    while (p && p.id !== 'jv-content') {
      if (p.classList.contains('jv-node') && p.classList.contains('collapsed')) toggleNode(p);
      p = p.parentElement;
    }
    cur.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
    updateCount(countEl);
  }

  function updateCount(el) {
    el.textContent = searchMatches.length
      ? `${searchIndex + 1}/${searchMatches.length}${searchTruncated ? '+' : ''}`
      : '无结果';
    el.title = searchTruncated ? `仅高亮前 ${MAX_SEARCH_MATCHES} 个结果` : '';
  }

  // ─── Toast ───────────────────────────────────────────────────────────────────

  let toastTimer;
  function showToast(msg) {
    let toast = document.getElementById('jv-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'jv-toast';
      toast.setAttribute('role', 'status');
      toast.style.cssText = 'position:fixed;bottom:60px;left:50%;transform:translateX(-50%);max-width:calc(100vw - 24px);overflow-wrap:anywhere;background:rgba(0,0,0,.75);color:#fff;padding:6px 16px;border-radius:4px;font-size:12px;z-index:2147483647;pointer-events:none;transition:opacity .3s;';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.opacity = '1';
    positionImagePreview();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.style.opacity = '0'; }, 1800);
  }

  // ─── 主入口 ──────────────────────────────────────────────────────────────────

  function formatJsonEditorText(text) {
    JSON.parse(text);
    // Format validated tokens without reconstructing values or rounding numeric identifiers.
    const tokens = text.match(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/g);
    const parts = [];
    let depth = 0;
    const newline = () => parts.push('\n', '  '.repeat(depth));
    tokens.forEach((token, index) => {
      if (token === '{' || token === '[') {
        parts.push(token);
        if (tokens[index + 1] !== (token === '{' ? '}' : ']')) {
          if (++depth > 1000) throw new RangeError('JSON nesting too deep to format');
          newline();
        }
      } else if (token === '}' || token === ']') {
        if (tokens[index - 1] !== (token === '}' ? '{' : '[')) {
          depth--;
          newline();
        }
        parts.push(token);
      } else if (token === ',') {
        parts.push(token);
        newline();
      } else {
        parts.push(token === ':' ? ': ' : token);
      }
    });
    return parts.join('');
  }

  function openJsonEditor(onSubmit, initialText = '') {
    if (document.getElementById('jv-editor-backdrop')) return;
    const backdrop = document.createElement('div');
    backdrop.id = 'jv-editor-backdrop';
    backdrop.className = 'jve-backdrop';
    const panel = document.createElement('form');
    panel.className = 'jve-panel';
    const header = document.createElement('header');
    header.className = 'jve-header';
    const heading = document.createElement('strong');
    heading.textContent = 'JSON 预览';
    const actions = document.createElement('div');
    actions.className = 'jve-actions';
    const render = makeControl('解析预览', '解析 JSON 并显示预览', 'jv-btn');
    render.type = 'submit';
    render.classList.add('active');
    const close = makeControl('关闭', '关闭 JSON 预览', 'jv-btn');
    const closeEditor = () => {
      cleanupLines();
      if (location.protocol === 'chrome-extension:' && typeof chrome !== 'undefined' && chrome.tabs?.getCurrent) {
        chrome.tabs.getCurrent(tab => {
          if (tab?.id !== undefined) chrome.tabs.remove(tab.id);
          else backdrop.remove();
        });
      } else {
        backdrop.remove();
      }
    };
    close.addEventListener('click', closeEditor);
    actions.append(render, close);
    const wrapLabel = document.createElement('label');
    wrapLabel.className = 'jve-wrap-option';
    const wrapLines = document.createElement('input');
    wrapLines.type = 'checkbox';
    wrapLines.checked = true;
    wrapLabel.append(wrapLines, document.createTextNode('自动换行'));
    header.append(actions, heading, wrapLabel);
    const textarea = document.createElement('textarea');
    textarea.value = initialText;
    if (initialText.trim()) {
      try {
        const { rawText, jsonpFun } = matchJsonp(initialText.trim());
        const formatted = formatJsonEditorText(rawText);
        textarea.value = jsonpFun ? `${jsonpFun}(${formatted});` : formatted;
      } catch {
        // Leave unparseable or excessively deep input available for manual editing.
      }
    }
    textarea.placeholder = '在此粘贴 JSON 内容';
    textarea.spellcheck = false;
    textarea.className = 'jve-input';
    textarea.setAttribute('aria-label', 'JSON 内容');
    const inputArea = document.createElement('div');
    inputArea.className = 'jve-input-area';
    const gutter = document.createElement('div');
    gutter.className = 'jve-input-gutter';
    gutter.setAttribute('aria-hidden', 'true');
    const measure = document.createElement('div');
    measure.className = 'jve-input-measure';
    measure.setAttribute('aria-hidden', 'true');
    inputArea.append(gutter, measure, textarea);
    let lineUpdateFrame = null;
    let measuredText = null;
    let measuredWidth = -1;
    let measuredWrap = null;
    const syncLineScroll = () => {
      gutter.style.height = `${textarea.clientHeight}px`;
      gutter.scrollTop = textarea.scrollTop;
    };
    const updateLines = () => {
      if (!textarea.clientWidth) return;
      const text = textarea.value;
      const textChanged = text !== measuredText;
      const lines = text.split('\n');
      const wrapping = wrapLines.checked;
      inputArea.style.setProperty('--jve-gutter-width',
        `max(42px, calc(${String(lines.length).length}ch + 13px))`);
      const width = textarea.clientWidth;
      if (textChanged || width !== measuredWidth || wrapping !== measuredWrap) {
        if (wrapping) {
          if (textChanged || measure.childElementCount !== lines.length) {
            const fragment = document.createDocumentFragment();
            lines.forEach(text => {
              const row = document.createElement('div');
              row.className = 'jve-measure-line';
              row.textContent = text || ' ';
              fragment.appendChild(row);
            });
            measure.replaceChildren(fragment);
          }
          measure.style.width = `${width}px`;
        } else {
          measure.replaceChildren();
        }
        // Read wrapped heights before writing gutter rows to avoid repeated layout work.
        const heights = wrapping ? Array.from(measure.children, row => row.offsetHeight)
          : lines.map(() => 18);
        if (gutter.childElementCount !== lines.length) {
          const fragment = document.createDocumentFragment();
          lines.forEach((_, index) => {
            const row = document.createElement('div');
            row.className = 'jve-gutter-line';
            row.textContent = String(index + 1);
            fragment.appendChild(row);
          });
          gutter.replaceChildren(fragment);
        }
        heights.forEach((height, index) => { gutter.children[index].style.height = `${height}px`; });
        measuredText = text;
        measuredWidth = width;
        measuredWrap = wrapping;
      }
      syncLineScroll();
    };
    const scheduleLines = () => {
      if (lineUpdateFrame !== null) return;
      lineUpdateFrame = requestAnimationFrame(() => {
        lineUpdateFrame = null;
        updateLines();
      });
    };
    const resizeObserver = new ResizeObserver(scheduleLines);
    resizeObserver.observe(textarea);
    const cleanupLines = () => {
      resizeObserver.disconnect();
      if (lineUpdateFrame !== null) cancelAnimationFrame(lineUpdateFrame);
      lineUpdateFrame = null;
    };
    textarea.addEventListener('input', scheduleLines);
    textarea.addEventListener('scroll', syncLineScroll, { passive: true });
    wrapLines.addEventListener('change', () => {
      textarea.classList.toggle('jve-no-wrap', !wrapLines.checked);
      inputArea.classList.toggle('jve-no-wrap', !wrapLines.checked);
      scheduleLines();
    });
    textarea.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        event.stopPropagation();
        textarea.select();
      } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        panel.requestSubmit(render);
      }
    });
    const error = document.createElement('div');
    error.className = 'jve-error';
    error.setAttribute('role', 'alert');
    panel.addEventListener('submit', (event) => {
      event.preventDefault();
      let json;
      let jsonpFun;
      try {
        const matched = matchJsonp(textarea.value.trim());
        jsonpFun = matched.jsonpFun;
        const { rawText } = matched;
        json = JSON.parse(rawText);
      } catch (e) {
        error.textContent = `JSON 格式错误：${e.message}`;
        return;
      }
      try {
        onSubmit(json, jsonpFun);
        cleanupLines();
        backdrop.remove();
      } catch (e) {
        error.textContent = `预览失败：${e.message}`;
      }
    });
    panel.append(header, error, inputArea);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    updateLines();
    textarea.focus();
  }

  function openJsonDiff(initialLeft = '') {
    if (document.getElementById('jv-diff-backdrop')) return;
    const backdrop = document.createElement('div');
    backdrop.id = 'jv-diff-backdrop';
    backdrop.className = 'jvd-standalone';
    const panel = document.createElement('section');
    panel.className = 'jvd-panel';
    const header = document.createElement('header');
    header.className = 'jvd-header';
    const heading = document.createElement('strong');
    heading.textContent = 'JSON Diff';
    const close = makeControl('关闭', '关闭 Diff', 'jv-btn');
    header.append(heading);

    const inputs = document.createElement('div');
    inputs.className = 'jvd-inputs';
    const createDiffEditor = (side, labelText, initialValue, placeholder) => {
      const wrap = document.createElement('div');
      wrap.className = 'jvd-input-label';
      const editorHeader = document.createElement('div');
      editorHeader.className = 'jvd-input-label-header';
      const label = document.createElement('span');
      label.className = 'jvd-input-label-text';
      label.id = `jvd-label-${side}`;
      label.textContent = labelText;
      const edit = makeControl('编辑', `编辑${labelText}`, 'jv-btn jvd-editor-action');
      const textarea = document.createElement('textarea');
      textarea.spellcheck = false;
      textarea.className = 'jvd-input jvd-scroll-surface';
      textarea.setAttribute('aria-labelledby', label.id);
      textarea.value = initialValue;
      textarea.placeholder = placeholder;
      const gutter = document.createElement('div');
      gutter.className = 'jvd-input-gutter';
      const overlay = document.createElement('div');
      overlay.className = 'jvd-editor-diff';
      overlay.setAttribute('role', 'region');
      overlay.setAttribute('aria-labelledby', label.id);
      const measure = document.createElement('div');
      measure.className = 'jvd-input-measure';
      measure.setAttribute('aria-hidden', 'true');
      const area = document.createElement('div');
      area.className = 'jvd-input-area';
      area.append(gutter, measure, overlay, textarea);
      editorHeader.append(label, edit);
      wrap.append(editorHeader, area);
      const editor = { side, wrap, label, edit, textarea, gutter, overlay, measure, area };
      textarea.addEventListener('focus', () => {
        lastFocusedInput = textarea;
        startEditing(editor);
      });
      textarea.addEventListener('blur', event => {
        if (event.relatedTarget !== edit && area.classList.contains('has-diff')) finishEditing(editor);
      });
      edit.addEventListener('click', () => {
        if (area.classList.contains('is-editing')) {
          clearTimeout(liveCompareTimer);
          renderChanges(false, true);
          if (area.classList.contains('has-diff')) finishEditing(editor);
        } else {
          startEditing(editor);
        }
      });
      overlay.addEventListener('dblclick', event => {
        const row = event.target.closest('.jvd-diff-row');
        startEditing(editor, row ? Number(row.dataset.line) || null : null);
      });
      overlay.addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault();
          event.stopPropagation();
          const range = document.createRange();
          range.selectNodeContents(overlay);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
      });
      return editor;
    };
    let lastFocusedInput;
    const leftEditor = createDiffEditor('left', '基准 JSON', initialLeft, '粘贴基准 JSON');
    const rightEditor = createDiffEditor('right', '对比 JSON', '', '粘贴另一份 JSON');
    const thirdEditor = createDiffEditor('third', '版本 B', '', '粘贴版本 B JSON');
    const editors = [leftEditor, rightEditor, thirdEditor];
    const leftInput = leftEditor.textarea;
    const rightInput = rightEditor.textarea;
    let modeThreeWay = false;
    let wrapEnabled = false;
    let syncEnabled = true;
    let alignedRows = [];
    let alignedOffsets = [];
    let alignedHeights = [];
    let alignedLayoutSignature = '';
    let scrollSource = leftEditor;
    thirdEditor.wrap.hidden = true;
    inputs.append(leftEditor.wrap, rightEditor.wrap, thirdEditor.wrap);
    lastFocusedInput = leftInput;
    const isComparisonView = editor => editor.area.classList.contains('has-diff') &&
      !editor.area.classList.contains('is-editing');
    const scrollElement = editor => isComparisonView(editor) ? editor.overlay : editor.textarea;
    const updateEditorMode = (editor) => {
      const comparing = isComparisonView(editor);
      editor.textarea.classList.toggle('jvd-scroll-surface', !comparing);
      editor.overlay.classList.toggle('jvd-scroll-surface', comparing);
      editor.textarea.tabIndex = comparing ? -1 : 0;
      editor.textarea.setAttribute('aria-hidden', String(comparing));
      editor.overlay.tabIndex = comparing ? 0 : -1;
      editor.overlay.setAttribute('aria-hidden', String(!comparing));
      editor.edit.textContent = editor.area.classList.contains('is-editing') ? '完成' : '编辑';
      editor.edit.setAttribute('aria-label', `${editor.edit.textContent}${editor.label.textContent}`);
      editor.edit.title = editor.edit.getAttribute('aria-label');
    };
    const syncEditorScroll = (editor) => {
      const { textarea, gutter, overlay, measure } = editor;
      overlay.style.width = `${textarea.offsetWidth}px`;
      overlay.style.height = `${textarea.offsetHeight}px`;
      const surface = scrollElement(editor);
      gutter.style.height = `${surface.clientHeight}px`;
      measure.style.width = `${textarea.clientWidth}px`;
      gutter.scrollTop = surface.scrollTop;
    };
    const updateWrappedGutter = (editor) => {
      if (!wrapEnabled || editor.wrap.hidden || !editor.textarea.clientWidth ||
          editor.measuredWidth === editor.textarea.clientWidth) return;
      const heights = Array.from(editor.measure.children, row => row.offsetHeight);
      let offset = 10;
      editor.lineOffsets = heights.map(height => {
        const top = offset;
        offset += height;
        return top;
      });
      editor.lineHeights = heights;
      const fragment = document.createDocumentFragment();
      heights.forEach((height, index) => {
        const line = document.createElement('div');
        line.className = 'jvd-gutter-line';
        line.textContent = String(index + 1);
        line.style.height = `${height}px`;
        fragment.appendChild(line);
      });
      if (!isComparisonView(editor)) editor.gutter.replaceChildren(fragment);
      editor.measuredWidth = editor.textarea.clientWidth;
    };
    const updateAlignedLayout = () => {
      if (!alignedRows.length) return;
      const activeEditors = modeThreeWay ? editors : editors.slice(0, 2);
      activeEditors.forEach(syncEditorScroll);
      const signature = `${wrapEnabled}:${activeEditors.map(editor =>
        `${editor.overlay.clientWidth},${editor.overlay.clientHeight},${isComparisonView(editor)}`).join(';')}`;
      if (signature === alignedLayoutSignature) return;
      const panes = activeEditors.map(editor => Array.from(editor.overlay.children));
      panes.forEach(rows => rows.forEach(row => { row.style.height = ''; }));
      alignedHeights = alignedRows.map((_, index) => Math.max(18,
        ...panes.map(rows => rows[index]?.offsetHeight || 18)));
      let offset = 10;
      alignedOffsets = alignedHeights.map(height => {
        const top = offset;
        offset += height;
        return top;
      });
      activeEditors.forEach((editor, sideIndex) => {
        const fragment = document.createDocumentFragment();
        panes[sideIndex].forEach((row, index) => {
          row.style.height = `${alignedHeights[index]}px`;
          const gutterLine = document.createElement('div');
          gutterLine.className = 'jvd-gutter-line';
          gutterLine.textContent = alignedRows[index].statusLines[sideIndex] ?? '';
          gutterLine.style.height = `${alignedHeights[index]}px`;
          fragment.appendChild(gutterLine);
        });
        if (isComparisonView(editor)) editor.gutter.replaceChildren(fragment);
        syncEditorScroll(editor);
      });
      alignedLayoutSignature = signature;
    };
    const updateGutter = (editor) => {
      const { textarea, gutter, measure } = editor;
      const lines = textarea.value.split('\n');
      const lineCount = lines.length;
      editor.lineCount = lineCount;
      gutter.parentElement.style.setProperty('--jvd-gutter-width',
        `max(42px, calc(${String(lineCount).length}ch + 13px))`);
      editor.measuredWidth = -1;
      if (wrapEnabled) {
        const fragment = document.createDocumentFragment();
        lines.forEach(text => {
          const row = document.createElement('div');
          row.className = 'jvd-overlay-side';
          row.textContent = text || ' ';
          fragment.appendChild(row);
        });
        measure.replaceChildren(fragment);
      } else {
        measure.replaceChildren();
        editor.lineOffsets = null;
        editor.lineHeights = null;
        if (!isComparisonView(editor)) {
          gutter.textContent = Array.from({ length: lineCount }, (_, i) => i + 1).join('\n');
        }
      }
      syncEditorScroll(editor);
      updateWrappedGutter(editor);
      syncEditorScroll(editor);
    };
    const setEditorScroll = (editor, top, left = scrollElement(editor).scrollLeft) => {
      const surface = scrollElement(editor);
      surface.scrollTop = top;
      surface.scrollLeft = left;
      editor.pendingScroll = { surface, top: surface.scrollTop, left: surface.scrollLeft };
      syncEditorScroll(editor);
    };
    const lineTop = (editor, index) => (isComparisonView(editor) ? alignedOffsets : editor.lineOffsets)?.[index] ??
      10 + index * 18;
    const lineHeight = (editor, index) => (isComparisonView(editor) ? alignedHeights : editor.lineHeights)?.[index] ?? 18;
    const scrollAnchor = (editor) => {
      const top = scrollElement(editor).scrollTop;
      const offsets = isComparisonView(editor) ? alignedOffsets : editor.lineOffsets;
      let line = Math.max(0, Math.floor((top - 10) / 18));
      if (offsets) {
        let low = 0;
        let high = offsets.length;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (offsets[middle] <= top) low = middle + 1;
          else high = middle;
        }
        line = Math.max(0, low - 1);
      }
      line = Math.min(line, (isComparisonView(editor) ? alignedRows.length : editor.lineCount) - 1);
      return { line, fraction: (top - lineTop(editor, line)) / lineHeight(editor, line) };
    };
    const syncOtherEditors = (source) => {
      const activeEditors = modeThreeWay ? editors : editors.slice(0, 2);
      if (!activeEditors.includes(source)) return;
      const input = scrollElement(source);
      const maxTop = input.scrollHeight - input.clientHeight;
      const anchor = scrollAnchor(source);
      const alignedIndex = isComparisonView(source) ? anchor.line : source.lineToAlignedRow?.[anchor.line];
      activeEditors.forEach((editor, index) => {
        if (editor === source) return;
        const peer = scrollElement(editor);
        const peerMax = peer.scrollHeight - peer.clientHeight;
        let top;
        if (input.scrollTop === 0) top = 0;
        else if (maxTop > 0 && input.scrollTop >= maxTop - 1) top = peerMax;
        else if (alignedRows.length && alignedIndex !== undefined) {
          const line = isComparisonView(editor) ? alignedIndex :
            Math.min(editor.alignedLines[alignedIndex] - 1, editor.lineCount - 1);
          const height = isComparisonView(editor) || alignedRows[alignedIndex].lines[index] ? lineHeight(editor, line) : 0;
          top = lineTop(editor, line) + anchor.fraction * height;
        } else {
          top = maxTop > 0 ? input.scrollTop / maxTop * peerMax : 0;
        }
        setEditorScroll(editor, Math.max(0, top), wrapEnabled ? 0 : input.scrollLeft);
      });
    };
    const startEditing = (editor, lineNumber = null) => {
      if (editor.area.classList.contains('is-editing')) return;
      const comparing = isComparisonView(editor);
      const anchor = comparing ? scrollAnchor(editor) : null;
      const sideIndex = editors.indexOf(editor);
      const line = lineNumber ? lineNumber - 1 : anchor
        ? Math.min(editor.alignedLines[anchor.line] - 1, editor.lineCount - 1) : 0;
      editor.area.classList.add('is-editing');
      updateEditorMode(editor);
      updateGutter(editor);
      if (comparing) {
        const offset = editor.textarea.value.split('\n').slice(0, line)
          .reduce((sum, text) => sum + text.length + 1, 0);
        editor.textarea.setSelectionRange(offset, offset);
      }
      editor.textarea.focus({ preventScroll: true });
      if (anchor) setEditorScroll(editor, Math.max(0, lineTop(editor, line) +
        (alignedRows[anchor.line].lines[sideIndex] ? anchor.fraction * lineHeight(editor, line) : 0)));
      alignedLayoutSignature = '';
      updateAlignedLayout();
    };
    const finishEditing = (editor) => {
      if (!isComparisonView(editor) && !editor.area.classList.contains('has-diff')) return;
      const anchor = scrollAnchor(editor);
      const alignedIndex = isComparisonView(editor) ? anchor.line : editor.lineToAlignedRow?.[anchor.line] ?? 0;
      editor.area.classList.remove('is-editing');
      updateEditorMode(editor);
      alignedLayoutSignature = '';
      updateAlignedLayout();
      setEditorScroll(editor, Math.max(0, lineTop(editor, alignedIndex) +
        anchor.fraction * lineHeight(editor, alignedIndex)));
    };
    for (const editor of editors) {
      const { textarea } = editor;
      textarea.addEventListener('input', () => updateGutter(editor));
      const onScroll = (event) => {
        const surface = scrollElement(editor);
        if (event.target !== surface) return;
        syncEditorScroll(editor);
        const pending = editor.pendingScroll;
        editor.pendingScroll = null;
        // Scroll events are asynchronous; ignore echoes from programmatically moved peers.
        if (pending?.surface === surface && pending.top === surface.scrollTop && pending.left === surface.scrollLeft) return;
        scrollSource = editor;
        if (syncEnabled) syncOtherEditors(editor);
      };
      textarea.addEventListener('scroll', onScroll, { passive: true });
      editor.overlay.addEventListener('scroll', onScroll, { passive: true });
      updateGutter(editor);
    }
    const resizeObserver = new ResizeObserver(() => {
      editors.filter(editor => !editor.wrap.hidden).forEach(editor => {
        syncEditorScroll(editor);
        updateWrappedGutter(editor);
        syncEditorScroll(editor);
      });
      updateAlignedLayout();
    });
    editors.forEach(editor => {
      resizeObserver.observe(editor.textarea);
      resizeObserver.observe(editor.overlay);
    });

    const toolbar = document.createElement('div');
    toolbar.className = 'jvd-toolbar';
    const modeSwitch = document.createElement('div');
    modeSwitch.className = 'jvd-mode-switch';
    const twoWay = makeControl('双向', '比较基准与另一份 JSON', 'jv-btn');
    const threeWay = makeControl('三向', '比较共同基准与两个版本', 'jv-btn');
    twoWay.classList.add('active');
    twoWay.setAttribute('aria-pressed', 'true');
    threeWay.setAttribute('aria-pressed', 'false');
    modeSwitch.append(twoWay, threeWay);
    const compare = makeControl('格式化', '格式化并排序当前模式下的 JSON 对象键', 'jv-btn');
    compare.classList.add('active');
    const searchWrap = document.createElement('div');
    searchWrap.className = 'jvd-search';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索差异内容';
    searchInput.disabled = true;
    searchInput.setAttribute('aria-label', '搜索差异内容');
    const searchCount = document.createElement('span');
    searchCount.className = 'jvd-search-count';
    const searchPrev = makeControl('↑', '上一个搜索结果 (Shift+Enter)', 'jv-sp-icon-btn');
    const searchNext = makeControl('↓', '下一个搜索结果 (Enter)', 'jv-sp-icon-btn');
    searchPrev.disabled = true;
    searchNext.disabled = true;
    searchWrap.append(searchInput, searchCount, searchPrev, searchNext);
    const status = document.createElement('span');
    status.className = 'jvd-status';
    status.hidden = true;
    status.setAttribute('role', 'status');
    const error = document.createElement('span');
    error.className = 'jvd-error';
    error.setAttribute('role', 'alert');
    toolbar.append(modeSwitch, compare, close, searchWrap, status, error);

    const showDiffLabel = document.createElement('label');
    showDiffLabel.className = 'jvd-diff-option';
    const showDiff = document.createElement('input');
    showDiff.type = 'checkbox';
    showDiff.checked = true;
    showDiffLabel.append(showDiff, document.createTextNode('显示差异'));
    const underlineLabel = document.createElement('label');
    underlineLabel.className = 'jvd-diff-option';
    const underline = document.createElement('input');
    underline.type = 'checkbox';
    underline.checked = false;
    underlineLabel.append(underline, document.createTextNode('显示差异下划线'));
    const wrapLabel = document.createElement('label');
    wrapLabel.className = 'jvd-diff-option';
    const wrapLines = document.createElement('input');
    wrapLines.type = 'checkbox';
    wrapLabel.append(wrapLines, document.createTextNode('自动换行'));
    const syncLabel = document.createElement('label');
    syncLabel.className = 'jvd-diff-option';
    const syncScroll = document.createElement('input');
    syncScroll.type = 'checkbox';
    syncScroll.checked = true;
    syncLabel.append(syncScroll, document.createTextNode('同步滚动'));

    const diffNav = document.createElement('div');
    diffNav.className = 'jvd-diff-nav';
    const firstDiff = makeControl('第一个', '第一处差异', 'jv-btn');
    const prevDiff = makeControl('上一个', '上一处差异', 'jv-btn');
    const nextDiff = makeControl('下一个', '下一处差异', 'jv-btn');
    const lastDiff = makeControl('最后一个', '最后一处差异', 'jv-btn');
    firstDiff.disabled = prevDiff.disabled = nextDiff.disabled = lastDiff.disabled = true;
    diffNav.append(firstDiff, prevDiff, nextDiff, lastDiff, showDiffLabel, underlineLabel, wrapLabel, syncLabel);
    toolbar.append(diffNav);

    const lcsRows = (leftLines, rightLines) => {
      const identifyLines = (lines) => {
        const scopes = [];
        const rootArray = lines[0]?.trimStart().startsWith('[');
        return lines.map(text => {
          const indent = text.match(/^\s*/)[0].length;
          let closedScope = null;
          while (scopes.length && scopes[scopes.length - 1].indent >= indent) closedScope = scopes.pop();
          const keyMatch = text.match(/^\s*("(?:\\.|[^"\\])*")\s*:\s*(.*)$/);
          const path = scopes.map(scope => scope.key);
          const inArray = rootArray || scopes.some(scope => scope.array);
          if (keyMatch && !inArray) {
            const key = JSON.parse(keyMatch[1]);
            const keyPath = JSON.stringify([...path, key]);
            if (/^[{\[]/.test(keyMatch[2])) {
              scopes.push({ key, indent, array: keyMatch[2].startsWith('[') });
            }
            return { identity: `key:${keyPath}`, keyPath };
          }
          const closing = /^\s*[}\]]/.test(text) && closedScope;
          if (closing) path.push(closedScope.key);
          return {
            identity: `text:${JSON.stringify(path)}:${text.replace(/,\s*$/, '')}`,
            keyPath: closing ? `${JSON.stringify(path)}:close` : path.length ? JSON.stringify(path) : null,
          };
        });
      };
      const leftIds = identifyLines(leftLines);
      const rightIds = identifyLines(rightLines);
      const n = leftLines.length;
      const m = rightLines.length;
      const cols = m + 1;
      const table = new Uint16Array((n + 1) * cols);
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          const index = i * cols + j;
          table[index] = leftIds[i].identity === rightIds[j].identity
            ? table[(i + 1) * cols + j + 1] + 1
            : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
        }
      }
      const operations = [];
      let i = 0;
      let j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && leftIds[i].identity === rightIds[j].identity) {
          operations.push({
            kind: leftLines[i] === rightLines[j] ? 'same' : 'change',
            left: { number: i + 1, text: leftLines[i++] },
            right: { number: j + 1, text: rightLines[j++] },
          });
        } else if (i < n && (j >= m || table[(i + 1) * cols + j] >= table[i * cols + j + 1])) {
          operations.push({ kind: 'remove', left: { number: i + 1, text: leftLines[i++] } });
        } else {
          operations.push({ kind: 'add', right: { number: j + 1, text: rightLines[j++] } });
        }
      }

      const rows = [];
      for (let at = 0; at < operations.length;) {
        if (operations[at].kind === 'same' || operations[at].kind === 'change') {
          rows.push(operations[at++]);
          continue;
        }
        const removed = [];
        const added = [];
        while (at < operations.length && ['remove', 'add'].includes(operations[at].kind)) {
          const op = operations[at++];
          if (op.kind === 'remove') removed.push(op.left);
          else added.push(op.right);
        }
        let leftAt = 0;
        let rightAt = 0;
        while (leftAt < removed.length || rightAt < added.length) {
          const left = removed[leftAt];
          const right = added[rightAt];
          const leftKey = left && leftIds[left.number - 1].keyPath;
          const rightKey = right && rightIds[right.number - 1].keyPath;
          // Unrelated object keys are separate additions/deletions, not replacement lines.
          if (left && right && (leftKey || rightKey) && leftKey !== rightKey) {
            if (leftKey && (!rightKey || leftKey.localeCompare(rightKey) <= 0)) {
              rows.push({ kind: 'remove', left, right: null });
              leftAt++;
            } else {
              rows.push({ kind: 'add', left: null, right });
              rightAt++;
            }
            continue;
          }
          rows.push({
            kind: left && right ? 'change' : left ? 'remove' : 'add',
            left: left || null,
            right: right || null,
          });
          if (left) leftAt++;
          if (right) rightAt++;
        }
      }
      return rows;
    };
    const createThreeWayRows = (baseLines, versionALines, versionBLines) => {
      let comparisonCells = 0;
      const compareLines = (left, right) => {
        comparisonCells += (left.length + 1) * (right.length + 1);
        if (comparisonCells > 9000000) throw new RangeError('Diff comparison limit');
        return lcsRows(left, right);
      };
      const indexChanges = (rows) => {
        const byBaseLine = new Map();
        const insertions = new Map();
        let nextBaseLine = 1;
        for (const row of rows) {
          if (row.left) {
            byBaseLine.set(row.left.number, row.right);
            nextBaseLine = row.left.number + 1;
          } else if (row.right) {
            const lines = insertions.get(nextBaseLine) || [];
            lines.push(row.right);
            insertions.set(nextBaseLine, lines);
          }
        }
        return { byBaseLine, insertions };
      };
      const versionA = indexChanges(compareLines(baseLines, versionALines));
      const versionB = indexChanges(compareLines(baseLines, versionBLines));
      const rows = [];
      const mergeRanges = (...groups) => {
        const ranges = groups.flat().sort((a, b) => a.start - b.start);
        const merged = [];
        for (const range of ranges) {
          const last = merged[merged.length - 1];
          if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
          else merged.push({ ...range });
        }
        return merged;
      };
      const addRow = (base, a, b) => {
        const aChanged = base ? !a || a.text !== base.text : !!a;
        const bChanged = base ? !b || b.text !== base.text : !!b;
        const diffA = base ? diffLineRanges(base.text, a?.text || '') : null;
        const diffB = base ? diffLineRanges(base.text, b?.text || '') : null;
        const baseRangesA = diffA?.left || [];
        const baseRangesB = diffB?.left || [];
        const aRanges = a
          ? diffA ? diffA.right : [{ start: 0, end: a.text.length }]
          : [];
        const bRanges = b
          ? diffB ? diffB.right : [{ start: 0, end: b.text.length }]
          : [];
        rows.push({
          kind: aChanged || bChanged ? 'change' : 'same',
          lines: [base, a, b],
          changed: [!!base && (aChanged || bChanged), aChanged, bChanged],
          ranges: [mergeRanges(baseRangesA, baseRangesB), aRanges, bRanges],
          conflict: aChanged && bChanged && (a?.text ?? null) !== (b?.text ?? null),
          statusLines: [base?.number ?? null, a?.number ?? null, b?.number ?? null],
        });
      };

      for (let baseNumber = 1; baseNumber <= baseLines.length + 1; baseNumber++) {
        const addedA = versionA.insertions.get(baseNumber) || [];
        const addedB = versionB.insertions.get(baseNumber) || [];
        for (const insertion of compareLines(addedA.map(line => line.text), addedB.map(line => line.text))) {
          addRow(null, insertion.left ? addedA[insertion.left.number - 1] : null,
            insertion.right ? addedB[insertion.right.number - 1] : null);
        }
        if (baseNumber <= baseLines.length) {
          addRow(
            { number: baseNumber, text: baseLines[baseNumber - 1] },
            versionA.byBaseLine.get(baseNumber) || null,
            versionB.byBaseLine.get(baseNumber) || null,
          );
        }
      }
      return rows;
    };
    const createTwoWayRows = (pairRows) => pairRows.map((row) => {
      const base = row.left;
      const compare = row.right;
      let ranges = { left: [], right: [] };
      if (row.kind === 'change') {
        ranges = diffLineRanges(base.text, compare.text);
      } else if (row.kind === 'remove' && base?.text) {
        ranges.left = [{ start: 0, end: base.text.length }];
      } else if (row.kind === 'add' && compare?.text) {
        ranges.right = [{ start: 0, end: compare.text.length }];
      }
      const changed = [row.kind === 'remove' || row.kind === 'change',
        row.kind === 'add' || row.kind === 'change'];
      return {
        kind: row.kind,
        lines: [base, compare],
        changed,
        ranges: [ranges.left, ranges.right],
        conflict: false,
        statusLines: [base?.number ?? null, compare?.number ?? null],
      };
    });
    let diffHunks = [];
    let currentDiff = -1;
    let searchMatches = [];
    let searchIndex = -1;
    let searchTruncated = false;
    const MAX_DIFF_SYNTAX_TOKENS = 50000;
    let syntaxTokensLeft = MAX_DIFF_SYNTAX_TOKENS;
    const MAX_DIFF_SEARCH_MATCHES = 10000;
    const renderCode = (code, text, query) => {
      const tokens = [];
      const diffRanges = underline.checked ? (code._jvDiffRanges || []) : [];
      const tokenPattern = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
      let tokenMatch;
      while (syntaxTokensLeft > 0 && (tokenMatch = tokenPattern.exec(text)) !== null) {
        syntaxTokensLeft--;
        tokens.push({
          start: tokenMatch.index,
          end: tokenPattern.lastIndex,
          className: tokenMatch[1] ? (tokenMatch[2] ? 'jvd-token-key' : 'jvd-token-string')
            : tokenMatch[3] ? 'jvd-token-number' : 'jvd-token-literal',
        });
      }
      const findFirstEndingAfter = (ranges, offset) => {
        let low = 0;
        let high = ranges.length;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (ranges[middle].end <= offset) low = middle + 1;
          else high = middle;
        }
        return low;
      };
      const appendStyledRange = (parent, start, end) => {
        let tokenIndex = findFirstEndingAfter(tokens, start);
        let diffIndex = findFirstEndingAfter(diffRanges, start);
        let cursor = start;
        while (cursor < end) {
          while (tokenIndex < tokens.length && tokens[tokenIndex].end <= cursor) tokenIndex++;
          while (diffIndex < diffRanges.length && diffRanges[diffIndex].end <= cursor) diffIndex++;
          const token = tokens[tokenIndex];
          const diffRange = diffRanges[diffIndex];
          const activeToken = token?.start <= cursor && token.end > cursor ? token : null;
          const activeDiff = diffRange?.start <= cursor && diffRange.end > cursor ? diffRange : null;
          const nextTokenStart = activeToken ? activeToken.end : token?.start ?? end;
          const nextDiffStart = activeDiff ? activeDiff.end : diffRange?.start ?? end;
          const segmentEnd = Math.min(end, nextTokenStart, nextDiffStart);
          const segment = activeToken || activeDiff
            ? document.createElement('span')
            : document.createTextNode('');
          segment.textContent = text.slice(cursor, segmentEnd);
          if (activeToken || activeDiff) {
            segment.className = [activeToken?.className, activeDiff ? 'jvd-inline-diff' : '']
              .filter(Boolean).join(' ');
          }
          parent.appendChild(segment);
          cursor = segmentEnd;
        }
      };
      code.replaceChildren();
      let cursor = 0;
      if (query && !searchTruncated) {
        const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
        let match;
        while ((match = pattern.exec(text)) !== null) {
          if (searchMatches.length >= MAX_DIFF_SEARCH_MATCHES) {
            searchTruncated = true;
            break;
          }
          appendStyledRange(code, cursor, match.index);
          const mark = document.createElement('mark');
          mark.className = 'jvd-search-hit';
          appendStyledRange(mark, match.index, pattern.lastIndex);
          code.appendChild(mark);
          searchMatches.push(mark);
          cursor = pattern.lastIndex;
        }
      }
      appendStyledRange(code, cursor, text.length);
      if (!text.length) code.textContent = ' ';
    };

    const updateDiffStatus = () => {
      status.hidden = false;
      if (!diffHunks.length) {
        status.textContent = modeThreeWay ? '三个 JSON 完全相同' : '两份 JSON 完全相同';
        return;
      }
      const row = diffHunks[currentDiff];
      const lines = modeThreeWay
        ? `基准 ${row.statusLines[0] ?? '-'} / A ${row.statusLines[1] ?? '-'} / B ${row.statusLines[2] ?? '-'}`
        : `${row.statusLines[0] ?? '-'} / ${row.statusLines[1] ?? '-'}`;
      status.textContent = `共 ${diffHunks.length} 处不同，当前第 ${currentDiff + 1} 处（行 ${lines}）`;
    };
    const updateDiffNavigation = () => {
      const disabled = diffHunks.length === 0;
      firstDiff.disabled = prevDiff.disabled = nextDiff.disabled = lastDiff.disabled = disabled;
      updateDiffStatus();
    };
    const goToDiff = (index) => {
      if (!diffHunks.length) return;
      currentDiff = (index + diffHunks.length) % diffHunks.length;
      panel.querySelectorAll('.jvd-current-diff').forEach((row) => {
        row.classList.remove('jvd-current-diff');
        row.removeAttribute('aria-current');
      });
      const target = diffHunks[currentDiff];
      const firstRow = target.element;
      const hunk = firstRow.dataset.hunk;
      panel.querySelectorAll(`.jvd-diff-row[data-hunk="${hunk}"]`).forEach((row) => {
        row.classList.add('jvd-current-diff');
        row.setAttribute('aria-current', 'true');
      });
      const activeEditors = modeThreeWay ? editors : editors.slice(0, 2);
      activeEditors.forEach(editor => {
        const row = editor.overlay.children[target.rowIndex];
        if (!row) return;
        setEditorScroll(editor, Math.max(0, row.offsetTop - scrollElement(editor).clientHeight / 2));
      });
      updateDiffNavigation();
    };
    const renderSearch = () => {
      const query = searchInput.value.trim();
      searchMatches = [];
      searchIndex = -1;
      searchTruncated = false;
      syntaxTokensLeft = MAX_DIFF_SYNTAX_TOKENS;
      const activeEditors = modeThreeWay ? editors : editors.slice(0, 2);
      activeEditors.forEach(editor => {
        editor.overlay.querySelectorAll('.jvd-code').forEach((code) => {
          const text = code.dataset.text || '';
          renderCode(code, text, query);
        });
      });
      searchCount.textContent = searchMatches.length ? `0/${searchMatches.length}` : (query ? '无结果' : '');
      updateSearchNavigation();
      updateAlignedLayout();
    };
    const updateSearchNavigation = () => {
      searchPrev.disabled = !searchMatches.length;
      searchNext.disabled = !searchMatches.length;
      if (!searchMatches.length) {
        searchCount.textContent = searchInput.value.trim() ? '无结果' : '';
        searchCount.title = '';
        return;
      }
      searchCount.textContent = `${searchIndex < 0 ? 0 : searchIndex + 1}/${searchMatches.length}${searchTruncated ? '+' : ''}`;
      searchCount.title = searchTruncated ? `仅显示前 ${MAX_DIFF_SEARCH_MATCHES} 个结果` : '';
    };
    const moveSearch = (direction) => {
      if (!searchMatches.length) return;
      if (searchIndex >= 0) searchMatches[searchIndex].classList.remove('jvd-current-search');
      searchIndex = searchIndex < 0
        ? (direction < 0 ? searchMatches.length - 1 : 0)
        : (searchIndex + direction + searchMatches.length) % searchMatches.length;
      const match = searchMatches[searchIndex];
      match.classList.add('jvd-current-search');
      const row = match.closest('.jvd-diff-row');
      const editor = editors.find(editor => editor.side === row.dataset.side);
      const input = scrollElement(editor);
      setEditorScroll(editor, Math.max(0, row.offsetTop - input.clientHeight / 2));
      const range = document.createRange();
      range.selectNodeContents(match);
      const matchRect = range.getClientRects()[0] || range.getBoundingClientRect();
      const inputRect = input.getBoundingClientRect();
      const textStart = inputRect.left + 10;
      const top = Math.max(0, input.scrollTop + matchRect.top - inputRect.top - input.clientHeight / 2);
      const left = wrapEnabled ? 0 : Math.max(0, input.scrollLeft + matchRect.left - textStart -
        (input.clientWidth - 20) / 2);
      setEditorScroll(editor, top, left);
      if (syncEnabled) syncOtherEditors(editor);
      updateSearchNavigation();
    };
    const renderLineRows = (rows) => {
      const activeEditors = modeThreeWay ? editors : editors.slice(0, 2);
      let hunk = 0;
      const lastLines = activeEditors.map(() => 0);
      alignedRows = rows;
      alignedLayoutSignature = '';
      activeEditors.forEach(editor => {
        editor.alignedLines = [];
        editor.lineToAlignedRow = [];
      });
      diffHunks = [];
      activeEditors.forEach(editor => editor.overlay.replaceChildren());
      editors.filter(editor => !activeEditors.includes(editor)).forEach(editor => {
        editor.overlay.replaceChildren();
        editor.area.classList.remove('has-diff');
        updateEditorMode(editor);
      });
      for (const [rowIndex, row] of rows.entries()) {
        if (row.kind !== 'same') hunk++;
        row.lines.forEach((line, index) => {
          const editor = activeEditors[index];
          if (line) lastLines[index] = line.number;
          if (line) editor.lineToAlignedRow[line.number - 1] = rowIndex;
        });
        row.hunk = row.kind !== 'same' ? hunk : null;
        const scrollLines = row.statusLines.map((line, index) => line ?? lastLines[index] + 1);
        activeEditors.forEach((editor, index) => editor.alignedLines.push(scrollLines[index]));
        if (row.kind !== 'same') {
          diffHunks.push({
            number: hunk, row, statusLines: row.statusLines, rowIndex,
            element: null,
          });
        }
      }
      for (const [sideIndex, editor] of activeEditors.entries()) {
        const { side, textarea, overlay, area } = editor;
        area.classList.add('has-diff');
        area.classList.toggle('is-editing', document.activeElement === textarea);
        updateEditorMode(editor);
        const fragment = document.createDocumentFragment();
        rows.forEach((row) => {
          const line = row.lines[sideIndex];
          const text = line?.text ?? '';
          const pane = document.createElement('div');
          const sideKind = line && row.changed[sideIndex]
            ? (sideIndex === 0 ? 'jvd-removed' : 'jvd-added') : '';
          const conflictKind = row.conflict && sideIndex > 0 ? 'jvd-conflict' : '';
          pane.className = `jvd-diff-row jvd-overlay-side ${row.kind === 'same' ? 'jvd-equal' : `jvd-${row.kind}`} ${sideKind} ${conflictKind}`;
          pane.classList.toggle('jvd-gap', !line);
          if (row.conflict && sideIndex > 0) pane.title = '版本 A 与版本 B 都修改了基准中的这一行，且修改内容不同';
          if (row.hunk !== null) pane.dataset.hunk = String(row.hunk);
          pane.dataset.side = side;
          if (line) {
            pane.dataset.line = String(line.number);
            const code = document.createElement('span');
            code.className = 'jvd-code';
            code.dataset.text = text;
            code._jvDiffRanges = row.ranges[sideIndex];
            code.textContent = text || ' ';
            pane.appendChild(code);
          }
          fragment.appendChild(pane);
        });
        overlay.replaceChildren(fragment);
        syncEditorScroll(editor);
        updateWrappedGutter(editor);
      }
      diffHunks.forEach(item => { item.element = activeEditors[0].overlay.children[item.rowIndex]; });
      activeEditors.forEach(editor => {
        editor.overlay.classList.toggle('jvd-hide-diff-backgrounds', !showDiff.checked);
      });
      searchInput.disabled = false;
      renderSearch();
      if (diffHunks.length) goToDiff(0);
      else updateDiffNavigation();
    };
    const hideDiffOutput = () => {
      editors.forEach(editor => {
        editor.overlay.replaceChildren();
        editor.area.classList.remove('has-diff');
        editor.lineToAlignedRow = null;
        updateEditorMode(editor);
        updateGutter(editor);
      });
      alignedRows = [];
      alignedOffsets = [];
      alignedHeights = [];
      alignedLayoutSignature = '';
      status.hidden = true;
      status.textContent = '';
      searchInput.disabled = true;
      searchPrev.disabled = searchNext.disabled = true;
      firstDiff.disabled = prevDiff.disabled = nextDiff.disabled = lastDiff.disabled = true;
      searchCount.textContent = '';
      searchMatches = [];
      searchIndex = -1;
      searchTruncated = false;
      diffHunks = [];
      currentDiff = -1;
    };
    const mapFormattedOffset = (before, after, offset) => {
      const tokenPattern = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/g;
      let target = null;
      let nearestDistance = Infinity;
      let match;
      while ((match = tokenPattern.exec(before)) !== null) {
        const start = match.index;
        const end = tokenPattern.lastIndex;
        const distance = Math.max(start - offset, 0, offset - end);
        if (distance < nearestDistance) {
          target = { text: match[0], start, end };
          nearestDistance = distance;
        }
        if (distance === 0) break;
      }
      if (!target) return Math.min(offset, after.length);

      let occurrence = 0;
      tokenPattern.lastIndex = 0;
      while ((match = tokenPattern.exec(before)) !== null && match.index <= target.start) {
        if (match[0] === target.text) occurrence++;
      }
      let searchAt = 0;
      let newStart = -1;
      for (let i = 0; i < occurrence; i++) {
        newStart = after.indexOf(target.text, searchAt);
        if (newStart < 0) break;
        searchAt = newStart + target.text.length;
      }
      if (newStart < 0) newStart = after.indexOf(target.text);
      if (newStart < 0) return Math.min(offset, after.length);
      return newStart + Math.min(offset - target.start, target.text.length);
    };
    const renderChanges = (formatInputs = false, showErrors = true) => {
      error.textContent = '';
      status.hidden = true;
      status.textContent = '';
      const activeEditors = modeThreeWay ? editors : editors.slice(0, 2);
      const parsedValues = [];
      for (const editor of activeEditors) {
        try {
          parsedValues.push(JSON.parse(matchJsonp(editor.textarea.value.trim()).rawText));
        } catch (e) {
          hideDiffOutput();
          if (showErrors) {
            error.textContent = `${editor.label.textContent}格式错误：${e.message}`;
            editor.textarea.focus();
          }
          return;
        }
      }

      let restoreEditor = null;
      if (formatInputs) {
        const activeInput = activeEditors.some(editor => editor.textarea === lastFocusedInput)
          ? lastFocusedInput : activeEditors[0].textarea;
        const before = activeInput.value;
        const selectionStart = activeInput.selectionStart;
        const selectionEnd = activeInput.selectionEnd;
        let formattedValues;
        try {
          formattedValues = parsedValues.map(value =>
            JSON.stringify(sortObjectKeys(value), null, 2));
        } catch (e) {
          error.textContent = `格式化失败：${e.message}`;
          return;
        }
        activeEditors.forEach((editor, index) => {
          editor.textarea.value = formattedValues[index];
          updateGutter(editor);
        });
        restoreEditor = {
          input: activeInput,
          start: mapFormattedOffset(before, activeInput.value, selectionStart),
          end: mapFormattedOffset(before, activeInput.value, selectionEnd),
        };
      }
      const lineSets = activeEditors.map(editor => editor.textarea.value.split(/\r?\n/));
      const totalLines = lineSets.reduce((sum, lines) => sum + lines.length, 0);
      const comparisonCells = modeThreeWay
        ? lineSets[0].length * lineSets[1].length + lineSets[0].length * lineSets[2].length
        : lineSets[0].length * lineSets[1].length;
      if (totalLines > 20000 || comparisonCells > 9000000) {
        hideDiffOutput();
        error.textContent = '内容过大，行对齐已停止；请缩小 JSON 后重试。';
        if (restoreEditor) {
          restoreEditor.input.focus();
          restoreEditor.input.setSelectionRange(restoreEditor.start, restoreEditor.end);
        }
        return;
      }
      try {
        const rows = modeThreeWay
          ? createThreeWayRows(lineSets[0], lineSets[1], lineSets[2])
          : createTwoWayRows(lcsRows(lineSets[0], lineSets[1]));
        renderLineRows(rows);
      } catch (e) {
        hideDiffOutput();
        error.textContent = e.message === 'Diff comparison limit'
          ? '内容过大，行对齐已停止；请缩小 JSON 后重试。'
          : '无法生成差异，输入内容可能超出浏览器可处理范围。';
        if (restoreEditor) {
          restoreEditor.input.focus();
          restoreEditor.input.setSelectionRange(restoreEditor.start, restoreEditor.end);
        }
        return;
      }
      if (restoreEditor) {
        restoreEditor.input.setSelectionRange(restoreEditor.start, restoreEditor.end);
      }
    };
    let liveCompareTimer = null;
    compare.addEventListener('click', () => {
      clearTimeout(liveCompareTimer);
      renderChanges(true, true);
    });
    const scheduleLiveCompare = () => {
      clearTimeout(liveCompareTimer);
      hideDiffOutput();
      liveCompareTimer = setTimeout(() => renderChanges(false, false), 250);
    };
    editors.forEach(editor => editor.textarea.addEventListener('input', scheduleLiveCompare));
    const setComparisonMode = (threeWayMode) => {
      if (modeThreeWay === threeWayMode) return;
      clearTimeout(liveCompareTimer);
      modeThreeWay = threeWayMode;
      inputs.classList.toggle('jvd-three-way', modeThreeWay);
      thirdEditor.wrap.hidden = !modeThreeWay;
      leftEditor.label.textContent = modeThreeWay ? '共同基准' : '基准 JSON';
      rightEditor.label.textContent = modeThreeWay ? '版本 A' : '对比 JSON';
      twoWay.classList.toggle('active', !modeThreeWay);
      threeWay.classList.toggle('active', modeThreeWay);
      twoWay.setAttribute('aria-pressed', String(!modeThreeWay));
      threeWay.setAttribute('aria-pressed', String(modeThreeWay));
      if (!modeThreeWay && lastFocusedInput === thirdEditor.textarea) lastFocusedInput = leftInput;
      renderChanges(false, false);
    };
    twoWay.addEventListener('click', () => setComparisonMode(false));
    threeWay.addEventListener('click', () => setComparisonMode(true));
    showDiff.addEventListener('change', () => {
      editors.forEach(editor => {
        editor.overlay.classList.toggle('jvd-hide-diff-backgrounds', !showDiff.checked);
      });
    });
    underline.addEventListener('change', renderSearch);
    wrapLines.addEventListener('change', () => {
      const anchors = editors.map(scrollAnchor);
      wrapEnabled = wrapLines.checked;
      inputs.classList.toggle('jvd-wrap-lines', wrapEnabled);
      alignedLayoutSignature = '';
      editors.forEach(updateGutter);
      updateAlignedLayout();
      editors.forEach((editor, index) => {
        const anchor = anchors[index];
        setEditorScroll(editor, Math.max(0, lineTop(editor, anchor.line) +
          anchor.fraction * lineHeight(editor, anchor.line)), 0);
      });
    });
    syncScroll.addEventListener('change', () => {
      syncEnabled = syncScroll.checked;
      if (syncEnabled) {
        syncOtherEditors(scrollSource.wrap.hidden ? leftEditor : scrollSource);
      }
    });
    searchInput.addEventListener('input', renderSearch);
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        moveSearch(event.shiftKey ? -1 : 1);
      } else if (event.key === 'Escape') {
        searchInput.value = '';
        renderSearch();
      }
    });
    panel.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        searchInput.focus();
        searchInput.select();
      }
    });
    searchPrev.addEventListener('click', () => moveSearch(-1));
    searchNext.addEventListener('click', () => moveSearch(1));
    firstDiff.addEventListener('click', () => goToDiff(0));
    prevDiff.addEventListener('click', () => goToDiff(currentDiff - 1));
    nextDiff.addEventListener('click', () => goToDiff(currentDiff + 1));
    lastDiff.addEventListener('click', () => goToDiff(diffHunks.length - 1));
    const closeDiff = () => {
      clearTimeout(liveCompareTimer);
      resizeObserver.disconnect();
      if (location.protocol === 'chrome-extension:' && typeof chrome !== 'undefined' && chrome.tabs?.getCurrent) {
        chrome.tabs.getCurrent(tab => {
          if (tab?.id !== undefined) chrome.tabs.remove(tab.id);
          else backdrop.remove();
        });
      } else {
        backdrop.remove();
      }
    };
    close.addEventListener('click', closeDiff);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) closeDiff();
    });
    panel.append(header, toolbar, inputs);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    leftInput.focus();
    leftInput.select();
  }

  function init(sourceText = null) {
    if (!document.body || document.getElementById('jv-root')) return;
    const pre = document.querySelector('body > pre');
    const preText = pre?.textContent.trim();
    const isRawPage = pre && preText === document.body.textContent.trim();
    const bodyText = isRawPage ? preText : document.body.innerText?.trim() || '';
    const { rawText, jsonpFun: detectedJsonpFun } = matchJsonp(sourceText === null ? bodyText : sourceText.trim());

    let json;
    try {
      json = JSON.parse(rawText);
    } catch {
      if (sourceText !== null) return;
      const extensionMode = location.protocol === 'chrome-extension:'
        ? new URLSearchParams(location.search).get('mode')
        : null;
      if (extensionMode === 'diff') {
        openJsonDiff();
        return;
      }
      if (location.protocol === 'chrome-extension:') {
        openJsonEditor(value => init(JSON.stringify(value)));
      }
      return;
    }
    let jsonpFun = detectedJsonpFun;

    let savedTheme = 'default';
    try {
      const theme = typeof GM_getValue === 'function'
        ? GM_getValue('jv_theme', 'default')
        : localStorage.getItem('jv_theme') || 'default';
      if (['default', 'light', 'dark'].includes(theme)) savedTheme = theme;
    } catch { /* Keep the default theme if storage is unavailable. */ }

    const root = document.createElement('div');
    root.id = 'jv-root';
    root.className = `jv-theme-${savedTheme}`;

    // ── 顶栏 ──
    const bar = document.createElement('div');
    bar.id = 'jv-bar';

    const content = document.createElement('div');
    content.id = 'jv-content';

    // ── 折叠/展开切换按钮 ──
    let allCollapsed = false;
    const btnToggleCollapse = makeBtn('折叠', () => {
      const collapsed = !allCollapsed;
      treeBranches.forEach(li => setNodeCollapsed(li, collapsed));
      syncCollapseButton();
      hideImagePreview();
    });

    let currentJson = json;
    let sourceForEditor = sourceText === null ? bodyText : sourceText;

    const btnCopy = makeBtn('复制', () => copyJson(currentJson));
    const btnEdit = makeBtn('编辑 JSON', () => openJsonEditor((value, jsonp) => {
      json = value;
      currentJson = value;
      jsonpFun = jsonp;
      const formatted = JSON.stringify(value, null, 2);
      sourceForEditor = jsonp ? `${jsonp}(${formatted});` : formatted;
      keySorted = false;
      sortedJson = undefined;
      btnSort.classList.remove('active');
      renderTree(currentJson);
    }, sourceForEditor));
    const btnDiff = makeBtn('Diff', () => openJsonDiff(sourceForEditor));
    btnDiff.title = '与另一份 JSON 做结构化比较';

    const btnSave = makeBtn('保存', () => {
      try {
        const text = JSON.stringify(currentJson, null, 2);
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = Date.now() + '.json';
        a.hidden = true;
        document.body.appendChild(a);
        try { a.click(); } finally {
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      } catch {
        showToast('保存失败，无法生成 JSON 文件');
      }
    });

    // Key 排序按钮
    let keySorted = false;
    let sortedJson;
    const btnSort = makeBtn('排序', () => {
      keySorted = !keySorted;
      btnSort.classList.toggle('active', keySorted);
      if (keySorted && sortedJson === undefined) sortedJson = sortObjectKeys(json);
      currentJson = keySorted ? sortedJson : json;
      renderTree(currentJson);
    });
    btnSort.title = 'Key 字母排序';

    // ── VSCode 风格搜索框：输入区 + 切换按钮全在同一边框容器内 ──
    const searchWrap = document.createElement('div');
    searchWrap.id = 'jv-search-wrap';

    const spInput = document.createElement('input');
    spInput.id = 'jv-sp-input';
    spInput.type = 'text';
    spInput.placeholder = '搜索';
    spInput.autocomplete = 'off';

    // 结果计数（输入框内右侧）
    const spCount = document.createElement('span');
    spCount.id = 'jv-sp-count';

    // 切换按钮组（与输入框同在一个边框容器内）
    const spToggles = document.createElement('div');
    spToggles.id = 'jv-sp-toggles';

    const searchOptions = { keyFilterMode: false, caseSensitive: false, wholeWord: false, useRegex: false };
    const searchControls = [
      ['keyFilterMode', 'key', '匹配 Key（过滤显示匹配的 key）'],
      ['caseSensitive', 'Aa', '区分大小写'],
      ['wholeWord', 'ab', '全字匹配'],
      ['useRegex', '.*', '使用正则表达式'],
    ].map(([option, label, title]) => {
      const button = makeControl(label, title, 'jv-sp-toggle');
      if (option === 'wholeWord') button.classList.add('wb-underline');
      button.addEventListener('click', () => {
        searchOptions[option] = !searchOptions[option];
        triggerSearch();
        spInput.focus();
      });
      spToggles.appendChild(button);
      return { option, button };
    });

    // 将输入框、计数、切换按钮组全部放入同一容器
    searchWrap.append(spInput, spCount, spToggles);

    // 导航按钮（在搜索框外）
    const spPrev = makeControl('↑', '上一个 (Shift+Enter)', 'jv-sp-icon-btn');
    const spNext = makeControl('↓', '下一个 (Enter)', 'jv-sp-icon-btn');
    spPrev.addEventListener('click', () => navigate(-1));
    spNext.addEventListener('click', () => navigate(1));

    // ── 主题下拉 ──
    const themeDropdown = makeDropdown('主题', [
      { label: '默认', value: 'default' },
      { label: '浅色', value: 'light' },
      { label: '暗黑', value: 'dark' },
    ], savedTheme, (val) => {
      root.className = `jv-theme-${val}`;
      try {
        if (typeof GM_setValue === 'function') GM_setValue('jv_theme', val);
        else localStorage.setItem('jv_theme', val);
      } catch { /* The selected theme still works without persistence. */ }
    });

    bar.append(btnToggleCollapse, btnCopy, btnSave, btnSort, btnEdit, btnDiff, searchWrap, spPrev, spNext, themeDropdown);

    // ── 搜索逻辑 ──
    function syncCollapseButton() {
      btnToggleCollapse.disabled = treeBranches.length === 0;
      allCollapsed = !btnToggleCollapse.disabled && collapsedNodes.size === treeBranches.length;
      btnToggleCollapse.textContent = allCollapsed ? '展开' : '折叠';
    }

    function syncSearchButtons() {
      const disabled = searchOptions.keyFilterMode || !searchMatches.length;
      spPrev.disabled = disabled;
      spNext.disabled = disabled;
      for (const { option, button } of searchControls) {
        button.classList.toggle('active', searchOptions[option]);
        button.setAttribute('aria-pressed', String(searchOptions[option]));
      }
    }

    let lastSearch;
    function runSearch(raw) {
      const signature = JSON.stringify([raw, ...Object.values(searchOptions)]);
      if (signature === lastSearch) return;
      lastSearch = signature;
      clearHighlights();
      clearKeyFilter(content);
      spCount.textContent = '';
      spCount.title = '';
      spInput.removeAttribute('aria-invalid');

      if (raw) {
        hideImagePreview();
        try {
          if (searchOptions.keyFilterMode) {
            const cnt = applyKeyFilter(content, raw, searchOptions);
            spCount.textContent = cnt > 0 ? `${cnt} 个key` : '无结果';
          } else {
            highlightText(raw, searchOptions);
            if (searchMatches.length > 0) navigateSearch(1, spCount);
            else spCount.textContent = '无结果';
          }
        } catch {
          spCount.textContent = '正则无效';
          spInput.setAttribute('aria-invalid', 'true');
        }
      }
      syncCollapseButton();
      syncSearchButtons();
    }

    const doSearch = debounce(runSearch, 250);

    function triggerSearch() {
      doSearch.cancel();
      runSearch(spInput.value);
    }

    function navigate(dir) {
      if (!doSearch.flush() && !searchOptions.keyFilterMode) navigateSearch(dir, spCount);
      syncCollapseButton();
    }

    let composing = false;
    function scheduleSearch() {
      if (composing) return;
      if (spInput.value) doSearch(spInput.value);
      else triggerSearch();
    }
    spInput.addEventListener('input', scheduleSearch);
    spInput.addEventListener('compositionstart', () => {
      composing = true;
      doSearch.cancel();
    });
    spInput.addEventListener('compositionend', () => {
      composing = false;
      scheduleSearch();
    });
    spInput.addEventListener('keydown', (e) => {
      if (composing || e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        navigate(e.shiftKey ? -1 : 1);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        spInput.value = '';
        triggerSearch();
      }
    });

    // Ctrl/Cmd+Shift+F 聚焦脚本搜索框；Ctrl/Cmd+F 保留给浏览器默认搜索
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        spInput.focus();
        spInput.select();
      }
    });

    // ── 渲染 JSON 树 ──
    function renderTree(data) {
      const scrollTop = content.childElementCount ? content.scrollTop : 0;
      const collapsedPaths = new Set(Array.from(collapsedNodes, li => branchControls.get(li).path));
      doSearch.cancel();
      hideImagePreview();
      searchMatches = [];
      searchIndex = -1;
      highlightedNodes = [];
      filterNodes.clear();
      treeBranches = [];
      collapsedNodes.clear();
      lastSearch = null;
      content.classList.remove('key-filter-mode');
      const fragment = document.createDocumentFragment();

      if (jsonpFun) {
        fragment.appendChild(makeSpan('jv-jsonp', `${jsonpFun}(`));
      }

      const tree = document.createElement('ul');
      tree.className = 'jv-tree';
      const { rootNode, truncated } = buildTree(data, '', true);
      rootNode.classList.add('jv-root-node');
      tree.appendChild(rootNode);
      fragment.appendChild(tree);

      if (jsonpFun) {
        fragment.appendChild(makeSpan('jv-jsonp', ')'));
      }
      if (truncated) {
        const notice = makeSpan('jv-render-limit',
          `内容较大，仅渲染前 ${MAX_RENDER_NODES.toLocaleString()} 个节点；复制和保存仍包含完整 JSON。`);
        fragment.appendChild(notice);
      }
      content.replaceChildren(fragment);
      for (const li of treeBranches) {
        if (collapsedPaths.has(branchControls.get(li).path)) setNodeCollapsed(li, true);
      }
      indexSearchText(content);
      triggerSearch();
      if (scrollTop && !spInput.value) content.scrollTop = scrollTop;
    }

    content.addEventListener('click', (e) => {
      const target = e.target.closest('.jv-toggle, .jv-summary, .jv-bracket, .jv-key, .jv-value');
      if (!target || !content.contains(target)) return;
      const copyShortcut = e.ctrlKey || e.metaKey;
      if (copyShortcut && e.detail <= 1 &&
          (target.classList.contains('jv-bracket') || target.classList.contains('jv-summary')) &&
          nodeValues.has(target.parentElement)) {
        e.preventDefault();
        e.stopPropagation();
        copyJson(nodeValues.get(target.parentElement));
        return;
      }
      if (target.classList.contains('jv-bracket')) return;
      if (target.classList.contains('jv-depth-limit')) return;
      if (target.classList.contains('jv-value')) {
        if (copyShortcut) {
          e.preventDefault();
          e.stopPropagation();
          if (e.detail <= 1) copyText(String(nodeValues.get(target)), '已复制值');
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (target.classList.contains('jv-toggle') || target.classList.contains('jv-summary')) {
        toggleNode(target.closest('.jv-node'));
        syncCollapseButton();
        hideImagePreview();
      } else if (target.classList.contains('jv-key')) {
        const text = copyShortcut ? target.dataset.path : target.dataset.key;
        copyText(text, copyShortcut ? `已复制路径: ${text}` : `已复制 key: ${text}`);
      }
    });

    content.addEventListener('keydown', (e) => {
      if (!e.target.matches('.jv-toggle') || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      e.target.click();
    });
    content.addEventListener('mouseover', (e) => {
      const link = e.target.closest('.jv-image-link');
      if (link && !link.contains(e.relatedTarget)) showImagePreview(nodeValues.get(link.parentElement), e);
    });
    content.addEventListener('mouseout', (e) => {
      const link = e.target.closest('.jv-image-link');
      if (link && !link.contains(e.relatedTarget)) hideImagePreview();
    });
    content.addEventListener('mousemove', (e) => {
      if (imagePreviewEl?.classList.contains('is-visible')) moveImagePreview(e);
    }, { passive: true });

    // 回到顶部
    const totop = document.createElement('div');
    totop.id = 'jv-totop';
    totop.textContent = '↑';
    totop.title = '回到顶部';
    totop.addEventListener('click', () => content.scrollTo({ top: 0, behavior: 'smooth' }));
    content.addEventListener('scroll', () => {
      totop.style.display = content.scrollTop > 400 ? 'flex' : 'none';
      hideImagePreview();
    }, { passive: true });
    window.addEventListener('resize', hideImagePreview);

    root.append(bar, content);
    document.body.appendChild(root);
    document.body.appendChild(totop);
    renderTree(json);
    if (isRawPage) pre.hidden = true;

    // 点击外部关闭下拉菜单
    document.addEventListener('click', (e) => {
      document.querySelectorAll('.jv-dropdown.open').forEach(d => {
        if (!d.contains(e.target)) setDropdownOpen(d, false);
      });
    }, true);
  }

  // ─── 辅助 UI 构建 ────────────────────────────────────────────────────────────

  function makeBtn(label, onClick) {
    const btn = makeControl(label, label, 'jv-btn');
    btn.addEventListener('click', onClick);
    return btn;
  }

  function makeControl(label, title, className) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    return btn;
  }

  function setDropdownOpen(wrap, open) {
    wrap.classList.toggle('open', open);
    wrap.firstElementChild.setAttribute('aria-expanded', String(open));
  }

  function makeDropdown(label, items, currentVal, onChange) {
    const wrap = document.createElement('div');
    wrap.className = 'jv-dropdown';

    const btn = makeControl(label + ' ▾', label, 'jv-btn');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setDropdownOpen(wrap, !wrap.classList.contains('open'));
    });

    const menu = document.createElement('div');
    menu.className = 'jv-dropdown-menu';
    menu.setAttribute('role', 'menu');

    items.forEach(item => {
      const button = makeControl(item.label, item.label, 'jv-dropdown-item');
      const active = item.value === currentVal;
      button.classList.toggle('active', active);
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', String(active));
      button.addEventListener('click', (e) => {
        e.stopPropagation();
        for (const option of menu.children) {
          option.classList.toggle('active', option === button);
          option.setAttribute('aria-checked', String(option === button));
        }
        setDropdownOpen(wrap, false);
        onChange(item.value);
        btn.focus();
      });
      menu.appendChild(button);
    });

    wrap.append(btn, menu);
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDropdownOpen(wrap, false);
        btn.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const options = Array.from(menu.children);
      const current = options.indexOf(document.activeElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1
        : current < 0 ? (e.key === 'ArrowUp' ? options.length - 1 : 0)
        : (current + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
      setDropdownOpen(wrap, true);
      options[next].focus();
    });
    return wrap;
  }

  // ─── 启动 ────────────────────────────────────────────────────────────────────

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => init(), { once: true });
  } else {
    init();
  }

})();
