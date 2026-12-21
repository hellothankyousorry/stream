import { parse, defaultTreeAdapter as tree } from 'parse5';
import type { DefaultTreeAdapterTypes as Html } from 'parse5';

/** Only standardized alternate links, never guessed paths or page scripts. */
export function discoverFeedUrls(html: string, documentUrl: string): string[] {
  const elements: Html.Element[] = [];
  const visit = (node: Html.Node) => {
    if (tree.isElementNode(node)) elements.push(node);
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(parse(html));

  const attr = (element: Html.Element, name: string) =>
    element.attrs.find((attribute) => attribute.name === name)?.value;
  const base = elements.find((element) => element.tagName === 'base' && attr(element, 'href'));
  const resolve = (href: string, parent: string): string | null => {
    try {
      const url = new URL(href, parent);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch {
      return null;
    }
  };
  const baseUrl = (base && resolve(attr(base, 'href') ?? '', documentUrl)) || documentUrl;
  const links = new Set<string>();
  for (const element of elements) {
    if (element.tagName !== 'link') continue;
    const rel = attr(element, 'rel')?.toLowerCase().split(/\s+/);
    const type = attr(element, 'type')?.toLowerCase().split(';')[0]?.trim();
    if (
      !rel?.includes('alternate') ||
      !type ||
      !['application/rss+xml', 'application/atom+xml', 'application/feed+json'].includes(type)
    )
      continue;
    const href = attr(element, 'href');
    const url = href && resolve(href, baseUrl);
    if (url) links.add(url);
  }
  return [...links];
}
