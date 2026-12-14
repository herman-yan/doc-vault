// 上门服务信息字段 + 钉钉填写链接落地页单测：node assets/site-fields.test.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { loadPage } = require('./page-harness.cjs');

let pass = 0, fail = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

const seed = {
  station_mgmt_data: {
    warrantyOrders: [
      { id: 'WN-000001', registerDate: '2026-11-10', customerName: '北京奔驰', vehicleInfo: '京A00001', faultDesc: '检测', status: '未派工' }
    ],
    nonWarrantyOrders: [
      { id: 'NW-000001', requestDate: '2026-11-12', signedCustomer: '理想来广营', plateNumber: '京B00001', faultDesc: '电池包', status: '待客户确认' }
    ],
    unclassifiedOrders: [
      { id: 'U-000001', customerName: '来源不明客户', vehicleInfo: '京C00001', faultDesc: '未识别行', status: '待归类' }
    ],
    engineers: ['刘珍', '罗永豪'], reporters: ['王鹏'], warehouseLogs: [],
    idCounters: { wn: 1, nw: 1, u: 1, wh: 0 }
  },
  af_identity: { name: '赵轩', role: 'ADMIN', at: '' }
};
const HANDLES = {
  read: ['APP', 'ME'], write: ['ME'],
  fns: ['siteFieldsHtml', 'readSiteFields', 'siteFieldsDetailHtml', 'SITE_INFO_FIELDS',
    'openWarrantyForm', 'saveWarranty', 'openNonWarrantyForm', 'saveNonWarranty',
    'openUnclassifiedForm', 'saveUnclassified', 'viewWarranty', 'viewNonWarranty',
    'afOpenLinkedOrder', 'afToggleMenu', 'afCloseMenu', 'afToggleSidebar', 'afSetSidebarCollapsed', 'switchPage', 'afCanEnter']
};

const { els, T, runError, get, ctx } = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));
// 页面运行在浏览器里会有 URLSearchParams；测试沙箱补上以便验证深链
ctx.URLSearchParams = URLSearchParams;
ok('页面无运行错误且字段清单完整', () => {
  assert.ok(!runError, runError && runError.message);
  const keys = T.SITE_INFO_FIELDS.map(f => f.key);
  ['planVisitTime', 'serviceAddress', 'plateNumber', 'vehicleModel', 'repairSource']
    .forEach(k => assert.ok(keys.indexOf(k) >= 0, '字段清单缺 ' + k));
  assert.ok(keys.indexOf('contactPerson') < 0 && keys.indexOf('contactPhone') < 0,
    '客户联系人/联系电话已统一到基本信息，不应再出现在上门信息字段清单');
});

ok('保内表单渲染全部上门服务字段且标注选填', () => {
  T.openWarrantyForm('WN-000001');
  const html = els.get('modalContent').innerHTML || '';
  ['上门服务信息', '计划上门时间', '上门服务地址', '车牌号', '车辆型号', '报修来源']
    .forEach(k => assert.ok(html.indexOf(k) >= 0, '保内表单缺 ' + k));
  assert.ok(html.indexOf('客户联系人') < 0 && html.indexOf('联系电话') < 0, '上门信息不应重复联系人/电话');
  ['f_wn_planVisitTime', 'f_wn_serviceAddress', 'f_wn_plateNumber', 'f_wn_vehicleModel', 'f_wn_repairSource']
    .forEach(id => assert.ok(html.indexOf('id="' + id + '"') >= 0, '保内表单缺 input ' + id));
  assert.ok(html.indexOf('选填') >= 0, '未标注选填');
  const srcInput = html.match(/<input[^>]*id="f_wn_repairSource"[^>]*>/);
  assert.ok(srcInput, '报修来源应为文本输入框');
  assert.ok(srcInput[0].indexOf('type="text"') >= 0, '报修来源 type 应为 text');
  assert.ok(html.indexOf('<select class="form-select" id="f_wn_repairSource"') < 0, '报修来源不应再是下拉框');
});

