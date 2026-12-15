import { useEffect, useRef, useState } from "react";

const QUERY = "(max-width: 767px)";

export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(QUERY);
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mobile;
}

/** True while the on-screen keyboard has shrunk the viewport. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  const maxH = useRef(window.innerHeight);
  useEffect(() => {
    const onResize = () => {
      const h = window.visualViewport?.height ?? window.innerHeight;
      if (h > maxH.current) maxH.current = h;
      setOpen(h < maxH.current * 0.78);
    };
    const vv = window.visualViewport;
    window.addEventListener("resize", onResize);
    vv?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      vv?.removeEventListener("resize", onResize);
    };
  }, []);
  return open;
}
