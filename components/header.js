class header extends HTMLElement {
  connectedCallback() {
    this.innerHTML = `
<style>
#global-header {
  height: var(--header-height);
  background: var(--surface);
  border-bottom: 1px solid var(--border-color);
  box-shadow: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  box-sizing: border-box;
  position: fixed;
  top: 0; left: 0; right: 0;
  z-index: 20;
}

a.header-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 650;
  letter-spacing: -.02em;
  transition: opacity .18s ease;
}

a.header-brand:hover {
  text-decoration: none;
  opacity: .78;
}

a.header-brand:focus-visible {
  outline: 2px solid var(--accent-strong);
  outline-offset: 5px;
  border-radius: 4px;
}

.header-brand img {
  display: block;
  width: 32px;
  height: 32px;
  object-fit: contain;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.header-action {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: none;
  box-shadow: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: color .18s ease, background-color .18s ease;
}

.header-action:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.header-action:focus-visible {
  outline: 2px solid var(--accent-strong);
  outline-offset: 2px;
}

.header-action svg {
  width: 22px;
  height: 22px;
}

@media (max-width: 600px) {
  #global-header { padding: 0 16px; }
}
</style>

<header id="global-header">
  <a class="header-brand" href="/">
    <img src="/assets/favicon.svg" alt="" width="32" height="32">
    <span>UsefulTools</span>
  </a>
  <div class="header-actions">
    <button class="header-action nostyle" id="settings-button" type="button" aria-label="設定" title="設定">
      <i data-lucide="settings"></i>
    </button>
    <button class="header-action nostyle" id="hamburger" type="button" aria-label="メニュー" title="メニュー">
      <i data-lucide="menu"></i>
    </button>
  </div>
</header>
    `;
    this.settingsElement = document.createElement("ui-settings");
    this.settingsElement.hidden = true;
    document.body.append(this.settingsElement);

    const menuButton = this.querySelector("#hamburger");
    menuButton.addEventListener("click", () => {
      const sidebar = document.querySelector("app-sidebar");
      if (!sidebar) return;

      const isMobile = window.matchMedia("(max-width: 600px)").matches;
      const stateClass = isMobile ? "open" : "collapsed";
      sidebar.classList.toggle(stateClass);
      const isOpen = isMobile
        ? sidebar.classList.contains("open")
        : !sidebar.classList.contains("collapsed");
      menuButton.setAttribute("aria-expanded", String(isOpen));
    });

    this.querySelector("#settings-button").addEventListener("click", () => {
      this.settingsElement.open();
    });
  }
}

customElements.define("app-header", header);
