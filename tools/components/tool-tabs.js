class ToolTabs extends HTMLElement {
  constructor() {
    super();
    this.handleClick = this.handleClick.bind(this);
    this.handleKeydown = this.handleKeydown.bind(this);
  }

  connectedCallback() {
    if (this._initialized) return;
    this._initialized = true;
    this.setAttribute("role", "tablist");
    this.addEventListener("click", this.handleClick);
    this.addEventListener("keydown", this.handleKeydown);
    this.sync();
  }

  disconnectedCallback() {
    this.removeEventListener("click", this.handleClick);
    this.removeEventListener("keydown", this.handleKeydown);
    this._initialized = false;
  }

  get tabs() {
    return [...this.querySelectorAll("[role='tab'], [data-tool-tab]")];
  }

  handleClick(event) {
    const tab = event.target.closest("[role='tab'], [data-tool-tab]");
    if (!tab || !this.contains(tab) || tab.disabled || tab.getAttribute("aria-disabled") === "true") return;
    this.activate(tab);
  }

  handleKeydown(event) {
    const tabs = this.tabs.filter((tab) => !tab.disabled && tab.getAttribute("aria-disabled") !== "true");
    const current = tabs.indexOf(event.target.closest("[role='tab'], [data-tool-tab]"));
    if (current < 0 || !tabs.length || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    this.activate(tabs[next], true);
  }

  activate(tab, moveFocus = false) {
    this.tabs.forEach((item) => {
      const selected = item === tab;
      item.setAttribute("role", "tab");
      item.setAttribute("aria-selected", String(selected));
      item.tabIndex = selected ? 0 : -1;
      const panelId = item.getAttribute("aria-controls");
      const panel = panelId ? document.getElementById(panelId) : null;
      if (panel) {
        panel.hidden = !selected;
        panel.setAttribute("role", "tabpanel");
      }
    });
    if (moveFocus) tab.focus();
    this.dispatchEvent(new CustomEvent("change", {
      bubbles: true,
      composed: true,
      detail: { tab, value: tab.dataset.value ?? tab.id ?? null }
    }));
  }

  sync() {
    const tabs = this.tabs;
    if (!tabs.length) return;
    this.activate(tabs.find((tab) => tab.getAttribute("aria-selected") === "true") || tabs[0]);
  }
}

if (!customElements.get("tool-tabs")) customElements.define("tool-tabs", ToolTabs);
