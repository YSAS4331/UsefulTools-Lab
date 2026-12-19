class ToolOverlay extends HTMLElement {
  static get observedAttributes() {
    return ["open", "dismissible", "label"];
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.handleKeydown = this.handleKeydown.bind(this);
    this.handleBackdropClick = this.handleBackdropClick.bind(this);
    this.previousFocus = null;
  }

  connectedCallback() {
    if (!this.shadowRoot.hasChildNodes()) {
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            display: contents;
            color: var(--text-primary);
          }
          .backdrop {
            position: fixed;
            inset: 0;
            z-index: 1100;
            display: grid;
            place-items: center;
            padding: 1rem;
            background: color-mix(in srgb, var(--bg) 55%, transparent);
            opacity: 0;
            visibility: hidden;
            transition: opacity .18s ease, visibility .18s ease;
          }
          .panel {
            display: flex;
            flex-direction: column;
            width: min(100%, 42rem);
            max-height: min(88dvh, 60rem);
            overflow: auto;
            border: 1px solid var(--border-color);
            border-radius: var(--radius-lg, 12px);
            background: var(--surface);
            color: var(--text-primary);
            box-shadow: var(--glass-inner-shadow);
            transform: translateY(8px);
            transition: transform .18s ease;
          }
          :host([open]) .backdrop {
            opacity: 1;
            visibility: visible;
          }
          :host([open]) .panel {
            transform: translateY(0);
          }
          .header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 1rem;
            padding: .9rem 1rem;
            border-bottom: 1px solid var(--border-color);
          }
          .label {
            min-width: 0;
            margin: 0;
            color: var(--text-primary);
            font-size: .95rem;
            font-weight: 700;
          }
          .close {
            display: grid;
            place-items: center;
            flex: none;
            width: 2rem;
            height: 2rem;
            padding: 0;
            border: 0;
            border-radius: var(--radius-md, 8px);
            background: transparent;
            color: var(--text-secondary);
            cursor: pointer;
          }
          .close:hover {
            background: var(--surface-muted);
            color: var(--text-primary);
          }
          .close:focus-visible {
            outline: 2px solid var(--accent-strong);
            outline-offset: 2px;
          }
          .content {
            min-height: 0;
            overflow: auto;
            padding: 1rem;
            overscroll-behavior: contain;
          }
          @media (max-width: 600px) {
            .backdrop {
              align-items: end;
              padding: 0;
            }
            .panel {
              width: 100%;
              max-height: 92dvh;
              border-radius: 16px 16px 0 0;
              padding-bottom: env(safe-area-inset-bottom, 0px);
              transform: translateY(12px);
            }
            .content { padding: 1rem; }
          }
          @media (prefers-reduced-motion: reduce) {
            .backdrop, .panel { transition: none; }
          }
        </style>
        <div class="backdrop">
          <section class="panel" role="dialog" aria-modal="true" aria-labelledby="overlay-label">
            <header class="header">
              <h2 class="label" id="overlay-label"></h2>
              <button class="close" type="button" aria-label="閉じる">×</button>
            </header>
            <div class="content"><slot></slot></div>
          </section>
        </div>
      `;

      this.shadowRoot.querySelector(".close").addEventListener("click", () => {
        if (this.getAttribute("dismissible") !== "false") this.close();
      });
      this.shadowRoot.querySelector(".backdrop").addEventListener("click", this.handleBackdropClick);
    }

    this.sync();
    if (this.isOpen) this.activate();
  }

  disconnectedCallback() {
    document.removeEventListener("keydown", this.handleKeydown);
  }

  attributeChangedCallback() {
    this.sync();
    if (!this.isConnected) return;
    if (this.isOpen) this.activate();
    else this.deactivate();
  }

  get isOpen() {
    return this.hasAttribute("open");
  }

  open() {
    if (this.isOpen) return;
    this.previousFocus = document.activeElement;
    this.setAttribute("open", "");
    this.dispatchEvent(new CustomEvent("open", { bubbles: true, composed: true }));
  }

  close(reason = "dismiss") {
    if (!this.isOpen) return;
    this.removeAttribute("open");
    this.dispatchEvent(new CustomEvent("close", {
      bubbles: true,
      composed: true,
      detail: { reason }
    }));
  }

  sync() {
    const label = this.shadowRoot.querySelector("#overlay-label");
    if (label) label.textContent = this.getAttribute("label") || "";
    const closeButton = this.shadowRoot.querySelector(".close");
    if (closeButton) closeButton.hidden = this.getAttribute("dismissible") === "false";
  }

  activate() {
    document.addEventListener("keydown", this.handleKeydown);
    requestAnimationFrame(() => {
      if (!this.isOpen) return;
      this.shadowRoot.querySelector(".close")?.focus();
    });
  }

  deactivate() {
    document.removeEventListener("keydown", this.handleKeydown);
    this.previousFocus?.focus?.();
    this.previousFocus = null;
  }

  handleKeydown(event) {
    if (event.key === "Escape" && this.isOpen && this.getAttribute("dismissible") !== "false") {
      event.preventDefault();
      this.close();
    }
  }

  handleBackdropClick(event) {
    if (event.target === this.shadowRoot.querySelector(".backdrop") &&
        this.getAttribute("dismissible") !== "false") {
      this.close();
    }
  }
}

if (!customElements.get("tool-overlay")) {
  customElements.define("tool-overlay", ToolOverlay);
}