ok('报修来源为文本输入且可填写枚举外内容', () => {
  T.openWarrantyForm();
  T.ME = { name: '赵轩', role: 'ADMIN' };
  get('f_wn_customerName').value = '文本来源客户';
  get('f_wn_faultDesc').value = '故障';
  get('f_wn_repairSource').value = '朋友介绍/门店二维码';
  T.saveWarranty('');
  const o = T.APP.warrantyOrders[T.APP.warrantyOrders.length - 1];
  assert.strictEqual(o.repairSource, '朋友介绍/门店二维码');
  T.openWarrantyForm(o.id);
  assert.strictEqual(get('f_wn_repairSource').value, '朋友介绍/门店二维码');
});

ok('保外表单渲染字段（车牌号沿用原字段不重复）', () => {
  T.openNonWarrantyForm('NW-000001');
  const html = els.get('modalContent').innerHTML || '';
  ['上门服务信息', '计划上门时间', '上门服务地址', '车辆型号', '报修来源']
    .forEach(k => assert.ok(html.indexOf(k) >= 0, '保外表单缺 ' + k));
  assert.ok(html.indexOf('客户联系人') < 0 && html.indexOf('联系电话') < 0, '保外上门信息不应重复联系人/电话');
  const plateCount = (html.match(/id="f_nw_plateNumber"/g) || []).length;
  assert.strictEqual(plateCount, 1, '车牌号字段应只有一处，实际 ' + plateCount);
});

ok('未分类表单渲染全部上门服务字段', () => {
  T.openUnclassifiedForm('U-000001');
  const html = els.get('modalContent').innerHTML || '';
  ['上门服务信息', '计划上门时间', '报修来源']
    .forEach(k => assert.ok(html.indexOf(k) >= 0, '未分类表单缺 ' + k));
});

ok('保内新建保存时写入全部选填字段', () => {
  T.openWarrantyForm();
  T.ME = { name: '赵轩', role: 'ADMIN' };
  const set = (id, v) => { get(id).value = v; };
  set('f_wn_customerName', '新客户');
  set('f_wn_faultDesc', '故障');
  set('f_wn_planVisitTime', '2026-12-03T09:30');
  set('f_wn_serviceAddress', '北京市朝阳区 XX 路 1 号');
  set('f_wn_plateNumber', '京D88888');
  set('f_wn_vehicleModel', '极氪 001');
  set('f_wn_contact', '王先生 13800000000');   // 联系人姓名/电话统一在基本信息一次录入
  set('f_wn_repairSource', '客户来电');
  T.saveWarranty('');
  const o = T.APP.warrantyOrders[T.APP.warrantyOrders.length - 1];
  assert.strictEqual(o.planVisitTime, '2026-12-03T09:30');
  assert.strictEqual(o.serviceAddress, '北京市朝阳区 XX 路 1 号');
  assert.strictEqual(o.plateNumber, '京D88888');
  assert.strictEqual(o.vehicleModel, '极氪 001');
  assert.strictEqual(o.contact, '王先生 13800000000');
  assert.strictEqual(o.repairSource, '客户来电');
  assert.strictEqual(o.contactPerson, undefined, '上门信息不应再写入 contactPerson');
  assert.strictEqual(o.contactPhone, undefined, '上门信息不应再写入 contactPhone');
});

ok('编辑保内表单回填已保存的字段', () => {
  const o = T.APP.warrantyOrders[T.APP.warrantyOrders.length - 1];
  T.openWarrantyForm(o.id);
  assert.strictEqual(get('f_wn_plateNumber').value, '京D88888');
  assert.strictEqual(get('f_wn_contact').value, '王先生 13800000000');
  assert.strictEqual(get('f_wn_repairSource').value, '客户来电');
});

ok('保内详情展示上门服务信息并把时间 T 换成空格', () => {
  const o = T.APP.warrantyOrders[T.APP.warrantyOrders.length - 1];
  T.viewWarranty(o.id);
  const html = els.get('modalContent').innerHTML || '';
  assert.ok(html.indexOf('上门服务信息') >= 0);
  assert.ok(html.indexOf('2026-12-03 09:30') >= 0);
  assert.ok(html.indexOf('京D88888') >= 0);
  assert.ok(html.indexOf('王先生') >= 0);
});

ok('老单据没有这些字段时详情不渲染上门服务区块', () => {
  T.viewWarranty('WN-000001');
  const html = els.get('modalContent').innerHTML || '';
  assert.ok(html.indexOf('📍 上门服务信息') < 0);
});

