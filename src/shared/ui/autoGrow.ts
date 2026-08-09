import type { Directive } from "vue";

const resize = (element: HTMLTextAreaElement) => {
  element.style.height = "auto";
  const style = window.getComputedStyle(element);
  const minHeight = Number.parseFloat(style.minHeight) || 0;
  const maxHeight = Number.parseFloat(style.maxHeight) || Number.POSITIVE_INFINITY;
  const height = Math.max(minHeight, Math.min(element.scrollHeight, maxHeight));
  element.style.height = `${height}px`;
  element.style.overflowY = element.scrollHeight > maxHeight ? "auto" : "hidden";
};

const bind = (element: HTMLTextAreaElement) => {
  const listener = () => resize(element);
  element.addEventListener("input", listener);
  element.dataset.autoGrowBound = "true";
  requestAnimationFrame(listener);
  return listener;
};

const listeners = new WeakMap<HTMLTextAreaElement, () => void>();

export const vAutoGrow: Directive<HTMLTextAreaElement> = {
  mounted(element) {
    listeners.set(element, bind(element));
  },
  updated(element) {
    resize(element);
  },
  beforeUnmount(element) {
    const listener = listeners.get(element);
    if (listener) element.removeEventListener("input", listener);
    listeners.delete(element);
  },
};

export const resizeAutoGrowTextarea = resize;
