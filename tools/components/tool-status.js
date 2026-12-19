class ToolStatus extends HTMLElement {
  static get observedAttributes() { return ["state", "live"]; }

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host {
          display: inline-flex;
          align-items: center;
          min-width: 0;
          gap: .4rem;
          color: var(--text-secondary);
          font: inherit;
          font-size: .8rem;
          line-height: 1.4;
        }
        :host([state="success"]) { color: var(--success, #23865b); }
        :host([state="error"]) { color: var(--danger, #c44747); }
        :host([state="warning"]) { color: var(--warning, #a66b16); }
        .dot {
          width: .45rem;
          height: .45rem;
          flex: none;
          border-radius: 50%;
          background: currentColor;
        }
        :host(:not([state])) .dot { display: none; }
      </style>
      <span class="dot" aria-hidden="true"></span>
      <span class="message" part="message"><slot></slot></span>
    `;
    this.sync();
  }

  attributeChangedCallback() { this.sync(); }

  sync() {
    const message = this.shadowRoot?.querySelector(".message");
    if (message) message.setAttribute("aria-live", this.getAttribute("live") || "polite");
  }
}

if (!customElements.get("tool-status")) customElements.define("tool-status", ToolStatus);
