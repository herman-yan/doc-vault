/* 宁家工单 · 跨设备共享同步（浏览器侧）
 * 职责：把本机的工单/账号/名单打包送到转发服务的公共副本，或从公共副本拉回本机。
 * 不碰 DOM，便于离线单测。密钥只用于识别调用方，工单数据不含任何密钥。
 *
 * 关键约定：
 *   - saveData 每次落盘后调用 scheduleSync()，合并 1.2 秒内的连续修改再推送；
 *   - 每条工单带 _syncAt 修改时间，服务端按 id + 时间合并，两人改不同单不会互相覆盖；
 *   - 页面启动时 pull() 把服务端数据写回本机，实现多设备看同一份。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SHARED_STORE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STATE_URL = 'https://nj-dispatch-relay.app.workbuddy.host/state?sharecode=6OF6AIIPFN';
  var RELAY_KEY = 'njRelay_2026_9d4f7a1c6b8e2d50';

  // 把 JSON 序列化为纯 ASCII：中文转成 \uXXXX 转义。
  // 转发服务按网络块逐段解码 UTF-8，若直接发中文原字节，块边界切在汉字中间
  // 就会产生 U+FFFD 菱形乱码（人名/报修内容/车辆信息随机损坏的根源）。
  // \uXXXX 全是 ASCII 单字节，任何分块都不会损坏；JSON.parse 会自动还原中文。
  function asciiJson(obj) {
    return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, function (ch) {
      return '\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
    });
  }

  var STORAGE = {
    orders: 'station_mgmt_data',
    accounts: 'nj_accounts',
    namebook: 'af_namebook',
    deleted: 'af_deleted_ids',
    cloudIds: 'af_cloud_order_ids'
  };

  function nowIso() {
    try { return new Date().toISOString(); } catch (e) { return ''; }
  }

  function readJson(storage, key, fallback) {
    try {
      var raw = storage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return (v && typeof v === 'object') ? v : fallback;
    } catch (e) { return fallback; }
  }

  // 打包本机当前全部共享数据。调用方可传入额外的时间戳（给变更过的记录打点）。
  // 账号库本机形状是 {version, accounts:[...]}，公共副本/老测试里也可能是裸数组；两种都认。
  function accountsArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.accounts)) return raw.accounts;
    return [];
  }

  function packLocal(storage, opts) {
    opts = opts || {};
    var stamp = opts.now || nowIso();
    var orders = readJson(storage, STORAGE.orders, {}) || {};
    var stampTouched = opts.stampTouched !== false;
    var touched = opts.touched || null; // { ids: ['WN-1', ...] } 指定哪些记录本次变更

    function stampList(list) {
      if (!Array.isArray(list)) return [];
      // 永久删除的历史工单、以及所有非 NJ 编号旧底账，不允许随任何快照重新推上云端
      var filtered = list.filter(function (o) {
        return !(o && o.id && (HARD_DELETED_ORDER_IDS[String(o.id)] || isLegacyOrderId(o.id)));
      });
      if (!stampTouched) return filtered.slice();
      return filtered.map(function (o) {
        if (!o || typeof o !== 'object') return o;
        var shouldStamp = !touched || (touched.ids && touched.ids.indexOf(String(o.id)) >= 0);
        if (!shouldStamp) return o;
        var copy = {};
        Object.keys(o).forEach(function (k) { copy[k] = o[k]; });
        copy._syncAt = stamp;
        return copy;
      });
    }

    var data = {
      station_mgmt_data: {
        warrantyOrders: stampList(orders.warrantyOrders),
        nonWarrantyOrders: stampList(orders.nonWarrantyOrders),
        unclassifiedOrders: stampList(orders.unclassifiedOrders),
        warehouseLogs: Array.isArray(orders.warehouseLogs) ? orders.warehouseLogs.slice() : [],
        engineers: Array.isArray(orders.engineers) ? orders.engineers.slice() : [],
        reporters: Array.isArray(orders.reporters) ? orders.reporters.slice() : [],
        idCounters: (orders.idCounters && typeof orders.idCounters === 'object') ? orders.idCounters : {}
      },
      // localSeed 是新浏览器的离线兜底管理员，不上传、不覆盖云端正式账号。
      nj_accounts: accountsArray(readJson(storage, STORAGE.accounts, [])).filter(function (a) { return !(a && a.localSeed); }),
      af_namebook: readJson(storage, STORAGE.namebook, { extra: [], hidden: [] }) || { extra: [], hidden: [] }
    };
    return { data: data, stamp: stamp };
  }

  function request(url, opts, method, body) {
    var fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return Promise.resolve({ ok: false, msg: '当前环境不支持网络同步' });
    var init = {
      method: method || 'POST',
      headers: { 'Content-Type': 'application/json', 'x-relay-key': opts.key || RELAY_KEY },
      credentials: 'omit',
      cache: 'no-store'
    };
    if (body !== undefined) init.body = asciiJson(body);
    if (typeof AbortController === 'function' && opts.timeout !== 0) {
      var ctrl = new AbortController();
      init.signal = ctrl.signal;
      var timer = setTimeout(function () { ctrl.abort(); }, opts.timeout || 12000);
      return Promise.resolve(fetchFn(url, init))
        .then(function (r) { clearTimeout(timer); return r; })
        .catch(function (e) { clearTimeout(timer); throw e; });
    }
    return Promise.resolve(fetchFn(url, init));
  }

  function parse(url, opts, method, body) {
    return request(url, opts, method, body).then(function (r) {
      if (!r || !r.ok) throw new Error('同步服务返回 ' + (r && r.status ? r.status : '无响应'));
      return r.json();
    });
  }

  // 已确认从云端永久删除的历史工单（跨设备硬性墓碑）。
  // 与本机 af_deleted_ids 不同，它随代码下发，任何旧设备的旧缓存都无法把这些单带回云端。
  var HARD_DELETED_ORDER_IDS = {
    'E20260921-051': true,
    'E20260921-045': true,
    'E20260921-044': true,
    'E20260921-043': true
  };

  // 2026-12-29 用户口径：仅保留 NJ-YYYYMMDD-NNN 编号，所有非 NJ 编号旧底账一律清除且禁止回灌。
  // 旧底账实际编号形如 20260921-011 / E20260921-051 / G20261116-001 / A20261113-02，
  // 共同特征是内嵌 8 位日期 + 2 位以上序号；单测中的 WN-1 等占位 id 不受影响。
  function isLegacyOrderId(id) {
    var s = String(id === undefined || id === null ? '' : id).trim();
    if (!s) return false;
    if (/^NJ-\d{8}-\d{3}$/.test(s)) return false;
    return /\d{8}-\d{2,}/.test(s);
  }

  // 已归类/删除的工单墓碑。服务端按 id 合并只认「新增/更新」，不认删除，
  // 若不处理，被删掉的待分类单会被下一次拉取从旧公共副本复活。
  // 返回值始终合并了硬性墓碑。
  function readDeleted(storage) {
    var out = Object.create(null);
    Object.keys(HARD_DELETED_ORDER_IDS).forEach(function (id) { out[id] = true; });
    try {
      var raw = storage.getItem(STORAGE.deleted);
      if (!raw) return out;
      var m = JSON.parse(raw);
      if (m && typeof m === 'object' && !Array.isArray(m)) {
        Object.keys(m).forEach(function (k) { out[k] = m[k]; });
      }
    } catch (e) {}
    return out;
  }

  function stripDeleted(orders, deleted) {
    if (!deleted || !orders || typeof orders !== 'object') return orders;
    var out = {};
    Object.keys(orders).forEach(function (k) { out[k] = orders[k]; });
    ['warrantyOrders', 'nonWarrantyOrders', 'unclassifiedOrders'].forEach(function (k) {
      if (!Array.isArray(out[k])) return;
      out[k] = out[k].filter(function (o) {
        if (!o || !o.id) return true;
        var id = String(o.id);
        if (isLegacyOrderId(id)) return false;
        return !Object.prototype.hasOwnProperty.call(deleted, id);
      });
    });
    return out;
  }

  var ORDER_LISTS = ['warrantyOrders', 'nonWarrantyOrders', 'unclassifiedOrders'];

  // 记录最近一次成功同步的云端工单编号。用于 force 前做三向比对：
  // 上次云端有、当前云端没有 = 已被其他设备删除；本机仍留着就必须清除，不能回灌。
  function cloudOrderIds(data) {
    var d = data && data.data && typeof data.data === 'object' ? data.data : data;
    var sm = d && d.station_mgmt_data;
    var ids = Object.create(null);
    if (!sm || typeof sm !== 'object') return ids;
    ORDER_LISTS.forEach(function (k) {
      (Array.isArray(sm[k]) ? sm[k] : []).forEach(function (o) {
        if (o && o.id) ids[String(o.id)] = true;
      });
    });
    return ids;
  }

  function rememberCloudOrderIds(storage, data) {
    var ids = cloudOrderIds(data);
    try { storage.setItem(STORAGE.cloudIds, JSON.stringify({ at: nowIso(), ids: ids })); } catch (e) {}
  }

  function readCloudOrderIds(storage) {
    var snap = readJson(storage, STORAGE.cloudIds, null);
    return snap && snap.ids && typeof snap.ids === 'object' ? snap.ids : null;
  }

  // force 整包覆盖前的双向保护：
  // 1) 云端有、本机没有且无墓碑 -> 补进本机，避免落后快照冲掉别人新单；
  // 2) 上次云端有、当前云端没有 -> 已被其他设备删除，从本机三账清除，避免旧设备回灌复活。
  // 本机真正新建、上次云端和当前云端都没有的单保留；账号/名单不动。
  function mergeMissingOrders(storage, serverData) {
    var d = serverData && serverData.data && typeof serverData.data === 'object'
      ? serverData.data : serverData;
    var sm = d && d.station_mgmt_data;
    if (!sm || typeof sm !== 'object') return { added: [], removed: [] };
    var local = readJson(storage, STORAGE.orders, {}) || {};
    var currentIds = cloudOrderIds(serverData);
    var previousIds = readCloudOrderIds(storage);
    var removed = [];
    ORDER_LISTS.forEach(function (k) {
      if (!Array.isArray(local[k])) return;
      local[k] = local[k].filter(function (o) {
        if (!o || !o.id) return true;
        var id = String(o.id);
        if (HARD_DELETED_ORDER_IDS[id] || isLegacyOrderId(id)) { removed.push(id); return false; }
        if (previousIds && previousIds[id] && !currentIds[id]) { removed.push(id); return false; }
        return true;
      });
    });
    var known = Object.create(null);
    ORDER_LISTS.forEach(function (k) {
      (Array.isArray(local[k]) ? local[k] : []).forEach(function (o) {
        if (!o || !o.id) return;
        known[String(o.id)] = true;
        if (o.idCollisionFrom) known[String(o.idCollisionFrom)] = true; // 撞号改配前的旧 id 也算已知
      });
    });
    var deleted = readDeleted(storage) || {};
    var added = [];
    ORDER_LISTS.forEach(function (k) {
      var src = Array.isArray(sm[k]) ? sm[k] : [];
      var dst = Array.isArray(local[k]) ? local[k] : (local[k] = []);
      src.forEach(function (o) {
        if (!o || !o.id) return;
        var id = String(o.id);
        if (isLegacyOrderId(id)) return;                                   // 非 NJ 编号旧底账，一律不补回
        if (known[id]) return;                                             // 本机任一账已有（含搬移目标账）
        if (Object.prototype.hasOwnProperty.call(deleted, id)) return;     // 本机墓碑：已归类/已删，不复活
        dst.push(o);
        known[id] = true;
        added.push(id);
      });
    });
    if (added.length || removed.length) {
      try { storage.setItem(STORAGE.orders, JSON.stringify(local)); } catch (e) {}
    }
    return { added: added, removed: removed };
  }

  // 把本机数据推送到公共副本；返回服务端合并后的权威数据。
  // force=true 走服务端整包覆盖，用于「归类删除」这类必须传播删除的动作。
  // 整包覆盖前先拉云端补回落后快照缺失的工单（forceMergeMissing!==false 时），
  // 避免把别人新建的单冲掉；拉取失败则降级为原 force 推送，不阻断操作。
  function push(storage, opts) {
    opts = opts || {};
    var url = opts.url || STATE_URL;
    var restored = [];
    function doPush() {
      var packed = packLocal(storage, opts);
      if (opts.force) packed.force = true;
      return parse(url, opts, 'POST', packed)
        .then(function (j) {
          if (!j || !j.ok) throw new Error((j && j.msg) || '推送失败');
          if (j.data) rememberCloudOrderIds(storage, j.data);
          return {
            ok: true, rev: j.rev, updatedAt: j.updatedAt, persisted: !!j.persisted,
            data: j.data || null, msg: j.msg || '', restored: restored
          };
        })
        .catch(function (e) { return { ok: false, msg: e.message || '推送失败' }; });
    }
    if (!opts.force || opts.forceMergeMissing === false) return doPush();
    var popts = {};
    Object.keys(opts).forEach(function (k) { popts[k] = opts[k]; });
    popts.autoApply = false;
    return pull(storage, popts).then(function (r) {
      if (r && r.ok && r.hasData && r.data) {
        var m = mergeMissingOrders(storage, r.data);
        restored = m.added;
        if (m.added.length) {
          try { console.log('[sync] force 前补回云端缺失工单 ' + m.added.length + ' 条: ' + m.added.join(', ')); } catch (e) {}
        }
        if (m.removed.length) {
          try { console.log('[sync] force 前清除云端已删除旧单 ' + m.removed.length + ' 条: ' + m.removed.join(', ')); } catch (e) {}
        }
      }
      return doPush();
    }).catch(function () { return doPush(); });
  }

  // 把服务端数据写回本机。只覆盖共享的三类键；会话 identity 保持不动。
  function applyToLocal(storage, data, opts) {
    opts = opts || {};
    if (!data || typeof data !== 'object') return { orders: false, accounts: false, namebook: false };
    var d = data.data && typeof data.data === 'object' ? data.data : data;
    var out = { orders: false, accounts: false, namebook: false };
    // 服务端 hasData=true 即权威状态：空账也必须覆盖本机，这样管理员清空公共副本后，
    // 其它设备刷新即同步清空，不必每台手动点「重新载入台账」。
    // 注意：pull() 在服务端 hasData=false（从未初始化过）时直接返回、根本不会进入这里，
    // 所以「新设备初次同步被空数据抹掉」的风险由 pull 层拦截，无需在本层保留旧的保护条件。
    if (!opts.accountsOnly && d.station_mgmt_data && typeof d.station_mgmt_data === 'object') {
      // 拉取写回前按本机墓碑剔除已归类单，防止服务端残留的旧记录复活
      try { storage.setItem(STORAGE.orders, JSON.stringify(stripDeleted(d.station_mgmt_data, readDeleted(storage)))); out.orders = true; } catch (e) {}
      rememberCloudOrderIds(storage, d);
    }
    var serverAccounts = accountsArray(d.nj_accounts);
    var rawAccounts = readJson(storage, STORAGE.accounts, null);
    var localAccounts = accountsArray(rawAccounts).length;
    // 服务端有账号，或本机确实为空时才覆盖；写回时保持 auth-core 期望的 {version, accounts} 形状，
    // 避免把数组直接写进去导致账号库被 load() 判为无效。
    if (serverAccounts.length > 0 || localAccounts === 0) {
      var accountDb = { version: (rawAccounts && rawAccounts.version) || 1, accounts: serverAccounts };
      try { storage.setItem(STORAGE.accounts, JSON.stringify(accountDb)); out.accounts = true; } catch (e) {}
    }
    if (!opts.accountsOnly && d.af_namebook && typeof d.af_namebook === 'object') {
      try { storage.setItem(STORAGE.namebook, JSON.stringify(d.af_namebook)); out.namebook = true; } catch (e) {}
    }
    return out;
  }

  // 从公共副本拉取；autoApply=true 时直接写回本机。
  function pull(storage, opts) {
    opts = opts || {};
    var url = opts.url || STATE_URL;
    // 服务端 GET 从 query 读取 key（POST 读 header），补上避免 401。
    if (url.indexOf('key=') < 0) {
      url += (url.indexOf('?') >= 0 ? '&' : '?') + 'key=' + encodeURIComponent(opts.key || RELAY_KEY);
    }
    return parse(url, opts, 'GET')
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.msg) || '拉取失败');
        if (!j.hasData || !j.data) return { ok: true, hasData: false, rev: j.rev || 0, applied: null };
        var applied = opts.autoApply === false ? null : applyToLocal(storage, j.data, opts);
        return { ok: true, hasData: true, rev: j.rev || 0, updatedAt: j.updatedAt, data: j.data, applied: applied };
      })
      .catch(function (e) { return { ok: false, msg: e.message || '拉取失败' }; });
  }

  // 登录前只同步账号库，不提前写入工单和名单。新授权的同事因此能在登录页出现；
  // 公共副本不可达时返回失败，由调用方保留本机账号作为离线兜底。
  function pullAccounts(storage, opts) {
    opts = opts || {};
    var pullOpts = {};
    Object.keys(opts).forEach(function (k) { pullOpts[k] = opts[k]; });
    pullOpts.autoApply = false;
    return pull(storage, pullOpts).then(function (r) {
      if (r.ok && r.hasData && r.data) r.applied = applyToLocal(storage, r.data, { accountsOnly: true });
      return r;
    });
  }

  return {
    STATE_URL: STATE_URL,
    STORAGE: STORAGE,
    nowIso: nowIso,
    packLocal: packLocal,
    applyToLocal: applyToLocal,
    readDeleted: readDeleted,
    isLegacyOrderId: isLegacyOrderId,
    stripDeleted: stripDeleted,
    mergeMissingOrders: mergeMissingOrders,
    push: push,
    pull: pull,
    pullAccounts: pullAccounts
  };
});
