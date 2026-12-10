// 工单类型→台账跨账搬移单测：node assets/ledger-relocate.test.cjs
// 覆盖：保内→保外、保外→保内、保外→待分类、保外表单类型字段、待分类详情入口、整包覆盖与留痕
const assert = require('assert');
const { loadPage } = require('./page-harness.cjs');

let pass = 0, fail = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

const seed = {
  station_mgmt_data: {
    warrantyOrders: [
      { id: 'NJ-20261210-007', registerDate: '2026-12-10', customerName: '保外客户', vehicleInfo: '001PEAF000007', repairType: '乘用车', orderType: '保外', status: '在修', engineer: '王效祖', audit: [] }
    ],
    nonWarrantyOrders: [
      { id: 'NJ-20261210-006', requestDate: '2026-12-10', signedCustomer: '非售后客户', plateNumber: '京A00006', productType: '乘用', projectType: '常规维修', orderType: '非售后', status: '在修', repairEngineer: '李旭东', audit: [] },
      { id: 'NJ-20261210-002', requestDate: '2026-12-10', signedCustomer: '保内客户', plateNumber: '京A00002', productType: '乘用', projectType: '常规维修', orderType: '保内', status: '报价确认', repairEngineer: '赵轩', audit: [] }
    ],
    unclassifiedOrders: [
      { id: 'NJ-20261210-005', registerDate: '2026-12-10', customerName: '待分类客户', vehicleInfo: '001PEAF000005', repairType: '乘用车', orderType: '待分类', status: '待归类', audit: [] }
    ],
    engineers: ['王效祖', '李旭东', '赵轩'], reporters: [], warehouseLogs: [],
    idCounters: { wn: 1, nw: 2, u: 1, wh: 0 }
  },
  af_identity: { name: '赵轩', role: 'ADMIN', at: '' }
};
const HANDLES = {
  read: ['APP', 'ME'], write: ['ME'],
  fns: ['afLedgerOfType', 'afRelocateStatus', 'afRelocateOrder', 'afFinishRelocate',
    'afReadFormOrderType', 'saveWarranty', 'saveNonWarranty', 'openWarrantyForm',
    'openNonWarrantyForm', 'openOrderDetail', 'viewUnclassified', 'openUnclassifiedForm',
    'renderAllRows', 'afAllOrders', 'closeModal', 'afPushShared']
};
const { els, T, runError } = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));

ok('页面无运行错误', () => assert.ok(!runError, runError && runError.message));

ok('工单类型到台账映射覆盖全部选项', () => {
  ['保内', 'EU5检测', '批改'].forEach(t => assert.strictEqual(T.afLedgerOfType(t), 'WN', t));
  ['保外', '非售后'].forEach(t => assert.strictEqual(T.afLedgerOfType(t), 'NW', t));
  ['待分类', '', undefined].forEach(t => assert.strictEqual(T.afLedgerOfType(t), 'U', String(t)));
});

ok('保内『在修』搬到保外沿用在修状态', () => {
  assert.strictEqual(T.afRelocateStatus('NW', { status: '在修' }, true), '在修');
});

ok('保外『报价确认』搬到保内回退为已接单（有工程师）', () => {
  assert.strictEqual(T.afRelocateStatus('WN', { status: '报价确认' }, true), '已接单');
  assert.strictEqual(T.afRelocateStatus('WN', { status: '报价确认' }, false), '未派工');
});

