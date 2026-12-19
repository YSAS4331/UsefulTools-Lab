let tooltipSequence = 0;

class ToolTooltip extends HTMLElement {
  static get observedAttributes() {
    return ["text", "placement", "parent", "trigger"];
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._target = null;
    this._openBy = new Set();
    this._listeners = [];
    this._onEscape = (event) => {
      if (event.key === "Escape") this.close();
    };
    this._onOutsideClick = (event) => {
      if (this._target && !this._target.contains(event.target) && !this.contains(event.target)) {
        this.close();
      }
    };
    this._onPositionChange = () => this.positionTooltip();
  }

  connectedCallback() {
    if (!this.shadowRoot.hasChildNodes()) {
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            position: relative;
            display: inline-flex;
            vertical-align: middle;
            min-width: 0;
          }
          :host([parent]) {
            position: fixed;
            top: 0;
            left: 0;
            width: 0;
            height: 0;
            z-index: 1000;
            pointer-events: none;
          }
          :host([parent]) slot { display: none; }
          .tooltip {
            position: absolute;
            z-index: 1000;
            top: calc(100% + .55rem);
            left: 50%;
            width: max-content;
            max-width: min(17rem, calc(100vw - 2rem));
            padding: .6rem .75rem;
            border: 1px solid var(--border-color);
            border-radius: var(--radius-md);
            background: var(--surface);
            color: var(--text-primary);
            box-shadow: 0 5px 18px rgb(0 0 0 / 12%);
            font-family: inherit;
            font-size: .75rem;
            font-weight: 500;
            line-height: 1.5;
            text-align: left;
            white-space: normal;
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transform: translate(-50%, -.2rem);
            transition: opacity 120ms ease, transform 120ms ease, visibility 120ms ease;
          }
          :host([parent]) .tooltip {
            position: fixed;
            top: var(--tooltip-y, 0);
            left: var(--tooltip-x, 0);
            transform: translate(-50%, -.2rem);
          }
          :host([placement="top"]) .tooltip { top: auto; bottom: calc(100% + .55rem); }
          :host([parent][placement="top"]) .tooltip { top: var(--tooltip-y, 0); bottom: auto; transform: translate(-50%, .2rem); }
          :host([placement="left"]) .tooltip { top: 50%; left: auto; right: calc(100% + .55rem); transform: translate(.2rem, -50%); }
          :host([placement="right"]) .tooltip { top: 50%; left: calc(100% + .55rem); transform: translate(-.2rem, -50%); }
          :host([parent][placement="left"]) .tooltip,
          :host([parent][placement="right"]) .tooltip {
            top: var(--tooltip-y, 0);
            left: var(--tooltip-x, 0);
            right: auto;
          }
          :host([open]) .tooltip {
            opacity: 1;
            visibility: visible;
            transform: translate(-50%, 0);
          }
          :host([open][placement="top"]) .tooltip { transform: translate(-50%, 0); }
          :host([open][placement="left"]) .tooltip { transform: translate(0, -50%); }
          :host([open][placement="right"]) .tooltip { transform: translate(0, -50%); }
          :host([parent][open][placement="left"]) .tooltip { transform: translate(-100%, -50%); }
          :host([parent][open][placement="right"]) .tooltip { transform: translate(0, -50%); }
        </style>
        <slot></slot>
        <span class="tooltip" part="tooltip" role="tooltip"></span>
      `;
    }

    this._tooltip = this.shadowRoot.querySelector(".tooltip");
    if (!this._tooltip.id) this._tooltip.id = `tool-tooltip-${++tooltipSequence}`;
    this.sync();
    this.bindTarget();
    document.addEventListener("keydown", this._onEscape);
    document.addEventListener("click", this._onOutsideClick);
    window.addEventListener("resize", this._onPositionChange);
    window.addEventListener("scroll", this._onPositionChange, true);
  }

  disconnectedCallback() {
    this.unbindTarget();
    document.removeEventListener("keydown", this._onEscape);
    document.removeEventListener("click", this._onOutsideClick);
    window.removeEventListener("resize", this._onPositionChange);
    window.removeEventListener("scroll", this._onPositionChange, true);
    this._observer?.disconnect();
  }

  attributeChangedCallback() {
    if (!this.isConnected) return;
    this.sync();
    this.bindTarget();
  }

  sync() {
    if (this._tooltip) this._tooltip.textContent = this.getAttribute("text") || "";
    this.positionTooltip();
  }

  getTriggers() {
    const value = this.getAttribute("trigger") || "hover focus";
    return new Set(value.split(/[\s,]+/).filter(Boolean));
  }

  bindTarget() {
    this.unbindTarget();
    const selector = this.getAttribute("parent");
    if (selector) {
      try {
        this._target = document.querySelector(selector);
      } catch (error) {
        console.warn("[tool-tooltip] Invalid parent selector:", selector, error);
        return;
      }
      if (!this._target) {
        this._observer = new MutationObserver(() => {
          const target = document.querySelector(selector);
          if (target) {
            this._observer.disconnect();
            this._observer = null;
            this._target = target;
            this.attachTargetEvents();
          }
        });
        this._observer.observe(document.documentElement, { childList: true, subtree: true });
        return;
      }
    } else {
      this._target = this;
    }
    this.attachTargetEvents();
  }

  attachTargetEvents() {
    const target = this._target;
    if (!target) return;
    const triggers = this.getTriggers();
    const add = (type, handler, options) => {
      target.addEventListener(type, handler, options);
      this._listeners.push(() => target.removeEventListener(type, handler, options));
    };

    if (triggers.has("hover")) {
      add("mouseenter", () => this.show("hover"));
      add("mouseleave", () => this.hide("hover"));
    }
    if (triggers.has("focus")) {
      add("focusin", () => this.show("focus"));
      add("focusout", (event) => {
        if (!target.contains(event.relatedTarget)) this.hide("focus");
      });
    }
    if (triggers.has("click")) {
      add("click", () => {
        this._openBy.has("click") ? this.hide("click") : this.show("click");
      });
    }

    if (this._tooltip) {
      const ids = new Set((target.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
      ids.add(this._tooltip.id);
      target.setAttribute("aria-describedby", [...ids].join(" "));
      this._describedTarget = target;
    }
    this.positionTooltip();
  }

  unbindTarget() {
    this._observer?.disconnect();
    this._observer = null;
    this._listeners.splice(0).forEach((remove) => remove());
    if (this._describedTarget && this._tooltip) {
      const ids = (this._describedTarget.getAttribute("aria-describedby") || "").split(/\s+/).filter((id) => id && id !== this._tooltip.id);
      if (ids.length) this._describedTarget.setAttribute("aria-describedby", ids.join(" "));
      else this._describedTarget.removeAttribute("aria-describedby");
    }
    this._describedTarget = null;
    this._target = null;
    this._openBy.clear();
    this.removeAttribute("open");
  }

  show(reason) {
    this._openBy.add(reason);
    this.setAttribute("open", "");
    this.positionTooltip();
  }

  hide(reason) {
    this._openBy.delete(reason);
    if (!this._openBy.size) this.removeAttribute("open");
  }

  close() {
    this._openBy.clear();
    this.removeAttribute("open");
  }

  positionTooltip() {
    if (!this.hasAttribute("parent") || !this._target || !this._tooltip) return;
    const rect = this._target.getBoundingClientRect();
    const tip = this._tooltip.getBoundingClientRect();
    const gap = 9;
    const placement = this.getAttribute("placement") || "bottom";
    let x = rect.left + rect.width / 2;
    let y = rect.bottom + gap;

    if (placement === "top") y = rect.top - tip.height - gap;
    if (placement === "left") {
      x = rect.left - tip.width - gap;
      y = rect.top + rect.height / 2;
    }
    if (placement === "right") {
      x = rect.right + gap;
      y = rect.top + rect.height / 2;
    }
    if (placement === "left") x += tip.width;
    if (placement === "top" || placement === "bottom") {
      x = Math.max(tip.width / 2 + 8, Math.min(x, window.innerWidth - tip.width / 2 - 8));
    }
    y = Math.max(8, Math.min(y, window.innerHeight - tip.height - 8));
    this.style.setProperty("--tooltip-x", `${x}px`);
    this.style.setProperty("--tooltip-y", `${y}px`);
  }
}

if (!customElements.get("tool-tooltip")) {
  customElements.define("tool-tooltip", ToolTooltip);
}
