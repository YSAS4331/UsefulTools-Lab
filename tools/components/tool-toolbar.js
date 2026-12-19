class ToolToolbar extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: var(--tool-toolbar-gap, .5rem);
          min-width: 0;
        }
        :host([scrollable]) {
          flex-wrap: nowrap;
          overflow-x: auto;
          overscroll-behavior-inline: contain;
          scrollbar-width: none;
        }
        :host([scrollable])::-webkit-scrollbar { display: none; }
        ::slotted(*) { flex: 0 0 auto; }
      </style>
      <slot></slot>
    `;
  }
}

if (!customElements.get("tool-toolbar")) customElements.define("tool-toolbar", ToolToolbar);
