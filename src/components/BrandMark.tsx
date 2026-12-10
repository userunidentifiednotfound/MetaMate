import React from 'react';

interface BrandMarkProps {
  inverted?: boolean;
  size?: 'sm' | 'md';
}

export function BrandMark({ inverted = false, size = 'md' }: BrandMarkProps) {
  const iconSize = size === 'sm' ? 24 : 28;
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <rect
          width="28"
          height="28"
          rx="6"
          fill={inverted ? '#FFFFFF' : '#0A0A0A'}
        />
        <path
          d="M7.5 20V8.5H10.3L14 14.3L17.7 8.5H20.5V20H18V12.6L14.7 17.7H13.3L10 12.6V20H7.5Z"
          fill={inverted ? '#0A0A0A' : '#FFFFFF'}
        />
        <rect x="19" y="17.5" width="3.5" height="3.5" rx="0.75" fill="#FF6B1A" />
      </svg>
      <span
        className={`font-bold tracking-tight ${
          size === 'sm' ? 'text-base' : 'text-[19px]'
        } ${inverted ? 'text-white' : 'text-[#0A0A0A]'}`}
      >
        MetaMate
      </span>
    </span>
  );
}
