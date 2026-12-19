class ToolTextarea extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display: block; min-width: 0; }
        ::slotted(textarea) {
          box-sizing: border-box;
          display: block;
          width: 100%;
          min-width: 0;
          min-height: 6rem;
          padding: .65rem .75rem;
          border: 1px solid var(--border-color);
          border-radius: var(--radius-md, 8px);
          background: var(--surface);
          color: var(--text-primary);
          font: inherit;
          line-height: 1.5;
          resize: vertical;
        }
        ::slotted(textarea:focus-visible) {
          outline: 2px solid var(--accent-strong);
          outline-offset: 1px;
          border-color: var(--accent);
        }
        ::slotted(textarea:disabled) { opacity: .5; cursor: not-allowed; }
      </style>
      <slot></slot>
    `;
  }
}

if (!customElements.get("tool-textarea")) customElements.define("tool-textarea", ToolTextarea);
