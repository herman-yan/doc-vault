// 新授权账号跨设备登录回归：node assets/login-account-sync.test.cjs
const assert = require('assert');
const { loadPage } = require('./page-harness.cjs');

let pass = 0, fail = 0;
async function ok(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}
function settle() { return new Promise(resolve => setTimeout(resolve, 0)); }

const PEOPLE = [
  { name: '赵轩', role: 'ADMIN', admin: true, password: 'zhao1234' },
  { name: '刘晓', role: 'ADMIN', admin: true, password: 'liu1234' },
  { name: '刘珍', role: 'TECHNICIAN', password: 'liuzhen1234' },
  { name: '杨国志', role: 'TECHNICIAN', password: 'yang1234' },
  { name: '赵唯', role: 'TECHNICIAN', password: 'zhaowei1234' },
  { name: '李旭东', role: 'TECHNICIAN', password: 'lixudong1234' }
];

function makeCloudAccounts() {
  const mem = {};
  const ls = {
    getItem: k => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: k => { delete mem[k]; }
  };
  const savedWin = global.window, savedLS = global.localStorage, savedAFG = global.AFG;
  global.window = global; global.localStorage = ls; global.AFG = require('./aftersales-guardrails.js');
  delete require.cache[require.resolve('./auth-core.js')];
  const A = require('./auth-core.js');
  PEOPLE.forEach(p => A.add(p.name, p.role, { password: p.password, admin: !!p.admin, active: true }));
  const accounts = A.list();
  global.window = savedWin; global.localStorage = savedLS; global.AFG = savedAFG;
  delete require.cache[require.resolve('./auth-core.js')];
  return accounts;
}

const accounts = makeCloudAccounts();
const cloudOrders = {
  warrantyOrders: [{ id: 'CLOUD-ONLY', status: '未派工' }], nonWarrantyOrders: [], unclassifiedOrders: [],
  warehouseLogs: [], engineers: ['刘珍'], reporters: [], idCounters: {}
};
const localOrders = {
  warrantyOrders: [{ id: 'LOCAL-ONLY', status: '未派工' }], nonWarrantyOrders: [], unclassifiedOrders: [],
  warehouseLogs: [], engineers: ['刘珍'], reporters: [], idCounters: {}
};
function response(accountsOverride) {
  return {
    ok: true, status: 200,
    json: async () => ({
      ok: true, hasData: true, rev: 146,
      data: { data: {
        station_mgmt_data: cloudOrders,
        nj_accounts: accountsOverride || accounts,
        af_namebook: { extra: [], hidden: [] }
      } }
    })
  };
}
function page(file, fetchImpl, storage) {
  return loadPage(file, {
    withAuth: true,
    storage: storage || { station_mgmt_data: localOrders },
    fetch: fetchImpl || (async () => response()),
    read: ['ME'],
    fns: file === 'work-order/index.html' ? ['afSyncAccountsAtLogin'] : []
  });
}

