// 工程师状态更新钉钉提醒 · 页面级测试：node assets/status-notify.test.cjs
const assert = require('assert');
const { loadPage } = require('./page-harness.cjs');

let pass = 0, fail = 0;
async function ok(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}
const tick = () => new Promise(r => setTimeout(r, 0));

function data() {
  return {
    warrantyOrders: [
      { id: 'NJ-20261208-001', registerDate: '2026-12-08', customerName: '测试客户', vehicleInfo: '京A00001',
        faultDesc: '检测', status: '已接单', statusRaw: '已接单', engineer: '赵维' }
    ],
    nonWarrantyOrders: [
      { id: 'NJ-20261208-002', registerDate: '2026-12-08', signedCustomer: '测试客户2', plateNumber: '京A00002',
        status: '在修', statusRaw: '在修', repairEngineer: '赵维', orderType: '非售后' }
    ],
    unclassifiedOrders: [
      { id: 'NJ-20261208-003', registerDate: '2026-12-08', customerName: '临时客户', vehicleInfo: '',
        status: '待归类', engineer: '赵维', orderType: '待分类' }
    ],
    engineers: ['赵维'], reporters: [], warehouseLogs: [],
    idCounters: { wn: 1, nw: 2, u: 3, wh: 0, njDaily: { date: '20261208', seq: 3 } }
  };
}

function makeH(role, result) {
  const H = loadPage('work-order/index.html', {
    storage: {
      station_mgmt_data: data(),
      af_identity: { name: '赵维', role: role || 'TECHNICIAN', at: '' }
    },
    read: ['APP', 'ME', 'lastStatusNotice'],
    fns: ['afCommit', 'afSetWaitState', 'startUnclassifiedRepair', 'pushStatusNotice', 'retryStatusNotice']
  });
  assert.ok(!H.runError, H.runError && H.runError.message);
  const calls = [];
  H.ctx.DISPATCH_NOTIFY = {
    notifyStatus: function (kind, order, engineer, operator, change, opts) {
      calls.push({ kind, order, engineer, operator, change, opts });
      return Promise.resolve(result || { ok: true, atMatched: true, msg: '提醒已送达' });
    },
    notify: function () { return Promise.resolve({ ok: true, msg: '派单提醒已送达' }); }
  };
  H.calls = calls;
  return H;
}

(async () => {
  console.log('\n== 工程师状态变更推送 ==');
  await ok('工程师开工：状态流转后推送状态更新提醒（非派单）', async () => {
    const H = makeH('TECHNICIAN');
    H.T.afCommit('WN', 'NJ-20261208-001', 'start', { note: '已到场' });
    await tick();
    assert.strictEqual(H.T.APP.warrantyOrders[0].status, '在修');
    assert.strictEqual(H.calls.length, 1);
    const c = H.calls[0];
    assert.strictEqual(c.kind, '保内');
    assert.strictEqual(c.engineer, '赵维');
    assert.strictEqual(c.operator, '赵维');
    assert.strictEqual(c.change.from, '未开工');
    assert.strictEqual(c.change.to, '在修');
    assert.strictEqual(c.change.label, '开始维修');
    assert.strictEqual(c.change.note, '已到场');
  });
  await ok('设置/取消等待状态也推送', async () => {
    const H = makeH('TECHNICIAN');
    H.T.afSetWaitState('NW', 'NJ-20261208-002', '等待配件到货');
    await tick();
    assert.strictEqual(H.calls.length, 1);
    assert.strictEqual(H.calls[0].change.label, '设置等待状态');
    assert.ok(H.calls[0].change.to.indexOf('等待配件到货') >= 0);
    H.T.afSetWaitState('NW', 'NJ-20261208-002', '');
    await tick();
    assert.strictEqual(H.calls.length, 2);
    assert.strictEqual(H.calls[1].change.label, '取消等待状态');
  });
  await ok('待分类直接开工改为状态提醒，不再发派单提醒', async () => {
    const H = makeH('TECHNICIAN');
    let dispatchCalls = 0;
    H.ctx.DISPATCH_NOTIFY.notify = function () { dispatchCalls++; return Promise.resolve({ ok: true }); };
    H.T.startUnclassifiedRepair('NJ-20261208-003');
    await tick();
    assert.strictEqual(H.T.APP.unclassifiedOrders[0].status, '在修');
    assert.strictEqual(H.calls.length, 1);
    assert.strictEqual(H.calls[0].kind, '待分类');
    assert.strictEqual(H.calls[0].change.to, '在修');
    assert.strictEqual(dispatchCalls, 0);
  });
  await ok('推送失败不回滚工单状态', async () => {
    const H = makeH('TECHNICIAN', { ok: false, msg: '模拟钉钉失败' });
    H.T.afCommit('WN', 'NJ-20261208-001', 'start', { note: '' });
    await tick();
    assert.strictEqual(H.T.APP.warrantyOrders[0].status, '在修');
    assert.strictEqual(H.calls.length, 1);
    assert.ok(H.T.lastStatusNotice, '失败后应保留重试上下文');
  });
  await ok('重试提醒带 force 跳过去重', async () => {
    const H = makeH('TECHNICIAN', { ok: false, msg: '模拟失败' });
    H.T.afCommit('WN', 'NJ-20261208-001', 'start', { note: '' });
    await tick();
    H.T.retryStatusNotice();
    await tick();
    assert.strictEqual(H.calls.length, 2);
    assert.strictEqual(H.calls[1].opts.force, true);
  });

  console.log('\n== 非工程师不推送 ==');
  await ok('调度员开工不推状态提醒，避免群里刷屏', async () => {
    const H = makeH('DISPATCHER');
    H.T.afCommit('WN', 'NJ-20261208-001', 'start', { note: '' });
    await tick();
    assert.strictEqual(H.T.APP.warrantyOrders[0].status, '在修');
    assert.strictEqual(H.calls.length, 0);
  });
  await ok('质检员终检通过不推状态提醒', async () => {
    const H = loadPage('work-order/index.html', {
      storage: {
        station_mgmt_data: Object.assign(data(), {
          warrantyOrders: [Object.assign(data().warrantyOrders[0], {
            status: '待质检终检', statusRaw: '待质检终检',
            qc: { self: { name: '赵维', templateVersion: 'v1', qc: { items: [], insulationMohm: '1', capacityRecoveryPct: '96', voltageDrop72hMv: '1' } } }
          })]
        }),
        af_identity: { name: '质检员', role: 'QUALITY_INSPECTOR', at: '' }
      },
      read: ['APP'], fns: ['afCommit']
    });
    assert.ok(!H.runError, H.runError && H.runError.message);
    let called = 0;
    H.ctx.DISPATCH_NOTIFY = { notifyStatus: () => { called++; return Promise.resolve({ ok: true }); } };
    H.T.afCommit('WN', 'NJ-20261208-001', 'final_pass', { note: '' });
    await tick();
    assert.strictEqual(H.T.APP.warrantyOrders[0].status, '已竣工');
    assert.strictEqual(called, 0);
  });

  console.log('\n----------------------------------------');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAIL 状态提醒测试 -> ' + e.stack); process.exit(1); });
