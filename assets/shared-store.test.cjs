// 跨设备共享同步模块单测：node assets/shared-store.test.cjs
const assert = require('assert');
const S = require('./shared-store.js');

let pass = 0, fail = 0;
const pending = [];
function ok(name, fn) {
  const done = (e) => {
    if (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
    else { pass++; console.log('  PASS ' + name); }
  };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') pending.push(r.then(() => done(null), done));
    else done(null);
  } catch (e) { done(e); }
}
function mkStore(seed) {
  const m = {};
  Object.keys(seed || {}).forEach(k => {
    const v = seed[k];
    m[k] = (typeof v === 'string') ? v : JSON.stringify(v);
  });
  return {
    getItem: k => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    _map: m
  };
}
const NOW = '2026-11-30T10:00:00.000Z';

console.log('== 共享同步模块 ==');

ok('packLocal 汇总工单/账号/名单三类数据', () => {
  const st = mkStore({
    station_mgmt_data: { warrantyOrders: [{ id: 'WN-1', status: '在修' }], nonWarrantyOrders: [], unclassifiedOrders: [], engineers: ['刘珍'], reporters: [], idCounters: {} },
    nj_accounts: [{ name: '赵轩', role: 'ADMIN' }],
    af_namebook: { extra: ['张三'], hidden: [] }
  });
  const p = S.packLocal(st, { now: NOW });
  assert.strictEqual(p.data.station_mgmt_data.warrantyOrders[0].id, 'WN-1');
  assert.strictEqual(p.data.station_mgmt_data.engineers[0], '刘珍');
  assert.strictEqual(p.data.nj_accounts[0].name, '赵轩');
  assert.strictEqual(p.data.af_namebook.extra[0], '张三');
  assert.strictEqual(p.stamp, NOW);
});

ok('packLocal 兼容 auth-core 真实账号库形状', () => {
  const st = mkStore({ nj_accounts: JSON.stringify({ version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] }) });
  const p = S.packLocal(st);
  assert.strictEqual(p.data.nj_accounts[0].name, '赵轩');
  assert.strictEqual(Array.isArray(p.data.nj_accounts), true);
});

ok('applyToLocal 保留真实账号库形状，不被同步清空', () => {
  const st = mkStore({ nj_accounts: JSON.stringify({ version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] }) });
  S.applyToLocal(st, { nj_accounts: [] });
  const db = JSON.parse(st.getItem('nj_accounts'));
  assert.strictEqual(db.accounts[0].name, '赵轩');
  assert.strictEqual(db.version, 1);
});

ok('packLocal 给指定变更工单打同步时间戳', () => {
  const st = mkStore({
    station_mgmt_data: { warrantyOrders: [{ id: 'WN-1', status: '在修' }, { id: 'WN-2', status: '已竣工' }], nonWarrantyOrders: [], unclassifiedOrders: [] }
  });
  const p = S.packLocal(st, { now: NOW, touched: { ids: ['WN-2'] } });
  assert.strictEqual(p.data.station_mgmt_data.warrantyOrders[0]._syncAt, undefined);
  assert.strictEqual(p.data.station_mgmt_data.warrantyOrders[1]._syncAt, NOW);
});

ok('packLocal 不改动本机存储里的原对象', () => {
  const st = mkStore({ station_mgmt_data: { warrantyOrders: [{ id: 'WN-1', status: '在修' }] } });
  S.packLocal(st, { now: NOW });
  const raw = JSON.parse(st.getItem('station_mgmt_data'));
  assert.strictEqual(raw.warrantyOrders[0]._syncAt, undefined);
});

ok('packLocal 容忍空存储与脏数据', () => {
  const p = S.packLocal(mkStore({ station_mgmt_data: '{坏', nj_accounts: 'null' }));
  assert.deepStrictEqual(p.data.station_mgmt_data.warrantyOrders, []);
  assert.deepStrictEqual(p.data.nj_accounts, []);
});