(async () => {
  console.log('== 新授权账号跨设备登录 ==');

  await ok('工单系统启动时先显示本机名单，后台同步后显示全部 6 人', async () => {
    const P = page('work-order/index.html');
    assert.strictEqual(P.runError, null);
    assert.deepStrictEqual(Array.from(P.GATE.__probe.loginPool()).sort(), ['刘晓', '赵轩']);
    P.GATE.typeLogin('杨国志');
    P.setInput('njgLoginName', '杨国志');
    P.setInput('njgLoginPwd', 'keep-while-refresh');
    await settle();
    assert.strictEqual(P.get('njgLoginName').value, '杨国志');
    assert.strictEqual(P.get('njgLoginPwd').value, 'keep-while-refresh');
    const pool = Array.from(P.GATE.__probe.loginPool());
    assert.strictEqual(pool.length, 6);
    PEOPLE.forEach(p => assert.ok(pool.includes(p.name), '缺少 ' + p.name));
    assert.ok(P.get('njGate').innerHTML.includes('共 6 个可登录账号'));
  });

  await ok('登录前账号同步不覆盖本机工单', async () => {
    const P = page('work-order/index.html');
    await settle();
    const orders = JSON.parse(P.store.station_mgmt_data);
    assert.strictEqual(orders.warrantyOrders[0].id, 'LOCAL-ONLY');
    assert.strictEqual(P.isLocked(), true);
  });

  await ok('6 个启用账号均能通过各自口令登录，角色与管理员身份正确', async () => {
    const P = page('work-order/index.html');
    await settle();
    for (const p of PEOPLE) {
      P.GATE.pickLogin(p.name);
      P.setInput('njgLoginPwd', p.password);
      await P.GATE.submitLogin();
      assert.strictEqual(P.GATE.current().name, p.name, p.name + ' 登录失败');
      assert.strictEqual(P.GATE.current().role, p.role, p.name + ' 角色错误');
      assert.strictEqual(P.GATE.isAdmin(), !!p.admin, p.name + ' 管理员身份错误');
      assert.strictEqual(P.isLocked(), false, p.name + ' 登录后仍锁定');
      await settle();
      P.GATE.logout();
      assert.strictEqual(P.isLocked(), true);
    }
  });

  await ok('本机查无杨国志时，提交登录会主动再同步一次并成功进入', async () => {
    let calls = 0;
    const P = page('work-order/index.html', async () => {
      calls++;
      // 第一次是页面后台同步，模拟失败；第二次由登录提交触发，成功取得新账号。
      if (calls === 1) return { ok: false, status: 503 };
      return response();
    });
    await settle();
    assert.ok(!P.GATE.__probe.loginPool().includes('杨国志'));
    P.GATE.pickLogin('杨国志');
    P.setInput('njgLoginPwd', 'yang1234');
    const r = await P.GATE.submitLogin();
    assert.strictEqual(r.ok, true);
    assert.ok(calls >= 2, '未触发登录前补充同步');
    assert.strictEqual(P.GATE.current().name, '杨国志');
    assert.strictEqual(P.isLocked(), false);
  });

  await ok('同步服务持续不可用时，已有管理员仍可登录，新账号得到明确错误', async () => {
    const P = page('work-order/index.html', async () => ({ ok: false, status: 503 }));
    await settle();
    P.GATE.pickLogin('赵轩');
    P.setInput('njgLoginPwd', '000000');
    await P.GATE.submitLogin();
    assert.strictEqual(P.GATE.current().name, '赵轩');
    P.GATE.logout();
    P.GATE.pickLogin('不存在的人');
    P.setInput('njgLoginPwd', 'anything');
    const r = await P.GATE.submitLogin();
    assert.strictEqual(r.ok, false);
    assert.strictEqual(P.isLocked(), true);
    assert.ok(P.get('njGate').innerHTML.includes('账号不存在'));
  });

  await ok('报表中心直接打开也同步全部账号，不再只有本机两人', async () => {
    const R = page('work-order/report-center.html');
    assert.strictEqual(R.runError, null);
    await settle();
    const pool = Array.from(R.GATE.__probe.loginPool());
    assert.strictEqual(pool.length, 6);
    PEOPLE.forEach(p => assert.ok(pool.includes(p.name), '报表中心缺少 ' + p.name));
    R.loginAs('杨国志', 'yang1234');
    assert.strictEqual(R.GATE.current().name, '杨国志');
    assert.strictEqual(R.GATE.isAdmin(), false);
    assert.strictEqual(R.isLocked(), false);
  });

  await ok('停用或没有口令的账号不会混入登录名单', async () => {
    const filtered = accounts.map(a => Object.assign({}, a));
    filtered.find(a => a.name === '赵唯').active = false;
    delete filtered.find(a => a.name === '李旭东').pwd;
    const P = page('work-order/index.html', async () => response(filtered));
    await settle();
    const pool = Array.from(P.GATE.__probe.loginPool());
    assert.ok(pool.includes('杨国志'));
    assert.ok(!pool.includes('赵唯'));
    assert.ok(!pool.includes('李旭东'));
    assert.strictEqual(pool.length, 4);
  });

  console.log('\n----------------------------------------');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})();
