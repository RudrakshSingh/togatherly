import { useEffect, useState } from "react";

interface VisualViewportState {
  height: number;
  keyboardOpen: boolean;
}

/** Tracks iOS Safari / mobile browser visualViewport height and virtual keyboard visibility. */
export function useVisualViewport(): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>(() => ({
    height: typeof window !== "undefined" ? window.visualViewport?.height ?? window.innerHeight : 844,
    keyboardOpen: false,
  }));

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const handleResize = () => {
      const keyboardOpen = window.innerHeight - vv.height > 140;
      setState({
        height: vv.height,
        keyboardOpen,
      });
    };

    handleResize();
    vv.addEventListener("resize", handleResize);
    vv.addEventListener("scroll", handleResize);
    return () => {
      vv.removeEventListener("resize", handleResize);
      vv.removeEventListener("scroll", handleResize);
    };
  }, []);

  return state;
}
