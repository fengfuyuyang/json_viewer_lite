const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const readSource = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');
const source = readSource('json_viewer.js');
const styles = readSource('viewer.css');
const errors = [];
let browser;

async function openViewer(text, width = 1280, height = 800) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><pre></pre></body></html>');
  await page.locator('pre').evaluate((pre, value) => { pre.textContent = value; }, text);
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ content: source });
  return page;
}

async function assertDiffFullscreen(page, width, height) {
  const bounds = await page.locator('.jvd-panel').boundingBox();
  assert.deepEqual(bounds, { x: 0, y: 0, width, height },
    'Diff must fill the viewport without dialog margins or size caps');
}

async function openDiff(width = 1280, height = 800) {
  const page = await openViewer('{"seed":true}', width, height);
  await page.getByRole('button', { name: 'Diff', exact: true }).click();
  await assertDiffFullscreen(page, width, height);
  const format = await page.getByRole('button', { name: '格式化并排序当前模式下的 JSON 对象键', exact: true }).boundingBox();
  const close = await page.getByRole('button', { name: '关闭 Diff', exact: true }).boundingBox();
  assert.equal(close.y, format.y, 'Diff close must share the formatting action row');
  assert.ok(close.x >= format.x + format.width && close.x - format.x - format.width <= 12,
    'Diff close must be adjacent to the formatting action');
  assert.ok(close.x + close.width <= 270, 'Diff close must remain in the left action group');
  return page;
}

