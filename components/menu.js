class UIMenu extends HTMLElement {
  connectedCallback() {
    if (this._initialized) return;
    this._initialized = true;
    this._trigger = this.querySelector(':scope > [slot="trigger"]');
    this._menu = this.querySelector(':scope > [slot="menu"]');
    if (!this._trigger || !this._menu) {
      console.warn("[ui-menu] A trigger and menu slot are required.", this);
      return;
    }

    installStyles(this.getRootNode());

    this._trigger.setAttribute("aria-haspopup", "menu");
    this._trigger.setAttribute("aria-expanded", "false");
    this._menu.setAttribute("role", "menu");
    this._menu.querySelectorAll("button, [role=\"menuitem\"]").forEach(item => item.classList.add("nostyle"));
    this._menu.hidden = true;

    this._trigger.addEventListener("click", this._onTriggerClick);
    this._menu.addEventListener("click", this._onMenuClick);
    this.ownerDocument.addEventListener("pointerdown", this._onOutsidePointerDown, true);
    this.ownerDocument.addEventListener("keydown", this._onKeyDown);
  }

  disconnectedCallback() {
    if (!this._initialized) return;
    this._trigger?.removeEventListener("click", this._onTriggerClick);
    this._menu?.removeEventListener("click", this._onMenuClick);
    this.ownerDocument.removeEventListener("pointerdown", this._onOutsidePointerDown, true);
    this.ownerDocument.removeEventListener("keydown", this._onKeyDown);
    this._initialized = false;
  }

  _onTriggerClick = () => this.open ? this.close() : this.show();

  _onMenuClick = (event) => {
    const item = event.target.closest("button, [role='menuitem']");
    if (!item || !this._menu.contains(item) || this.hasAttribute("keep-open")) return;
    this.close();
  };

  _onOutsidePointerDown = (event) => {
    if (!event.composedPath().includes(this)) this.close();
  };

  _onKeyDown = (event) => {
    if (event.key !== "Escape" || !this.open) return;
    event.preventDefault();
    this.close();
    this._trigger.focus();
  };

  get open() {
    return !!this._menu && !this._menu.hidden;
  }

  show() {
    if (!this._menu) return;
    this._menu.hidden = false;
    this._trigger.setAttribute("aria-expanded", "true");
    this.dispatchEvent(new CustomEvent("ui-menu-open", {bubbles: true}));
  }

  close() {
    if (!this._menu || this._menu.hidden) return;
    this._menu.hidden = true;
    this._trigger.setAttribute("aria-expanded", "false");
    this.dispatchEvent(new CustomEvent("ui-menu-close", {bubbles: true}));
  }
}

if (!customElements.get("ui-menu")) customElements.define("ui-menu", UIMenu);

const styleId = "ui-menu-styles";
const styleText = `
  ui-menu { position: relative; display: inline-flex; min-width: 0; }
  ui-menu > [slot="trigger"] { white-space: nowrap; }
  ui-menu > [slot="menu"] {
    position: absolute;
    z-index: 100;
    top: calc(100% + .4rem);
    right: 0;
    min-width: 9rem;
    padding: .25rem;
    border: 1px solid var(--border-subtle, var(--border-color));
    border-radius: 7px;
    background: var(--surface);
  }
  ui-menu > [slot="menu"][hidden] { display: none !important; }
  ui-menu > [slot="menu"] > button,
  ui-menu > [slot="menu"] > [role="menuitem"] {
    display: flex;
    align-items: center;
    gap: .6rem;
    width: 100%;
    padding: .6rem .7rem;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-primary);
    text-align: left;
    font: inherit;
    font-size: .76rem;
    cursor: pointer;
    box-shadow: none;
    outline: none;
    transition: none;
  }
  ui-menu > [slot="menu"] > button:hover,
  ui-menu > [slot="menu"] > [role="menuitem"]:hover {
    border: 0;
    background: var(--surface-muted);
    color: var(--text-primary);
    box-shadow: none;
    transform: none;
  }
  ui-menu > [slot="menu"] i { width: 1rem; height: 1rem; flex: none; }
  @media (max-width: 520px) {
    ui-menu.editor-export-menu { grid-column: 1 / -1; width: 100%; margin-top: .25rem; }
    ui-menu.editor-export-menu > [slot="trigger"] { width: 100%; justify-content: center; }
  }
`;

function installStyles(root) {
  if (!root || root.querySelector?.(`#${styleId}`)) return;
  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = styleText;
  if (root instanceof ShadowRoot) root.append(style);
  else (root.head || root).append(style);
}
