/*
 * 待分类工单「开始维修」回归：
 * ① 已派工程师的待归类单操作列外露「开始维修」，优先于「指定类型」；
 * ② 开始维修只推进状态到「在修」，类型仍待分类、仍留未分类台账；
 * ③ 权限：只读岗位不可见；技师只能操作本人参与的单；未派工不可开工；
 * ④ 开始维修后补设类型，归入台账时保留「在修」，不再二次派工；
 * ⑤ 详情编辑已开工单不再打回「待归类」。
 * 运行：node assets/unclassified-start.test.cjs
 */
const { loadPage, group, ok, report } = require('./page-harness.cjs');

const HANDLES = {
  read: ['APP', 'ME', 'lastDispatchNotice', 'lastStatusNotice'],
  write: ['ME'],
  fns: [
    'afAllOrders', 'renderAllRows', 'afCanSkipQuote', 'afCanEditStatus',
    'startUnclassifiedRepair', 'openOrderDetail', 'saveUnclassifiedFull',
    'classifyUnclassified', 'showModal', 'closeModal'
  ]
};

const seed = {
  station_mgmt_data: {
    warrantyOrders: [],
    nonWarrantyOrders: [],
    unclassifiedOrders: [
      { id: 'U-000001', registerDate: '2026-12-01', customerName: '未派工客户', vehicleInfo: '京C00001',
        faultDesc: '还没派人', status: '待归类', orderType: '待分类', category: '未分类', repairType: '乘用车' },
      { id: 'U-000002', registerDate: '2026-12-02', customerName: '已派工客户', vehicleInfo: '京C00002',
        faultDesc: '类型待定', status: '待归类', orderType: '待分类', category: '未分类', repairType: '乘用车', engineer: '杨国志' },
      { id: 'U-000003', registerDate: '2026-12-03', customerName: '他人单客户', vehicleInfo: '京C00003',
        faultDesc: '别人的单', status: '待归类', orderType: '待分类', category: '未分类', repairType: '乘用车', engineer: '刘晓' },
      { id: 'U-000004', registerDate: '2026-12-04', customerName: '本人待开工客户', vehicleInfo: '京C00004',
        faultDesc: '本人待开工', status: '待归类', orderType: '待分类', category: '未分类', repairType: '乘用车', engineer: '杨国志' }
    ],
    engineers: ['杨国志', '刘晓', '赵轩'], reporters: [], warehouseLogs: [],
    idCounters: { wn: 0, nw: 0, u: 4 }
  },
  af_identity: { name: '王鹏', role: 'ADMIN', at: '' }
};

