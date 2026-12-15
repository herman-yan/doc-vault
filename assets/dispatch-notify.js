/* 宁家服务北京直营站 · 工单钉钉提醒（浏览器侧）
 * 职责：把派单事实整理成payload，调用转发服务；不碰 DOM、不碰存储，便于单测。
 * 加签密钥只存在转发服务端，本文件不含密钥。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DISPATCH_NOTIFY = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var RELAY_URL = 'https://nj-dispatch-relay.app.workbuddy.host/notify?sharecode=6OF6AIIPFN';
  var RELAY_KEY = 'njRelay_2026_9d4f7a1c6b8e2d50';
  // 工单系统页面地址：钉钉消息里的「打开工单填写」链接指向这里，
  // 带 kind/id 参数，页面登录后自动定位到该工单。可在 opts.siteUrl 覆盖以便测试。
  var SITE_URL = 'https://herman-yan.github.io/ningservice-management-system/work-order/';

  // 中文转 \uXXXX 后传输：转发服务逐网络块解码 UTF-8，直接发中文原字节时
  // 块边界切在汉字中间会产生 U+FFFD 乱码。纯 ASCII 的 \uXXXX 不受分块影响，
  // JSON.parse 会自动还原中文。
  function asciiJson(obj) {
    return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, function (ch) {
      return '\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
    });
  }

  function orderUrl(kind, id, siteUrl) {
    var base = clean(siteUrl || SITE_URL);
    if (!base) return '';
    // 待分类工单使用 U 通道，深链回未分类池；不能误拼成 NW 导致点开找不到单。
    var k = String(kind === 'WN' || kind === '保内' || kind === 'wn' ? 'WN'
      : (kind === 'U' || kind === '待分类' || kind === 'u' ? 'U' : 'NW'));
    return base + '?kind=' + k + '&id=' + encodeURIComponent(clean(id));
  }

  function clean(v) {
    return String(v == null ? '' : v).trim();
  }

  function pick(o, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = clean(o && o[keys[i]]);
      if (v) return v;
    }
    return '';
  }

  function localTime(d) {
    try {
      return (d || new Date()).toLocaleString('zh-CN', { hour12: false });
    } catch (e) {
      return String(d || new Date());
    }
  }

  function buildPayload(kind, order, engineer, operator, now, opts) {
    opts = opts || {};
    var o = order || {};
    var isWn = kind === 'WN' || kind === '保内' || kind === 'wn';
    var isU = kind === 'U' || kind === '待分类' || kind === 'u';
    var id = pick(o, ['id', 'seq', 'orderNo', 'gssOrderNo']);
    return {
      id: id,
      url: orderUrl(isWn ? 'WN' : (isU ? 'U' : 'NW'), id, opts.siteUrl),
      kind: isWn ? '保内' : (isU ? '待分类' : '保外'),
      engineer: clean(engineer) || pick(o, ['engineer', 'repairEngineer']),
      customer: isU
        ? pick(o, ['customerName', 'signedCustomer', 'customer', 'contactName', 'bizContact'])
        : (isWn ? pick(o, ['customerName', 'customer', 'contactName']) : pick(o, ['signedCustomer', 'customerName', 'customer', 'bizContact'])),
      vehicle: isU
        ? pick(o, ['vehicleInfo', 'plateNumber', 'carNo', 'vin', 'barcode'])
        : (isWn ? pick(o, ['vehicleInfo', 'plateNumber', 'carNo']) : pick(o, ['plateNumber', 'vehicleInfo', 'vin', 'barcode'])),
      fault: pick(o, ['faultDesc', 'projectType', 'orderType', 'fault', 'remark']),
      operator: clean(operator) || '未署名',
      time: localTime(now)
    };
  }

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function relayBase(opts) {
    var url = opts.url || RELAY_URL;
    return url.replace(/\/notify\/?(?:\?.*)?$/, '');
  }

  function requestJson(url, opts, method, body, extraHeaders) {
    var fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return Promise.resolve({ ok: false, msg: '当前环境不支持网络提醒' });
    var headers = { 'Content-Type': 'application/json', 'x-relay-key': opts.key };
    if (extraHeaders) Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
    var init = {
      method: method || 'POST',
      headers: headers,
      credentials: 'omit',
      cache: 'no-store'
    };
    if (body !== undefined) init.body = asciiJson(body);
    if (typeof AbortController === 'function' && opts.timeout !== 0) {
      var ctrl = new AbortController();
      init.signal = ctrl.signal;
      var timer = setTimeout(function () { ctrl.abort(); }, opts.timeout || 10000);
      return Promise.resolve(fetchFn(url, init))
        .then(function (r) { clearTimeout(timer); return r; })
        .catch(function (e) { clearTimeout(timer); throw e; });
    }
    return Promise.resolve(fetchFn(url, init));
  }

  // 建单/派单提醒偶发漏推，多因网络抖动或服务冷启动；对此类错误自动重试，
  // 业务性失败（参数错误、钉钉明确拒绝）不重试，避免重复打扰。
  function postPayload(payload, opts) {
    opts = opts || {};
    if (!payload.id || !payload.engineer) {
      return Promise.resolve({ ok: false, msg: '工单编号或工程师为空', payload: payload });
    }
    var fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return Promise.resolve({ ok: false, msg: '当前环境不支持网络提醒', payload: payload });
    }
    var url = opts.url || RELAY_URL;
    var key = Object.prototype.hasOwnProperty.call(opts, 'key') ? opts.key : RELAY_KEY;
    var cfg = Object.assign({ key: key, fetchImpl: fetchFn }, opts, { url: url });
    var retries = opts.retries === undefined ? 2 : Math.max(0, opts.retries);
    var delays = opts.retryDelay === undefined ? [300, 900] : opts.retryDelay;
    var body = Object.assign({}, payload);
    if (opts.force) body.force = true;

    function attempt(i) {
      return requestJson(url, cfg, 'POST', body)
        .then(function (r) {
          if (!r || !r.ok) throw new Error('转发服务返回 ' + (r && r.status ? r.status : '无响应'));
          return r.json();
        })
        .then(function (j) {
          return {
            ok: !!(j && j.ok),
            skipped: !!(j && j.skipped),
            atMatched: !!(j && j.atMatched),
            msg: (j && (j.msg || j.errmsg)) || '未知结果',
            payload: payload
          };
        })
        .catch(function (e) {
          if (i < retries) {
            var d = Array.isArray(delays) ? (delays[i] || delays[delays.length - 1] || 0) : delays;
            return wait(d).then(function () { return attempt(i + 1); });
          }
          return { ok: false, msg: (e && e.message) || '发送失败', payload: payload };
        });
    }
    return attempt(0);
  }

  function getAtDirectory(opts) {
    opts = opts || {};
    var url = relayBase(opts) + '/at-directory?key=' + encodeURIComponent(
      Object.prototype.hasOwnProperty.call(opts, 'key') ? opts.key : RELAY_KEY);
    var cfg = Object.assign({}, opts, {
      key: Object.prototype.hasOwnProperty.call(opts, 'key') ? opts.key : RELAY_KEY,
      fetchImpl: opts.fetchImpl || (typeof fetch === 'function' ? fetch : null)
    });
    return requestJson(url, cfg, 'GET')
      .then(function (r) {
        if (!r || !r.ok) throw new Error('读取名单失败（' + (r && r.status ? r.status : '无响应') + '）');
        return r.json();
      })
      .then(function (j) { return { ok: !!(j && j.ok), directory: (j && j.directory) || {} }; })
      .catch(function (e) { return { ok: false, directory: {}, msg: e.message }; });
  }

  function saveAtDirectory(directory, opts) {
    opts = opts || {};
    var url = relayBase(opts) + '/at-directory';
    var cfg = Object.assign({}, opts, {
      key: Object.prototype.hasOwnProperty.call(opts, 'key') ? opts.key : RELAY_KEY,
      fetchImpl: opts.fetchImpl || (typeof fetch === 'function' ? fetch : null)
    });
    return requestJson(url, cfg, 'POST', { directory: directory || {} })
      .then(function (r) {
        if (!r || !r.ok) throw new Error('保存名单失败（' + (r && r.status ? r.status : '无响应') + '）');
        return r.json();
      })
      .then(function (j) {
        return { ok: !!(j && j.ok), msg: (j && j.msg) || '', persisted: !!(j && j.persisted) };
      })
      .catch(function (e) { return { ok: false, msg: e.message }; });
  }

  function notify(kind, order, engineer, operator, opts) {
    opts = opts || {};
    return postPayload(buildPayload(kind, order, engineer, operator, opts.now, opts), opts);
  }

  // 工程师更新工单状态：与「派单提醒」分开成独立场景，服务端据此渲染不同文案与独立去重。
  // engineer 取责任工程师（而非操作人），这样群里 @ 到的仍是该单负责人。
  function buildStatusPayload(kind, order, engineer, operator, change, now, opts) {
    opts = opts || {};
    var c = change || {};
    var p = buildPayload(kind, order, engineer, operator, now, opts);
    p.scene = 'status';
    p.fromStatus = clean(c.from) || '—';
    p.toStatus = clean(c.to) || '—';
    p.actionLabel = clean(c.label) || '状态更新';
    p.note = clean(c.note) || '—';
    return p;
  }

  function notifyStatus(kind, order, engineer, operator, change, opts) {
    opts = opts || {};
    return postPayload(buildStatusPayload(kind, order, engineer, operator, change, opts.now, opts), opts);
  }

  // 「已接单未进行」每日清单：仍然走同一条转发通道，正文列出工单与等待天数。
  // 责任工程师要真 @ 到本人：收集去重后的姓名放进 atNames，转发服务按名单映射批量 @。
  function sendDigest(items, operator, opts) {
    opts = opts || {};
    var list = Array.isArray(items) ? items : [];
    var lines = list.slice(0, 20).map(function (x) {
      return (x.id || '?') + '（' + (x.engineer || '未指派') + '，已等待' + (x.days || 0) + '天）';
    }).join('；');
    var names = [];
    list.forEach(function (x) {
      var n = clean(x && x.engineer);
      if (!n || n === '—' || n === '-' || n === '未指派' || n === '当班负责人') return;
      if (names.indexOf(n) < 0) names.push(n);
    });
    var engineerLabel = names.length
      ? (names.slice(0, 3).join('、') + (names.length > 3 ? '等' + names.length + '人' : ''))
      : '当班负责人';
    var d = opts.now || new Date();
    var stamp = String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    var payload = {
      id: 'DIGEST-' + stamp,
      kind: '已接单未进行提醒',
      engineer: engineerLabel,
      atNames: names,
      customer: '共 ' + list.length + ' 单未开工',
      vehicle: '—',
      fault: lines || '暂无',
      operator: clean(operator) || '系统',
      time: localTime(d)
    };
    return postPayload(payload, opts);
  }

  return {
    RELAY_URL: RELAY_URL,
    SITE_URL: SITE_URL,
    orderUrl: orderUrl,
    buildPayload: buildPayload,
    notify: notify,
    buildStatusPayload: buildStatusPayload,
    notifyStatus: notifyStatus,
    sendDigest: sendDigest,
    getAtDirectory: getAtDirectory,
    saveAtDirectory: saveAtDirectory
  };
});
