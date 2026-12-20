class UIToast extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.timers = new Map();
    this.sequence = 0;
  }

  connectedCallback() {
    if (this.shadowRoot.hasChildNodes()) return;
    this.shadowRoot.innerHTML = `
      <style>
        :host { position: fixed; z-index: 12000; right: 1.25rem; bottom: 1.25rem; display: block; width: min(24rem, calc(100vw - 2rem)); pointer-events: none; color: var(--text-primary); }
        .stack { display: flex; flex-direction: column; gap: .6rem; }
        .item { display: flex; align-items: center; gap: .7rem; min-width: 0; padding: .85rem 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-md, 9px); background: var(--surface); box-shadow: 0 8px 28px rgb(0 0 0 / .12); opacity: 0; transform: translateY(.5rem); transition: opacity .18s ease, transform .18s ease; pointer-events: auto; }
        .item.visible { opacity: 1; transform: translateY(0); }
        .icon { display: grid; place-items: center; flex: none; width: 1.15rem; height: 1.15rem; color: var(--accent-strong); }
        .item[data-type="error"] .icon { color: var(--danger, #dc5555); }
        .item[data-type="warning"] .icon { color: var(--warning, #c58a22); }
        .item[data-type="info"] .icon { color: var(--text-secondary); }
        .icon svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
        .message { min-width: 0; margin: 0; font-size: .84rem; line-height: 1.5; overflow-wrap: anywhere; }
        @media (max-width: 600px) { :host { right: 1rem; bottom: calc(1rem + env(safe-area-inset-bottom, 0px)); left: 1rem; width: auto; } }
        @media (prefers-reduced-motion: reduce) { .item { transition: none; } }
        :host-context(html.reduce-motion) .item { transition: none; }
      </style>
      <div class="stack" role="region" aria-label="通知" aria-live="polite" aria-relevant="additions"></div>
    `;
  }

  show(message, options = {}) {
    const type = ["success", "error", "warning", "info"].includes(options.type) ? options.type : "info";
    const duration = Number.isFinite(options.duration) ? Math.max(0, options.duration) : 3000;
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
    text.textContent = String(message ?? "");
    item.append(icon, text);
    const stack = this.shadowRoot.querySelector(".stack");
    stack.append(item);
    const id = ++this.sequence;
    requestAnimationFrame(() => item.classList.add("visible"));

    const remove = () => {
      this.timers.delete(id);
      item.classList.remove("visible");
      item.addEventListener("transitionend", () => item.remove(), { once: true });
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) item.remove();
    };
    if (duration > 0) this.timers.set(id, setTimeout(remove, duration));
    return { dismiss: () => { clearTimeout(this.timers.get(id)); remove(); } };
  }

  clear() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.shadowRoot.querySelector(".stack")?.replaceChildren();
  }
}

if (!customElements.get("ui-toast")) customElements.define("ui-toast", UIToast);
