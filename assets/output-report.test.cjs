/*
 * 产值三口径（预估 / 报单 / 实收）纳入报表中心统计的闭环测试。
 * 覆盖：report-core 归属/聚合/环比/趋势/人效/完备度 + report-center 页面渲染/人效列/导出/导入映射。
 * 运行：node assets/output-report.test.cjs
 */
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var RPT = require('./report-core.js');

var pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log('  ✗ ' + m); } }
function eq(a, b, m) { ok(a === b, m + '  (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); }
function sec(t) { console.log('\n== ' + t + ' =='); }

// ---------- 1. 引擎层 ----------
sec('report-core：三产值字段与归属口径');
var curP = RPT.periodOf(new Date(), 'week');
var nextP = RPT.nextPeriod(curP, 1);
var d1 = RPT.ymd(RPT.addDays(curP.startDate, 1));
var d2 = RPT.ymd(RPT.addDays(curP.startDate, 2));
var n1 = RPT.ymd(RPT.addDays(nextP.startDate, 1));
var wn = [
  { id: 'WN-1', registerDate: d1, completeDate: d1, status: '已结清',
    engineer: '刘珍', totalFee: 1000, estimatedOutput: 3000, reportedOutput: 2800, receivedOutput: 2500 },
  { id: 'WN-2', registerDate: d2, completeDate: d2, status: '已竣工',
    engineer: '刘珍', totalFee: 500, estimatedOutput: 2000, reportedOutput: 1900, receivedOutput: 0 },
  { id: 'WN-3', registerDate: n1, completeDate: n1, status: '已结清',
    engineer: '王效祖', totalFee: 800, estimatedOutput: 900, reportedOutput: 950, receivedOutput: 950 },
  { id: 'WN-4', registerDate: d1, completeDate: d1, status: '在修',
    engineer: '王效祖', totalFee: 0, estimatedOutput: 9999, reportedOutput: 9999, receivedOutput: 9999 }
];
var recs = RPT.normalizeAll(wn, []);
eq(recs.length, 4, '归一化 4 单');
eq(recs[0].estimatedOutput, 3000, '预估产值读取');
eq(recs[0].reportedOutput, 2800, '报单产值读取');
eq(recs[0].receivedOutput, 2500, '实收产值读取');

var p1 = curP;
var c1 = RPT.aggregate(recs, p1, {});
eq(c1.estimatedOutput, 5000, '本期预估产值 = 3000+2000（仅竣工单，排除在修 WN-4）');
eq(c1.reportedOutput, 4700, '本期报单产值 = 2800+1900');
eq(c1.receivedOutput, 2500, '本期实收产值 = 2500+0');
eq(c1.revenue, 1500, '原竣工产值口径未受影响');

var p2 = nextP;
var c2 = RPT.aggregate(recs, p2, {});
eq(c2.estimatedOutput, 900, '次周预估产值 = 900');
eq(c2.reportedOutput, 950, '次周报单产值 = 950');
eq(c2.receivedOutput, 950, '次周实收产值 = 950');
eq(RPT.pct(c2.estimatedOutput, c1.estimatedOutput), (900 - 5000) / 5000, '三产值环比计算');
eq(RPT.pct(c2.estimatedOutput, 0), null, '上期为 0 时环比返回 null（不伪报 ∞）');

sec('趋势与人效');
var tr = RPT.trend(recs, 'week', 2, nextP.end, {});
eq(tr.length, 2, '趋势 2 期');
eq(tr[0].estimatedOutput, 5000, '趋势首期预估产值');
eq(tr[1].receivedOutput, 950, '趋势末期实收产值');
var rk = RPT.engineerRanking(recs, p1, {});
var liu = rk.filter(function (x) { return x.name === '刘珍'; })[0];
eq(liu.estimatedOutput, 5000, '刘珍预估产值');
eq(liu.reportedOutput, 4700, '刘珍报单产值');
eq(liu.receivedOutput, 2500, '刘珍实收产值');
var wang = rk.filter(function (x) { return x.name === '王效祖'; })[0];
eq(wang.estimatedOutput, 0, '王效祖本期无竣工单→预估 0');

sec('完备度：可选字段全空不刷屏');
var compEmpty = RPT.completeness(RPT.normalizeAll([{ id: 'X', registerDate: '2026-12-14', status: '已结清' }], []));
eq(compEmpty.length, 5, '三产值全空时仅保留基础 5 项');
var compFilled = RPT.completeness(recs);
eq(compFilled.length, 8, '有填写时显示完整 8 项');
eq(compFilled.filter(function (c) { return c.key === 'estimatedOutput'; })[0].filled, 4, '预估产值已填 4 单');

// ---------- 2. 页面层 ----------
sec('report-center.html 渲染与导出');
function mkEl(id) {
  return { id: id, _html: '', className: '', dataset: {}, value: '', textContent: '', style: {},
    classList: { _s: {}, add: function (c) { this._s[c] = 1; }, remove: function (c) { delete this._s[c]; },
      toggle: function (c, on) { if (on) this._s[c] = 1; else delete this._s[c]; }, contains: function (c) { return !!this._s[c]; } },
    set innerHTML(v) { this._html = String(v); }, get innerHTML() { return this._html; },
    addEventListener: function () {}, appendChild: function () {}, querySelectorAll: function () { return []; } };
}
var els = {};
['view', 'uploadBar', 'modalOverlay', 'modalContent', 'excelInput', 'identityBar', 'navImport', 'navConfig'].forEach(function (id) { els[id] = mkEl(id); });
var doc = {
  getElementById: function (id) { return els[id] || (els[id] = mkEl(id)); },
  querySelectorAll: function () { return []; }, createElement: function () { return mkEl('x'); },
  head: { appendChild: function () {} }, body: mkEl('body'), documentElement: mkEl('html'),
  addEventListener: function () {}
};
var store = { station_mgmt_data: JSON.stringify({ warrantyOrders: wn, nonWarrantyOrders: [], dataVersion: 'kz-20261119-v1' }) };
var sandbox = {
  console: console, document: doc,
  localStorage: { getItem: function (k) { return store[k] === undefined ? null : store[k]; },
    setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } },
  fetch: function () { return Promise.reject(new Error('no network')); },
  alert: function () {}, setTimeout: function () { return 0; }, scrollTo: function () {}, print: function () {},
  Date: Date, Math: Math, JSON: JSON, Object: Object, Array: Array, Number: Number, String: String,
  Boolean: Boolean, Promise: Promise, isFinite: isFinite, parseFloat: parseFloat, parseInt: parseInt,
  encodeURIComponent: encodeURIComponent, Error: Error, RegExp: RegExp
};
sandbox.globalThis = sandbox; sandbox.self = sandbox; sandbox.window = sandbox;
var ctx = vm.createContext(sandbox);
['report-core.js', 'aftersales-guardrails.js', 'identity-panel.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
var lastWb = null;
sandbox.XLSX = {
  utils: {
    aoa_to_sheet: function (aoa) {
      var ws = { _aoa: aoa, '!cols': null, '!merges': null };
      aoa.forEach(function (row, R) { (row || []).forEach(function (v, C) {
        var addr = '', c = C; do { addr = String.fromCharCode(65 + (c % 26)) + addr; c = Math.floor(c / 26) - 1; } while (c >= 0);
        ws[addr + (R + 1)] = { v: v, t: typeof v };
      }); });
      return ws;
    },
    book_new: function () { return { SheetNames: [], Sheets: {} }; },
    book_append_sheet: function (wb, ws, n) { wb.SheetNames.push(n); wb.Sheets[n] = ws; },
    sheet_to_json: function () { return []; },
    encode_cell: function (c) { return String.fromCharCode(65 + c.c) + (c.r + 1); },
    decode_range: function () { return { s: { r: 6, c: 5 }, e: { r: 25, c: 5 } }; }
  },
  read: function () { return { SheetNames: [], Sheets: {} }; },
  writeFile: function (wb, name) { lastWb = { wb: wb, name: name }; }
};
ctx.XLSX = sandbox.XLSX;
var pageHtml = fs.readFileSync(path.join(__dirname, '..', 'work-order', 'report-center.html'), 'utf8');
var inline = pageHtml.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/);
ok(!!inline, '提取页面内联脚本');
vm.runInContext(inline[1], ctx, { filename: 'report-center-inline.js' });

var v = els.view.innerHTML;
ok(v.indexOf('产值三口径（预估 / 报单 / 实收）') >= 0, '主报表含产值三口径卡片');
ok(v.indexOf('¥5,000.00') >= 0, '卡片显示本期预估产值');
ok(v.indexOf('¥4,700.00') >= 0, '卡片显示本期报单产值');
ok(v.indexOf('¥2,500.00') >= 0, '卡片显示本期实收产值');
ok(v.indexOf('产值三口径趋势') >= 0, '含产值三口径趋势表');
ok(v.indexOf('核心运营数据（15 项）') >= 0, '15 项核心指标仍保留');
ok(v.indexOf('undefined') < 0 && v.indexOf('NaN') < 0, '无 undefined / NaN 泄漏');
ok(v.indexOf('数据完备度提示') >= 0 && v.indexOf('开工日期') >= 0, '完备度提示仅列基础缺失字段');
var compBlock = v.split('数据完备度提示')[1] || '';
ok(compBlock.indexOf('预估产值') >= 0 && compBlock.indexOf('报单产值') >= 0 && compBlock.indexOf('实收产值') >= 0,
  '三产值已填时完备度表纳入三项检查');

vm.runInContext("window.switchTab('people')", ctx);
var pv = els.view.innerHTML;
ok(pv.indexOf('预估产值') >= 0 && pv.indexOf('报单产值') >= 0 && pv.indexOf('实收产值') >= 0, '人效排名含三产值列');
ok(pv.indexOf('¥5,000.00') >= 0, '人效排名显示刘珍预估产值');

vm.runInContext("window.switchTab('weekly')", ctx);
lastWb = null;
vm.runInContext('window.exportWeekly()', ctx);
ok(!!lastWb, '周报导出触发');
var aoa = lastWb.wb.Sheets['服务站运营周报']._aoa;
var found = {};
aoa.forEach(function (r) { if (r[1] && String(r[1]).indexOf('其中：') === 0) found[String(r[1]).slice(3)] = r; });
eq(found['预估产值'] && found['预估产值'][3], 5000, '周报导出含预估产值本期');
eq(found['报单产值'] && found['报单产值'][3], 4700, '周报导出含报单产值本期');
eq(found['实收产值'] && found['实收产值'][3], 2500, '周报导出含实收产值本期');
ok(found['预估产值'][5] === '' || found['预估产值'][5] === 0, '上期为 0 时环比留空');

ok(pageHtml.indexOf("'预估产值': 'estimatedOutput'") >= 0, '报表中心导入映射含预估产值');
ok(pageHtml.indexOf("'报单产值': 'reportedOutput'") >= 0, '报表中心导入映射含报单产值');
ok(pageHtml.indexOf("'实收产值': 'receivedOutput'") >= 0, '报表中心导入映射含实收产值');

console.log('\n' + '='.repeat(52));
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
console.log('='.repeat(52));
process.exit(fail ? 1 : 0);