async function fillInputs(page, values) {
  await page.locator('.jvd-input').evaluateAll((inputs, contents) => {
    contents.forEach((value, index) => {
      inputs[index].value = value;
      inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, values);
}

async function compare(page, values) {
  await fillInputs(page, values);
  await page.getByRole('button', { name: '格式化并排序当前模式下的 JSON 对象键', exact: true }).click();
}

async function frame(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function assertContained(page) {
  const layout = await page.evaluate(() => {
    const panel = document.querySelector('.jvd-panel');
    const bounds = panel.getBoundingClientRect();
    const areas = [...document.querySelectorAll('.jvd-input-label:not([hidden]) .jvd-input-area')]
      .map(element => {
        const rect = element.getBoundingClientRect();
        const input = element.querySelector('textarea').getBoundingClientRect();
        return {
          top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height,
          inputBottom: input.bottom,
        };
      });
    return {
      panel: { top: bounds.top, bottom: bounds.bottom, left: bounds.left, right: bounds.right },
      width: innerWidth, height: innerHeight, areas,
      scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight,
      scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth,
    };
  });
  assert.ok(layout.panel.top >= 0 && layout.panel.bottom <= layout.height + 1);
  assert.ok(layout.panel.left >= 0 && layout.panel.right <= layout.width + 1);
  assert.ok(layout.scrollWidth <= layout.clientWidth + 1, 'panel must not overflow horizontally');
  assert.ok(layout.scrollHeight <= layout.clientHeight + 1, 'large JSON must not expand the panel');
  layout.areas.forEach(area => {
    assert.ok(area.height > 100, 'editors must retain usable height');
    assert.ok(area.top >= layout.panel.top && area.bottom <= layout.panel.bottom + 1,
      'editor bottom must remain inside the panel');
    assert.ok(area.inputBottom <= area.bottom + 1, 'textarea must not extend below its clipped editor');
  });
}

async function assertScrollAligned(page, atBottom = false) {
  await frame(page);
  const panes = await page.locator('.jvd-input-label:not([hidden])').evaluateAll(labels =>
    labels.map(label => {
      const input = label.querySelector('.jvd-scroll-surface');
      const overlay = label.querySelector('.jvd-editor-diff');
      const gutter = label.querySelector('.jvd-input-gutter');
      const rect = input.getBoundingClientRect();
      const last = overlay.lastElementChild?.getBoundingClientRect();
      return {
        scrollTop: input.scrollTop, overlayTop: overlay.scrollTop, gutterTop: gutter.scrollTop,
        scrollLeft: input.scrollLeft, overlayLeft: overlay.scrollLeft,
        viewportHeight: input.clientHeight, overlayHeight: overlay.clientHeight,
        viewportWidth: input.clientWidth, overlayWidth: overlay.clientWidth,
        lastTop: last?.top, lastBottom: last?.bottom,
        top: rect.top, bottom: rect.top + input.clientHeight,
      };
    }));
  panes.forEach(pane => {
    assert.ok(Math.abs(pane.scrollTop - pane.overlayTop) <= 1, 'highlight layer must track vertical scroll');
    assert.ok(Math.abs(pane.scrollTop - pane.gutterTop) <= 1, 'line numbers must track vertical scroll');
    assert.ok(Math.abs(pane.scrollLeft - pane.overlayLeft) <= 1, 'highlight layer must track horizontal scroll');
    assert.equal(pane.overlayHeight, pane.viewportHeight, 'highlight viewport must exclude horizontal scrollbar');
    assert.equal(pane.overlayWidth, pane.viewportWidth, 'highlight viewport must exclude vertical scrollbar');
    if (atBottom) {
      assert.ok(pane.lastTop >= pane.top && pane.lastBottom <= pane.bottom + 1,
        'last highlighted line must be fully visible');
    }
  });
}

function saveScreenshot(page, name) {
  if (!process.env.JSON_VIEWER_TEST_SCREENSHOTS) return;
  fs.mkdirSync(process.env.JSON_VIEWER_TEST_SCREENSHOTS, { recursive: true });
  return page.screenshot({ path: path.join(process.env.JSON_VIEWER_TEST_SCREENSHOTS, `${name}.png`) });
}

async function testLargeJson(wide) {
  const page = await openDiff(wide ? 1920 : 1280, wide ? 1200 : 800);
  try {
    const base = Object.fromEntries(Array.from({ length: 1200 }, (_, i) =>
      [`item_${String(i).padStart(4, '0')}`, `value-${i}`]));
    const other = { ...base, item_0010: 'changed-early', item_1199: 'changed-at-bottom' };
    await compare(page, [JSON.stringify(base), JSON.stringify(other)]);
    await assertContained(page);
    await page.getByRole('button', { name: '最后一处差异', exact: true }).click();
    const positions = await page.locator('.jvd-scroll-surface:visible').evaluateAll(inputs => inputs.map(input => input.scrollTop));
    assert.ok(positions.every(position => position > 0), 'difference navigation must position both editors');
    await assertScrollAligned(page);
    await page.locator('.jvd-scroll-surface:visible').evaluateAll(inputs => inputs.forEach(input => {
      input.scrollTop = input.scrollHeight;
      input.dispatchEvent(new Event('scroll'));
    }));
    await assertScrollAligned(page, true);
    await saveScreenshot(page, wide ? 'large-wide' : 'large-page');
    await page.setViewportSize({ width: 1100, height: 600 });
    await assertDiffFullscreen(page, 1100, 600);
    await assertContained(page);
    await assertScrollAligned(page);
  } finally {
    await page.close();
  }
}

async function testLongLines() {
  const page = await openDiff();
  try {
    const payload = `${'x'.repeat(6000)}TARGET_END`;
    await compare(page, [JSON.stringify({ payload, value: 1 }), JSON.stringify({ payload, value: 2 })]);
    await page.locator('.jvd-scroll-surface:visible').evaluateAll(inputs => inputs.forEach(input => {
      input.scrollTop = input.scrollHeight;
      input.scrollLeft = input.scrollWidth;
      input.dispatchEvent(new Event('scroll'));
    }));
    await assertScrollAligned(page, true);
    await page.locator('.jvd-search input').fill('TARGET_END');
    await page.getByRole('button', { name: '下一个搜索结果 (Enter)', exact: true }).click();
    const position = await page.locator('.jvd-current-search').evaluate(mark => {
      const input = mark.closest('.jvd-input-area').querySelector('.jvd-scroll-surface');
      const range = document.createRange();
      range.selectNodeContents(mark);
      const rect = range.getBoundingClientRect();
      const inputRect = input.getBoundingClientRect();
      return {
        left: rect.left, right: rect.right,
        viewportLeft: inputRect.left, viewportRight: inputRect.left + input.clientWidth,
      };
    });
    assert.ok(position.left >= position.viewportLeft && position.right <= position.viewportRight,
      'search must reveal matches at the end of long lines');
    await assertScrollAligned(page);
    await saveScreenshot(page, 'long-line-search');
  } finally {
    await page.close();
  }
}

async function testMobile(width, height) {
  const page = await openDiff(width, height);
  try {
    await page.getByRole('button', { name: '比较共同基准与两个版本', exact: true }).click();
    await compare(page, ['{"x":1}', '{"x":2}', '{"x":3}']);
    const layout = await page.locator('.jvd-input-label:visible').evaluateAll(labels => labels.map(label => {
      const rect = label.getBoundingClientRect();
      return { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width };
    }));
    assert.equal(layout.length, 3);
    layout.forEach((pane, index) => {
      assert.ok(pane.width > width - 50, 'mobile three-way panes must use the full width');
      if (index) {
        assert.equal(pane.left, layout[0].left);
        assert.ok(pane.top >= layout[index - 1].bottom, 'mobile panes must stack without overlap');
      }
    });
    for (const input of await page.locator('.jvd-scroll-surface:visible').all()) {
      await input.scrollIntoViewIfNeeded();
      const rect = await input.boundingBox();
      assert.ok(rect.y >= 0 && rect.y + rect.height <= height + 1,
        'each mobile editor must be reachable by scrolling');
    }
    const panelWidth = await page.locator('.jvd-panel').evaluate(panel => ({
      scroll: panel.scrollWidth, client: panel.clientWidth,
    }));
    assert.ok(panelWidth.scroll <= panelWidth.client + 1);
    await page.locator('.jvd-panel').evaluate(panel => { panel.scrollTop = 0; });
    await saveScreenshot(page, `mobile-${width}-${height}`);
  } finally {
    await page.close();
  }
}

async function testShortWindowAndLimit() {
  const page = await openDiff(900, 280);
  try {
    const large = JSON.stringify(Array.from({ length: 22000 }, (_, i) => i));
    await compare(page, [large, large]);
    assert.match(await page.locator('.jvd-error').textContent(), /内容过大/);
    assert.equal(await page.locator('.jvd-editor-diff .jvd-code').count(), 0);
    assert.equal(await page.getByRole('button', { name: '最后一处差异', exact: true }).isDisabled(), true);
    await page.locator('.jvd-panel').evaluate(panel => { panel.scrollTop = panel.scrollHeight; });
    const bounds = await page.locator('.jvd-input:visible').evaluateAll(inputs =>
      inputs.map(input => {
        const rect = input.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: rect.height };
      }));
    bounds.forEach(rect => {
      assert.ok(rect.height >= 100);
      assert.ok(rect.top >= 0 && rect.bottom <= 280, 'short windows must keep editor bottoms reachable');
    });
    const gutterWidths = await page.locator('.jvd-input-gutter:visible').evaluateAll(gutters => gutters.map(gutter => {
      const text = gutter.firstChild;
      const range = document.createRange();
      range.setStart(text, text.length - 5);
      range.setEnd(text, text.length);
      return { number: range.getBoundingClientRect().width, width: gutter.clientWidth };
    }));
    gutterWidths.forEach(gutter => {
      assert.ok(gutter.width >= gutter.number + 12, 'five-digit line numbers must fit inside the gutter');
    });
  } finally {
    await page.close();
  }
}

async function testEditingAndSearch() {
  const page = await openDiff();
  try {
    await compare(page, ['{"value":"a.*[b]","n":1}', '{"value":"a.*[b]","n":2}']);
    await page.locator('.jvd-search input').fill('a.*[b]');
    assert.equal(await page.locator('.jvd-search-hit').count(), 2, 'search must treat regexp characters literally');
    await page.locator('.jvd-input').nth(0).focus();
    await page.keyboard.press('Control+Shift+f');
    assert.equal(await page.locator('.jvd-search input').evaluate(input => input === document.activeElement), true,
      'viewer shortcuts must not steal focus from Diff search');
    await page.locator('.jvd-input').nth(0).evaluate(input => {
      input.value = '{';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(await page.locator('.jvd-search input').isDisabled(), true, 'editing must invalidate stale search');
    assert.equal(await page.getByRole('button', { name: '最后一处差异', exact: true }).isDisabled(), true);
    assert.equal(await page.locator('.jvd-input-area.has-diff').count(), 0, 'editing must clear stale highlights');
    await page.waitForTimeout(350);
    assert.equal(await page.locator('.jvd-status').isVisible(), false);
    await fillInputs(page, ['{"n":2}', '{"n":2}']);
    await page.waitForFunction(() => document.querySelector('.jvd-status').textContent === '两份 JSON 完全相同');
    assert.equal(await page.getByRole('button', { name: '最后一处差异', exact: true }).isDisabled(), true);
    await fillInputs(page, ['{"n":1}', '{"n":2}']);
    await page.getByRole('button', { name: '关闭 Diff', exact: true }).click();
    await page.waitForTimeout(350);
    assert.equal(await page.locator('#jv-diff-backdrop').count(), 0);
    await page.getByRole('button', { name: 'Diff', exact: true }).click();
    assert.equal(await page.locator('.jvd-input:visible').count(), 2, 'Diff must reopen cleanly');
  } finally {
    await page.close();
  }
}

async function testNavigationWithMissingLines() {
  const page = await openDiff();
  try {
    const base = Object.fromEntries(Array.from({ length: 600 }, (_, i) =>
      [`item_${String(i).padStart(4, '0')}`, i]));
    const removed = { ...base };
    delete removed.item_0550;
    const added = { ...base, item_0550_extra: 'inserted' };
    for (const other of [removed, added]) {
      await compare(page, [JSON.stringify(base), JSON.stringify(other)]);
      await page.getByRole('button', { name: '最后一处差异', exact: true }).click();
      const positions = await page.locator('.jvd-scroll-surface:visible').evaluateAll(inputs => inputs.map(input => input.scrollTop));
      assert.ok(positions.every(position => position > 0), 'insertions and deletions must position both editors');
      await assertScrollAligned(page);
    }
    await page.getByRole('button', { name: '比较共同基准与两个版本', exact: true }).click();
    await compare(page, [JSON.stringify(base), JSON.stringify(removed), JSON.stringify({ ...base, item_0599: 999 })]);
    await page.getByRole('button', { name: '最后一处差异', exact: true }).click();
    const positions = await page.locator('.jvd-scroll-surface:visible').evaluateAll(inputs => inputs.map(input => input.scrollTop));
    assert.equal(positions.length, 3);
    assert.ok(positions.every(position => position > 0), 'three-way navigation must also position the unchanged version');
    await assertScrollAligned(page);
    await page.locator('.jvd-diff-option input').nth(1).check();
    assert.ok(await page.locator('.jvd-inline-diff').count() > 0);
    await page.locator('.jvd-diff-option input').nth(0).uncheck();
    const backgrounds = await page.locator('.jvd-current-diff').evaluateAll(rows =>
      rows.map(row => getComputedStyle(row).backgroundColor));
    assert.ok(backgrounds.every(color => color === 'rgba(0, 0, 0, 0)'));
    await page.getByRole('button', { name: '比较基准与另一份 JSON', exact: true }).click();
    assert.equal(await page.locator('.jvd-input:visible').count(), 2);
    assert.equal(await page.locator('.jvd-input-label[hidden] .jvd-diff-row').count(), 0);
  } finally {
    await page.close();
  }
}

async function testSearchLimit() {
  const page = await openDiff(390, 844);
  try {
    const input = JSON.stringify({ value: 'abc '.repeat(10001) });
    await compare(page, [input, input]);
    await page.locator('.jvd-search input').fill('abc');
    assert.equal(await page.locator('.jvd-search-hit').count(), 10000);
    assert.equal(await page.locator('.jvd-search-count').textContent(), '0/10000+');
    await page.getByRole('button', { name: '上一个搜索结果 (Shift+Enter)', exact: true }).click();
    assert.equal(await page.locator('.jvd-search-count').textContent(), '10000/10000+');
    const bounds = await page.locator('.jvd-search').evaluate(search => {
      const input = search.querySelector('input').getBoundingClientRect();
      const count = search.querySelector('.jvd-search-count').getBoundingClientRect();
      const buttons = [...search.querySelectorAll('button')].map(button => button.getBoundingClientRect());
      const rect = search.getBoundingClientRect();
      return {
        inputRight: input.right, countLeft: count.left, countRight: count.right,
        firstButtonLeft: buttons[0].left, lastButtonRight: buttons[1].right, right: rect.right,
      };
    });
    assert.ok(bounds.inputRight <= bounds.countLeft && bounds.countRight <= bounds.firstButtonLeft);
    assert.ok(bounds.lastButtonRight <= bounds.right, 'large search counts must not overlap navigation buttons');
  } finally {
    await page.close();
  }
}

async function topLines(page) {
  await frame(page);
  return page.locator('.jvd-input-label:visible').evaluateAll(labels => labels.map(label => {
    const input = label.querySelector('.jvd-scroll-surface');
    const rows = [...label.querySelector('.jvd-editor-diff').children];
    const row = rows.findLast(row => row.offsetTop <= input.scrollTop) || rows[0];
    return { top: input.scrollTop, left: input.scrollLeft, text: row?.textContent };
  }));
}

async function testSynchronizedScroll() {
  const page = await openDiff();
  try {
    assert.equal(await page.getByRole('checkbox', { name: '同步滚动', exact: true }).isChecked(), true);
    const base = Object.fromEntries(Array.from({ length: 600 }, (_, i) =>
      [`item_${String(i).padStart(4, '0')}`, i]));
    base.payload = 'x'.repeat(2000);
    const other = { ...base };
    for (let i = 0; i < 100; i++) other[`item_0100_extra_${String(i).padStart(3, '0')}`] = i;
    await compare(page, [JSON.stringify(base), JSON.stringify(other)]);
    await page.locator('.jvd-scroll-surface:visible').nth(0).evaluate(input => { input.scrollTop = 7200; });
    let positions = await topLines(page);
    assert.equal(positions[0].text, positions[1].text, 'synchronized panes must show corresponding lines after insertions');
    assert.ok(Math.abs(positions[1].top - positions[0].top) <= 1);
    await page.locator('.jvd-scroll-surface:visible').nth(0).evaluate(input => { input.scrollLeft = 120; });
    positions = await topLines(page);
    assert.equal(positions[1].left, 120, 'horizontal scrolling must follow the active pane');
    await page.getByRole('checkbox', { name: '同步滚动', exact: true }).uncheck();
    const previous = positions[1].top;
    await page.locator('.jvd-scroll-surface:visible').nth(0).evaluate(input => { input.scrollTop += 180; });
    positions = await topLines(page);
    assert.equal(positions[1].top, previous, 'disabled synchronization must leave the other pane untouched');
    await page.locator('.jvd-scroll-surface:visible').nth(0).focus();
    await page.getByRole('checkbox', { name: '同步滚动', exact: true }).check();
    positions = await topLines(page);
    assert.equal(positions[0].text, positions[1].text);
    await page.locator('.jvd-scroll-surface:visible').nth(1).hover();
    await page.mouse.wheel(0, 360);
    await page.waitForTimeout(150);
    positions = await topLines(page);
    assert.ok(positions[1].top > previous + 180, 'native wheel scrolling must move the hovered pane');
    assert.equal(positions[0].text, positions[1].text, 'wheel scrolling either pane must update its peer');
    await page.waitForTimeout(150);
    assert.deepEqual(await topLines(page), positions, 'programmatic scroll events must not create a feedback loop');
    await page.getByRole('checkbox', { name: '同步滚动', exact: true }).uncheck();
    await page.locator('.jvd-scroll-surface:visible').nth(1).evaluate(input => { input.scrollTop += 180; });
    const independent = await topLines(page);
    assert.equal(independent[0].top, positions[0].top);
    await page.getByRole('checkbox', { name: '同步滚动', exact: true }).check();
    positions = await topLines(page);
    assert.equal(positions[1].top, independent[1].top, 'reenabling synchronization must use the most recently scrolled pane');
    assert.equal(positions[0].text, positions[1].text);
    await assertScrollAligned(page);
  } finally {
    await page.close();
  }
}

async function assertWrappedLayout(page) {
  await frame(page);
  const layouts = await page.locator('.jvd-input-label:visible').evaluateAll(labels => labels.map(label => {
    const input = label.querySelector('.jvd-scroll-surface');
    const overlay = label.querySelector('.jvd-editor-diff');
    const rows = [...overlay.children];
    const gutterRows = [...label.querySelector('.jvd-input-gutter').children];
    return {
      width: input.clientWidth, scrollWidth: input.scrollWidth,
      textHeight: input.scrollHeight, overlayHeight: overlay.scrollHeight,
      rows: rows.map(row => ({ top: row.offsetTop, height: row.offsetHeight })),
      gutter: gutterRows.map(row => ({ top: row.offsetTop, height: row.offsetHeight })),
    };
  }));
  layouts.forEach(layout => {
    assert.ok(layout.scrollWidth <= layout.width + 1, 'wrapped text must not need horizontal scrolling');
    assert.ok(Math.abs(layout.textHeight - layout.overlayHeight) <= 1,
      `comparison viewport must retain the full aligned height (${layout.textHeight}/${layout.overlayHeight})`);
    assert.equal(layout.rows.length, layout.gutter.length);
    layout.rows.forEach((row, index) => {
      assert.equal(row.height, layout.gutter[index].height, 'wrapped line numbers must match highlight row heights');
      assert.equal(row.top, layout.gutter[index].top, 'wrapped line numbers must match highlight row positions');
    });
  });
  await assertScrollAligned(page);
}

async function testWrappedLines() {
  const page = await openDiff();
  try {
    const base = Object.fromEntries(Array.from({ length: 70 }, (_, i) =>
      [`line_${String(i).padStart(4, '0')}`, `${'word 中文 😀 '.repeat(15)}${i}`]));
    base.payload = `${'abcdefghijklmnop'.repeat(600)}TARGET_END`;
    await compare(page, [JSON.stringify(base), JSON.stringify({ ...base, line_0069: 'modified' })]);
    const before = await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.map(input => input.value));
    await page.getByRole('checkbox', { name: '自动换行', exact: true }).check();
    await assertWrappedLayout(page);
    await page.locator('.jvd-search input').fill('TARGET_END');
    await page.getByRole('button', { name: '下一个搜索结果 (Enter)', exact: true }).click();
    const position = await page.locator('.jvd-current-search').evaluate(mark => {
      const input = mark.closest('.jvd-input-area').querySelector('.jvd-scroll-surface');
      const range = document.createRange();
      range.selectNodeContents(mark);
      const rect = range.getBoundingClientRect();
      const viewport = input.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, viewTop: viewport.top, viewBottom: viewport.top + input.clientHeight };
    });
    assert.ok(position.top >= position.viewTop && position.bottom <= position.viewBottom,
      'search must reveal a match deep inside a wrapped logical line');
    await assertWrappedLayout(page);
    await saveScreenshot(page, 'wrapped-search-desktop');
    await page.setViewportSize({ width: 390, height: 844 });
    await assertWrappedLayout(page);
    await saveScreenshot(page, 'wrapped-search-mobile');
    await page.getByRole('checkbox', { name: '自动换行', exact: true }).uncheck();
    const after = await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.map(input => input.value));
    assert.deepEqual(after, before, 'soft wrapping must not modify JSON or insert newlines');
    const overflow = await page.locator('.jvd-scroll-surface:visible').evaluateAll(inputs =>
      inputs.map(input => input.scrollWidth > input.clientWidth));
    assert.ok(overflow.every(Boolean), 'turning off wrapping must restore horizontal scrolling');
    await assertScrollAligned(page);
  } finally {
    await page.close();
  }
}

async function testWrappedThreeWayScroll() {
  const page = await openDiff(1280, 800);
  try {
    await page.getByRole('checkbox', { name: '自动换行', exact: true }).check();
    await page.getByRole('button', { name: '比较共同基准与两个版本', exact: true }).click();
    const base = Object.fromEntries(Array.from({ length: 400 }, (_, i) =>
      [`item_${String(i).padStart(4, '0')}`, i]));
    base.item_0050 = 'x'.repeat(2400);
    const a = { ...base, item_0050: 'short' };
    for (let i = 100; i < 140; i++) delete a[`item_${String(i).padStart(4, '0')}`];
    const b = { ...base };
    for (let i = 0; i < 80; i++) b[`item_0100_extra_${String(i).padStart(3, '0')}`] = i;
    await compare(page, [JSON.stringify(base), JSON.stringify(a), JSON.stringify(b)]);
    await assertWrappedLayout(page);
    await page.locator('.jvd-scroll-surface:visible').nth(0).evaluate(input => {
      const row = input.closest('.jvd-input-area').querySelector('.jvd-editor-diff').children[300];
      input.scrollTop = row.offsetTop + 5;
    });
    let positions = await topLines(page);
    assert.equal(positions[0].text, positions[1].text);
    assert.equal(positions[0].text, positions[2].text);
    await page.locator('.jvd-scroll-surface:visible').nth(2).hover();
    await page.mouse.wheel(0, 360);
    await page.waitForTimeout(150);
    positions = await topLines(page);
    assert.equal(positions[0].text, positions[1].text);
    assert.equal(positions[0].text, positions[2].text, 'three-way scrolling must account for both wrapping and inserted/deleted lines');
    await assertWrappedLayout(page);
    await saveScreenshot(page, 'wrapped-three-way');
  } finally {
    await page.close();
  }
}

async function testWrappedInvalidInput() {
  const page = await openDiff(390, 844);
  try {
    await page.getByRole('checkbox', { name: '自动换行', exact: true }).check();
    const raw = `{\n\t"payload": "${'word'.repeat(1000)}`;
    await fillInputs(page, [raw, raw]);
    await page.waitForTimeout(350);
    assert.equal(await page.locator('.jvd-input-area.has-diff').count(), 0);
    const layout = await page.locator('.jvd-input-label:visible').evaluateAll(labels => labels.map(label => {
      const input = label.querySelector('textarea');
      const rows = [...label.querySelector('.jvd-input-gutter').children];
      return { text: input.value, scrollWidth: input.scrollWidth, width: input.clientWidth,
        height: input.scrollHeight, lineHeight: rows.reduce((sum, row) => sum + row.offsetHeight, 20) };
    }));
    layout.forEach(pane => {
      assert.equal(pane.text, raw);
      assert.ok(pane.scrollWidth <= pane.width + 1);
      assert.equal(pane.height, pane.lineHeight, 'line numbers must stay aligned even before the JSON is valid');
    });
  } finally {
    await page.close();
  }
}

async function alignedPanes(page) {
  await frame(page);
  return page.locator('.jvd-input-label:visible').evaluateAll(labels => labels.map(label => {
    const gutter = [...label.querySelector('.jvd-input-gutter').children];
    const overlay = label.querySelector('.jvd-editor-diff');
    return [...overlay.children].map((row, index) => ({
      text: row.querySelector('.jvd-code')?.dataset.text ?? '',
      line: row.dataset.line ?? null, gutter: gutter[index]?.textContent,
      top: row.offsetTop, height: row.offsetHeight, gap: row.classList.contains('jvd-gap'),
    }));
  }));
}

function assertAlignedPanes(panes) {
  panes.forEach(pane => {
    assert.equal(pane.length, panes[0].length, 'all panes must include every alignment row');
    pane.forEach((row, index) => {
      assert.equal(row.top, panes[0][index].top, 'corresponding rows must share a vertical position');
      assert.equal(row.height, panes[0][index].height, 'wrapped alignment rows must share a height');
      if (row.gap) {
        assert.equal(row.text, '', 'missing keys must be represented by empty rows');
        assert.equal(row.line, null, 'placeholder rows must not invent source line numbers');
        assert.equal(row.gutter, '', 'placeholder rows must have an empty gutter');
      } else {
        assert.equal(row.gutter, row.line, 'real rows must retain their original source line numbers');
      }
    });
  });
}

async function testMissingKeyPlaceholders(width, height, wrapped) {
  const page = await openDiff(width, height);
  try {
    if (wrapped) await page.getByRole('checkbox', { name: '自动换行', exact: true }).check();
    const fixtures = [
      [{ a: 1, b: 2 }, { b: 2, c: 3 }],
      [{ a: { id: 1, long: 'word '.repeat(100) }, b: 2, keep: 9 },
        { b: 2, c: { id: 1, long: 'word '.repeat(100) }, keep: 9 }],
      [{ a: [{ id: 1 }, 2], b: 2 }, { b: 2, c: [{ id: 1 }, 2] }],
      [{ a: null, b: false }, { b: false, c: 0 }],
    ];
    for (const values of fixtures) {
      await compare(page, values.map(value => JSON.stringify(value)));
      const panes = await alignedPanes(page);
      assertAlignedPanes(panes);
      const aIndex = panes[0].findIndex(row => row.text.includes('"a":'));
      const cIndex = panes[1].findIndex(row => row.text.includes('"c":'));
      const bIndex = panes[0].findIndex(row => row.text.includes('"b":'));
      assert.ok(aIndex >= 0 && cIndex >= 0 && bIndex >= 0);
      assert.equal(panes[1][aIndex].gap, true);
      assert.equal(panes[0][cIndex].gap, true);
      assert.ok(panes[1][bIndex].text.includes('"b":'), 'the common key must align even when trailing commas differ');
      const idIndex = panes[0].findIndex(row => row.text.includes('"id":'));
      if (idIndex >= 0) assert.equal(panes[1][idIndex].gap, true,
        'identical nested key names under different parents must not be paired');
      const source = await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.map(input => input.value));
      source.forEach((text, index) => {
        assert.deepEqual(JSON.parse(text), values[index]);
        assert.equal(text, JSON.stringify(values[index], null, 2), 'placeholder lines must not be inserted into editable JSON');
      });
      await page.getByRole('button', { name: '最后一处差异', exact: true }).click();
      await assertScrollAligned(page);
      if (values[0].keep !== undefined) {
        await page.locator('.jvd-scroll-surface:visible').evaluateAll(surfaces =>
          surfaces.forEach(surface => { surface.scrollTop = 0; }));
        await saveScreenshot(page, wrapped ? 'missing-keys-wrapped-mobile' : 'missing-keys-desktop');
      }
    }
  } finally {
    await page.close();
  }
}

async function testThreeWayPlaceholders() {
  const page = await openDiff(1280, 800);
  try {
    await page.getByRole('button', { name: '比较共同基准与两个版本', exact: true }).click();
    await page.getByRole('checkbox', { name: '自动换行', exact: true }).check();
    const base = { keep: 1, z: 2 };
    const a = { a: { id: 1, long: 'word '.repeat(60) }, keep: 1, z: 2 };
    const b = { b: { id: 1, long: 'short' }, keep: 1, z: 2 };
    await compare(page, [base, a, b].map(value => JSON.stringify(value)));
    const panes = await alignedPanes(page);
    assertAlignedPanes(panes);
    const aIndex = panes[1].findIndex(row => row.text.includes('"a":'));
    const bIndex = panes[2].findIndex(row => row.text.includes('"b":'));
    assert.equal(panes[0][aIndex].gap, true);
    assert.equal(panes[2][aIndex].gap, true);
    assert.equal(panes[0][bIndex].gap, true);
    assert.equal(panes[1][bIndex].gap, true);
    assert.equal(await page.locator('.jvd-conflict').count(), 0, 'independently added keys must not be marked as conflicts');
    await saveScreenshot(page, 'missing-keys-three-way');
    await page.setViewportSize({ width: 390, height: 844 });
    assertAlignedPanes(await alignedPanes(page));
  } finally {
    await page.close();
  }
}

async function testEditingWithPlaceholders() {
  const page = await openDiff();
  try {
    await compare(page, ['{"a":1,"b":2}', '{"b":2,"c":3}']);
    await page.getByRole('button', { name: '编辑对比 JSON', exact: true }).click();
    const input = page.locator('.jvd-input').nth(1);
    const updated = JSON.stringify({ a: 1, b: 2, c: 3 }, null, 2);
    await input.fill(updated);
    await page.waitForTimeout(350);
    assert.equal(await input.evaluate(element => element === document.activeElement), true,
      'live comparison must not interrupt typing');
    await page.getByRole('button', { name: '完成对比 JSON', exact: true }).click();
    assert.equal(await page.locator('.jvd-input-area.is-editing').count(), 0,
      'finishing editing must return to the aligned comparison view');
    assertAlignedPanes(await alignedPanes(page));
    assert.equal(await input.inputValue(), updated);
    await page.locator('.jvd-scroll-surface:visible').nth(1).focus();
    await page.keyboard.press('Control+a');
    assert.equal(await page.evaluate(() => {
      const selection = getSelection();
      return document.querySelectorAll('.jvd-editor-diff')[1].contains(selection.anchorNode) &&
        document.querySelectorAll('.jvd-editor-diff')[1].contains(selection.focusNode);
    }), true, 'select-all in a comparison pane must not select the toolbar or the other pane');
    await page.getByRole('button', { name: '编辑对比 JSON', exact: true }).click();
    await input.fill('{');
    await page.getByRole('button', { name: '完成对比 JSON', exact: true }).click();
    assert.match(await page.locator('.jvd-error').textContent(), /格式错误/);
    assert.equal(await input.evaluate(element => element === document.activeElement), true);
    await input.fill(updated);
    await page.getByRole('button', { name: '完成对比 JSON', exact: true }).click();
    assertAlignedPanes(await alignedPanes(page));
  } finally {
    await page.close();
  }
}

async function testJsonEditorFormatting(width, height) {
  const fixtures = [
    { value: { z: 1, a: { text: 'quotes " and newline\n', enabled: true }, items: [null, 2] } },
    { value: [1, { nested: [false, null] }, 'text'] },
    { value: null },
    { value: { items: [1, null, true], nested: { key: 2 } }, callback: 'callback.deep' },
    { value: Object.fromEntries(Array.from({ length: 400 }, (_, index) => [`item_${index}`, index])) },
    { raw: '{"id":9007199254740993,"value":1e+20,"key":1,"key":2}',
      pretty: '{\n  "id": 9007199254740993,\n  "value": 1e+20,\n  "key": 1,\n  "key": 2\n}' },
    { raw: '{"escaped":"\\u4e2d\\/"}', pretty: '{\n  "escaped": "\\u4e2d\\/"\n}' },
  ];
  for (const [index, fixture] of fixtures.entries()) {
    const raw = fixture.raw ?? JSON.stringify(fixture.value);
    const initial = fixture.callback ? `${fixture.callback}(${raw});` : raw;
    const pretty = fixture.pretty ?? JSON.stringify(fixture.value, null, 2);
    const expected = fixture.callback ? `${fixture.callback}(${pretty});` : pretty;
    const page = await openViewer(initial, width, height);
    try {
      const tree = await page.locator('#jv-content').innerHTML();
      await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
      const input = page.getByRole('textbox', { name: 'JSON 内容', exact: true });
      assert.equal(await page.locator('#jv-editor-backdrop')
        .getByRole('checkbox', { name: '自动换行', exact: true }).isChecked(), true);
      assert.equal(await input.inputValue(), expected, 'first opening must format JSON without submitting a preview');
      assert.equal(await page.locator('.jve-gutter-line').count(), expected.split('\n').length,
        'formatted JSON and JSONP must show their real source line count');
      assert.equal(await input.evaluate(element => element === document.activeElement), true);
      const preview = await page.getByRole('button', { name: '解析 JSON 并显示预览', exact: true }).boundingBox();
      const close = await page.getByRole('button', { name: '关闭 JSON 预览', exact: true }).boundingBox();
      assert.ok(close.x >= preview.x + preview.width && close.x - preview.x - preview.width <= 12,
        'close must be adjacent to the preview action');
      assert.ok(close.x + close.width < 250, 'close must remain in the left action group');
      const bounds = await input.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width &&
        bounds.y + bounds.height <= height + 1, 'formatted editor must fit the viewport');
      if (index === 0) await saveScreenshot(page, `json-editor-${width}-${height}`);
      await page.getByRole('button', { name: '关闭 JSON 预览', exact: true }).click();
      assert.equal(await page.locator('#jv-editor-backdrop').count(), 0);
      assert.equal(await page.locator('#jv-content').innerHTML(), tree,
        'formatting on open must not implicitly submit or alter the preview');
    } finally {
      await page.close();
    }
  }
}

