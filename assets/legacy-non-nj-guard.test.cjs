/*
 * 非 NJ 编号旧底账通用拦截测试（2026-12-29 口径）。
 * 覆盖：编号识别、packLocal / applyToLocal / mergeMissingOrders 三层拦截 + NJ 单不受影响。
 * 运行：node assets/legacy-non-nj-guard.test.cjs
 */
'use strict';
var assert = require('assert');
var S = require('./shared-store.js');

var pass = 0, fail = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

function mkStore(obj) {
  var m = Object.assign({}, obj || {});
  return {
    getItem: function (k) {
      if (!Object.prototype.hasOwnProperty.call(m, k)) return null;
      return typeof m[k] === 'string' ? m[k] : JSON.stringify(m[k]);
    },
    setItem: function (k, v) { m[k] = String(v); },
    removeItem: function (k) { delete m[k]; }
  };
}
function order(id) { return { id: id, customerName: '测试客户', status: '已结清' }; }

// 2026-12-29 云端回灌的真实旧编号样本
var LEGACY_IDS = [
  '20260921-011', '20261014-007', '20241015-001',
  'A20261113-02', 'B20261115-01', 'C20261113-01', 'D20261108-01',
  'E20260921-051', 'E20261108-020', 'F20261114-01', 'G20261116-089',
  'H20261113-01', 'I20261115-01', 'J20261109-01'
];
var NJ_IDS = ['NJ-20261219-001', 'NJ-20261228-017', 'NJ-20261229-001'];

console.log('\n== 编号识别 ==');
ok('真实旧底账编号全部识别为遗留数据', () => {
  LEGACY_IDS.forEach(function (id) {
    assert.strictEqual(S.isLegacyOrderId(id), true, '应拦截 ' + id);
  });
});
ok('NJ 标准编号与占位 id 均不误伤', () => {
  NJ_IDS.concat(['WN-1', 'KEEP-1', 'LOCAL-NEW-1', 'OWN-001']).forEach(function (id) {
    assert.strictEqual(S.isLegacyOrderId(id), false, '不得误伤 ' + id);
  });
});
ok('空编号不作为遗留数据处理', () => {
  assert.strictEqual(S.isLegacyOrderId(''), false);
  assert.strictEqual(S.isLegacyOrderId(null), false);
});

console.log('\n== packLocal：推送前过滤 ==');
ok('三账中的非 NJ 旧单全部剔除，NJ 单保留', () => {
  var st = mkStore({ station_mgmt_data: {
    warrantyOrders: [order('20260921-011'), order('NJ-20261220-003')],
    nonWarrantyOrders: [order('E20261108-020'), order('NJ-20261220-004')],
    unclassifiedOrders: [order('G20261116-089'), order('NJ-20261228-001')],
    warehouseLogs: [], engineers: [], reporters: [], idCounters: {}
  } });
  var sm = S.packLocal(st, {}).data.station_mgmt_data;
  assert.deepStrictEqual(sm.warrantyOrders.map(function (o) { return o.id; }), ['NJ-20261220-003']);
  assert.deepStrictEqual(sm.nonWarrantyOrders.map(function (o) { return o.id; }), ['NJ-20261220-004']);
  assert.deepStrictEqual(sm.unclassifiedOrders.map(function (o) { return o.id; }), ['NJ-20261228-001']);
});

console.log('\n== applyToLocal：拉取写回过滤 ==');
ok('即使云端仍带旧编号，写回本机时也被剔除', () => {
  var st = mkStore({});
  var server = { data: { station_mgmt_data: {
    warrantyOrders: [order('20260921-011'), order('NJ-20261220-003')],
    nonWarrantyOrders: [order('E20261108-020'), order('NJ-20261220-004')],
    unclassifiedOrders: [order('G20261116-089')],
    engineers: [], reporters: [], idCounters: {}
  }, nj_accounts: [], af_namebook: { extra: [], hidden: [] } } };
  S.applyToLocal(st, server);
  var local = JSON.parse(st.getItem('station_mgmt_data'));
  assert.deepStrictEqual(local.warrantyOrders.map(function (o) { return o.id; }), ['NJ-20261220-003']);
  assert.deepStrictEqual(local.nonWarrantyOrders.map(function (o) { return o.id; }), ['NJ-20261220-004']);
  assert.deepStrictEqual(local.unclassifiedOrders, []);
});
ok('stripDeleted 直接调用同样过滤非 NJ 编号', () => {
  var res = S.stripDeleted({ warrantyOrders: [order('20260921-011'), order('NJ-20261220-003')] }, {});
  assert.deepStrictEqual(res.warrantyOrders.map(function (o) { return o.id; }), ['NJ-20261220-003']);
});

console.log('\n== mergeMissingOrders：force 双向保护 ==');
ok('清除本机残留旧编号，且不从云端补回旧编号', () => {
  var st = mkStore({ station_mgmt_data: {
    warrantyOrders: [order('20260921-011'), order('NJ-20261220-003')],
    nonWarrantyOrders: [order('E20261108-020')],
    unclassifiedOrders: [order('G20261116-089')], engineers: [], reporters: [], idCounters: {}
  } });
  var server = { data: { station_mgmt_data: {
    warrantyOrders: [order('20260921-013'), order('NJ-20261220-003'), order('NJ-20261228-001')],
    nonWarrantyOrders: [order('E20261108-021')],
    unclassifiedOrders: [order('G20261116-090')], engineers: [], reporters: [], idCounters: {}
  } } };
  var r = S.mergeMissingOrders(st, server);
  assert.deepStrictEqual(r.added, ['NJ-20261228-001'], '只补 NJ 新单');
  assert.strictEqual(r.removed.length, 3, '清除本机 3 条旧编号');
  var local = JSON.parse(st.getItem('station_mgmt_data'));
  var allIds = ['warrantyOrders', 'nonWarrantyOrders', 'unclassifiedOrders']
    .reduce(function (a, k) { return a.concat(local[k].map(function (o) { return o.id; })); }, []);
  assert.deepStrictEqual(allIds.sort(), ['NJ-20261220-003', 'NJ-20261228-001']);
});

console.log('\n' + '='.repeat(52));
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
console.log('='.repeat(52));
process.exit(fail ? 1 : 0);
