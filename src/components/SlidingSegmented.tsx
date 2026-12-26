import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SlidingSegmentedProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T | null;
  onChange: (value: T) => void;
  ariaLabel?: string;
  fullWidth?: boolean;
  className?: string;
}

/**
 * Apple-style sliding pill segmented control with measured `.seg-thumb` geometry
 * and spring overshoot easing (`cubic-bezier(0.22, 1.12, 0.36, 1)`).
 */
export function SlidingSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fullWidth = false,
  className = '',
}: SlidingSegmentedProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    if (value === null) {
      setThumb((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const activeEl = btnRefs.current.get(value);
    if (!activeEl) {
      setThumb((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const width = activeEl.offsetWidth;
    const left = activeEl.offsetLeft;
    if (width > 0) {
      setThumb({ left, width, ready: true });
    }
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;

    const raf = requestAnimationFrame(measure);
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measure());
      ro.observe(group);
    }
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  return (
    <div
      ref={groupRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`seg-group ${fullWidth ? 'w-full justify-between' : ''} ${className}`}
    >
      <div
        className="seg-thumb"
        aria-hidden="true"
        style={{
          width: `${thumb.width}px`,
          transform: `translateX(${thumb.left}px)`,
          opacity: thumb.ready ? 1 : 0,
        }}
      />
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) {
                btnRefs.current.set(opt.value, el);
              } else {
                btnRefs.current.delete(opt.value);
              }
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(opt.value)}
            className={`seg-btn ${fullWidth ? 'flex-1 text-center' : ''} ${isActive ? 'is-active' : ''}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
