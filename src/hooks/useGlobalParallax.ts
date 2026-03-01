import { useEffect } from "react";

const PARALLAX_CLASSES = ["parallax-bg", "parallax-ui"] as const;

/**
 * Pointer parallax for menu layers (.parallax-bg / .parallax-ui).
 *
 * The values are written only onto the elements that use them. `--parallax-x/y` are registered
 * as non-inheriting (@property in styles.css), so a pointer move restyles just those elements.
 * Writing an inherited custom property on <html> used to restyle the whole document on every
 * pointer move, on every screen (gameplay included), even where nothing used the values.
 */
export function useGlobalParallax() {
  useEffect(() => {
    const doc = document;
    // Live collections: cheap to iterate and always reflect the currently mounted route.
    const collections = PARALLAX_CLASSES.map((className) => doc.getElementsByClassName(className));
    let raf = 0;

    const applyParallax = (x: number, y: number) => {
      const xValue = String(x);
      const yValue = String(y);
      for (const collection of collections) {
        for (let index = 0; index < collection.length; index += 1) {
          const element = collection[index] as HTMLElement | SVGElement;
          const style = element.style;
          if (style.getPropertyValue("--parallax-x") !== xValue) {
            style.setProperty("--parallax-x", xValue);
          }
          if (style.getPropertyValue("--parallax-y") !== yValue) {
            style.setProperty("--parallax-y", yValue);
          }
        }
      }
    };

    const hasTargets = () => collections.some((collection) => collection.length > 0);

    const onPointerMove = (event: PointerEvent) => {
      const normalizedX = (event.clientX / window.innerWidth - 0.5) * 2;
      const normalizedY = (event.clientY / window.innerHeight - 0.5) * 2;

      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      // Nothing on screen uses the parallax (e.g. gameplay): skip the frame callback entirely.
      if (!hasTargets()) {
        return;
      }
      raf = requestAnimationFrame(() => {
        raf = 0;
        applyParallax(normalizedX, normalizedY);
      });
    };

    const reset = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = 0;
        applyParallax(0, 0);
      });
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", reset);
    window.addEventListener("blur", reset);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", reset);
      window.removeEventListener("blur", reset);
      if (raf) cancelAnimationFrame(raf);
      applyParallax(0, 0);
    };
  }, []);
}