ok('readSiteFields 读取已渲染字段的值', () => {
  get('f_ghost_planVisitTime').value = 'NEW';
  const out = T.readSiteFields('ghost', { planVisitTime: 'OLD', other: 'X' });
  assert.strictEqual(out.planVisitTime, 'NEW');
});

ok('深链 ?kind=WN&id=... 自动打开对应工单详情', () => {
  ctx.location.search = '?kind=WN&id=WN-000001';
  const opened = T.afOpenLinkedOrder();
  assert.strictEqual(opened, true);
  const html = els.get('modalContent').innerHTML || '';
  assert.ok(html.indexOf('WN-000001') >= 0 && html.indexOf('工单详情') >= 0);
  ctx.location.search = '';
});

ok('深链 id 不在本机时返回 false 而不误开其它单', () => {
  ctx.location.search = '?kind=WN&id=NOT-EXIST';
  const opened = T.afOpenLinkedOrder();
  assert.strictEqual(opened, false);
  ctx.location.search = '';
});

ok('无查询参数时深链不做任何事', () => {
  ctx.location.search = '';
  assert.strictEqual(T.afOpenLinkedOrder(), false);
});

ok('侧栏默认折叠，电脑手机共用按钮可展开收起', () => {
  assert.ok(ctx.document.body.classList.contains('sidebar-collapsed'));
  assert.strictEqual(get('sidebarCollapseToggle').title, '展开控制栏');
  T.afToggleSidebar();
  assert.ok(!ctx.document.body.classList.contains('sidebar-collapsed'));
  assert.ok(els.get('appSidebar').classList.contains('open'));
  assert.ok(els.get('sidebarBackdrop').classList.contains('show'));
  assert.strictEqual(get('sidebarCollapseToggle').title, '收起控制栏');
  T.afCloseMenu();
  assert.ok(ctx.document.body.classList.contains('sidebar-collapsed'));
  assert.ok(!els.get('appSidebar').classList.contains('open'));
  assert.ok(!els.get('sidebarBackdrop').classList.contains('show'));
});

ok('旧手机菜单入口复用新折叠逻辑', () => {
  T.afToggleMenu();
  assert.ok(!ctx.document.body.classList.contains('sidebar-collapsed'));
  T.afToggleMenu();
  assert.ok(ctx.document.body.classList.contains('sidebar-collapsed'));
});

ok('电脑选菜单保持展开，手机选菜单自动收起', () => {
  ctx.matchMedia = () => ({ matches: false });
  T.afSetSidebarCollapsed(false);
  T.switchPage('dashboard');
  assert.ok(!ctx.document.body.classList.contains('sidebar-collapsed'));
  ctx.matchMedia = () => ({ matches: true });
  T.switchPage('allorders');
  assert.ok(ctx.document.body.classList.contains('sidebar-collapsed'));
  delete ctx.matchMedia;
});

ok('手机折叠为 52px，展开覆盖内容且桌面折叠为 64px', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'work-order', 'index.html'), 'utf8');
  assert.ok(html.includes('--sidebar-collapsed-w: 64px'));
  assert.ok(html.includes('<body class="sidebar-collapsed">'));
  assert.ok(html.includes('body.sidebar-collapsed #identityBar .idp-meta'));
  const a = html.indexOf('@media (max-width: 768px)');
  const b = html.indexOf('@media (min-width: 769px)');
  assert.ok(a >= 0 && b > a);
  const block = html.slice(a, b);
  assert.ok(block.includes('--sidebar-collapsed-w: 52px'));
  assert.ok(block.includes('body.sidebar-collapsed .sidebar { width: 52px'));
  assert.ok(block.includes('body:not(.sidebar-collapsed) .sidebar-backdrop'));
  assert.ok(block.includes('margin-left: 52px'));
  assert.ok(!block.includes('translateX(-100%)'), '不使用整栏位移，保留折叠图标入口');
});

ok('管理员左侧导航始终完整显示', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  ['dashboard', 'report', 'allorders', 'warehouse', 'engineers', 'export', undefined].forEach(p => {
    assert.strictEqual(T.afCanEnter(p), true, '管理员应可见 ' + p);
  });
  T.ME = { name: '测试技师', role: 'TECHNICIAN' };
  assert.strictEqual(T.afCanEnter('allorders'), true);
  assert.strictEqual(T.afCanEnter('report'), false);
  T.ME = { name: '赵轩', role: 'ADMIN' };
});

console.log('\n----------------------------------------');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
