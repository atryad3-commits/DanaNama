import React, {useState} from 'react';

interface BrandLogoMarkProps {
  className?: string;
  /** 'crest' shows full sapphire & gold app emblem; 'print' renders crisp high-contrast vector emblem for A4 PDF */
  variant?: 'crest' | 'print';
}

const BRAND_ICON_SRC = '/pwa-192x192.png?v=2';

export const BrandLogoMark: React.FC<BrandLogoMarkProps> = ({
  className = 'w-8 h-8',
  variant = 'crest',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  if (variant === 'crest' && !imgFailed) {
    return (
      <img
        src={BRAND_ICON_SRC}
        alt="نشان دانانما"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${className} rounded-[24%] object-cover select-none`}
      />
    );
  }

  const isPrint = variant === 'print';
  const bgStart = isPrint ? '#0F172A' : '#0E72BF';
  const bgEnd = isPrint ? '#1E293B' : '#073D6E';
  const gold = isPrint ? '#B48224' : '#E5B24C';
  const goldLight = isPrint ? '#D4A43C' : '#F6D47A';

  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="نشان دانانما"
      fill="none"
    >
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="15"
        fill={isPrint ? '#0F172A' : bgStart}
      />
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="15"
        fill={bgEnd}
        fillOpacity={isPrint ? 0.25 : 0.42}
      />
      <rect
        x="3.5"
        y="3.5"
        width="57"
        height="57"
        rx="12.5"
        stroke={goldLight}
        strokeOpacity="0.42"
        strokeWidth="1.2"
      />

      {/* Eight-pointed geometric star + compass needle */}
      <g transform="translate(32 22.5)">
        <rect
          x="-7.6"
          y="-7.6"
          width="15.2"
          height="15.2"
          rx="1.8"
          stroke={gold}
          strokeWidth="1.8"
        />
        <rect
          x="-7.6"
          y="-7.6"
          width="15.2"
          height="15.2"
          rx="1.8"
          transform="rotate(45)"
          stroke={goldLight}
          strokeWidth="1.8"
        />
        <polygon points="-5,5 5,-5 1.8,1.8 -1.8,-1.8" fill={goldLight} />
      </g>

      {/* Modern open book crest */}
      <g transform="translate(32 42.5)">
        <path
          d="M-20 -7 C-14.5 -9.5 -7.5 -9 0 -5.6 C7.5 -9 14.5 -9.5 20 -7 L20 7.6 C14.5 5.2 7.5 5.8 0 9.2 C-7.5 5.8 -14.5 5.2 -20 7.6 Z"
          fill={gold}
          fillOpacity="0.95"
        />
        <path
          d="M-17.8 -6.3 C-13 -8.5 -6.5 -8 -0.8 -4.8 L-0.8 7.5 C-6.5 4.7 -13 4.4 -17.8 6.4 Z"
          fill="#FFFFFF"
        />
        <path
          d="M17.8 -6.3 C13 -8.5 6.5 -8 0.8 -4.8 L0.8 7.5 C6.5 4.7 13 4.4 17.8 6.4 Z"
          fill="#E6EEF8"
        />
      </g>
    </svg>
  );
};

export const BRAND_NAME = 'دانانما';
export const BRAND_SUBTITLE = 'سامانه هوشمند یادگیری و آزمون اطلاعات عمومی';
