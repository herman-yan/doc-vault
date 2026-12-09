// 本轮界面改造单测：node assets/ui-flow-2.test.cjs
const assert = require('assert');
const { loadPage } = require('./page-harness.cjs');

let pass = 0, fail = 0;
async function ok(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

function seed(role, name) {
  return {
    station_mgmt_data: {
      warrantyOrders: [
        { id: 'WN-U001', registerDate: '2026-11-20', customerName: '测试客户', barcode: '123456789012',
          vehicleInfo: '123456789012', faultDesc: '检修', status: '未派工', engineer: '', platformNote: '待派单先联系客户' },
        { id: 'WN-U004', registerDate: '2026-11-19', customerName: '已终止客户', barcode: '123456789015',
          vehicleInfo: '123456789015', faultDesc: '终止单', status: '已终止', engineer: '', platformNote: '终止单不应露出' },
        { id: 'WN-U002', registerDate: '2026-11-20', customerName: '测试客户2', barcode: '123456789013',
          vehicleInfo: '123456789013', faultDesc: '在修工单', status: '在修', engineer: '刘珍',
          platformNote: '中台交代：先做绝缘测试' },
        { id: 'WN-U003', registerDate: '2026-11-20', customerName: '测试客户3', barcode: '123456789014',
          vehicleInfo: '123456789014', faultDesc: '待终检', status: '待质检终检', engineer: '刘珍',
          qc: { self: { name: '罗永豪', qc: {} } } }
      ],
      nonWarrantyOrders: [], unclassifiedOrders: [],
      engineers: ['刘珍', '罗永豪', '张峻'], reporters: ['王鹏'], warehouseLogs: [],
      idCounters: { wn: 3, nw: 0, u: 0, wh: 0 }
    },
    af_identity: { name: name || '刘珍', role: role, at: '' }
  };
}

const HANDLES = {
  read: ['APP', 'ME'],
  fns: ['renderAllOrders', 'renderAcceptedPending', 'renderUnassigned', 'afUnassignedOrders', 'afAllOrders',
    'afActionButtons', 'openEngineerNote', 'saveEngineerNote', 'afOpenQcModal',
    'openTransferRequest', 'submitTransferRequest', 'afPendingTransfers',
    'openTransferDecision', 'confirmTransferDecision', 'afFindOrder', 'settleWarranty',
    'addSettleWorkerRow', 'afNoteEntries', 'openAllNotes', 'openOrderDetail',
    'openWarrantyForm', 'saveWarranty', 'confirmSettleWarranty',
    'afWarranty', 'renderAllRows', 'viewWarranty']
};

(async () => {
  console.log('\n== 待跟进区 ==');
  const D = loadPage('work-order/index.html', Object.assign({ storage: seed('DISPATCHER', '王鹏') }, HANDLES));
  assert.ok(!D.runError, D.runError && D.runError.message);
  D.ctx.DISPATCH_NOTIFY = { notify: () => Promise.resolve({ ok: true }), sendDigest: () => Promise.resolve({ ok: true }) };

  await ok('工程师为空的工单单独露出', () => {
    const list = D.T.afUnassignedOrders();
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].o.id, 'WN-U001');
    const html = D.T.renderAllOrders();
    assert.ok(html.indexOf('未派工（工程师为空）') >= 0);
    assert.ok(html.indexOf('WN-U001') >= 0);
  });
  await ok('待跟进卡片展示中台备注', () => {
    const html = D.T.renderAcceptedPending(D.T.afAllOrders().filter(x => x.o.id === 'WN-U002'));
    assert.ok(html.indexOf('中台备注：中台交代：先做绝缘测试') >= 0);
  });
  await ok('未派工卡片展示备注且不再露出已终止单', () => {
    const html = D.T.renderUnassigned(D.T.afUnassignedOrders());
    assert.ok(html.indexOf('中台备注：待派单先联系客户') >= 0, '未派工卡片缺备注');
    assert.ok(html.indexOf('WN-U004') < 0, '已终止单仍出现在待派区');
    assert.strictEqual(D.T.afUnassignedOrders().filter(x => x.o.status === '已终止').length, 0);
  });
  await ok('新建工单可填写备注并保存', () => {
    D.T.openWarrantyForm();
    D.setInput('f_wn_customerName', '备注测试客户');
    D.setInput('f_wn_faultDesc', '建单时填写备注');
    D.setInput('f_wn_platformNote', '建单备注：等待客户确认时间');
    D.T.saveWarranty('');
    const created = D.T.APP.warrantyOrders.find(o => o.customerName === '备注测试客户');
    assert.ok(created, '未创建新单');
    assert.strictEqual(created.platformNote, '建单备注：等待客户确认时间');
  });

  console.log('\n== 在修与自检 ==');
  const T = loadPage('work-order/index.html', Object.assign({ storage: seed('TECHNICIAN', '刘珍') }, HANDLES));
  assert.ok(!T.runError, T.runError && T.runError.message);
  T.ctx.DISPATCH_NOTIFY = { notify: () => Promise.resolve({ ok: true }) };

  await ok('在修状态新增工程师备注与申请协同按钮', () => {
    const html = T.T.afActionButtons('WN', T.T.afFindOrder('WN', 'WN-U002'));
    assert.ok(html.indexOf('工程师备注') >= 0);
    assert.ok(html.indexOf('申请协同') >= 0);
  });
  await ok('工程师备注可保存并留痕', () => {
    T.T.openEngineerNote('WN', 'WN-U002');
    T.setInput('eng_note_text', '剩余均衡工序未完成');
    T.T.saveEngineerNote('WN', 'WN-U002');
    const o = T.T.afFindOrder('WN', 'WN-U002');
    assert.strictEqual(o.engineerProgressNote, '剩余均衡工序未完成');
    assert.ok(o.audit.some(a => a.action === 'engineer_note'));
  });
  await ok('自检弹窗不再出现工程师产值', () => {
    T.T.afOpenQcModal('WN', 'WN-U002');
    const html = T.get('modalContent').innerHTML;
    assert.ok(html.indexOf('comp_output') < 0);
    assert.ok(html.indexOf('工程师产值') < 0);
  });

  console.log('\n== 终检通过 ==');
  const A = loadPage('work-order/index.html', Object.assign({ storage: seed('ADMIN', '赵轩') }, HANDLES));
  assert.ok(!A.runError, A.runError && A.runError.message);
  A.ctx.DISPATCH_NOTIFY = { notify: () => Promise.resolve({ ok: true }) };
  await ok('管理员在待质检终检状态可见通过按钮', () => {
    const html = A.T.afActionButtons('WN', A.T.afFindOrder('WN', 'WN-U003'));
    assert.ok(html.indexOf('终检通过') >= 0, '缺少通过按钮：' + html);
    assert.ok(html.indexOf('技术否决') >= 0);
  });

  console.log('\n== 双工程师协同 ==');
  await ok('工程师提交协同申请（接手人+原因必填）', () => {
    T.T.openTransferRequest('WN', 'WN-U002');
    T.setInput('tr_to', '罗永豪');
    T.setInput('tr_reason', '本人需支援其他站点');
    T.T.submitTransferRequest('WN', 'WN-U002');
    const reqs = T.T.afPendingTransfers();
    assert.strictEqual(reqs.length, 1);
    assert.strictEqual(reqs[0].o.id, 'WN-U002');
    assert.strictEqual(reqs[0].req.to, '罗永豪');
    assert.strictEqual(T.T.afFindOrder('WN', 'WN-U002').transferRequests[0].status, '待审批');
  });
  await ok('同页审批：批准后两人共同展示', async () => {
    T.T.ME.role = 'ADMIN';
    T.T.ME.name = '赵轩';
    const reqId = T.T.afPendingTransfers()[0].req.id;
    T.T.openTransferDecision('WN', 'WN-U002', reqId, true);
    T.setInput('tr_decision_note', '同意');
    T.T.confirmTransferDecision('WN', 'WN-U002', reqId, true);
    await Promise.resolve();
    const o = T.T.afFindOrder('WN', 'WN-U002');
    assert.strictEqual(o.engineer, '刘珍', '主修被改动');
    assert.strictEqual(JSON.stringify(o.coEngineers), '["罗永豪"]');
    assert.strictEqual(o.transferRequests[0].status, '已批准');
    const html = T.T.renderAllRows([{ o: o, kind: 'WN', cat: '保内' }]);
    assert.ok(html.indexOf('刘珍 + 罗永豪') >= 0, '列表未展示两位工程师');
    assert.ok(o.audit.some(a => a.action === 'transfer_approve'));
  });
  await ok('协同工程师本人可见该工单', () => {
    T.T.ME.role = 'TECHNICIAN';
    T.T.ME.name = '罗永豪';
    assert.ok(T.T.afWarranty().some(o => o.id === 'WN-U002'), '协同工程师看不到工单');
  });
  await ok('驳回协同申请不加入工程师', () => {
    T.T.ME.role = 'TECHNICIAN';
    T.T.ME.name = '刘珍';
    T.T.openTransferRequest('WN', 'WN-U002');
    T.setInput('tr_to', '张峻');
    T.setInput('tr_reason', '第二人申请');
    T.T.submitTransferRequest('WN', 'WN-U002');
    T.T.ME.role = 'ADMIN';
    const reqId = T.T.afPendingTransfers()[0].req.id;
    T.T.openTransferDecision('WN', 'WN-U002', reqId, false);
    T.setInput('tr_decision_note', '人手不足');
    T.T.confirmTransferDecision('WN', 'WN-U002', reqId, false);
    const o = T.T.afFindOrder('WN', 'WN-U002');
    assert.strictEqual(JSON.stringify(o.coEngineers), '["罗永豪"]');
    assert.strictEqual(o.transferRequests[0].status, '已驳回');
  });

  console.log('\n== 报单步骤 ==');
  await ok('报单弹窗默认一组工程师，点+可追加', () => {
    A.T.settleWarranty('WN-U003');
    let html = A.get('modalContent').innerHTML;
    assert.ok(html.indexOf('报单 - WN-U003') >= 0, '标题未改为报单');
    assert.ok(html.indexOf('确认报单') >= 0, '按钮未改为确认报单');
    assert.ok(html.indexOf('settle_gssOrderNo') >= 0);
    assert.ok(html.indexOf('settle_reporter') >= 0);
    assert.ok(html.indexOf('settle_worker_0') >= 0, '缺默认第一组');
    assert.ok(html.indexOf('settle_worker_1') < 0, '默认不应直接出现第二组');
    assert.ok(html.indexOf('addSettleWorkerRow') >= 0, '缺少+追加按钮');
    assert.ok(html.indexOf('settle_totalFee') < 0, '总费用仍在录入');
    assert.ok(html.indexOf('settle_outAmt') < 0, '保外成交金额仍在录入');
    A.T.addSettleWorkerRow('WN-U003');
    html = A.get('modalContent').innerHTML;
    assert.ok(html.indexOf('settle_worker_1') >= 0, '+后未出现第二组');
    assert.ok(html.indexOf('removeSettleWorkerRow') >= 0, '新增组缺删除入口');
  });
  await ok('报单保存追加的工程师数据并把状态改为已报单', () => {
    const o = A.T.afFindOrder('WN', 'WN-U003');
    o.status = '已竣工';
    A.setInput('settle_worker_0', '刘珍');
    A.setInput('settle_hours_0', '3.5');
    A.setInput('settle_mileage_0', '120');
    A.setInput('settle_worker_1', '罗永豪');
    A.setInput('settle_hours_1', '2');
    A.setInput('settle_mileage_1', '80');
    A.setInput('settle_gssFee', '9000');
    A.T.confirmSettleWarranty('WN-U003');
    assert.strictEqual(o.status, '已报单', '状态未改名');
    assert.strictEqual(o.settleWorkers.length, 2);
    assert.strictEqual(o.settleWorkers[0].hours, '3.5');
    assert.strictEqual(o.settleWorkers[1].mileage, '80');
    assert.strictEqual(o.gssFee, '9000');
  });
  await ok('旧状态已结算在列表里按当前流程显示已报单', () => {
    const legacy = A.T.afFindOrder('WN', 'WN-U004');
    legacy.status = '已结算';
    const html = A.T.renderAllRows(A.T.afAllOrders().filter(x => x.o.id === 'WN-U004'));
    assert.ok(html.indexOf('已报单') >= 0, '未显示归一后的当前状态');
    assert.ok(html.indexOf('已结算') < 0, '仍显示导入原状态');
    assert.ok(html.indexOf('原「已结算」') < 0, '仍显示归一提示');
    legacy.status = '已终止';
  });

  console.log('\n----------------------------------------');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('FAIL -> ' + e.stack);
  process.exit(1);
});
