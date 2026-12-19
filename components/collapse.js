class UICollapse extends HTMLElement {
  static openList = new Set();

  static get observedAttributes() {
    return ['label', 'duration', 'easing', 'open', 'group'];
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.onToggleClick = this.onToggleClick.bind(this);
  }

  connectedCallback() {
    if (!this.shadowRoot.hasChildNodes()) {
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            display: block;
            min-width: 0;
          }

          .toggle {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: .75rem;
            width: 100%;
            min-height: 2.5rem;
            box-sizing: border-box;
            padding: .5rem .25rem .5rem .75rem;
            border: 0;
            position: relative;
            border-left: 0;
            border-radius: 0;
            background: transparent;
            color: var(--text-secondary);
            font: inherit;
            font-size: .85rem;
            font-weight: 700;
            text-align: left;
            cursor: pointer;
          }

          .toggle::before {
            content: "";
            position: absolute;
            left: 0;
            top: 0;
            bottom: 0;
            width: 3px;
            border-radius: 2px;
            background: var(--accent);
          }

          .label {
            display: flex;
            align-items: center;
            min-width: 0;
            gap: .4rem;
          }

          slot[name="label"]::slotted(*) {
            display: inline-flex;
            align-items: center;
            gap: .4rem;
          }

          @media (min-width: 601px) {
            :host-context(app-sidebar.collapsed) .toggle {
              justify-content: center;
              padding: .5rem 0;
            }

            :host-context(app-sidebar.collapsed) .chevron,
            :host-context(app-sidebar.collapsed) .toggle::before {
              display: none;
            }

            :host-context(app-sidebar.collapsed) .label {
              width: 100%;
              justify-content: center;
            }

            :host-context(app-sidebar.collapsed) slot[name="label"]::slotted(.label-text) {
              display: none;
            }

            :host-context(app-sidebar.collapsed) slot[name="label"]::slotted(.label-icon) {
              justify-content: center;
            }
          }

          .toggle:focus-visible {
            outline: 2px solid var(--accent);
            outline-offset: 3px;
          }

          .chevron {
            width: 1rem;
            height: 1rem;
            flex: none;
            transition: transform var(--collapse-duration, 240ms) var(--collapse-easing, ease);
          }

          :host([open]) .chevron {
            transform: rotate(90deg);
          }

          .panel {
            display: grid;
            grid-template-rows: 0fr;
            transition: grid-template-rows var(--collapse-duration, 240ms) var(--collapse-easing, ease);
          }

          :host([open]) .panel {
            grid-template-rows: 1fr;
          }

          .panel-inner {
            min-height: 0;
            overflow: hidden;
          }

          .content {
            margin-left: .75rem;
            padding: .75rem 0 0 .75rem;
            border-left: 1px solid var(--border-color);
          }

          @media (prefers-reduced-motion: reduce) {
            .panel, .chevron {
              transition-duration: 0ms !important;
            }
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
        <button class="toggle" type="button" aria-expanded="false">
          <span class="label"><slot name="label"><span class="label-fallback"></span></slot></span>
          <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m9 18 6-6-6-6"></path>
          </svg>
        </button>
        <div class="panel">
          <div class="panel-inner">
            <div class="content"><slot></slot></div>
          </div>
        </div>
      `;
      this.shadowRoot.querySelector('.toggle').addEventListener('click', this.onToggleClick);
      this.shadowRoot.querySelector('slot[name="label"]').addEventListener('slotchange', () => this.sync());
    }

    this.sync();
    if (this.isOpen) this.registerOpen();
  }

  disconnectedCallback() {
    this.constructor.openList.delete(this);
  }

  attributeChangedCallback(name) {
    if (!this.isConnected) return;

    if (name === 'open' || name === 'group') {
      if (this.isOpen) this.registerOpen();
      else this.constructor.openList.delete(this);
    }

    this.sync();
  }

  get isOpen() {
    return this.hasAttribute('open');
  }

  set isOpen(value) {
    this.toggleAttribute('open', Boolean(value));
  }

  registerOpen() {
    const openList = this.constructor.openList;
    const group = this.getAttribute('group');

    if (group) {
      for (const item of openList) {
        if (item !== this && item.isConnected && item.getAttribute('group') === group) {
          item.isOpen = false;
        }
      }
    }

    openList.add(this);
  }

  onToggleClick() {
    this.isOpen = !this.isOpen;
    this.dispatchEvent(new CustomEvent('toggle', {
      bubbles: true,
      composed: true,
      detail: { open: this.isOpen }
    }));
  }

  sync() {
    const button = this.shadowRoot.querySelector('.toggle');
    if (!button) return;

    const label = this.getAttribute('label') || '開閉';
    const duration = this.getAttribute('duration') || '240ms';
    const easing = this.getAttribute('easing') || 'ease';

    this.style.setProperty('--collapse-duration', /^\\d+(\\.\\d+)?$/.test(duration) ? `${duration}ms` : duration);
    this.style.setProperty('--collapse-easing', easing);

    const labelSlot = this.shadowRoot.querySelector('slot[name="label"]');
    const fallback = this.shadowRoot.querySelector('.label-fallback');
    fallback.textContent = label;
    const slottedLabel = labelSlot.assignedNodes({ flatten: true })
      .map(node => node.textContent || '')
      .join('')
      .trim();
    const accessibleLabel = slottedLabel || label;

    button.setAttribute('aria-expanded', String(this.isOpen));
    button.setAttribute('aria-label', `${accessibleLabel}${this.isOpen ? 'を閉じる' : 'を開く'}`);

    const panel = this.shadowRoot.querySelector('.panel');
    panel.setAttribute('aria-hidden', String(!this.isOpen));
    panel.inert = !this.isOpen;
  }
}

customElements.define('ui-collapse', UICollapse);