ok('applyToLocal 把公共数据写回本机三类键', () => {
  const st = mkStore({});
  const r = S.applyToLocal(st, {
    station_mgmt_data: { warrantyOrders: [{ id: 'WN-9' }] },
    nj_accounts: [{ name: '刘晓' }],
    af_namebook: { extra: ['李四'], hidden: [] }
  });
  assert.deepStrictEqual(r, { orders: true, accounts: true, namebook: true });
  assert.strictEqual(JSON.parse(st.getItem('station_mgmt_data')).warrantyOrders[0].id, 'WN-9');
  assert.strictEqual(JSON.parse(st.getItem('nj_accounts')).accounts[0].name, '刘晓');
  assert.strictEqual(JSON.parse(st.getItem('af_namebook')).extra[0], '李四');
});

ok('applyToLocal 兼容带 data 包装的响应', () => {
  const st = mkStore({});
  S.applyToLocal(st, {
    data: { station_mgmt_data: { warrantyOrders: [{ id: 'NW-1' }] }, nj_accounts: [], af_namebook: {} }
  });
  assert.strictEqual(JSON.parse(st.getItem('station_mgmt_data')).warrantyOrders[0].id, 'NW-1');
});

ok('applyToLocal 服务端账号为空时不覆盖本机预置管理员', () => {
  const st = mkStore({ nj_accounts: JSON.stringify({ version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] }) });
  S.applyToLocal(st, { station_mgmt_data: { warrantyOrders: [] }, nj_accounts: [] });
  assert.strictEqual(JSON.parse(st.getItem('nj_accounts')).accounts[0].name, '赵轩');
});

ok('applyToLocal 服务端账号非空时正常覆盖本机', () => {
  const st = mkStore({ nj_accounts: JSON.stringify({ version: 1, accounts: [{ name: '赵轩' }] }) });
  S.applyToLocal(st, { nj_accounts: [{ name: '刘晓' }] });
  assert.strictEqual(JSON.parse(st.getItem('nj_accounts')).accounts[0].name, '刘晓');
});

ok('applyToLocal 不触碰会话身份键', () => {
  const st = mkStore({ af_identity: JSON.stringify({ name: '赵轩', role: 'ADMIN' }) });
  S.applyToLocal(st, { station_mgmt_data: {}, nj_accounts: [] });
  assert.strictEqual(JSON.parse(st.getItem('af_identity')).name, '赵轩');
});

ok('pull 拿到公共数据并自动落本机', async () => {
  const st = mkStore({});
  const fake = async () => ({ ok: true, status: 200, json: async () => ({
    ok: true, hasData: true, rev: 3, updatedAt: NOW,
    data: { station_mgmt_data: { warrantyOrders: [{ id: 'WN-5' }] }, nj_accounts: [], af_namebook: {} }
  }) });
  const r = await S.pull(st, { fetchImpl: fake });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.rev, 3);
  assert.strictEqual(r.applied.orders, true);
  assert.strictEqual(JSON.parse(st.getItem('station_mgmt_data')).warrantyOrders[0].id, 'WN-5');
});

ok('pull 公共副本为空时不覆盖本机', async () => {
  const st = mkStore({ station_mgmt_data: JSON.stringify({ warrantyOrders: [{ id: 'WN-1' }] }) });
  const fake = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, hasData: false, rev: 0, data: null }) });
  const r = await S.pull(st, { fetchImpl: fake });
  assert.strictEqual(r.hasData, false);
  assert.strictEqual(JSON.parse(st.getItem('station_mgmt_data')).warrantyOrders[0].id, 'WN-1');
});

ok('applyToLocal 云端是已初始化的空账时同步清空本机旧单（清空=所有设备清空）', () => {
  const st = mkStore({
    station_mgmt_data: JSON.stringify({ warrantyOrders: [{ id: 'WN-1' }], nonWarrantyOrders: [{ id: 'NW-1' }], unclassifiedOrders: [{ id: 'U-1' }] }),
    nj_accounts: JSON.stringify({ version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] })
  });
  const r = S.applyToLocal(st, {
    station_mgmt_data: { warrantyOrders: [], nonWarrantyOrders: [], unclassifiedOrders: [], engineers: ['刘珍'], reporters: [], idCounters: {} },
    nj_accounts: [{ name: '赵轩', role: 'ADMIN' }],
    af_namebook: { extra: [], hidden: [] }
  });
  assert.strictEqual(r.orders, true);
  const local = JSON.parse(st.getItem('station_mgmt_data'));
  assert.strictEqual(local.warrantyOrders.length, 0);
  assert.strictEqual(local.nonWarrantyOrders.length, 0);
  assert.strictEqual(local.unclassifiedOrders.length, 0);
  // 账号与名单配置不因清空工单而丢失
  assert.strictEqual(JSON.parse(st.getItem('nj_accounts')).accounts[0].name, '赵轩');
  assert.deepStrictEqual(local.engineers, ['刘珍']);
});

