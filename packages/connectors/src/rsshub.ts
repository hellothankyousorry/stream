/** Resolve either a normal URL or an RSSHub route at the chosen public instance. */
export function resolveRssHubUrl(input: string, instance = 'https://rsshub.app'): string {
  const value = input.trim();
  const official = /^https?:\/\/rsshub\.app\//i;
  if (!value.toLowerCase().startsWith('rsshub://') && !official.test(value)) return value;
  const route = value.replace(/^rsshub:\/\//i, '').replace(official, '');
  const base = new URL(instance.trim());
  if (
    !/^https?:$/.test(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error('请输入有效的 RSSHub 服务地址（HTTP 或 HTTPS）');
  }
  if (
    !/^[a-z0-9]/i.test(route) ||
    /^[a-z][a-z0-9+.-]*:/i.test(route) ||
    route.includes('\\') ||
    route.includes('#')
  ) {
    throw new Error('RSSHub 路由无效');
  }
  const target = new URL(route, base.href.replace(/\/+$/, '') + '/');
  if (
    target.origin !== base.origin ||
    target.username ||
    target.password ||
    !target.pathname.startsWith(base.pathname.replace(/\/+$/, '') + '/')
  ) {
    throw new Error('RSSHub 路由无效');
  }
  return target.href;
}

/** Construct the documented RSSHub route at the instance explicitly chosen by the user. */
export function rssHubBilibiliVideoUrl(channel: string, instance: string): string {
  const value = channel.trim();
  let uid = /^\d+$/.test(value) ? value : null;
  if (!uid) {
    const url = new URL(value);
    if (url.hostname === 'space.bilibili.com' && /^https?:$/.test(url.protocol)) {
      uid = /^\/(\d+)(?:\/video)?\/?$/.exec(url.pathname)?.[1] ?? null;
    }
  }
  if (!uid) throw new Error('请输入 B 站 UP 主 UID 或公开空间地址');
  const base = new URL(instance.trim());
  if (
    !/^https?:$/.test(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error('请输入独立的 RSSHub 服务地址（HTTP 或 HTTPS）');
  }
  base.pathname = base.pathname.replace(/\/+$/, '') + '/bilibili/user/video/' + uid;
  return base.href;
}
