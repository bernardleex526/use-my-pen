import { useEffect, useState } from 'react';

export type DeviceKind = 'desktop' | 'mobile';

const MOBILE_QUERY = '(max-width: 767px)';

function readDeviceKind(): DeviceKind {
  if (typeof window === 'undefined') return 'desktop';
  return window.innerWidth < 768 ? 'mobile' : 'desktop';
}

/**
 * Automatically switches between desktop studio layout and Android / mobile
 * liquid-glass floating capsule + frosted sheet layout at the 768px breakpoint.
 */
export function useResponsiveDevice(): DeviceKind {
  const [device, setDevice] = useState<DeviceKind>(readDeviceKind);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia(MOBILE_QUERY);
    const update = () => setDevice(mql.matches ? 'mobile' : 'desktop');
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);

  return device;
}