async function testJsonEditorRoundtrip() {
  for (const callback of [null, 'callback.deep']) {
    const original = { original: true, items: [1, 2] };
    const edited = { newField: 'updated', items: [false, null] };
    const serialize = (value, indent) => {
      const text = JSON.stringify(value, null, indent);
      return callback ? `${callback}(${text});` : text;
    };
    const page = await openViewer(serialize(original));
    try {
      const tree = await page.locator('#jv-content').innerHTML();
      await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
      await page.getByRole('textbox', { name: 'JSON 内容', exact: true }).fill(serialize(edited, 2));
      await page.getByRole('button', { name: '关闭 JSON 预览', exact: true }).click();
      assert.equal(await page.locator('#jv-content').innerHTML(), tree, 'closing must discard an unsubmitted draft');
      await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
      const input = page.getByRole('textbox', { name: 'JSON 内容', exact: true });
      assert.equal(await input.inputValue(), serialize(original, 2), 'reopening must restore the original formatted JSON');
      await input.fill('{"invalid":');
      await page.getByRole('button', { name: '解析 JSON 并显示预览', exact: true }).click();
      assert.match(await page.locator('.jve-error').textContent(), /JSON 格式错误/);
      assert.equal(await input.inputValue(), '{"invalid":', 'invalid drafts must remain available for editing');
      await input.fill(serialize(edited, 2));
      await input.press('Control+Enter');
      assert.equal(await page.locator('#jv-editor-backdrop').count(), 0);
      assert.match(await page.locator('#jv-content').textContent(), /newField/);
      if (callback) assert.equal(await page.locator('.jv-jsonp').first().textContent(), `${callback}(`);
      await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
      assert.equal(await page.getByRole('textbox', { name: 'JSON 内容', exact: true }).inputValue(),
        serialize(edited, 2), 'preview submission must retain JSONP wrapping when reopening');
    } finally {
      await page.close();
    }
  }
}

