"use client";

import { useEffect } from "react";
import Lenis from "lenis";
import { useLandingForegroundMotion } from "./landing-foreground-motion";

const easing = (t: number) => 1 - Math.pow(1 - t, 3);

export default function SmoothScroll() {
  const { running } = useLandingForegroundMotion();
  useEffect(() => {
    if (!running) return;

    const lenis = new Lenis({
      duration: 0.22,
      easing,
      smoothWheel: true,
      wheelMultiplier: 1,
      touchMultiplier: 1,
      syncTouch: false,
      lerp: 0.34,
    });

    let rafId = 0;

    const raf = (time: number) => {
      lenis.raf(time);
      rafId = window.requestAnimationFrame(raf);
    };

    rafId = window.requestAnimationFrame(raf);

    const handleResize = () => lenis.resize();
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      window.cancelAnimationFrame(rafId);
      lenis.destroy();
    };
  }, [running]);

  return null;
}
