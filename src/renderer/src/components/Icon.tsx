import React from 'react'

/** 统一图标集：Lucide 风格线性图标，stroke=currentColor，不用 emoji 作图标 */
const S = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
}

function Svg(props: { children: React.ReactNode; size?: number }): React.ReactElement {
  const size = props.size ?? 18
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...S}>
      {props.children}
    </svg>
  )
}

export const Icon = {
  Globe: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.5 2.4 3.9 5.6 3.9 9s-1.4 6.6-3.9 9c-2.5-2.4-3.9-5.6-3.9-9s1.4-6.6 3.9-9z" />
    </Svg>
  ),
  Key: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.8 12.2 20 3" />
      <path d="M16.5 6.5 19 9" />
      <path d="M14.5 8.5 17 11" />
    </Svg>
  ),
  Menu: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </Svg>
  ),
  Plus: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Svg>
  ),
  Upload: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M12 16V4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
    </Svg>
  ),
  Eye: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.6" />
    </Svg>
  ),
  EyeOff: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M3 3l18 18" />
      <path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.8" />
      <path d="M6.4 6.5A17 17 0 0 0 2 12s3.6 6 10 6a9.7 9.7 0 0 0 3.6-.7" />
    </Svg>
  ),
  Trash: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M4 7h16" />
      <path d="M9 7V5h6v2" />
      <path d="M6 7l1 13h10l1-13" />
    </Svg>
  ),
  Close: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </Svg>
  ),
  ChevronDown: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M6 9l6 6 6-6" />
    </Svg>
  ),
  ChevronRight: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M9 6l6 6-6 6" />
    </Svg>
  ),
  ArrowLeft: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M19 12H5" />
      <path d="M11 6l-6 6 6 6" />
    </Svg>
  ),
  Check: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M20 6L9 17l-5-5" />
    </Svg>
  ),
  Alert: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <path d="M12 3l9 16H3l9-16z" />
      <path d="M12 9v5" />
      <path d="M12 17h.01" />
    </Svg>
  ),
  Info: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </Svg>
  ),
  Terminal: (p: { size?: number }): React.ReactElement => (
    <Svg size={p.size}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9l3 3-3 3" />
      <path d="M13 15h4" />
    </Svg>
  )
}
