class ToolInput extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display: contents; }
        ::slotted(input) {
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
          min-height: 2.5rem;
          padding: .55rem .75rem;
          border: 1px solid var(--border-color);
          border-radius: var(--radius-md, 8px);
          background: var(--surface);
          color: var(--text-primary);
          font: inherit;
        }
        ::slotted(input:focus-visible) {
          outline: 2px solid var(--accent-strong);
          outline-offset: 1px;
          border-color: var(--accent);
        }
        ::slotted(input:disabled) { opacity: .5; cursor: not-allowed; }
        ::slotted(input::placeholder) { color: var(--text-tertiary, var(--text-secondary)); }
      </style>
      <slot></slot>
    `;
  }
}

if (!customElements.get("tool-input")) customElements.define("tool-input", ToolInput);