async function testWebpageDiffFullscreen() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', error => errors.push(error.message));
  const url = 'http://json-viewer.test/data.json';
  try {
    await page.route(url, route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ original: true, nested: { value: 1 } }),
    }));
    await page.goto(url);
    await page.addStyleTag({ content: styles });
    await page.addScriptTag({ content: source });
    const original = await page.locator('#jv-content').innerHTML();
    await page.getByRole('button', { name: 'Diff', exact: true }).click();
    await assertDiffFullscreen(page, 1280, 800);
    await page.setViewportSize({ width: 1920, height: 1200 });
    await assertDiffFullscreen(page, 1920, 1200);
    await saveScreenshot(page, 'webpage-diff-fullscreen-desktop');
    await page.setViewportSize({ width: 320, height: 568 });
    await assertDiffFullscreen(page, 320, 568);
    await saveScreenshot(page, 'webpage-diff-fullscreen-mobile');
    await page.getByRole('button', { name: '关闭 Diff', exact: true }).click();
    assert.equal(await page.locator('#jv-diff-backdrop').count(), 0);
    assert.equal(await page.locator('#jv-content').innerHTML(), original,
      'closing a webpage Diff must preserve the original JSON viewer');
    assert.equal(page.url(), url, 'closing a webpage Diff must not close or navigate the browser tab');
  } finally {
    await page.close();
  }
}

