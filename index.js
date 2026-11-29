const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const COLLECTIONS = { marker: 'markers', bounty: 'bounties' };

function fail(message, code = 'BAD_REQUEST') { return { ok: false, code, error: message }; }
function safeRecord(doc, openid) {
  const { _id, ownerOpenId, ...rest } = doc;
  return { ...rest, id: _id, canEdit: !!openid && ownerOpenId === openid };
}
function required(value, fields) {
  return fields.every((key) => String(value[key] == null ? '' : value[key]).trim());
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const type = event.type === 'bounty' ? 'bounty' : 'marker';
  const collection = db.collection(COLLECTIONS[type]);
  const action = String(event.action || '');

  try {
    if (action === 'list') {
      const res = await collection.orderBy('createdAt', 'desc').limit(100).get();
      const rows = res.data.map((doc) => safeRecord(doc, OPENID));
      const fileIDs = [...new Set(rows.map((x) => x.photoUrl).filter((x) => typeof x === 'string' && x.startsWith('cloud://')))];
      if (fileIDs.length) {
        const urls = await cloud.getTempFileURL({ fileList: fileIDs });
        const urlMap = new Map(urls.fileList.map((x) => [x.fileID, x.tempFileURL]));
        rows.forEach((row) => { if (urlMap.has(row.photoUrl)) row.photoUrl = urlMap.get(row.photoUrl); });
      }
      return { ok: true, data: rows };
    }

    if (action === 'create') {
      const value = event.record || {};
      const fields = type === 'marker'
        ? ['itemName', 'category', 'dropAt', 'foundAt', 'contact', 'photoUrl']
        : ['itemName', 'category', 'lostPlace', 'contact', 'rewardAmount'];
      if (!required(value, fields)) return fail('请填写必填信息');
      const now = Date.now();
      const record = { ...value, ownerOpenId: OPENID, createdAt: now, updatedAt: now };
      delete record.photoPath;
      if (type === 'bounty') {
        const amount = Number(value.rewardAmount);
        if (!Number.isFinite(amount) || amount < 0) return fail('悬赏金额格式不正确');
        record.rewardAmount = String(amount);
      }
      const res = await collection.add({ data: record });
      return { ok: true, data: { ...record, id: res._id, canEdit: true } };
    }

    if (action === 'resolve') {
      const id = String(event.id || '');
      if (!id) return fail('记录编号缺失');
      const found = await collection.doc(id).get().catch(() => null);
      if (!found || !found.data) return fail('这条信息不存在');
      if (!OPENID || found.data.ownerOpenId === OPENID) return fail('只能由其他用户标记为已拾取或已找到', 'FORBIDDEN');
      if (found.data.resolved) return { ok:true, data:safeRecord(found.data, OPENID) };
      const patch = { resolved:true, resolvedAt:Date.now(), resolvedBy:OPENID, updatedAt:Date.now() };
      await collection.doc(id).update({ data:patch });
      return { ok:true, data:{ ...found.data, ...patch, id, canEdit:false } };
    }

    if (action === 'update' || action === 'delete') {
      const id = String(event.id || '');
      if (!id) return fail('记录编号缺失');
      const found = await collection.doc(id).get().catch(() => null);
      if (!found || !found.data || found.data.ownerOpenId !== OPENID) return fail('没有权限修改这条记录', 'FORBIDDEN');
      if (action === 'delete') {
        await collection.doc(id).remove();
        return { ok: true, data: { id } };
      }
      const value = event.record || {};
      const allowed = type === 'marker'
        ? ['itemName', 'category', 'dropAt', 'foundAt', 'photoUrl', 'contact', 'x', 'y']
        : ['itemName', 'category', 'lostFrom', 'lostTo', 'lostPlace', 'description', 'contact', 'rewardAmount', 'photoUrl', 'x', 'y'];
      const patch = {};
      allowed.forEach((key) => { if (Object.prototype.hasOwnProperty.call(value, key)) patch[key] = value[key]; });
      if (type === 'bounty' && patch.rewardAmount !== undefined) {
        const amount = Number(patch.rewardAmount);
        if (!Number.isFinite(amount) || amount < 0) return fail('悬赏金额格式不正确');
        patch.rewardAmount = String(amount);
      }
      patch.updatedAt = Date.now();
      await collection.doc(id).update({ data: patch });
      return { ok: true, data: { ...found.data, ...patch, id, canEdit: true } };
    }

    return fail('未知操作');
  } catch (error) {
    console.error('lostfound cloud function failed:', action, type, error);
    return fail(error.message || '云端操作失败', 'SERVER_ERROR');
  }
};
