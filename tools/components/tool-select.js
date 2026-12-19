class ToolSelect extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display: block; min-width: 0; }
        ::slotted(select) {
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
          min-height: 2.5rem;
          padding: .5rem 2rem .5rem .75rem;
          border: 1px solid var(--border-color);
          border-radius: var(--radius-md, 8px);
          background: var(--surface);
          color: var(--text-primary);
          font: inherit;
        }
        ::slotted(select:focus-visible) {
          outline: 2px solid var(--accent-strong);
          outline-offset: 1px;
          border-color: var(--accent);
        }
        ::slotted(select:disabled) { opacity: .5; cursor: not-allowed; }
      </style>
      <slot></slot>
    `;
  }
}

if (!customElements.get("tool-select")) customElements.define("tool-select", ToolSelect);