async function testJsonEditorWrapping(width, height) {
  const value = {
    payload: `WRAP_MARKER ${'x'.repeat(10000)} ${'中文 😀 '.repeat(60)}`,
    nested: { items: [1, null, true] },
  };
  const page = await openViewer(JSON.stringify(value), width, height);
  try {
    const tree = await page.locator('#jv-content').innerHTML();
    await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'JSON 内容', exact: true });
    const checkbox = page.locator('#jv-editor-backdrop')
      .getByRole('checkbox', { name: '自动换行', exact: true });
    const expected = await input.inputValue();
    assert.equal(await checkbox.isChecked(), true, 'editor wrapping must be enabled by default');
    await frame(page);
    const wrapped = await input.evaluate(element => ({
      width: element.clientWidth, scrollWidth: element.scrollWidth,
      height: element.clientHeight, scrollHeight: element.scrollHeight,
    }));
    assert.ok(wrapped.scrollWidth <= wrapped.width + 1, 'long strings must wrap without horizontal scrolling');
    assert.ok(wrapped.scrollHeight > wrapped.height, 'wrapped content must remain vertically scrollable');
    await input.evaluate(element => { element.setSelectionRange(12, 24); });
    await checkbox.uncheck();
    await frame(page);
    const unwrapped = await input.evaluate(element => ({
      width: element.clientWidth, scrollWidth: element.scrollWidth, text: element.value,
      start: element.selectionStart, end: element.selectionEnd,
    }));
    assert.ok(unwrapped.scrollWidth > unwrapped.width + 1000, 'disabling wrapping must restore horizontal scrolling');
    assert.equal(unwrapped.text, expected, 'wrapping must not add line breaks to JSON');
    assert.equal(unwrapped.start, 12);
    assert.equal(unwrapped.end, 24);
    await checkbox.check();
    await frame(page);
    assert.equal(await input.inputValue(), expected);
    assert.equal(await input.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true);
    const bounds = await input.boundingBox();
    assert.ok(bounds.height > 100 && bounds.x >= 0 && bounds.y >= 0 &&
      bounds.x + bounds.width <= width && bounds.y + bounds.height <= height + 1);
    const label = await page.locator('.jve-wrap-option').boundingBox();
    const header = await page.locator('.jve-header').boundingBox();
    assert.ok(label.x >= 0 && label.x + label.width <= width &&
      label.y + label.height <= header.y + header.height + 1 &&
      header.y + header.height <= bounds.y, 'wrapping controls must fit without covering the input');
    await saveScreenshot(page, `json-editor-wrapped-${width}-${height}`);
    const draft = `{"partial":"${'y'.repeat(1800)}`;
    await input.fill(draft);
    await checkbox.uncheck();
    await checkbox.check();
    assert.equal(await input.inputValue(), draft, 'toggling wrapping must preserve invalid drafts');
    assert.equal(await page.locator('.jve-error').textContent(), '');
    assert.equal(await page.locator('#jv-content').innerHTML(), tree);
    await input.fill(expected);
    await checkbox.uncheck();
    await page.getByRole('button', { name: '关闭 JSON 预览', exact: true }).click();
    await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
    assert.equal(await checkbox.isChecked(), true, 'each newly opened editor must default to wrapped text');
    assert.equal(await input.inputValue(), expected);
    await page.getByRole('button', { name: '解析 JSON 并显示预览', exact: true }).click();
    assert.equal(await page.locator('#jv-editor-backdrop').count(), 0);
    assert.match(await page.locator('#jv-content').textContent(), /WRAP_MARKER/);
  } finally {
    await page.close();
  }
}