ok('pull 云端空账同步清空本机，但账号库为空时仍保留本机预置管理员', async () => {
  const st = mkStore({
    station_mgmt_data: JSON.stringify({ warrantyOrders: [{ id: 'WN-1' }] }),
    nj_accounts: JSON.stringify({ version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] })
  });
  const fake = async () => ({ ok: true, status: 200, json: async () => ({
    ok: true, hasData: true, rev: 142, updatedAt: NOW,
    data: { station_mgmt_data: { warrantyOrders: [], nonWarrantyOrders: [], unclassifiedOrders: [] }, nj_accounts: [], af_namebook: {} }
  }) });
  const r = await S.pull(st, { fetchImpl: fake });
  assert.strictEqual(r.hasData, true);
  assert.strictEqual(r.applied.orders, true);
  assert.strictEqual(JSON.parse(st.getItem('station_mgmt_data')).warrantyOrders.length, 0);
  assert.strictEqual(JSON.parse(st.getItem('nj_accounts')).accounts[0].name, '赵轩');
});

ok('push 发送打包数据并返回服务端版本', async () => {
  const st = mkStore({ station_mgmt_data: { warrantyOrders: [{ id: 'WN-1' }] }, nj_accounts: [], af_namebook: {} });
  let sent = null;
  const fake = async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return { ok: true, status: 200, json: async () => ({ ok: true, rev: 7, updatedAt: NOW, data: sent.body.data, persisted: true, msg: '共享数据已保存' }) };
  };
  const r = await S.push(st, { fetchImpl: fake });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.rev, 7);
  assert.strictEqual(sent.body.data.station_mgmt_data.warrantyOrders[0].id, 'WN-1');
  assert.strictEqual(sent.init.headers['x-relay-key'].length > 0, true);
});

ok('push 网络失败返回明确错误', async () => {
  const st = mkStore({});
  const fake = async () => ({ ok: false, status: 503 });
  const r = await S.push(st, { fetchImpl: fake });
  assert.strictEqual(r.ok, false);
  assert.ok(r.msg.indexOf('503') >= 0);
});

ok('push force=true 带整包覆盖标记（归类删除可传播）', async () => {
  const st = mkStore({ station_mgmt_data: { unclassifiedOrders: [{ id: 'U-9' }] } });
  let sent = null;
  const fake = async (url, init) => {
    sent = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ ok: true, rev: 8, data: sent.data, persisted: true }) };
  };
  const r = await S.push(st, { fetchImpl: fake, force: true });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(sent.force, true);
});

ok('push 默认不带 force', async () => {
  const st = mkStore({ station_mgmt_data: { warrantyOrders: [{ id: 'WN-1' }] } });
  let sent = null;
  const fake = async (url, init) => {
    sent = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ ok: true, rev: 9, data: sent.data, persisted: true }) };
  };
  await S.push(st, { fetchImpl: fake });
  assert.strictEqual(sent.force, undefined);
});

ok('applyToLocal 按本机墓碑剔除已归类单，防止旧公共副本复活', () => {
  const st = mkStore({
    af_deleted_ids: { 'U-000001': '2026-12-04T07:00:00.000Z' },
    station_mgmt_data: { unclassifiedOrders: [] }
  });
  S.applyToLocal(st, {
    station_mgmt_data: {
      warrantyOrders: [],
      nonWarrantyOrders: [{ id: 'NW-1', status: '在修' }],
      unclassifiedOrders: [{ id: 'U-000001', status: '待归类' }, { id: 'U-000002', status: '待归类' }]
    },
    nj_accounts: [], af_namebook: { extra: [], hidden: [] }
  });
  const local = JSON.parse(st.getItem('station_mgmt_data'));
  assert.deepStrictEqual(local.unclassifiedOrders.map(o => o.id), ['U-000002']);
  assert.strictEqual(local.nonWarrantyOrders.length, 1);
});

