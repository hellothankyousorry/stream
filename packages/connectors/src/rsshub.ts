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