async function assertEditorLineNumbers(page, expected) {
  await frame(page);
  const layout = await page.getByRole('textbox', { name: 'JSON 内容', exact: true }).evaluate(input => {
    const area = input.closest('.jve-input-area');
    const gutter = area.querySelector('.jve-input-gutter');
    const measure = area.querySelector('.jve-input-measure');
    const rows = [...gutter.children];
    const style = getComputedStyle(gutter);
    return {
      text: input.value, numbers: rows.map(row => row.textContent),
      heights: rows.map(row => row.offsetHeight),
      measured: [...measure.children].map(row => row.offsetHeight),
      wrapping: !input.classList.contains('jve-no-wrap'),
      inputTop: input.scrollTop, gutterTop: gutter.scrollTop, gutterLeft: gutter.scrollLeft,
      inputHeight: input.clientHeight, gutterHeight: gutter.clientHeight,
      inputScrollHeight: input.scrollHeight, gutterScrollHeight: gutter.scrollHeight,
      padding: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
      hidden: gutter.getAttribute('aria-hidden'),
    };
  });
  assert.equal(layout.text, expected, 'line number updates must not change JSON text');
  assert.deepEqual(layout.numbers, expected.split('\n').map((_, index) => String(index + 1)));
  assert.equal(layout.hidden, 'true', 'decorative line numbers must not duplicate accessible JSON content');
  assert.equal(layout.gutterHeight, layout.inputHeight, 'line numbers must exclude the native horizontal scrollbar');
  assert.ok(Math.abs(layout.inputTop - layout.gutterTop) <= 1, 'line numbers must follow vertical scrolling');
  assert.equal(layout.gutterLeft, 0, 'line numbers must stay fixed during horizontal scrolling');
  assert.ok(Math.abs(layout.inputScrollHeight - layout.gutterScrollHeight) <= 1,
    `line numbers must have the same scroll range (${layout.inputScrollHeight}/${layout.gutterScrollHeight})`);
  assert.ok(Math.abs(layout.inputScrollHeight -
    Math.max(layout.inputHeight, layout.heights.reduce((sum, height) => sum + height, layout.padding))) <= 1,
  'wrapped source lines must use the same height as the native textarea');
  if (layout.wrapping) assert.deepEqual(layout.heights, layout.measured);
  else assert.ok(layout.heights.every(height => height === 18));
}

