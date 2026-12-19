class UIButton extends HTMLElement {
  static get observedAttributes() {
    return ["variant", "disabled", "type"];
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  connectedCallback() {
    if (!this.shadowRoot.hasChildNodes()) {
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            display: inline-flex;
            min-width: 0;
            vertical-align: middle;
            color: inherit;
            font: inherit;
          }
          button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: .4rem;
            min-width: 0;
            min-height: 2.25rem;
            padding: .4rem .85rem;
            border: 1px solid var(--border-color);
            border-radius: 7px;
            background: var(--surface);
            color: var(--text-primary);
            font: inherit;
            font-size: .76rem;
            font-weight: 600;
            line-height: 1.25;
            cursor: pointer;
            transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease;
          }
          :host([variant="primary"]) button {
            border-color: var(--accent);
            background: var(--accent);
            color: #fff;
          }
          :host([variant="secondary"]) button {
            border-color: var(--border-color);
            background: var(--surface);
            color: var(--text-primary);
          }
          :host([variant="subtle"]) button {
            min-height: 0;
            padding: .45rem .55rem;
            border: 0;
            border-radius: var(--radius-sm, 6px);
            background: transparent;
            color: var(--text-tertiary);
            font-size: .8rem;
            font-weight: 500;
            box-shadow: none;
          }
          :host([variant="subtle"]) button:hover:not(:disabled) {
            border-color: transparent;
            background: var(--surface-hover);
            color: var(--accent-strong);
          }
          button:hover:not(:disabled) {
            border-color: var(--border-strong, var(--border-color));
            background: var(--surface-muted);
          }
          :host([variant="primary"]) button:hover:not(:disabled) {
            border-color: color-mix(in srgb, var(--accent) 90%, #000);
            background: color-mix(in srgb, var(--accent) 90%, #000);
            color: #fff;
          }
          button:focus-visible {
            outline: 2px solid var(--accent-strong);
            outline-offset: 2px;
          }
          button:disabled {
            opacity: .45;
            cursor: not-allowed;
          }
          ::slotted(svg), ::slotted(i) {
            flex: none;
          }
          @media (prefers-reduced-motion: reduce) {
            button { transition: none; }
          }
        
          :host-context(html.reduce-motion) *,
          :host-context(html.reduce-motion) *::before,
          :host-context(html.reduce-motion) *::after {
            scroll-behavior: auto !important;
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
          }
</style>
        <button part="button"><slot></slot></button>
      `;

      this._button = this.shadowRoot.querySelector("button");
      this._button.addEventListener("click", (event) => {
        if (this.disabled) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      });
    }

    this.sync();
  }

  attributeChangedCallback() {
    this.sync();
  }

  get disabled() {
    return this.hasAttribute("disabled");
  }

  set disabled(value) {
    this.toggleAttribute("disabled", Boolean(value));
  }

  get type() {
    return this.getAttribute("type") || "button";
  }

  set type(value) {
    this.setAttribute("type", value);
  }

  sync() {
    if (!this._button) return;
    this._button.disabled = this.disabled;
    this._button.type = this.type === "submit" || this.type === "reset" ? this.type : "button";
    this._button.setAttribute("aria-disabled", String(this.disabled));
  }
}

if (!customElements.get("ui-button")) {
  customElements.define("ui-button", UIButton);
}
