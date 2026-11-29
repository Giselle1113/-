const app = getApp();
const MAP_IMAGE = 'https://jjc.cumt.edu.cn/__local/5/91/1B/F92E5F36952DF67F6C565E2AB70_2B8F2590_16CB99.jpg';
const CATEGORIES = ['卡片类','衣服类','饰品类','电子设备类','钥匙门禁类','文具书籍类','水杯餐具类','运动用品类','雨伞日用品类','其他'];
const COLORS = {'卡片类':'#3878b8','衣服类':'#8656a5','饰品类':'#c28b22','电子设备类':'#d85848','钥匙门禁类':'#458c69','文具书籍类':'#566bb2','水杯餐具类':'#229b9b','运动用品类':'#cc5e83','雨伞日用品类':'#748294','其他':'#66736d'};

Page({
  data: {
    mapImage: MAP_IMAGE, categories: CATEGORIES, mode: 'map', searchMode: 'name',
    rows: [], visibleRows: [], mapRows: [], bounties: [], visibleBounties: [], mapBounties: [],
    category: '', query: '', bountyQuery: '', status: '正在连接共享记录…',
    addingMap: false, waitingBountyPoint: false, waitingMarkerPoint: false, movingMarkerId: '', showForm: false, editing: false,
    formType: 'marker', form: {}, detail: null, showContact: false,
    focusedMarkerId: '', focusedBountyId: '', focusAnimating: false,
    saving: false, mapX: 0, mapY: 0, mapScale: 0.22, mapFitScale: 0.22, mapMinScale: 0.143, mapMaxScale: 2.64, mapWidth: 1800, mapHeight: 2700,
    panelHeight: 0, panelCollapsed: false, panelDragging: false, pinColors: COLORS
  },
  onLoad() {
    const info = wx.getSystemInfoSync();
    this.panelWindowHeight = info.windowHeight || 700;
    const safeBottom = info.safeArea ? Math.max(0, (info.screenHeight || info.windowHeight) - info.safeArea.bottom) : 0;
    this.panelCollapsedHeight = Math.round(74 + safeBottom);
    this.panelExpandedHeight = Math.round(this.panelWindowHeight * 0.6);
    this.panelMaxHeight = Math.round(this.panelWindowHeight * 0.88);
    this.setData({ panelHeight:this.panelExpandedHeight });
    this.mapTransform = { x:0, y:0, scale:this.data.mapScale };
    this.loadedOnce = false;
    this.loadRows().finally(() => { this.loadedOnce = true; });
    this.fitMap();
    this.refreshTimer = setInterval(() => this.loadRows(), 15000);
  },
  onShow() { if (this.loadedOnce) this.loadRows(); },
  onUnload() { if (this.refreshTimer) clearInterval(this.refreshTimer); if (this.infoCardTapTimer) clearTimeout(this.infoCardTapTimer); if (this.focusTimer) clearTimeout(this.focusTimer); if (this.focusAnimationTimer) clearTimeout(this.focusAnimationTimer); },
  onPullDownRefresh() { this.loadRows().finally(() => wx.stopPullDownRefresh()); },
  async callCloud(action, type, record = {}, id = '') {
    if (!app.globalData.cloudReady || !wx.cloud) throw new Error('云开发未初始化，请确认环境 ID');
    const response = await wx.cloud.callFunction({ name: 'lostfound', data: { action, type, record, id } });
    const result = response.result || {};
    if (!result.ok) throw new Error(result.error || '云端操作失败');
    return result.data;
  },
  async loadRows() {
    try {
      const [markers, bounties] = await Promise.all([this.callCloud('list', 'marker'), this.callCloud('list', 'bounty')]);
      const markerRows = markers.map(x => ({ ...x, type: 'marker' }));
      const bountyRows = bounties.map(x => ({ ...x, type: 'bounty' }));
      this.setData({ rows: markerRows, bounties: bountyRows, status: '共享数据已更新' });
      this.applyFilters();
    } catch (e) { this.setData({ status: '尚未连接线上后端' }); wx.showToast({ title: e.message || '加载失败', icon: 'none' }); }
  },
  applyFilters() {
    const q = (this.data.query || '').trim().toLocaleLowerCase();
    let markers = this.data.rows.slice();
    if (this.data.category) markers = markers.filter(x => x.category === this.data.category);
    if (q) markers = markers.filter(x => this.data.searchMode === 'time' ? String(x.foundAt || '').toLocaleLowerCase().includes(q) : String(x.itemName || '').toLocaleLowerCase().includes(q));
    const bq = (this.data.bountyQuery || '').trim().toLocaleLowerCase();
    let bounties = this.data.bounties.slice();
    if (bq) bounties = bounties.filter(x => [x.itemName, x.lostPlace, x.description].some(v => String(v || '').toLocaleLowerCase().includes(bq)));
    const activeFirst = (a, b) => Number(!!a.resolved) - Number(!!b.resolved);
    markers.sort(activeFirst);
    bounties.sort(activeFirst);
    this.setData({ visibleRows:markers, visibleBounties:bounties, mapRows:markers.filter(x => !x.resolved), mapBounties:bounties.filter(x => !x.resolved) });
  },
  switchMode(e) { this.setData({ mode: e.currentTarget.dataset.mode, panelCollapsed: false, panelHeight:this.panelExpandedHeight || this.data.panelHeight, category: '', query: '' }); this.applyFilters(); },
  onQuery(e) { this.setData({ query: e.detail.value }); this.applyFilters(); },
  onBountyQuery(e) { this.setData({ bountyQuery: e.detail.value }); this.applyFilters(); },
  chooseCategory(e) { const value = CATEGORIES[Number(e.detail.value)] || ''; this.setData({ category: value }); this.applyFilters(); },
  toggleSearchMode() { this.setData({ searchMode: this.data.searchMode === 'name' ? 'time' : 'name', query: '' }); this.applyFilters(); },
  startAdd() {
    if (this.data.mode === 'bounty') { this.openForm('bounty'); return; }
    this.blockMapTapUntil = 0;
    this.mapGesture = null;
    this.setData({ addingMap: true, waitingBountyPoint: false });
    wx.showToast({ title: '点击地图放置标记', icon: 'none' });
  },
  mapTouchStart(e) {
    const touches = e.touches || [];
    const first = touches[0];
    if (!first) return;
    const startX = Number.isFinite(first.clientX) ? first.clientX : first.pageX;
    const startY = Number.isFinite(first.clientY) ? first.clientY : first.pageY;
    if (!Number.isFinite(startX) || !Number.isFinite(startY)) return;
    const transform = this.mapTransform || { x:this.data.mapX, y:this.data.mapY, scale:this.data.mapScale };
    if (touches.length > 1) {
      this.beginPinch(touches, transform, true);
      return;
    }
    this.mapGesture = { mode:'pan', startX, startY, startMapX:transform.x, startMapY:transform.y, moved:false, multiTouch:false };
  },
  beginPinch(touches, transform, moved) {
    const first = touches[0];
    const second = touches[1];
    if (!first || !second || !this.mapRect) return;
    const x1 = Number.isFinite(first.clientX) ? first.clientX : first.pageX;
    const y1 = Number.isFinite(first.clientY) ? first.clientY : first.pageY;
    const x2 = Number.isFinite(second.clientX) ? second.clientX : second.pageX;
    const y2 = Number.isFinite(second.clientY) ? second.clientY : second.pageY;
    if (![x1,y1,x2,y2].every(Number.isFinite)) return;
    const centerX = (x1 + x2) / 2 - this.mapRect.left;
    const centerY = (y1 + y2) / 2 - this.mapRect.top;
    const distance = Math.max(1, Math.hypot(x2 - x1, y2 - y1));
    const scale = transform.scale || this.data.mapScale;
    this.mapGesture = {
      mode:'pinch', startDistance:distance, startScale:scale,
      worldX:(centerX - transform.x) / scale, worldY:(centerY - transform.y) / scale,
      moved:!!moved, multiTouch:true
    };
  },
  mapTouchMove(e) {
    const gesture = this.mapGesture;
    if (!gesture || !this.mapRect) return;
    const touches = e.touches || [];
    if (touches.length > 1) {
      if (gesture.mode !== 'pinch') this.beginPinch(touches, this.mapTransform || { x:this.data.mapX, y:this.data.mapY, scale:this.data.mapScale }, true);
      const pinch = this.mapGesture;
      if (!pinch || pinch.mode !== 'pinch') return;
      const first = touches[0];
      const second = touches[1];
      const x1 = Number.isFinite(first.clientX) ? first.clientX : first.pageX;
      const y1 = Number.isFinite(first.clientY) ? first.clientY : first.pageY;
      const x2 = Number.isFinite(second.clientX) ? second.clientX : second.pageX;
      const y2 = Number.isFinite(second.clientY) ? second.clientY : second.pageY;
      if (![x1,y1,x2,y2].every(Number.isFinite)) return;
      const centerX = (x1 + x2) / 2 - this.mapRect.left;
      const centerY = (y1 + y2) / 2 - this.mapRect.top;
      const distance = Math.max(1, Math.hypot(x2 - x1, y2 - y1));
      const scale = Math.max(this.data.mapMinScale, Math.min(this.data.mapMaxScale, pinch.startScale * distance / pinch.startDistance));
      const x = centerX - pinch.worldX * scale;
      const y = centerY - pinch.worldY * scale;
      pinch.moved = true;
      pinch.multiTouch = true;
      this.mapTransform = { x, y, scale };
      this.setData({ mapX:x, mapY:y, mapScale:scale });
      return;
    }
    const first = touches[0];
    if (!first) return;
    if (gesture.mode === 'pinch') {
      const startX = Number.isFinite(first.clientX) ? first.clientX : first.pageX;
      const startY = Number.isFinite(first.clientY) ? first.clientY : first.pageY;
      if (!Number.isFinite(startX) || !Number.isFinite(startY)) return;
      this.mapGesture = { mode:'pan', startX, startY, startMapX:this.mapTransform.x, startMapY:this.mapTransform.y, moved:true, multiTouch:true };
      return;
    }
    const moveX = Number.isFinite(first.clientX) ? first.clientX : first.pageX;
    const moveY = Number.isFinite(first.clientY) ? first.clientY : first.pageY;
    if (!Number.isFinite(moveX) || !Number.isFinite(moveY)) return;
    if (Math.hypot(moveX - gesture.startX, moveY - gesture.startY) > 16) gesture.moved = true;
    const x = gesture.startMapX + moveX - gesture.startX;
    const y = gesture.startMapY + moveY - gesture.startY;
    this.mapTransform = { x, y, scale:this.mapTransform.scale };
    this.setData({ mapX:x, mapY:y });
  },
  mapTouchEnd(e) {
    const gesture = this.mapGesture;
    if (!gesture) return;
    const remaining = e.touches || [];
    if (remaining.length > 1) return;
    if (remaining.length === 1) {
      const touch = remaining[0];
      const startX = Number.isFinite(touch.clientX) ? touch.clientX : touch.pageX;
      const startY = Number.isFinite(touch.clientY) ? touch.clientY : touch.pageY;
      if (!Number.isFinite(startX) || !Number.isFinite(startY)) return;
      const transform = this.mapTransform || { x:this.data.mapX, y:this.data.mapY, scale:this.data.mapScale };
      this.mapGesture = { mode:'pan', startX, startY, startMapX:transform.x, startMapY:transform.y, moved:gesture.moved, multiTouch:gesture.multiTouch };
      return;
    }
    const placeOnRelease = !gesture.moved && !gesture.multiTouch && !this.skipMapTapPlacement &&
      (this.data.addingMap || this.data.waitingBountyPoint || this.data.waitingMarkerPoint);
    this.skipMapTapPlacement = false;
    if (gesture.moved || gesture.multiTouch) this.blockMapTapUntil = Date.now() + 300;
    this.mapGesture = null;
    if (placeOnRelease) {
      this.tapMap({ changedTouches:e.changedTouches || [], touches:[] });
      return;
    }
    if (gesture.moved || gesture.multiTouch) this.normalizeMapPosition();
  },
  mapPinTouchEnd(e) {
    if (!(e.touches || []).length) this.skipMapTapPlacement = true;
    this.mapTouchEnd(e);
  },
  normalizeMapPosition() {
    const rect = this.mapRect;
    const transform = this.mapTransform;
    if (!rect || !transform || !this.data.mapWidth || !this.data.mapHeight) return;
    const scale = Math.max(this.data.mapMinScale, Math.min(this.data.mapMaxScale, transform.scale || this.data.mapFitScale));
    const renderedWidth = this.data.mapWidth * scale;
    const renderedHeight = this.data.mapHeight * scale;
    const x = renderedWidth <= rect.width
      ? (scale <= this.data.mapFitScale + 0.001 ? (rect.width - renderedWidth) / 2 : Math.max(0, Math.min(rect.width - renderedWidth, transform.x)))
      : Math.max(rect.width - renderedWidth, Math.min(0, transform.x));
    const y = renderedHeight <= rect.height
      ? (scale <= this.data.mapFitScale + 0.001 ? (rect.height - renderedHeight) / 2 : Math.max(0, Math.min(rect.height - renderedHeight, transform.y)))
      : Math.max(rect.height - renderedHeight, Math.min(0, transform.y));
    if (Math.abs(x - transform.x) < 1 && Math.abs(y - transform.y) < 1 && scale === transform.scale) return;
    this.mapTransform = { x, y, scale };
    this.setData({ mapX:x, mapY:y, mapScale:scale });
  },
  tapMap(e) {
    if (!this.data.addingMap && !this.data.waitingBountyPoint && !this.data.waitingMarkerPoint) return;
    if ((this.blockMapTapUntil && Date.now() < this.blockMapTapUntil) || (this.mapGesture && (this.mapGesture.moved || this.mapGesture.multiTouch))) return;
    const t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
    const clientX = t ? (Number.isFinite(t.clientX) ? t.clientX : t.pageX) : (e.detail && Number.isFinite(e.detail.x) ? this.mapRect.left + e.detail.x : NaN);
    const clientY = t ? (Number.isFinite(t.clientY) ? t.clientY : t.pageY) : (e.detail && Number.isFinite(e.detail.y) ? this.mapRect.top + e.detail.y : NaN);
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY) || !this.mapRect) return;
    const transform = this.mapTransform || { x:this.data.mapX, y:this.data.mapY, scale:this.data.mapScale };
    const x = Math.max(0, Math.min(this.data.mapWidth, (clientX - this.mapRect.left - transform.x) / transform.scale));
    const y = Math.max(0, Math.min(this.data.mapHeight, (clientY - this.mapRect.top - transform.y) / transform.scale));
    if (this.data.waitingMarkerPoint) {
      const id = this.data.movingMarkerId;
      this.setData({ waitingMarkerPoint:false, movingMarkerId:'', detail:null });
      this.callCloud('update', 'marker', { x, y }, id).then(() => this.loadRows()).then(() => wx.showToast({ title:'位置已更新' })).catch(error => wx.showToast({ title:error.message||'位置修改失败', icon:'none' }));
      return;
    }
    if (this.data.waitingBountyPoint) {
      const form = { ...this.data.form, x, y };
      this.setData({ waitingBountyPoint: false, showForm: true, form });
      return;
    }
    this.openForm('marker', { x, y });
  },
  onMapChange(e) {
    const d = e.detail || {};
    const transform = this.mapTransform || { x:this.data.mapX, y:this.data.mapY, scale:this.data.mapScale };
    if (Number.isFinite(d.x)) transform.x = d.x;
    if (Number.isFinite(d.y)) transform.y = d.y;
    if (Number.isFinite(d.scale)) transform.scale = d.scale;
    this.mapTransform = transform;
  },
  onMapReady(e) {
    const width = e && e.detail && e.detail.width || this.data.mapWidth;
    const height = e && e.detail && e.detail.height || this.data.mapHeight;
    this.setData({ mapWidth: width, mapHeight: height }, () => {
      wx.createSelectorQuery().in(this).select('.map-area').boundingClientRect(r => { if (r) { this.mapRect = r; this.fitMap(); } }).exec();
    });
  },
  fitMap() {
    wx.createSelectorQuery().in(this).select('.map-area').boundingClientRect(r => {
      if (!r) return;
      const scale = Math.min(r.width / this.data.mapWidth, r.height / this.data.mapHeight);
      if (!Number.isFinite(scale) || scale <= 0) return;
      const x = (r.width - this.data.mapWidth * scale) / 2;
      const y = (r.height - this.data.mapHeight * scale) / 2;
      this.mapRect = r;
      this.mapTransform = { x, y, scale };
      this.setData({ mapFitScale:scale, mapMinScale:scale, mapMaxScale:scale * 12, mapScale:scale, mapX:x, mapY:y });
    }).exec();
  },
  zoomMap(e) {
    const factor = Number(e.currentTarget.dataset.factor);
    const r = this.mapRect;
    if (!r || !Number.isFinite(factor)) return;
    const current = this.mapTransform || { x:this.data.mapX, y:this.data.mapY, scale:this.data.mapScale };
    const fitScale = this.data.mapFitScale || current.scale;
    const nextScale = Math.max(fitScale * 0.65, Math.min(fitScale * 12, current.scale * factor));
    const anchorX = r.width / 2;
    const anchorY = r.height / 2;
    const worldX = (anchorX - current.x) / current.scale;
    const worldY = (anchorY - current.y) / current.scale;
    const x = anchorX - worldX * nextScale;
    const y = anchorY - worldY * nextScale;
    this.mapTransform = { x, y, scale:nextScale };
    this.setData({ mapX:x, mapY:y, mapScale:nextScale });
  },
  cancelMapAction() { this.setData({ addingMap: false, waitingBountyPoint: false, waitingMarkerPoint:false, movingMarkerId:'' }); },
  openForm(type, point = {}) { this.setData({ detail: null, showForm: true, editing: false, formType: type, form: { category: '', categoryIndex: Math.max(0, CATEGORIES.indexOf(point.category)), ...point }, addingMap: false, waitingBountyPoint: false }); },
  editDetail() { const row = this.data.detail; if (!row || !row.canEdit) return; const { type, ...form } = row; form.categoryIndex = Math.max(0, CATEGORIES.indexOf(row.category)); this.setData({ showForm: true, editing: true, formType: type, form: { ...form, photoPath: '' }, detail: null }); },
  closeForm() { this.setData({ showForm: false, form: {}, editing: false }); },
  stopTap() {},
  formInput(e) { const key = e.currentTarget.dataset.key; this.setData({ [`form.${key}`]: e.detail.value }); },
  formCategory(e) { this.setData({ 'form.category': CATEGORIES[Number(e.detail.value)] || '' }); },
  choosePhoto() { wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], success: r => this.setData({ 'form.photoPath': r.tempFiles[0].tempFilePath }) }); },
  async uploadPhoto(path, type) {
    const ext = (path.match(/\.(jpg|jpeg|png|webp)$/i) || [,'jpg'])[1].toLowerCase();
    const res = await wx.cloud.uploadFile({ cloudPath: `${type}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`, filePath: path });
    return res.fileID;
  },
  async saveRecord() {
    if (this.data.saving) return;
    const f = this.data.form || {}; const bounty = this.data.formType === 'bounty';
    const place = bounty ? f.lostPlace : f.dropAt;
    if (!f.itemName || !f.category || !place || (!bounty && (!f.foundAt || !String(f.contact || '').trim() || (!f.photoPath && !f.photoUrl))) || (bounty && (!f.contact || f.rewardAmount === undefined || f.rewardAmount === ''))) { wx.showToast({ title: '请填写必填信息', icon: 'none' }); return; }
    this.setData({ saving: true });
    const wasEditing = this.data.editing;
    try {
      const photoUrl = f.photoPath ? await this.uploadPhoto(f.photoPath, bounty ? 'bounties' : 'markers') : (f.photoUrl || '');
      const record = bounty
        ? { itemName:f.itemName, category:f.category, lostFrom:f.lostFrom||'', lostTo:f.lostTo||'', lostPlace:f.lostPlace, description:f.description||'', contact:f.contact, rewardAmount:f.rewardAmount, photoUrl, x:f.x||0, y:f.y||0 }
        : { itemName:f.itemName, category:f.category, dropAt:f.dropAt, foundAt:f.foundAt, contact:f.contact||'', photoUrl, x:f.x||0, y:f.y||0 };
      await this.callCloud(this.data.editing ? 'update' : 'create', bounty ? 'bounty' : 'marker', record, f.id || '');
      this.setData({ showForm:false, form:{}, editing:false }); await this.loadRows(); wx.showToast({ title: wasEditing ? '修改成功' : '发布成功' });
    } catch (e) { wx.showToast({ title:e.message||'保存失败', icon:'none' }); }
    finally { this.setData({ saving:false }); }
  },
  handleInfoCardTap(e) {
    const type = e.currentTarget.dataset.type === 'bounty' ? 'bounty' : 'marker';
    const list = type === 'bounty' ? this.data.visibleBounties : this.data.visibleRows;
    const row = list[Number(e.currentTarget.dataset.index)];
    if (!row || row.resolved) return;
    const key = `${type}:${row.id || e.currentTarget.dataset.index}`;
    const now = Date.now();
    if (this.lastInfoCardTap && this.lastInfoCardTap.key === key && now - this.lastInfoCardTap.time <= 320) {
      clearTimeout(this.infoCardTapTimer);
      this.lastInfoCardTap = null;
      this.openDetail(e);
      return;
    }
    this.lastInfoCardTap = { key, time:now };
    clearTimeout(this.infoCardTapTimer);
    this.infoCardTapTimer = setTimeout(() => {
      if (this.lastInfoCardTap && this.lastInfoCardTap.key === key) this.lastInfoCardTap = null;
    }, 340);
    this.focusMapRecord(row);
  },
  focusMapRecord(row) {
    const rect = this.mapRect;
    const px = Number(row && row.x);
    const py = Number(row && row.y);
    if (!rect || !Number.isFinite(px) || !Number.isFinite(py)) return;
    const current = this.mapTransform || { x:this.data.mapX, y:this.data.mapY, scale:this.data.mapScale };
    const baseScale = Math.max(current.scale || this.data.mapFitScale, this.data.mapFitScale || 0);
    const scale = Math.min(this.data.mapMaxScale, baseScale * 1.12);
    const x = rect.width / 2 - px * scale;
    const y = rect.height * 0.25 - py * scale;
    this.mapTransform = { x, y, scale };
    const isBounty = row.type === 'bounty';
    this.setData({ mapX:x, mapY:y, mapScale:scale, focusAnimating:true, focusedMarkerId:isBounty ? '' : row.id, focusedBountyId:isBounty ? row.id : '' });
    if (this.focusTimer) clearTimeout(this.focusTimer);
    if (this.focusAnimationTimer) clearTimeout(this.focusAnimationTimer);
    this.focusTimer = setTimeout(() => this.setData({ focusedMarkerId:'', focusedBountyId:'' }), 1800);
    this.focusAnimationTimer = setTimeout(() => this.setData({ focusAnimating:false }), 280);
  },
  openPinDetail(e) {
    const type = e.currentTarget.dataset.type === 'bounty' ? 'bounty' : 'marker';
    const id = e.currentTarget.dataset.id;
    const list = type === 'bounty' ? this.data.visibleBounties : this.data.visibleRows;
    const row = (id && list.find(item => String(item.id) === String(id))) || list[Number(e.currentTarget.dataset.index)];
    if (row && !row.resolved) this.setData({ detail:row, showForm:false, showContact:false });
  },
  openDetail(e) { const list = e.currentTarget.dataset.type === 'bounty' ? this.data.visibleBounties : this.data.visibleRows; const row = list[Number(e.currentTarget.dataset.index)]; if (row && !row.resolved) this.setData({ detail:row, showForm:false, showContact:false }); },
  async markResolved(e) {
    const type = e.currentTarget.dataset.type === 'bounty' ? 'bounty' : 'marker';
    const list = type === 'bounty' ? this.data.visibleBounties : this.data.visibleRows;
    const row = list[Number(e.currentTarget.dataset.index)];
    if (!row || row.resolved || row.canEdit) return;
    const isBounty = type === 'bounty';
    const confirm = await wx.showModal({
      title:isBounty ? '确认已找到' : '确认已拾取',
      content:isBounty ? '请确认你已经找到这件物品。确认后卡片将移到列表底部，地图标点会隐藏。' : '请确认你已经拿到这件物品。确认后卡片将移到列表底部，地图标点会隐藏。',
      confirmText:'确认', cancelText:'再看看'
    });
    if (!confirm.confirm) return;
    try {
      await this.callCloud('resolve', type, {}, row.id);
      await this.loadRows();
      wx.showToast({ title:isBounty ? '已标记为已找到' : '已标记为已拾取' });
    } catch (error) { wx.showToast({ title:error.message || '状态更新失败', icon:'none' }); }
  },
  moveDetailLocation() { const row=this.data.detail; if(!row || !row.canEdit) return; this.setData({ detail:null, addingMap:false, waitingBountyPoint:false, waitingMarkerPoint:true, movingMarkerId:row.id }); wx.showToast({ title:'点击地图放置新位置', icon:'none' }); },
  closeDetail() { this.setData({ detail:null, showContact:false }); },
  revealContact() { this.setData({ showContact:true }); },
  previewPhoto(e) { const src = e.currentTarget.dataset.src || this.data.detail?.photoUrl; if (src) wx.previewImage({ current:src, urls:[src] }); },
  chooseBountyLocation() { this.setData({ showForm:false, waitingBountyPoint:true }); wx.showToast({ title:'点击地图选择位置', icon:'none' }); },
  async deleteDetail() {
    const row = this.data.detail; if (!row || !row.canEdit) return;
    const res = await wx.showModal({ title:'删除记录', content:'确定删除这条记录吗？' }); if (!res.confirm) return;
    try { await this.callCloud('delete', row.type, {}, row.id); this.setData({ detail:null }); await this.loadRows(); wx.showToast({ title:'已删除' }); }
    catch (e) { wx.showToast({ title:e.message||'删除失败', icon:'none' }); }
  },
  togglePanel() {
    if (this.ignorePanelTap) { this.ignorePanelTap = false; return; }
    const collapse = !this.data.panelCollapsed;
    this.setData({ panelCollapsed:collapse, panelDragging:false, panelHeight:collapse ? this.panelCollapsedHeight : this.panelExpandedHeight });
  },
  panelTouchStart(e) {
    const touch = e.touches && e.touches[0];
    if (!touch) return;
    this.panelDrag = { startY:touch.clientY, startHeight:this.data.panelHeight || this.panelCollapsedHeight, lastY:touch.clientY, lastTime:Date.now(), moved:false };
    this.pendingPanelHeight = null;
    this.setData({ panelDragging:true });
  },
  panelTouchMove(e) {
    if (!this.panelDrag) return;
    const touch = e.touches && e.touches[0];
    if (!touch) return;
    const drag = this.panelDrag;
    const distance = drag.startY - touch.clientY;
    if (Math.abs(distance) > 5) drag.moved = true;
    const height = Math.max(this.panelCollapsedHeight, Math.min(this.panelMaxHeight, drag.startHeight + distance));
    const now = Date.now();
    drag.velocity = (drag.lastY - touch.clientY) / Math.max(1, now - drag.lastTime);
    drag.lastY = touch.clientY;
    drag.lastTime = now;
    this.pendingPanelHeight = height;
    this.setData({ panelHeight:height, panelCollapsed:height <= this.panelCollapsedHeight + 1 });
  },
  panelTouchEnd(e) {
    if (!this.panelDrag) return;
    const drag = this.panelDrag;
    const touch = e.changedTouches && e.changedTouches[0];
    const endY = touch ? touch.clientY : drag.lastY;
    const heightNow = Math.max(this.panelCollapsedHeight, Math.min(this.panelMaxHeight, drag.startHeight + drag.startY - endY));
    this.panelDrag = null;
    if (!drag.moved) { this.setData({ panelDragging:false }); return; }
    this.ignorePanelTap = true;
    setTimeout(() => { this.ignorePanelTap = false; }, 260);
    const velocity = drag.velocity || 0;
    const collapsed = this.panelCollapsedHeight;
    const expanded = this.panelExpandedHeight;
    const max = this.panelMaxHeight;
    const snapGap = Math.max(32, Math.round(this.panelWindowHeight * 0.045));
    let height = expanded;
    if (heightNow < expanded - snapGap || velocity < -0.35) height = collapsed;
    else if (heightNow > expanded + snapGap || velocity > 0.35) height = max;
    if (drag.startHeight <= collapsed + 4 && heightNow > collapsed + snapGap) height = expanded;
    this.setData({ panelHeight:height, panelCollapsed:height === this.panelCollapsedHeight, panelDragging:false });
  },
  noop() {}
});
