// 工程师候选池测试：权限管理新增的维修技师应实时进入派单/选人下拉
// 运行：node assets/engineer-pool.test.cjs
const assert = require('assert');
const { loadPage } = require('./page-harness.cjs');

let pass = 0, fail = 0;
async function ok(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

function baseData() {
  return {
    warrantyOrders: [
      { id: 'NJ-20261208-001', registerDate: '2026-12-08', customerName: '顺义小米', vehicleInfo: '', faultDesc: '检测', status: '未开工', engineer: '' }
    ],
    nonWarrantyOrders: [],
    unclassifiedOrders: [],
    engineers: ['刘珍', '杨国志'], reporters: ['王鹏'], warehouseLogs: [],
    idCounters: { wn: 1, nw: 0, u: 0, wh: 0 }
  };
}

// 账号库：两个启用的维修技师（含手动新增的赵维）、一个停用技师、一个管理员
function accounts() {
  return {
    version: 1,
    accounts: [
      { name: '赵维', role: 'TECHNICIAN', active: true, admin: false, pwd: null },
      { name: '刘晓', role: 'TECHNICIAN', active: true, admin: false, pwd: null },
      { name: '离职技师', role: 'TECHNICIAN', active: false, admin: false, pwd: null },
      { name: '赵轩', role: 'ADMIN', active: true, admin: true, pwd: { salt: 'test', hash: 'testhash' } }
    ]
  };
}

const HANDLES = {
  read: ['APP'],
  fns: ['afEngineerPool', 'afNameRoster', 'renderEngineers', 'dispatchWarranty',
    'openUnclassifiedDispatchDialog', 'renderAllOrders', 'renderPage']
};

(async () => {
  console.log('\n== 统一工程师池：台账名单 ∪ 启用的维修技师账号 ==');
  const H = loadPage('work-order/index.html', {
    withAuth: true,
    storage: {
      station_mgmt_data: baseData(),
      nj_accounts: accounts(),
      af_identity: { name: '赵轩', role: 'ADMIN', at: '' }
    },
    ...HANDLES
  });
  assert.ok(!H.runError, H.runError && H.runError.message);

  await ok('统一池含台账内置工程师', () => {
    const pool = H.T.afEngineerPool();
    assert.ok(pool.includes('刘珍') && pool.includes('杨国志'), '缺少内置名单 ' + pool.join(','));
  });
  await ok('统一池含手动新增的维修技师赵维', () => {
    const pool = H.T.afEngineerPool();
    assert.ok(pool.includes('赵维'), '赵维未进入工程师池：' + pool.join(','));
  });
  await ok('统一池含另一启用技师刘晓', () => {
    assert.ok(H.T.afEngineerPool().includes('刘晓'));
  });
  await ok('停用技师不进入工程师池', () => {
    assert.ok(!H.T.afEngineerPool().includes('离职技师'), '停用账号不应被派工');
  });
  await ok('管理员角色不进入工程师池', () => {
    assert.ok(!H.T.afEngineerPool().includes('赵轩'), '管理员不是派工对象');
  });
  await ok('同一姓名只出现一次（去重）', () => {
    const pool = H.T.afEngineerPool();
    assert.strictEqual(pool.filter(n => n === '赵维').length, 1);
  });

  console.log('\n== 各选人入口实时引用统一池 ==');
  await ok('派单弹窗下拉含赵维', () => {
    H.T.dispatchWarranty('NJ-20261208-001');
    const html = H.get('modalContent').innerHTML;
    assert.ok(html.indexOf('id="dispatch_eng"') >= 0, '未找到派单下拉');
    assert.ok(html.indexOf('>赵维</option>') >= 0, '派单下拉缺少赵维：' + html.slice(html.indexOf('dispatch_eng'), html.indexOf('dispatch_eng') + 500));
  });
  await ok('工程师管理页含赵维', () => {
    const html = H.T.renderEngineers();
    assert.ok(html.indexOf('赵维') >= 0, '工程师管理页缺少赵维');
  });
  await ok('身份名单含赵维', () => {
    const roster = H.T.afNameRoster();
    assert.ok(roster.includes('赵维'), '身份名单缺少赵维：' + roster.join(','));
  });

  console.log('\n== 账号新增后实时刷新（模拟权限管理创建账号）==');
  await ok('新增技师账号后立即进入工程师池', () => {
    const before = H.T.afEngineerPool().includes('新来的技师');
    assert.strictEqual(before, false);
    H.AUTH.add('新来的技师', 'TECHNICIAN', { password: '123456' });
    const after = H.T.afEngineerPool().includes('新来的技师');
    assert.strictEqual(after, true, '新增后未进入工程师池');
  });
  await ok('停用技师后从工程师池移除', () => {
    const r = H.AUTH.update('刘晓', { active: false });
    assert.strictEqual(r.ok, true, '停用失败：' + (r.error || ''));
    assert.ok(!H.T.afEngineerPool().includes('刘晓'), '停用后仍在池中');
    // 还原以便后续测试
    H.AUTH.update('刘晓', { active: true });
  });

  console.log('\n----------------------------------------');
  console.log('engineer-pool PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
