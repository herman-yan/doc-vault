const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadPage } = require('./page-harness.cjs');

const html = fs.readFileSync(path.join(__dirname, '..', 'work-order', 'index.html'), 'utf8').replace(/\r\n/g, '\n');

// 回归 2026-12-09：renderPage 曾把 mainContent 整体替换，连同公共文件框和状态栏一起删除。
const mainStart = html.indexOf('<div class="main" id="mainContent">');
const modalStart = html.indexOf('<!-- Modal -->', mainStart);
assert.ok(mainStart >= 0 && modalStart > mainStart);
const mainMarkup = html.slice(mainStart, modalStart);
assert.ok(mainMarkup.indexOf('id="excelFileInput"') >= 0);
assert.ok(mainMarkup.indexOf('id="uploadStatusBar"') >= 0);
assert.ok(mainMarkup.indexOf('id="pageContent"') >= 0);
assert.ok(mainMarkup.indexOf('id="excelFileInput"') < mainMarkup.indexOf('id="pageContent"'));
assert.ok(mainMarkup.indexOf('id="uploadStatusBar"') < mainMarkup.indexOf('id="pageContent"'));
assert.ok(html.includes("function renderPage() {\n  // 只替换业务内容；mainContent 里的公共文件框与状态栏必须跨页面保留。\n  const main = document.getElementById('pageContent');"));
console.log('PASS 公共文件框和状态栏位于动态业务内容之外');

async function checkDeferredReset(handler, inputId) {
  const H = loadPage('work-order/index.html', { fns: [handler] });
  assert.strictEqual(H.runError, null);
  vm.runInContext(`
    afIngestWorkbook = function () { return { totalWn: 1, totalNw: 0, totalOther: 0, skipped: 0, sheetStats: [] }; };
    afCommitImport = function () { return { wn: { summary: '新增 1 条' }, nw: null, other: null, skipped: 0 }; };
    renderPage = function () {};
  `, H.ctx);

  const input = H.get(inputId);
  input.files = [{ name: 'same-file.xlsx' }];
  input.value = 'C:\\fakepath\\same-file.xlsx';
  const valuesAtReadStart = [];
  H.sandbox.FileReader = function () {
    const reader = this;
    this.readAsArrayBuffer = function () {
      valuesAtReadStart.push(input.value);
      setTimeout(() => reader.onload({ target: { result: new ArrayBuffer(8) } }), 0);
    };
  };

  // 同一文件连续选两次：读取开始时不能被提前清空，完成后必须清空以允许再次选择。
  H.T[handler](input);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.strictEqual(input.value, '');
  input.files = [{ name: 'same-file.xlsx' }];
  input.value = 'C:\\fakepath\\same-file.xlsx';
  H.T[handler](input);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepStrictEqual(valuesAtReadStart, [
    'C:\\fakepath\\same-file.xlsx',
    'C:\\fakepath\\same-file.xlsx'
  ]);
  assert.strictEqual(input.value, '');
  console.log('PASS ' + handler + ' 读取后清空并支持重复选择同一文件');
}

(async () => {
  await checkDeferredReset('handleExcelUpload', 'excelFileInput');
  await checkDeferredReset('importFromDashboard', 'dashboardExcelInput');
  console.log('excel import entry PASS');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
