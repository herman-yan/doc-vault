/*
 * 建单 / 编辑弹窗与待归类操作列回归：
 * ① 新建标题不再带「保内」，工单类型默认待分类；
 * ② 待归类行只显示一个「指定类型」按钮，动作收敛到弹窗；
 * ③ 编辑未分类复用建单完整表单；
 * ④ 反复打开弹窗时滚动位置归零，不再出现「只显示下半段」。
 */
const fs = require('fs');
const path = require('path');
const { loadPage, group, ok, report } = require('./page-harness.cjs');

const seed = {
  station_mgmt_data: {
    warrantyOrders: [],
    nonWarrantyOrders: [],
    unclassifiedOrders: [{
      id: 'U-000004', registerDate: '2026-12-01', customerName: '第四环烂尾', vehicleInfo: 'asdfasdgdafga',
      faultDesc: '上门维修', status: '待归类', orderType: '待分类', repairType: '乘用车', platformNote: '建单登记为待分类'
    }],
    engineers: ['刘晓'], reporters: ['王鹏'], warehouseLogs: [], idCounters: { wn: 0, nw: 0, u: 4 }
  },
  af_identity: { name: '王鹏', role: 'ADMIN', at: '' }
};

(async () => {
  const H = {
    read: ['APP', 'ME'],
    write: ['ME'],
    fns: ['openWarrantyForm', 'openUnclassifiedForm', 'openSpecifyTypeDialog', 'renderAllRows', 'afAllOrders', 'showModal', 'closeModal']
  };
  const { T, get } = loadPage('work-order/index.html', Object.assign({ storage: seed }, H));

  group('1. 新建工单表单');
  T.openWarrantyForm();
  let html = get('modalContent').innerHTML || '';
  ok('标题为「新建工单」', html.indexOf('新建工单') >= 0);
  ok('标题不再写「新建保内工单」', html.indexOf('新建保内工单') < 0);
  ok('工单类型默认选中待分类', /<option value="待分类"[^>]*selected/.test(html));
  ok('新建时提示默认待分类', html.indexOf('默认待分类') >= 0);
  ok('保留完整上门服务信息区', html.indexOf('上门服务信息') >= 0);
  ok('保留派单信息区', html.indexOf('派单信息') >= 0);

  group('2. 待归类操作列收敛');
  const rows = T.renderAllRows(T.afAllOrders().filter(x => x.kind === 'U'));
  ok('派工按钮优先于指定类型', rows.indexOf('openUnclassifiedDispatchDialog') >= 0 &&
    rows.indexOf('openUnclassifiedDispatchDialog') < rows.indexOf('openSpecifyTypeDialog'));
  ok('派工是主按钮，指定类型是次按钮', /btn btn-sm btn-primary" onclick="openUnclassifiedDispatchDialog/.test(rows) &&
    /btn btn-sm btn-outline" onclick="openSpecifyTypeDialog/.test(rows));
  ok('只显示一个指定类型按钮', (rows.match(/指定类型/g) || []).length === 1);
  ok('列表不再直接显示归类保内', rows.indexOf('归类保内') < 0);
  ok('列表不再直接显示归类保外', rows.indexOf('归类保外') < 0);
  ok('列表不再直接显示免报价派工', rows.indexOf('保外·免报价派工') < 0);

  group('3. 指定类型弹窗保留全部动作');
  T.openSpecifyTypeDialog('U-000004');
  html = get('modalContent').innerHTML || '';
  ok('弹窗标题为指定工单类型', html.indexOf('指定工单类型') >= 0);
  ok('弹窗内含编辑工单信息', html.indexOf('编辑工单信息') >= 0);
  ok('弹窗内含归类保内/保外', html.indexOf('归类保内') >= 0 && html.indexOf('归类保外') >= 0);
  ok('管理员可见免报价派工', html.indexOf('保外·免报价派工') >= 0);

  group('4. 编辑复用完整表单');
  T.openUnclassifiedForm('U-000004');
  html = get('modalContent').innerHTML || '';
  ok('编辑标题带工单号', html.indexOf('编辑未分类工单 - U-000004') >= 0);
  ok('编辑页与新建页字段一致：基本信息', html.indexOf('基本信息') >= 0);
  ok('编辑页与新建页字段一致：上门服务信息', html.indexOf('上门服务信息') >= 0);
  ok('编辑页与新建页字段一致：派单信息', html.indexOf('派单信息') >= 0);
  ok('编辑页回填客户', html.indexOf('第四环烂尾') >= 0);
  ok('编辑页回填故障描述', html.indexOf('上门维修') >= 0);

  group('5. 弹窗滚动位置归零');
  const content = get('modalContent'), overlay = get('modalOverlay');
  content.scrollTop = 320; overlay.scrollTop = 120;
  T.showModal('<div>reopened</div>');
  ok('重新打开弹窗后内容滚动归零', content.scrollTop === 0);
  ok('重新打开弹窗后遮罩滚动归零', overlay.scrollTop === 0);
  content.scrollTop = 220;
  T.closeModal();
  ok('关闭弹窗后内容滚动归零', content.scrollTop === 0);

  group('6. 弹窗防误关');
  const source = fs.readFileSync(path.join(__dirname, '..', 'work-order', 'index.html'), 'utf8');
  ok('空白遮罩没有绑定关闭事件', !/modalOverlay['"]\)\.addEventListener\(['"]click/.test(source));
  ok('Esc 不再关闭工单弹窗', !/e\.key\s*===\s*['"]Escape['"][\s\S]{0,120}closeModal/.test(source));
  ok('右上角叉号与底部取消仍显式调用关闭', source.indexOf('class="modal-close" onclick="closeModal()"') >= 0 &&
    source.indexOf('class="btn btn-outline" onclick="closeModal()"') >= 0);

  const failed = report('create/edit modal');
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
