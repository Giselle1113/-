App({
  globalData: {
    // 请替换成开发者工具「云开发 → 设置」中的环境 ID。
    cloudEnvId: 'cloud1-d7gto3l180bce15f0',
    cloudReady: false
  },
  onLaunch() {
    const env = this.globalData.cloudEnvId;
    if (!env) return;
    if (!wx.cloud) return;
    wx.cloud.init({ env, traceUser: true });
    this.globalData.cloudReady = true;
  }
});
