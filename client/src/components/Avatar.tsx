import React from 'react';

interface AvatarProps {
  name: string;
  color?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  isGroup?: boolean;
  isChannel?: boolean;
}

const SIZE_MAP = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-20 h-20 text-2xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  name,
  color = '#6366f1',
  size = 'md',
  online,
  isGroup,
  isChannel,
}) => {
  const initials = (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="relative inline-flex shrink-0">
      <div
        className={`${SIZE_MAP[size]} rounded-full flex items-center justify-center font-semibold text-white shadow-inner select-none`}
        style={{ backgroundColor: color }}
      >
        {initials || '?'}
      </div>
      {online !== undefined && (
        <span
          className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-slate-900 ${
            online ? 'bg-emerald-400' : 'bg-slate-500'
          }`}
        />
      )}
      {isGroup && (
        <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-indigo-500 border-2 border-slate-900 text-[9px] flex items-center justify-center font-bold">
          G
        </span>
      )}
      {isChannel && (
        <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-rose-500 border-2 border-slate-900 text-[9px] flex items-center justify-center font-bold">
          C
        </span>
      )}
    </div>
  );
};
