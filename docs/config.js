// 中国移动流量 收件箱 · iOS PWA 运行配置
// 100% 公开脱敏：零私有域名，开箱即用。
window.APP_CONFIG = {
  // 默认为空字符串：直接使用同源 GitHub Pages ./data/ 静态源（上传即生效，无需额外配置）。
  // 如已部署 Cloudflare Workers 隐身同步代理，请填写 Worker 地址（末尾不带斜杠），例如：
  // "https://cmcc-inbox-sync.your-subdomain.workers.dev"
  SYNC_API_BASE: "https://cmcc-sync.chinabestdata.workers.dev",
  AUTO_SYNC_ON_OPEN: true,
  APP_VERSION: "v1.2.2"
};
