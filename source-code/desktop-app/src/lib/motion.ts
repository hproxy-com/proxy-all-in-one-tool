/* How a computer's page gives way to the next (a phone moves its pages with
   lib/phone.ts): the new one comes in from the side of the tab you pressed,
   on the Glide curve, while the blue pill above it slides there. The page
   moves, nothing fades. The quiet setting of Windows keeps it still.

   Used for the pages (App.tsx), Proxies' own parts (ProxiesPage.tsx) and
   Settings' sections, which come in from above or below as their list runs
   (Settings.tsx). */

const GLIDE = "cubic-bezier(0.2, 0.9, 0.1, 1)";

export type From = "left" | "right" | "up" | "down";

export function slideIn(page: HTMLElement | null, from: From): void {
  if (!page || typeof page.animate !== "function") return;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const shift =
    from === "right" ? "translateX(44px)" : from === "left" ? "translateX(-44px)" : from === "down" ? "translateY(28px)" : "translateY(-28px)";
  page.animate([{ transform: shift }, { transform: "none" }], { duration: 520, easing: GLIDE });
}

/** Where the last press was: what it opens grows from there. */
let pressed: { rect: DOMRect; at: number } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (e) => {
      const button = e.target instanceof Element ? e.target.closest("button") : null;
      pressed = button ? { rect: button.getBoundingClientRect(), at: performance.now() } : null;
    },
    true,
  );
}

/** A part of the page opened by a press: it grows out of the button pressed just before, uncovering itself from there;
    opened another way (a key, a list dropped on the page) it comes up from below. Only what is uncovered moves, so
    words keep their shape. */
export function growFrom(el: HTMLElement | null): void {
  if (!el || typeof el.animate !== "function") return;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from = pressed && performance.now() - pressed.at < 900 ? pressed.rect : null;
  const to = el.getBoundingClientRect();
  if (!from || !to.width) {
    slideIn(el, "down");
    return;
  }
  const inside = (v: number, most: number) => Math.round(Math.min(Math.max(v, 0), most));
  const top = inside(from.top - to.top, to.height - 8);
  const bottom = inside(to.bottom - from.bottom, to.height - top - 4);
  const left = inside(from.left - to.left, to.width - 8);
  const right = inside(to.right - from.right, to.width - left - 4);
  el.animate([{ clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round 12px)` }, { clipPath: "inset(0px 0px 0px 0px round 20px)" }], {
    duration: 460,
    easing: GLIDE,
  });
}