async function testJsonEditorLineNumbers(width, height) {
  const value = { items: Array.from({ length: 120 }, (_, index) => ({ index, label: `item-${index}` })),
    payload: 'xyz'.repeat(700) };
  const page = await openViewer(JSON.stringify(value), width, height);
  try {
    await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'JSON 内容', exact: true });
    const checkbox = page.locator('#jv-editor-backdrop')
      .getByRole('checkbox', { name: '自动换行', exact: true });
    const expected = await input.inputValue();
    await assertEditorLineNumbers(page, expected);
    assert.equal(await page.locator('.jve-gutter-line').evaluateAll(rows =>
      rows.some(row => row.offsetHeight > 18)), true, 'long source lines must reserve wrapped height');
    await input.evaluate(element => { element.scrollTop = (element.scrollHeight - element.clientHeight) / 2; });
    await assertEditorLineNumbers(page, expected);
    await saveScreenshot(page, `json-editor-lines-${width}-${height}`);
    await checkbox.uncheck();
    await input.evaluate(element => {
      element.scrollLeft = element.scrollWidth;
      element.scrollTop = element.scrollHeight;
    });
    await assertEditorLineNumbers(page, expected);
    await checkbox.check();
    await input.press('Control+End');
    await input.press('Enter');
    await assertEditorLineNumbers(page, `${expected}\n`);
    const draft = `{\n\t"partial": "${'x'.repeat(10000)}\n\n${' '.repeat(600)}\n`;
    await input.fill(draft);
    await assertEditorLineNumbers(page, draft);
    await page.setViewportSize({ width: 240, height: 400 });
    await assertEditorLineNumbers(page, draft);
    await input.fill('');
    await assertEditorLineNumbers(page, '');
    await page.getByRole('button', { name: '关闭 JSON 预览', exact: true }).click();
    await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
    await assertEditorLineNumbers(page, expected);
    await page.getByRole('button', { name: '解析 JSON 并显示预览', exact: true }).click();
    assert.equal(await page.locator('#jv-editor-backdrop').count(), 0);
  } finally {
    await page.close();
  }
}

