/** jsdom has no layout: give the virtual list a window to render into, and the bits Radix and the list expect. */
export function installLayoutMocks(): void {
  for (const [prop, value] of [["offsetHeight", 900], ["offsetWidth", 800], ["clientHeight", 900], ["clientWidth", 800]] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
  Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, top: 0, left: 0, bottom: 900, right: 800, width: 800, height: 900, toJSON: () => ({}) } as DOMRect;
  };
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
}
