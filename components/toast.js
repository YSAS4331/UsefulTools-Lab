class UIToast extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.timers = new Map();
    this.activeNotifications = new Map();
    this.sequence = 0;
  }

  connectedCallback() {
    if (this.shadowRoot.hasChildNodes()) return;
    this.shadowRoot.innerHTML = `
      <style>
        :host { position: fixed; z-index: 12000; top: 1.25rem; right: 1.25rem; display: block; width: min(24rem, calc(100vw - 2rem)); pointer-events: none; color: var(--text-primary); }
        .stack { display: flex; flex-direction: column; gap: .6rem; }
        .item { position: relative; display: flex; align-items: center; gap: .7rem; min-width: 0; padding: .85rem 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-md, 9px); background: var(--surface); box-shadow: 0 8px 28px rgb(0 0 0 / .12); opacity: 0; transform: translateY(-.5rem); transition: opacity .18s ease, transform .18s ease; pointer-events: auto; overflow: hidden; cursor: default; touch-action: none; will-change: transform, opacity; }
        .item.visible { opacity: 1; transform: translateY(0); }
        .icon { display: grid; place-items: center; flex: none; width: 1.15rem; height: 1.15rem; color: var(--success, #2f9e64); }
        .item[data-type="error"] .icon { color: var(--danger, #dc5555); }
        .item[data-type="warning"] .icon { color: var(--warning, #c58a22); }
        .item[data-type="info"] .icon { color: var(--text-secondary); }
        .icon svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
        .message { min-width: 0; flex: 1; margin: 0; font-size: .84rem; line-height: 1.5; overflow-wrap: anywhere; }
        .count { flex: none; color: var(--text-secondary); font-size: .78rem; font-variant-numeric: tabular-nums; }
        .progress { position: absolute; right: 0; bottom: 0; left: 0; height: 3px; pointer-events: none; }
        .progress-bar { width: 100%; height: 100%; transform-origin: left; background: var(--success, #2f9e64); }
        .item[data-type="error"] .progress-bar { background: var(--danger, #dc5555); }
        .item[data-type="warning"] .progress-bar { background: var(--warning, #c58a22); }
        .item[data-type="info"] .progress-bar { background: var(--text-secondary); }
        @media (max-width: 600px) { :host { top: calc(1rem + env(safe-area-inset-top, 0px)); right: 1rem; left: 1rem; width: auto; } }
        @media (prefers-reduced-motion: reduce) { .item { transition: none; } }
        :host-context(html.reduce-motion) .item { transition: none; }
      </style>
      <div class="stack" role="region" aria-label="通知" aria-live="polite" aria-relevant="additions"></div>
    `;
  }

  show(message, options = {}) {
    const type = ["success", "error", "warning", "info"].includes(options.type) ? options.type : "info";
    const textMessage = String(message ?? "");
    const duration = Number.isFinite(options.duration) ? Math.max(0, options.duration) : 3000;
    const key = JSON.stringify([type, textMessage]);
    const existing = this.activeNotifications.get(key);

    if (existing && !existing.removed) {
      existing.count += 1;
      existing.countElement.textContent = "×" + existing.count;
      existing.countElement.hidden = false;
      existing.restart(duration);
      return { dismiss: existing.remove };
    }

    if (matchMedia("(max-width: 600px)").matches) {
      for (const state of this.timers.values()) state.remove(true);
    }

    const item = document.createElement("div");
    item.className = "item";
    item.dataset.type = type;
    const icon = document.createElement("span");
    icon.className = "icon";
    icon.setAttribute("aria-hidden", "true");
    const paths = {
      success: '<path d="m5 12 4 4L19 6"></path>',
      error: '<path d="M18 6 6 18M6 6l12 12"></path>',
      warning: '<path d="M12 9v4m0 4h.01"></path><path d="M10.3 3.9 1.8 18.2A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z"></path>',
      info: '<circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4m0-4h.01"></path>'
    };
    icon.innerHTML = '<svg viewBox="0 0 24 24">' + paths[type] + '</svg>';
    const text = document.createElement("p");
    text.className = "message";
    text.textContent = textMessage;
    const count = document.createElement("span");
    count.className = "count";
    count.hidden = true;
    const progress = document.createElement("div");
    progress.className = "progress";
    progress.setAttribute("aria-hidden", "true");
    const bar = document.createElement("div");
    bar.className = "progress-bar";
    progress.append(bar);
    item.append(icon, text, count, progress);

    const stack = this.shadowRoot.querySelector(".stack");
    stack.append(item);
    const id = ++this.sequence;
    requestAnimationFrame(() => item.classList.add("visible"));

    const state = {
      id, key, item, countElement: count, count: 1,
      timer: null, remaining: duration, startedAt: 0,
      pauses: new Set(), removed: false
    };

    const clearTimer = () => {
      clearTimeout(state.timer);
      state.timer = null;
    };

    state.remove = (immediate = false) => {
      if (state.removed) return;
      state.removed = true;
      clearTimer();
      this.timers.delete(id);
      if (this.activeNotifications.get(key) === state) this.activeNotifications.delete(key);
      if (immediate || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        item.remove();
        return;
      }
      item.classList.remove("visible");
      item.addEventListener("transitionend", () => item.remove(), { once: true });
    };

    const startTimer = () => {
      if (state.remaining <= 0 || state.pauses.size > 0 || state.removed) return;
      bar.style.transition = `width ${state.remaining}ms linear`;
      requestAnimationFrame(() => {
        if (!state.removed && state.pauses.size === 0) bar.style.width = "0%";
      });
      state.startedAt = performance.now();
      state.timer = setTimeout(state.remove, state.remaining);
    };

    state.restart = (nextDuration) => {
      clearTimer();
      state.remaining = nextDuration;
      bar.style.transition = "none";
      bar.style.width = "100%";
      bar.offsetWidth;
      startTimer();
    };

    const pause = (reason) => {
      if (state.removed || state.pauses.has(reason)) return;
      if (state.pauses.size === 0 && state.timer !== null) {
        state.remaining = Math.max(0, state.remaining - (performance.now() - state.startedAt));
        clearTimer();
        bar.style.width = getComputedStyle(bar).width;
        bar.style.transition = "none";
        bar.offsetWidth;
      }
      state.pauses.add(reason);
    };

    const resume = (reason) => {
      if (state.removed || !state.pauses.delete(reason) || state.pauses.size > 0) return;
      startTimer();
    };

    startTimer();
    item.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") pause("hover");
    });
    item.addEventListener("pointerleave", () => {
      resume("hover");
    });
    let touchStart = null;
    let swiped = false;
    const swipeDistance = 64;
    const flickDistance = 14;
    const flickVelocity = 0.45;

    const resetSwipe = () => {
      item.style.transition = "";
      item.style.transform = "";
      item.style.opacity = "";
    };

    item.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch" || state.removed) return;
      touchStart = {
        x: event.clientX,
        y: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        lastTime: performance.now(),
        velocityX: 0,
        velocityY: 0,
        pointerId: event.pointerId
      };
      swiped = false;
      pause("gesture");
      item.style.transition = "none";
      item.setPointerCapture?.(event.pointerId);
    });

    item.addEventListener("pointermove", (event) => {
      if (!touchStart || event.pointerId !== touchStart.pointerId) return;
      const now = performance.now();
      const elapsed = Math.max(1, now - touchStart.lastTime);
      touchStart.velocityX = (event.clientX - touchStart.lastX) / elapsed;
      touchStart.velocityY = (event.clientY - touchStart.lastY) / elapsed;
      touchStart.lastX = event.clientX;
      touchStart.lastY = event.clientY;
      touchStart.lastTime = now;

      const rawX = event.clientX - touchStart.x;
      const rawY = event.clientY - touchStart.y;
      if (!touchStart.axis && Math.hypot(rawX, rawY) >= 8) {
        touchStart.axis = Math.abs(rawX) >= Math.abs(rawY) ? "horizontal" : "vertical";
      }
      if (!touchStart.axis) return;

      const deltaX = touchStart.axis === "horizontal" ? rawX : 0;
      const deltaY = touchStart.axis === "vertical" && rawY < 0 ? rawY : 0;
      touchStart.deltaX = deltaX;
      touchStart.deltaY = deltaY;
      item.style.transform = `translate3d(${deltaX}px, ${deltaY}px, 0)`;
      item.style.opacity = String(Math.max(0.35, 1 - Math.hypot(deltaX, deltaY) / 260));
    });

    item.addEventListener("pointerup", (event) => {
      if (!touchStart || event.pointerId !== touchStart.pointerId) return;
      const gesture = touchStart;
      touchStart = null;

      const rawX = event.clientX - gesture.x;
      const rawY = event.clientY - gesture.y;
      const horizontal = gesture.axis === "horizontal";
      const deltaX = horizontal ? rawX : 0;
      const deltaY = !horizontal && gesture.axis === "vertical" && rawY < 0 ? rawY : 0;
      const distance = Math.abs(horizontal ? deltaX : deltaY);
      const velocity = Math.abs(horizontal ? gesture.velocityX : gesture.velocityY);
      const shouldDismiss = Boolean(gesture.axis) && distance > 0 && (
        distance >= swipeDistance ||
        (distance >= flickDistance && velocity >= flickVelocity)
      );

      if (!shouldDismiss) {
        resetSwipe();
        resume("gesture");
        return;
      }

      swiped = true;
      clearTimer();
      const rect = item.getBoundingClientRect();
      const targetX = horizontal ? Math.sign(deltaX) * (window.innerWidth + rect.width) : 0;
      const targetY = horizontal ? 0 : -rect.bottom - rect.height;
      const speed = Math.max(velocity, flickVelocity);
      const duration = Math.min(220, Math.max(90, distance / speed));
      item.style.transition = `transform ${duration}ms cubic-bezier(.2,.75,.3,1), opacity ${duration}ms ease-out`;
      item.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
      item.style.opacity = "0";
      setTimeout(() => state.remove(true), duration);
    });

    item.addEventListener("pointercancel", () => {
      if (!touchStart) return;
      touchStart = null;
      resetSwipe();
      resume("gesture");
    });

    item.addEventListener("click", () => {
      if (swiped) {
        swiped = false;
        return;
      }
      if (state.pauses.has("tap")) resume("tap");
      else pause("tap");
    });

    this.timers.set(id, state);
    this.activeNotifications.set(key, state);
    return { dismiss: state.remove };
  }

  clear() {
    for (const state of this.timers.values()) {
      clearTimeout(state.timer);
      state.item.remove();
      state.removed = true;
    }
    this.timers.clear();
    this.activeNotifications.clear();
    this.shadowRoot.querySelector(".stack")?.replaceChildren();
  }
}

if (!customElements.get("ui-toast")) customElements.define("ui-toast", UIToast);