ok('保内→保外搬移：保留单号、补字段、留痕、状态合法', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  const src = T.APP.warrantyOrders.find(o => o.id === 'NJ-20261210-007');
  const moved = T.afRelocateOrder('WN', src.id, Object.assign({}, src, { orderType: '保外' }), '保外');
  assert.ok(moved && moved.kind === 'NW');
  assert.strictEqual(moved.order.id, 'NJ-20261210-007');
  assert.strictEqual(moved.order.orderType, '保外');
  assert.strictEqual(moved.order.signedCustomer, '保外客户', '客户名未补到保外字段');
  assert.strictEqual(moved.order.plateNumber, '001PEAF000007', '车辆信息未补到车牌字段');
  assert.strictEqual(moved.order.repairEngineer, '王效祖', '工程师未补到保外字段');
  assert.ok(['在修', '报价确认'].indexOf(moved.order.status) >= 0, '状态不在保外模板内');
  assert.ok(moved.order.audit.some(a => a.action === 'relocate'), '缺跨账留痕');
  assert.strictEqual(T.APP.warrantyOrders.some(o => o.id === src.id), false, '源账未删除');
  assert.strictEqual(T.APP.nonWarrantyOrders.filter(o => o.id === src.id).length, 1, '目标账未唯一写入');
});

ok('保外→保内搬移：客户/车辆/工程师补回保内字段', () => {
  const src = T.APP.nonWarrantyOrders.find(o => o.id === 'NJ-20261210-002');
  const moved = T.afRelocateOrder('NW', src.id, Object.assign({}, src, { orderType: '保内' }), '保内');
  assert.ok(moved && moved.kind === 'WN');
  assert.strictEqual(moved.order.customerName, '保内客户');
  assert.strictEqual(moved.order.vehicleInfo, '京A00002');
  assert.strictEqual(moved.order.engineer, '赵轩');
  assert.ok(['未派工', '已接单'].indexOf(moved.order.status) >= 0);
  assert.strictEqual(T.APP.nonWarrantyOrders.some(o => o.id === src.id), false);
});

ok('保外→待分类搬移：状态回到待归类', () => {
  const src = T.APP.nonWarrantyOrders.find(o => o.id === 'NJ-20261210-006');
  const moved = T.afRelocateOrder('NW', src.id, Object.assign({}, src, { orderType: '待分类' }), '待分类');
  assert.ok(moved && moved.kind === 'U');
  assert.strictEqual(moved.order.status, '待归类');
  assert.strictEqual(moved.order.orderType, '待分类');
  assert.strictEqual(T.APP.unclassifiedOrders.filter(o => o.id === src.id).length, 1);
});

ok('保外编辑表单新增工单类型下拉，默认保外', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  T.openNonWarrantyForm();
  const h = els.get('modalContent').innerHTML || '';
  assert.ok(h.indexOf('id="f_nw_orderType"') >= 0, '缺工单类型下拉');
  assert.ok(h.indexOf('id="f_nw_orderType_picked"') >= 0, '缺隐藏兜底字段');
  assert.ok(/value="保外"[^>]*selected/.test(h), '新建默认应为保外');
  assert.ok(h.indexOf('id="f_wn_orderType"') < 0, '保外表单误用了保内下拉 id');
});

ok('待分类点单号先进详情页，点编辑才进表单', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  const u = T.APP.unclassifiedOrders[0];
  T.openOrderDetail('U', u.id);
  const h = els.get('modalContent').innerHTML || '';
  assert.ok(/待分类工单详情 - /.test(h), '未进详情页');
  assert.ok(h.indexOf('openUnclassifiedForm(') >= 0, '缺编辑按钮');
  assert.ok(h.indexOf('openSpecifyTypeDialog(') >= 0, '缺指定类型按钮');
  assert.strictEqual(h.indexOf('f_wn_orderType_picked'), -1, '详情页不应直接渲染表单');
  T.openUnclassifiedForm(u.id);
  assert.ok(/编辑未分类工单 - /.test(els.get('modalContent').innerHTML || ''));
});

ok('三重取值优先下拉当前值', () => {
  // 夹具里放一个临时下拉
  const input = { id: 'f_test_type', value: '非售后' };
  els.set('f_test_type', input);
  assert.strictEqual(T.afReadFormOrderType('f_test_type', 'not_exist', '保外'), '非售后');
  assert.strictEqual(T.afReadFormOrderType('not_exist', 'not_exist', '保外'), '保外');
});

console.log('');
console.log('----------------------------------------');
console.log('跨账搬移 PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