ok('stripDeleted 无墓碑时原样返回', () => {
  const orders = { unclassifiedOrders: [{ id: 'U-1' }], engineers: ['刘珍'] };
  assert.strictEqual(S.stripDeleted(orders, null), orders);
  assert.strictEqual(S.stripDeleted(orders, {}).unclassifiedOrders.length, 1);
});

ok('accountsOnly 只覆盖账号，不在登录前写入工单和名单', () => {
  const st = mkStore({
    station_mgmt_data: { warrantyOrders: [{ id: 'LOCAL-1' }] },
    nj_accounts: { version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] },
    af_namebook: { extra: ['本机名单'], hidden: [] }
  });
  const r = S.applyToLocal(st, {
    station_mgmt_data: { warrantyOrders: [{ id: 'CLOUD-1' }] },
    nj_accounts: [{ name: '杨国志', role: 'TECHNICIAN', active: true, pwd: { salt: 's', hash: 'h' } }],
    af_namebook: { extra: ['云端名单'], hidden: [] }
  }, { accountsOnly: true });
  assert.deepStrictEqual(r, { orders: false, accounts: true, namebook: false });
  assert.strictEqual(JSON.parse(st.getItem('station_mgmt_data')).warrantyOrders[0].id, 'LOCAL-1');
  assert.strictEqual(JSON.parse(st.getItem('af_namebook')).extra[0], '本机名单');
  assert.strictEqual(JSON.parse(st.getItem('nj_accounts')).accounts[0].name, '杨国志');
});

ok('pullAccounts 把云端新授权账号落到本机并保留账号库结构', async () => {
  const st = mkStore({ nj_accounts: { version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] } });
  const fake = async () => ({ ok: true, status: 200, json: async () => ({
    ok: true, hasData: true, rev: 146,
    data: { data: {
      station_mgmt_data: { warrantyOrders: [{ id: 'DONT-WRITE' }] },
      nj_accounts: [
        { name: '赵轩', role: 'ADMIN', active: true },
        { name: '杨国志', role: 'TECHNICIAN', active: true, pwd: { salt: 's', hash: 'h' } }
      ],
      af_namebook: { extra: [], hidden: [] }
    } }
  }) });
  const r = await S.pullAccounts(st, { fetchImpl: fake });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.applied.accounts, true);
  assert.strictEqual(r.applied.orders, false);
  assert.strictEqual(st.getItem('station_mgmt_data'), null);
  assert.deepStrictEqual(JSON.parse(st.getItem('nj_accounts')).accounts.map(a => a.name), ['赵轩', '杨国志']);
});

ok('pullAccounts 网络失败时保留本机账号供离线登录', async () => {
  const st = mkStore({ nj_accounts: { version: 1, accounts: [{ name: '赵轩', role: 'ADMIN' }] } });
  const fake = async () => ({ ok: false, status: 503 });
  const r = await S.pullAccounts(st, { fetchImpl: fake });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(JSON.parse(st.getItem('nj_accounts')).accounts[0].name, '赵轩');
});

ok('packLocal 排除本机预置管理员，避免覆盖云端正式口令和权限', () => {
  const st = mkStore({
    nj_accounts: { version: 1, accounts: [
      { name: '赵轩', role: 'ADMIN', localSeed: true, updatedAt: '' },
      { name: '杨国志', role: 'TECHNICIAN', active: true, updatedAt: NOW }
    ] }
  });
  const p = S.packLocal(st);
  assert.deepStrictEqual(p.data.nj_accounts.map(a => a.name), ['杨国志']);
  const raw = JSON.parse(st.getItem('nj_accounts'));
  assert.strictEqual(raw.accounts.length, 2);
  assert.strictEqual(raw.accounts[0].localSeed, true);
});

// 异步用例用队列串行执行，保证统计完成后再退出
(async () => {
  await Promise.all(pending);
  console.log('\n----------------------------------------');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})();