(async () => {
  const { T, get, setInput } = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));
  ok('页面脚本在伪 DOM 中完整跑通', !!T.APP && !!T.renderAllRows, T.runError ? String(T.runError) : '');

  // 按编号切出单条工单的行，避免多行按钮互相干扰。
  function rowOf(html, id) {
    const parts = html.split('<tr>');
    return parts.find(p => p.indexOf('>' + id + '<') >= 0) || '';
  }

  group('1. 操作列：开始维修优先于指定类型');
  const rows = T.renderAllRows(T.afAllOrders().filter(x => x.kind === 'U'));
  const rowOwn = rowOf(rows, 'U-000002');
  ok('已派工单显示开始维修', rowOwn.indexOf('startUnclassifiedRepair') >= 0);
  ok('开始维修在指定类型之前',
    rowOwn.indexOf('startUnclassifiedRepair') >= 0 &&
    rowOwn.indexOf('openSpecifyTypeDialog') >= 0 &&
    rowOwn.indexOf('startUnclassifiedRepair') < rowOwn.indexOf('openSpecifyTypeDialog'));
  ok('开始维修为主按钮', /btn btn-sm btn-primary" onclick="startUnclassifiedRepair/.test(rowOwn));
  ok('未派工单不显示开始维修', rowOf(rows, 'U-000001').indexOf('startUnclassifiedRepair') < 0);

  group('2. 管理员开始维修：状态在修，类型仍待分类');
  T.startUnclassifiedRepair('U-000002');
  const u2 = T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
  ok('状态推进到在修', u2.status === '在修');
  ok('工单类型仍待分类', u2.orderType === '待分类' && u2.category === '未分类');
  ok('仍留在未分类台账', T.APP.warrantyOrders.length === 0 && T.APP.nonWarrantyOrders.length === 0);
  ok('写入 start 留痕', u2.audit.some(a => a.action === 'start' && /开始维修/.test(a.note || '')));
  ok('触发状态更新钉钉提醒且走 U 通道', !!T.lastStatusNotice && T.lastStatusNotice.kind === 'U' && T.lastStatusNotice.to === '在修');
  const rows2 = T.renderAllRows(T.afAllOrders().filter(x => x.kind === 'U'));
  ok('开始维修后该单不再显示开始维修按钮', rowOf(rows2, 'U-000002').indexOf('startUnclassifiedRepair') < 0);

  group('3. 权限门控');
  let blocked = false;
  T.startUnclassifiedRepair('U-000002');
  ok('重复开工被拒绝，状态仍为在修', T.APP.unclassifiedOrders.find(o => o.id === 'U-000002').status === '在修');
  T.ME = { name: '刘珍', role: 'READONLY' };
  const roRows = T.renderAllRows(T.afAllOrders().filter(x => x.kind === 'U'));
  ok('只读岗位不显示开始维修', roRows.indexOf('startUnclassifiedRepair') < 0);
  T.startUnclassifiedRepair('U-000001');
  ok('只读岗位直接调用被拒绝', T.APP.unclassifiedOrders.find(o => o.id === 'U-000001').status === '待归类');
  T.ME = { name: '杨国志', role: 'TECHNICIAN' };
  const techRows = T.renderAllRows(T.afAllOrders().filter(x => x.kind === 'U'));
  ok('技师看到本人单的开始维修', rowOf(techRows, 'U-000004').indexOf('startUnclassifiedRepair') >= 0);
  ok('技师看不到他人单的开始维修', rowOf(techRows, 'U-000003').indexOf('startUnclassifiedRepair') < 0);
  T.startUnclassifiedRepair('U-000001');
  ok('技师不能给未派工单开工', T.APP.unclassifiedOrders.find(o => o.id === 'U-000001').status === '待归类');
  T.ME = { name: '王鹏', role: 'ADMIN' };

  group('4. 在修后补设类型：归入台账保留在修');
  T.openOrderDetail('U', 'U-000002');
  setInput('f_wn_customerName', '已派工客户');
  setInput('f_wn_faultDesc', '类型待定');
  setInput('f_wn_engineer', '杨国志');
  setInput('f_wn_orderType', '保内');
  T.saveUnclassifiedFull('U-000002');
  const moved = T.APP.warrantyOrders.find(o => o.customerName === '已派工客户');
  ok('在修单补类型后进入保内台账', !!moved);
  ok('归入台账后状态保留在修', moved && moved.status === '在修');
  ok('工程师保留', moved && moved.engineer === '杨国志');
  ok('不在未分类台账', !T.APP.unclassifiedOrders.some(o => o.id === 'U-000002'));

  group('5. 详情编辑已开工单不打回待归类');
  T.ME = { name: '王鹏', role: 'ADMIN' };
  const u3 = T.APP.unclassifiedOrders.find(o => o.id === 'U-000003');
  u3.status = '在修';
  T.openOrderDetail('U', 'U-000003');
  setInput('f_wn_customerName', '他人单客户');
  setInput('f_wn_faultDesc', '别人的单');
  setInput('f_wn_engineer', '刘晓');
  setInput('f_wn_orderType', '待分类');
  T.saveUnclassifiedFull('U-000003');
  ok('编辑后仍在修', T.APP.unclassifiedOrders.find(o => o.id === 'U-000003').status === '在修');

  const failed = report('unclassified start repair');
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
