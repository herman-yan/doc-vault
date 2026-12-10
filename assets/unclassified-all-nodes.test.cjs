/*
 * 待分类（U 类）全链路节点回归 · 双次排查确认
 *
 * 背景：编辑工单信息里把「工单类型」改成「非售后」保存后，主页仍显示
 *       「乘用车 - 待分类 / 待归类」（改了等于没改、状态没显示）。
 * 根因：保存函数只从 select.value 取类型，取不到时静默回退「待分类」，
 *       且强制把 orderType/status 写回「待分类 / 待归类」，没有任何兜底。
 *
 * 本测试覆盖全部 U 类节点，每个节点在 2 个独立页面实例里各跑一遍（双次排查），
 * 并对关键节点做「重新加载页面」的持久化复核（二次确认）。
 *
 * 运行：node assets/unclassified-all-nodes.test.cjs
 */
const { loadPage, group, ok, report } = require('./page-harness.cjs');

const HANDLES = {
  read: ['APP', 'ME'],
  write: ['ME'],
  fns: [
    'openNewOrderChooser', 'openWarrantyForm', 'saveWarranty', 'saveUnclassified',
    'saveUnclassifiedFull', 'classifyUnclassified', 'openUnclassifiedDispatchDialog',
    'confirmUnclassifiedDispatch', 'startUnclassifiedRepair', 'openSpecifyTypeDialog',
    'confirmClassifySkipQuote', 'afMarkOrderClassified', 'afPushShared', 'afAllOrders',
    'openUnclassifiedForm', 'viewUnclassified', 'afLedgerOfType', 'afRelocateOrder',
    'renderAllRows', 'afDisplayStatus', 'afTypeCell', 'afUnclassifiedStatus',
    'afUnclassifiedStatusFor', 'afOnOrderTypeChange', 'afAutoPull',
    'showModal', 'closeModal', 'openOrderDetail'
  ]
};

function makeFetch(log) {
  return async (url, init) => {
    const method = (init && init.method) || 'GET';
    let body = null;
    try { body = init && init.body ? JSON.parse(init.body) : null; } catch (e) { body = null; }
    if (method === 'POST') log.push({ url, body });
    return {
      ok: true, status: 200,
      json: async () => ({ ok: true, rev: 77, updatedAt: '', hasData: false, data: null, persisted: true })
    };
  };
}

function seed(extra) {
  const d = {
    station_mgmt_data: {
      warrantyOrders: [], nonWarrantyOrders: [],
      unclassifiedOrders: [{
        id: 'U-000002', registerDate: '2026-12-03', customerName: '北汽蓝谷',
        contact: '123', vehicleInfo: '321', repairType: '乘用车', orderType: '待分类',
        faultDesc: '1111123', status: '待归类', statusRaw: '', category: '未分类',
        engineer: '', audit: []
      }],
      engineers: ['杨国志', '刘晓', '赵轩'], reporters: [], warehouseLogs: [],
      idCounters: { wn: 0, nw: 0, u: 2 }
    },
    af_identity: { name: '赵轩', role: 'ADMIN', at: '' }
  };
  return Object.assign(d, extra || {});
}

function mk(log, data, role) {
  const h = loadPage('work-order/index.html',
    Object.assign({ storage: data || seed(), fetch: makeFetch(log || []) }, HANDLES));
  ok('页面脚本无运行错误', !h.runError, h.runError ? String(h.runError) : '');
  h.T.ME = { name: '赵轩', role: role || 'ADMIN' };
  return h;
}

// 二次排查：用同一份 localStorage 重新加载页面（等价于用户刷新 / 另一台设备同步后重开）
function recheck(h, tag) {
  const h2 = loadPage('work-order/index.html',
    Object.assign({ storage: h.store, fetch: makeFetch([]) }, HANDLES));
  ok(tag + '·二次排查：重新加载无运行错误', !h2.runError, h2.runError ? String(h2.runError) : '');
  h2.T.ME = { name: '赵轩', role: 'ADMIN' };
  return h2;
}

