class IconButton extends HTMLElement {
  static get observedAttributes() {
    return ["disabled", "type", "label", "aria-label", "aria-pressed", "title"];
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  connectedCallback() {
    if (!this.shadowRoot.hasChildNodes()) {
      this.shadowRoot.innerHTML = `
        <style>
          :host { display: inline-flex; flex: none; width: var(--icon-button-size, 2.25rem); height: var(--icon-button-size, 2.25rem); color: inherit; }
          button {
            display: grid;
            place-items: center;
            width: var(--icon-button-size, 2.25rem);
            height: var(--icon-button-size, 2.25rem);
            padding: 0;
            border: 1px solid transparent;
            border-radius: var(--radius-md, 8px);
            background: transparent;
            color: var(--text-secondary);
            font: inherit;
            cursor: pointer;
            transition: background-color 120ms ease, color 120ms ease;
          }
          button:hover:not(:disabled) {
            background: var(--surface-muted);
            color: var(--text-primary);
          }
          button:focus-visible {
            outline: 2px solid var(--accent-strong);
            outline-offset: 2px;
          }
          button:disabled { opacity: .4; cursor: not-allowed; }
          ::slotted(svg), ::slotted(i) { width: var(--icon-button-icon-size, 1rem); height: var(--icon-button-icon-size, 1rem); fill: var(--icon-button-icon-fill, none); }
          @media (prefers-reduced-motion: reduce) { button { transition: none; } }
        </style>
        <button part="button"><slot></slot></button>
      `;
      this._button = this.shadowRoot.querySelector("button");
    }
    this.sync();
  }

  attributeChangedCallback() { this.sync(); }

  get disabled() { return this.hasAttribute("disabled"); }
  set disabled(value) { this.toggleAttribute("disabled", Boolean(value)); }

  sync() {
    if (!this._button) return;
    this._button.disabled = this.hasAttribute("disabled");
    this._button.type = ["submit", "reset"].includes(this.getAttribute("type")) ? this.getAttribute("type") : "button";
    const label = this.getAttribute("aria-label") || this.getAttribute("label");
    if (label) this._button.setAttribute("aria-label", label);
    else this._button.removeAttribute("aria-label");
    for (const attribute of ["aria-pressed", "title"]) {
      if (this.hasAttribute(attribute)) this._button.setAttribute(attribute, this.getAttribute(attribute));
      else this._button.removeAttribute(attribute);
    }
  }
}

if (!customElements.get("icon-button")) customElements.define("icon-button", IconButton);
