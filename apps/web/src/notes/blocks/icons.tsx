/**
 * Icons used by the note editor.
 *
 * Hand-drawn 16px stroke icons rather than an icon package: the set is small,
 * fixed, and an extra dependency would ship a thousand glyphs to use fifteen.
 * `currentColor` and `1.5` stroke so they inherit the text colour and weight.
 */
import type { SVGProps } from 'react';

const base = (props: SVGProps<SVGSVGElement>) => ({
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...props,
});

export const BoldIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" />
  </svg>
);

export const ItalicIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M15 5h-5M14 19H9M14 5l-4 14" />
  </svg>
);

export const StrikeIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M5 12h14M16 7c-.7-1.4-2.2-2-4-2-2.2 0-4 1.1-4 2.8 0 1.5 1.3 2.3 3.5 2.7M8.5 16.5c.8 1.2 2.2 1.8 3.8 1.8 2.2 0 3.9-1 3.9-2.8" />
  </svg>
);

export const CodeIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M9 8l-4 4 4 4M15 8l4 4-4 4" />
  </svg>
);

export const H1Icon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M5 6v12M13 6v12M5 12h8M18 10l2-1v9" />
  </svg>
);

export const H2Icon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M4 6v12M11 6v12M4 12h7M16 9c0-1.2 1-2 2.3-2 1.4 0 2.4.8 2.4 2 0 2.2-4.7 3-4.7 6h4.8" />
  </svg>
);

export const H3Icon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M4 6v12M11 6v12M4 12h7M16 8.5c.4-1 1.3-1.5 2.3-1.5 1.3 0 2.3.7 2.3 1.9 0 1.1-.9 1.8-2.2 1.8 1.5 0 2.4.8 2.4 2 0 1.3-1.1 2.1-2.5 2.1-1.1 0-2-.5-2.4-1.4" />
  </svg>
);

export const BulletListIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" />
  </svg>
);

export const OrderedListIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M10 7h10M10 12h10M10 17h10M4 6h1v3M4 15.5c0-.8.6-1.3 1.3-1.3.8 0 1.2.5 1.2 1.1 0 1.3-2.5 1.7-2.5 3.2h2.6" />
  </svg>
);

export const TaskListIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M10 7h10M10 12h10M10 17h10M3.5 7l1.3 1.3L7 6M3.5 12l1.3 1.3L7 11M3.5 17l1.3 1.3L7 16" />
  </svg>
);

export const QuoteIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M5 8h3v8H5zM14 8h3v8h-3zM8 8c0-2 1-3 3-3M17 8c0-2 1-3 3-3" />
  </svg>
);

export const DividerIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M4 12h16" />
  </svg>
);

export const TableIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <rect x="4" y="5" width="16" height="14" rx="1.5" />
    <path d="M4 10h16M10 10v9M4 14.5h16" />
  </svg>
);

export const MathIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M16 6H9l3.5 6L9 18h7M4 12h2" />
  </svg>
);

export const MathBlockIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <rect x="3.5" y="5" width="17" height="14" rx="2" />
    <path d="M14 9H9.5l2.2 3-2.2 3H14" />
  </svg>
);

export const CanvasIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
    <path d="M7 15l3-3.5 2.5 2.5L15 10l2.5 4" />
  </svg>
);

export const GripIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="2.4" />
  </svg>
);

export const ChevronDownIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const UndoIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M9 7L4 12l5 5M4 12h9a5 5 0 0 1 0 10h-1" />
  </svg>
);

export const RedoIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M15 7l5 5-5 5M20 12h-9a5 5 0 0 0 0 10h1" />
  </svg>
);

export const BookIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 0 4 21.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 1 1.5 1.5z" />
  </svg>
);

export const PencilIcon = (props: SVGProps<SVGSVGElement>) => (
  <svg {...base(props)}>
    <path d="M4 20h4L20 8l-4-4L4 16zM14 6l4 4" />
  </svg>
);