function fillEdit(h, type, eng, opts) {
  opts = opts || {};
  h.T.openWarrantyForm('U-000002', 'U');
  h.setInput('f_wn_customerName', '北汽蓝谷');
  h.setInput('f_wn_faultDesc', '1111123');
  h.setInput('f_wn_repairType', '乘用车');
  h.setInput('f_wn_engineer', eng || '');
  if (opts.loseSelectValue) {
    // 模拟缓存/自定义下拉导致 select.value 丢失：用户选择只留在 onchange 兜底里
    h.setInput('f_wn_orderType', '');
    h.T.afOnOrderTypeChange({ value: type });
  } else {
    h.setInput('f_wn_orderType', type);
  }
  h.T.saveUnclassifiedFull('U-000002');
}

function rows(h) { return h.T.renderAllRows(h.T.afAllOrders()); }

async function runAll(round) {
  const R = 'R' + round + ' ';

  // ===== N1 新建待分类单 =====
  {
    group(R + 'N1 新建待分类单（默认待分类 / 待归类）');
    const log = [], h = mk(log, seed({ station_mgmt_data: Object.assign({}, seed().station_mgmt_data, { unclassifiedOrders: [], idCounters: { wn: 0, nw: 0, u: 0 } }) }));
    h.setInput('f_wn_customerName', '新建客户');
    h.setInput('f_wn_faultDesc', '新建故障');
    h.setInput('f_wn_orderType', '待分类');
    h.setInput('f_wn_engineer', '杨国志');
    h.T.saveWarranty('');
    const u = h.T.APP.unclassifiedOrders[0];
    ok(R + 'N1 生成 NJ 日序号编号', !!(u && /^NJ-\d{8}-001$/.test(u.id)));
    ok(R + 'N1 默认待分类 / 待归类', !!(u && u.orderType === '待分类' && u.status === '待归类'));
    ok(R + 'N1 新建时填了工程师仍保留（先派人后定类型）', !!(u && u.engineer === '杨国志'));
    const h2 = recheck(h, R + 'N1');
    ok(R + 'N1 二次排查：刷新后待分类单仍在', h2.T.APP.unclassifiedOrders.length === 1);
  }

  // ===== N2 编辑保存：仍选「待分类」 =====
  {
    group(R + 'N2 编辑工单信息（类型保持待分类）');
    const log = [], h = mk(log);
    fillEdit(h, '待分类', '');
    const u = h.T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
    ok(R + 'N2 工单仍在待分类台账', !!u);
    ok(R + 'N2 类型与状态保持待分类 / 待归类', !!(u && u.orderType === '待分类' && u.status === '待归类'));
    ok(R + 'N2 留痕不写「指定类型」', !!(u && !(u.audit || []).some(a => /指定类型/.test(a.note || ''))));
    ok(R + 'N2 总览仍显示待分类', rows(h).indexOf('待分类') >= 0);
  }

  // ===== N3 编辑保存 → 非售后（已派工程师） =====
  {
    group(R + 'N3 编辑选「非售后」+ 工程师（核心回归）');
    const log = [], h = mk(log);
    fillEdit(h, '非售后', '杨国志');
    const u = h.T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
    const nw = h.T.APP.nonWarrantyOrders.find(o => o.classifiedFrom === 'U-000002');
    ok(R + 'N3 待分类台账已移除原单', !u);
    ok(R + 'N3 生成保外台账单据', !!nw);
    ok(R + 'N3 工单类型落库为「非售后」', !!(nw && nw.orderType === '非售后'));
    ok(R + 'N3 已派工程师归类后为「未开工」（底层报价确认）', !!(nw && nw.status === '报价确认'));
    ok(R + 'N3 保外工程师字段已同步', !!(nw && nw.engineer === '杨国志' && nw.repairEngineer === '杨国志'));
    ok(R + 'N3 总览分类列显示「乘用车 - 非售后」', rows(h).indexOf('乘用车 - 非售后') >= 0);
    ok(R + 'N3 总览不再出现「待分类」', rows(h).indexOf('待分类') < 0);
    ok(R + 'N3 留痕写明指定类型与状态', !!(nw && nw.audit.some(a => /指定类型 非售后，状态/.test(a.note || ''))));
    ok(R + 'N3 归类触发 force 整包覆盖', log.some(x => x.body && x.body.force === true));
    ok(R + 'N3 本机写入删除墓碑', !!JSON.parse(h.store['af_deleted_ids'] || '{}')['U-000002']);
    const h2 = recheck(h, R + 'N3');
    ok(R + 'N3 二次排查：刷新后仍是保外非售后未开工',
      h2.T.APP.nonWarrantyOrders.some(o => o.orderType === '非售后' && o.status === '报价确认') &&
      !h2.T.APP.unclassifiedOrders.some(o => o.id === 'U-000002'));
  }

  // ===== N4 编辑保存 → 非售后（无工程师） =====
  {
    group(R + 'N4 编辑选「非售后」但未派工程师');
    const log = [], h = mk(log);
    fillEdit(h, '非售后', '');
    const nw = h.T.APP.nonWarrantyOrders.find(o => o.classifiedFrom === 'U-000002');
    ok(R + 'N4 不强行进在修，保留「待客户确认」', !!(nw && nw.status === '待客户确认'));
    ok(R + 'N4 状态列显示待客户确认而非待归类', rows(h).indexOf('待客户确认') >= 0 && rows(h).indexOf('待归类') < 0);
  }

  // ===== N5 各类型的归类目标映射 =====
  {
    group(R + 'N5 保内 / EU5检测 / 保外 / 批改 归类目标');
    const cases = [
      { t: '保内', ledger: 'warrantyOrders', status: '已接单' },
      { t: 'EU5检测', ledger: 'warrantyOrders', status: '已接单' },
      { t: '保外', ledger: 'nonWarrantyOrders', status: '报价确认' },
      // 批改归保外但不属于非售后：归类后按 NW 状态机重新落在「待客户确认」
      { t: '批改', ledger: 'nonWarrantyOrders', status: '待客户确认' }
    ];
    cases.forEach(c => {
      const h = mk([]);
      fillEdit(h, c.t, '杨国志');
      const o = h.T.APP[c.ledger].find(x => x.classifiedFrom === 'U-000002');
      ok(R + 'N5 ' + c.t + ' 归入正确台账', !!o);
      ok(R + 'N5 ' + c.t + ' 状态=' + c.status, !!(o && o.status === c.status));
      ok(R + 'N5 ' + c.t + ' 分类列可见', rows(h).indexOf('乘用车 - ' + c.t) >= 0);
    });
  }

  // ===== N6 兜底：select.value 丢失但 onchange 隐藏字段有效 =====
  {
    group(R + 'N6 工单类型取值三重兜底（改了必须生效）');
    const h = mk([]);
    fillEdit(h, '非售后', '杨国志', { loseSelectValue: true });
    const nw = h.T.APP.nonWarrantyOrders.find(o => o.classifiedFrom === 'U-000002');
    ok(R + 'N6 select 值丢失时仍按「非售后」归类', !!nw);
    ok(R + 'N6 兜底后类型与状态正确', !!(nw && nw.orderType === '非售后' && nw.status === '报价确认'));
    ok(R + 'N6 隐藏字段记录用户选择', h.get('f_wn_orderType_picked').value === '非售后');
  }

  // ===== N7 兜底：归类未执行（只读岗位）也不能「没显示状态」 =====
  {
    group(R + 'N7 归类被阻断时分类与状态仍然可见（本次缺陷直接回归）');
    const h = mk([], seed(), 'AUDITOR');
    fillEdit(h, '非售后', '');
    const u = h.T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
    ok(R + 'N7 只读岗位归类被拦截，原单仍在', !!u);
    ok(R + 'N7 类型已落库为「非售后」', !!(u && u.orderType === '非售后'));
    ok(R + 'N7 状态已落库为「待客户确认」', !!(u && u.status === '待客户确认'));
    ok(R + 'N7 总览显示「乘用车 - 非售后」', rows(h).indexOf('乘用车 - 非售后') >= 0);
    ok(R + 'N7 总览状态显示「待客户确认」而非「待归类」',
      rows(h).indexOf('待客户确认') >= 0 && rows(h).indexOf('>待归类<') < 0);
    const h2 = recheck(h, R + 'N7');
    ok(R + 'N7 二次排查：刷新后仍是「非售后 / 待客户确认」',
      h2.T.APP.unclassifiedOrders.some(o => o.id === 'U-000002' && o.orderType === '非售后' && o.status === '待客户确认'));
  }

  // ===== N8 派工（先派人后定类型） =====
  {
    group(R + 'N8 待分类单先派工程师');
    const h = mk([]);
    h.T.openUnclassifiedDispatchDialog('U-000002');
    ok(R + 'N8 派工弹窗标题正确', /派工（待分类）/.test(h.get('modalContent').innerHTML || ''));
    h.setInput('u_dispatch_eng', '杨国志');
    h.T.confirmUnclassifiedDispatch('U-000002');
    const u = h.T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
    ok(R + 'N8 工程师已写入', !!(u && u.engineer === '杨国志'));
    ok(R + 'N8 类型与状态仍保持待分类 / 待归类', !!(u && u.orderType === '待分类' && u.status === '待归类'));
    ok(R + 'N8 派工留痕存在', !!(u && (u.audit || []).some(a => a.action === 'dispatch')));
  }

  // ===== N9 开始维修 + 编辑保存不回退 =====
  {
    group(R + 'N9 已派工单开始维修，编辑保存不把状态打回待归类');
    const h = mk([]);
    const u0 = h.T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
    u0.engineer = '杨国志';
    h.T.startUnclassifiedRepair('U-000002');
    const u1 = h.T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
    ok(R + 'N9 状态推进到「在修」', !!(u1 && u1.status === '在修'));
    ok(R + 'N9 工单类型仍为「待分类」', !!(u1 && u1.orderType === '待分类'));
    fillEdit(h, '待分类', '杨国志');
    const u2 = h.T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
    ok(R + 'N9 编辑保存后仍保持「在修」', !!(u2 && u2.status === '在修'));
  }

  // ===== N10 指定类型弹窗（全部动作节点） =====
  {
    group(R + 'N10 指定类型弹窗 5 个动作节点');
    const h = mk([]);
    h.T.openSpecifyTypeDialog('U-000002');
    const html = h.get('modalContent').innerHTML || '';
    ['先派工程师', '编辑工单信息', '归类保内', '归类保外', '保外·免报价派工'].forEach(t => {
      ok(R + 'N10 含动作「' + t + '」', html.indexOf(t) >= 0);
    });
    ok(R + 'N10 弹窗打开时自动拉取跳过', (h.get('modalOverlay').classList.contains('show')));
    const r = await h.T.afAutoPull();
    ok(R + 'N10 自动拉取确实跳过', !!(r && r.skipped));
  }

  // ===== N11 归类幂等 + 墓碑 + 旧副本不复活 =====
  {
    group(R + 'N11 归类幂等 / 删除传播 / 旧副本不复活');
    const d = seed();
    d.station_mgmt_data.nonWarrantyOrders = [{
      id: 'NW-EXIST', orderType: '非售后', status: '在修', customerName: '北汽蓝谷',
      classifiedFrom: 'U-000002'
    }];
    const log = [], h = mk(log, d);
    h.T.classifyUnclassified('U-000002', 'NW');
    ok(R + 'N11 重复归类不生成第二张单', h.T.APP.nonWarrantyOrders.length === 1);
    ok(R + 'N11 待分类台账已清理', h.T.APP.unclassifiedOrders.length === 0);
    ok(R + 'N11 仍写墓碑并 force 推送', !!JSON.parse(h.store['af_deleted_ids'] || '{}')['U-000002'] && log.some(x => x.body && x.body.force === true));
    const S = h.ctx.SHARED_STORE;
    S.applyToLocal(h.sandbox.localStorage, {
      station_mgmt_data: {
        warrantyOrders: [], nonWarrantyOrders: [],
        unclassifiedOrders: [{ id: 'U-000002', orderType: '待分类', status: '待归类' }],
        warehouseLogs: [], engineers: [], reporters: [], idCounters: {}
      }, nj_accounts: [], af_namebook: { extra: [], hidden: [] }
    });
    const back = JSON.parse(h.store['station_mgmt_data']);
    ok(R + 'N11 旧副本拉取后 U-000002 未复活', !back.unclassifiedOrders.some(o => o.id === 'U-000002'));
    ok(R + 'N11 墓碑不影响其它待分类单',
      S.stripDeleted({ unclassifiedOrders: [{ id: 'U-000003' }] }, { 'U-000002': 'x' }).unclassifiedOrders.length === 1);
  }

  // ===== N12 免报价派工 =====
  {
    group(R + 'N12 保外·免报价派工节点');
    const h = mk([]);
    h.setInput('classify_skip_eng', '杨国志');
    h.T.confirmClassifySkipQuote('U-000002');
    const nw = h.T.APP.nonWarrantyOrders.find(o => o.classifiedFrom === 'U-000002' || o.originalUnclassifiedId === 'U-000002');
    ok(R + 'N12 生成保外工单', !!nw);
    ok(R + 'N12 skip_quote 后进入「在修」', !!(nw && nw.status === '在修'));
    ok(R + 'N12 待分类台账已移除', !h.T.APP.unclassifiedOrders.some(o => o.id === 'U-000002'));
  }

  // ===== N13 总览渲染：旧数据（具体类型 + 待归类）补全状态 =====
  {
    group(R + 'N13 展示层兼容旧数据');
    const d = seed();
    d.station_mgmt_data.unclassifiedOrders[0].orderType = '非售后';
    d.station_mgmt_data.unclassifiedOrders[0].status = '待归类';
    const h = mk([], d);
    ok(R + 'N13 afDisplayStatus 补全为「待客户确认」',
      h.T.afDisplayStatus({ kind: 'U', o: h.T.APP.unclassifiedOrders[0] }) === '待客户确认');
    ok(R + 'N13 分类列显示「乘用车 - 非售后」', rows(h).indexOf('乘用车 - 非售后') >= 0);
    ok(R + 'N13 状态列不再显示「待归类」', rows(h).indexOf('>待归类<') < 0);
    ok(R + 'N13 afUnclassifiedStatusFor 纯函数口径',
      h.T.afUnclassifiedStatusFor('非售后', true, '待归类') === '报价确认' &&
      h.T.afUnclassifiedStatusFor('保内', false, '待归类') === '未派工' &&
      h.T.afUnclassifiedStatusFor('待分类', false, '待归类') === '待归类' &&
      h.T.afUnclassifiedStatusFor('非售后', false, '在修') === '在修');
  }

  // ===== N14 详情入口：点编号先进展示页，点编辑才进表单 =====
  {
    group(R + 'N14 编号点击先进详情页');
    const h = mk([]);
    h.T.openOrderDetail('U', 'U-000002');
    const detailHtml = h.get('modalContent').innerHTML || '';
    ok(R + 'N14 详情弹窗标题为待分类工单详情',
      /待分类工单详情 - U-000002/.test(detailHtml));
    ok(R + 'N14 详情展示基本信息与故障', detailHtml.indexOf('基本信息') >= 0 && detailHtml.indexOf('故障描述') >= 0);
    ok(R + 'N14 详情底部有编辑按钮', detailHtml.indexOf("openUnclassifiedForm('U-000002')") >= 0);
    ok(R + 'N14 详情底部有指定类型按钮', detailHtml.indexOf("openSpecifyTypeDialog('U-000002')") >= 0);
    ok(R + 'N14 详情不直接渲染编辑表单', detailHtml.indexOf('f_wn_orderType_picked') < 0);
    // 点编辑后才出现表单
    h.T.openUnclassifiedForm('U-000002');
    const formHtml = h.get('modalContent').innerHTML || '';
    ok(R + 'N14 点编辑后进编辑表单', /编辑未分类工单 - U-000002/.test(formHtml));
    ok(R + 'N14 表单工单类型下拉含「非售后」', formHtml.indexOf('非售后') >= 0);
    ok(R + 'N14 表单隐藏兜底字段存在', formHtml.indexOf('f_wn_orderType_picked') >= 0);
  }
}

(async () => {
  for (let round = 1; round <= 2; round++) {
    await runAll(round);
  }
  const fails = report('待分类全节点 · 双次排查');
  console.log(fails ? '双次排查：存在失败项' : '双次排查：两轮独立页面实例全部通过');
  process.exit(fails ? 1 : 0);
})();
