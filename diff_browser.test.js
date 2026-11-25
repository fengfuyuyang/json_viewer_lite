const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const readSource = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');
const source = readSource('json_viewer.js');
const styles = readSource('viewer.css');
const errors = [];
let browser;

async function openDiff(width = 1280, height = 800, standalone = false) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><pre>{"seed":true}</pre></body></html>');
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ content: source });
  await page.getByRole('button', { name: 'Diff', exact: true }).click();
  if (standalone) {
    await page.locator('#jv-diff-backdrop').evaluate(element => {
      element.className = 'jvd-standalone';
    });
  }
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
      const input = label.querySelector('.jvd-input');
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

async function testLargeJson(standalone) {
  const page = await openDiff(1280, 800, standalone);
  try {
    const base = Object.fromEntries(Array.from({ length: 1200 }, (_, i) =>
      [`item_${String(i).padStart(4, '0')}`, `value-${i}`]));
    const other = { ...base, item_0010: 'changed-early', item_1199: 'changed-at-bottom' };
    await compare(page, [JSON.stringify(base), JSON.stringify(other)]);
    await assertContained(page);
    await page.getByRole('button', { name: '最后一处差异', exact: true }).click();
    const positions = await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.map(input => input.scrollTop));
    assert.ok(positions.every(position => position > 0), 'difference navigation must position both editors');
    await assertScrollAligned(page);
    await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.forEach(input => {
      input.scrollTop = input.scrollHeight;
      input.dispatchEvent(new Event('scroll'));
    }));
    await assertScrollAligned(page, true);
    await saveScreenshot(page, standalone ? 'large-standalone' : 'large-overlay');
    await page.setViewportSize({ width: 1100, height: 600 });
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
    await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.forEach(input => {
      input.scrollTop = input.scrollHeight;
      input.scrollLeft = input.scrollWidth;
      input.dispatchEvent(new Event('scroll'));
    }));
    await assertScrollAligned(page, true);
    await page.locator('.jvd-search input').fill('TARGET_END');
    await page.getByRole('button', { name: '下一个搜索结果 (Enter)', exact: true }).click();
    const position = await page.locator('.jvd-current-search').evaluate(mark => {
      const input = mark.closest('.jvd-input-area').querySelector('.jvd-input');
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
  const page = await openDiff(width, height, true);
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
    for (const input of await page.locator('.jvd-input:visible').all()) {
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
      const positions = await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.map(input => input.scrollTop));
      assert.ok(positions.every(position => position > 0), 'insertions and deletions must position both editors');
      await assertScrollAligned(page);
    }
    await page.getByRole('button', { name: '比较共同基准与两个版本', exact: true }).click();
    await compare(page, [JSON.stringify(base), JSON.stringify(removed), JSON.stringify({ ...base, item_0599: 999 })]);
    await page.getByRole('button', { name: '最后一处差异', exact: true }).click();
    const positions = await page.locator('.jvd-input:visible').evaluateAll(inputs => inputs.map(input => input.scrollTop));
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
    assert.deepEqual(errors, [], 'browser must not report uncaught errors');
    console.log('diff browser regression tests passed (9 scenarios)');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
