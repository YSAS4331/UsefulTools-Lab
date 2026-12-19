class ToolPanel extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host {
          display: flex;
          flex-direction: column;
          min-width: 0;
          gap: var(--tool-panel-gap, 1rem);
          padding: var(--tool-panel-padding, 1rem);
          border: 1px solid var(--border-color);
          border-radius: var(--radius-lg, 12px);
          background: var(--surface);
          color: var(--text-primary);
        }
        :host([flat]) {
          padding: 0;
          border: 0;
          border-radius: 0;
          background: transparent;
        }
      </style>
      <slot></slot>
    `;
  }
}

if (!customElements.get("tool-panel")) customElements.define("tool-panel", ToolPanel);