async function testLargeEditorLineNumbers() {
  const value = { items: Array.from({ length: 10005 }, (_, index) => index) };
  const page = await openViewer(JSON.stringify(value));
  try {
    await page.getByRole('button', { name: '编辑 JSON', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'JSON 内容', exact: true });
    const expected = await input.inputValue();
    await input.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await assertEditorLineNumbers(page, expected);
    const last = await page.locator('.jve-gutter-line').last().evaluate(row => {
      const range = document.createRange();
      range.selectNodeContents(row);
      const rect = range.getBoundingClientRect();
      const gutter = row.parentElement.getBoundingClientRect();
      return { number: row.textContent, left: rect.left, right: rect.right,
        gutterLeft: gutter.left, gutterRight: gutter.right };
    });
    assert.equal(last.number, String(expected.split('\n').length));
    assert.ok(last.left >= last.gutterLeft + 5 && last.right <= last.gutterRight - 5,
      'five-digit line numbers must not be clipped');
    await saveScreenshot(page, 'json-editor-five-digit-lines');
    await page.getByRole('button', { name: '关闭 JSON 预览', exact: true }).click();
    assert.equal(await page.locator('#jv-editor-backdrop').count(), 0);
  } finally {
    await page.close();
  }
}

async function main() {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: ['--no-sandbox'],
  });
  try {
    await testLargeJson(false);
    await testLargeJson(true);
    await testLongLines();
    await testMobile(390, 844);
    await testMobile(320, 568);
    await testShortWindowAndLimit();
    await testEditingAndSearch();
    await testNavigationWithMissingLines();
    await testSearchLimit();
    await testSynchronizedScroll();
    await testWrappedLines();
    await testWrappedThreeWayScroll();
    await testWrappedInvalidInput();
    await testMissingKeyPlaceholders(1280, 800, false);
    await testMissingKeyPlaceholders(390, 844, true);
    await testThreeWayPlaceholders();
    await testEditingWithPlaceholders();
    await testJsonEditorFormatting(1280, 800);
    await testJsonEditorFormatting(320, 568);
    await testJsonEditorRoundtrip();
    await testWebpageDiffFullscreen();
    await testJsonEditorWrapping(1280, 800);
    await testJsonEditorWrapping(320, 568);
    await testJsonEditorWrapping(240, 400);
    await testJsonEditorLineNumbers(1280, 800);
    await testJsonEditorLineNumbers(320, 568);
    await testLargeEditorLineNumbers();
    assert.deepEqual(errors, [], 'browser must not report uncaught errors');
    console.log('viewer browser regression tests passed (27 scenarios)');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
