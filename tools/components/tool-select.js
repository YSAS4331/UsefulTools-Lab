class ToolSelect extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const select = this.querySelector("select");
    if (!select) return;

    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display: inline-block; position: relative; min-width: 10rem; max-width: 100%; color: var(--text-primary); font: inherit; }
        .trigger {
          box-sizing: border-box; display: flex; align-items: center; justify-content: space-between;
          gap: .8rem; width: 100%; min-height: 2.5rem; padding: .55rem .75rem;
          border: 1px solid var(--border-subtle); border-radius: var(--radius-md, 8px);
          background: var(--surface); color: inherit; font: inherit; text-align: left; cursor: pointer;
          transition: border-color .15s ease, background-color .15s ease;
        }
        .trigger:hover {
          border-color: var(--accent-strong, var(--accent));
          background: var(--surface-hover);
        }
        .trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .trigger:disabled { opacity: .5; cursor: not-allowed; }
        .value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .chevron { width: .85rem; height: .85rem; flex: none; color: var(--text-tertiary); transition: transform .16s ease; }
        :host([open]) .chevron { transform: rotate(180deg); }
        .menu {
          position: absolute; z-index: 1000; inset: calc(100% + .35rem) auto auto 0;
          width: max-content; min-width: 100%; max-width: calc(100vw - 2rem);
          box-sizing: border-box; max-height: min(18rem, 45vh); overflow: auto; overscroll-behavior: contain;
          padding: .3rem; border: 1px solid var(--border-subtle); border-radius: var(--radius-md, 8px);
          background: var(--surface); box-shadow: 0 8px 24px rgb(0 0 0 / .12);
          opacity: 0; visibility: hidden; transform: translateY(-4px);
          transition: opacity .14s ease, transform .14s ease, visibility .14s;
        }
        :host([open]) .menu { opacity: 1; visibility: visible; transform: translateY(0); }
        .option {
          display: block; width: 100%; box-sizing: border-box; padding: .55rem .65rem; border: 0; border-radius: calc(var(--radius-md, 8px) - 2px);
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
          background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer;
        }
        .option:hover { background: var(--surface-hover); }
        .option[aria-selected="true"] {
          background: color-mix(in srgb, var(--accent) 12%, var(--surface));
          color: var(--accent-strong, var(--accent));
          font-weight: 650;
        }
        .option[aria-selected="true"]:hover {
          background: color-mix(in srgb, var(--accent) 18%, var(--surface));
        }
        .option:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
        .empty { padding: .65rem; color: var(--text-tertiary); font-size: .85rem; }
        select { position: absolute !important; width: 1px !important; height: 1px !important; padding: 0 !important; margin: -1px !important; overflow: hidden !important; clip: rect(0,0,0,0) !important; white-space: nowrap !important; border: 0 !important; }
        @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration: .01ms !important; } }
      </style>
      <button class="trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
        <span class="value"></span>
        <svg class="chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 6 4.5 4 4.5-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <div class="menu" role="listbox" tabindex="-1"></div>
      <slot></slot>
    `;

    this.select = select;
    this.trigger = root.querySelector(".trigger");
    this.value = root.querySelector(".value");
    this.menu = root.querySelector(".menu");
    this.typeBuffer = "";
    this.typeTimer = 0;

    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");
    // Keep the native control in the light DOM for form/event compatibility,
    // but visually hide it. Shadow-DOM styles cannot style slotted nodes.
    for (const [property, value] of Object.entries({
      position: "absolute",
      width: "1px",
      height: "1px",
      padding: "0",
      margin: "-1px",
      overflow: "hidden",
      clip: "rect(0, 0, 0, 0)",
      whiteSpace: "nowrap",
      border: "0"
    })) select.style.setProperty(property.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`), value, "important");

    this.render();
    this.trigger.addEventListener("click", () => this.toggle());
    root.addEventListener("keydown", (event) => this.onKeydown(event));
    this.menu.addEventListener("click", (event) => {
      const option = event.target.closest("[data-index]");
      if (option) this.choose(Number(option.dataset.index));
    });
    select.addEventListener("change", () => this.render());
    select.addEventListener("input", () => this.render());
    this.observer = new MutationObserver(() => this.render());
    this.observer.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "label", "selected", "value"] });
    this.onOutside = (event) => {
      if (!event.composedPath().includes(this)) this.close();
    };
    document.addEventListener("pointerdown", this.onOutside);
    this.onEscape = (event) => {
      if (event.key === "Escape" && this.hasAttribute("open")) {
        event.stopPropagation();
        this.close(true);
      }
    };
    this.addEventListener("keydown", this.onEscape);
  }

  disconnectedCallback() {
    this.observer?.disconnect();
    if (this.onOutside) document.removeEventListener("pointerdown", this.onOutside);
    if (this.onEscape) this.removeEventListener("keydown", this.onEscape);
    clearTimeout(this.typeTimer);
  }

  get options() {
    return [...this.select.options].filter((option) => !option.hidden);
  }

  render() {
    if (!this.select || !this.isConnected) return;
    const selected = this.select.options[this.select.selectedIndex];
    this.value.textContent = selected?.label ?? selected?.textContent ?? "";
    this.trigger.disabled = this.select.disabled || this.select.options.length === 0;
    this.trigger.setAttribute("aria-label", this.getAttribute("aria-label") || this.select.getAttribute("aria-label") || "選択項目");
    this.menu.replaceChildren();

    const options = [...this.select.options];
    options.forEach((option, index) => {
      if (option.hidden) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "option";
      button.dataset.index = String(index);
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(index === this.select.selectedIndex));
      button.disabled = option.disabled || option.parentElement?.disabled === true;
      button.textContent = option.label || option.textContent;
      this.menu.append(button);
    });
    if (!this.menu.children.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "選択肢がありません";
      this.menu.append(empty);
    }
  }

  toggle() {
    if (this.hasAttribute("open")) this.close();
    else this.open();
  }

  open() {
    if (this.trigger.disabled) return;
    this.setAttribute("open", "");
    this.trigger.setAttribute("aria-expanded", "true");
    const selected = this.menu.querySelector('[aria-selected="true"]:not(:disabled)');
    (selected || this.menu.querySelector(".option:not(:disabled)"))?.focus();
  }

  close(returnFocus = false) {
    this.removeAttribute("open");
    this.trigger.setAttribute("aria-expanded", "false");
    if (returnFocus) this.trigger.focus();
  }

  choose(index) {
    const option = this.select.options[index];
    if (!option || option.disabled) return;
    this.select.selectedIndex = index;
    this.select.dispatchEvent(new Event("input", { bubbles: true }));
    this.select.dispatchEvent(new Event("change", { bubbles: true }));
    this.render();
    this.close(true);
  }

  onKeydown(event) {
    const enabled = [...this.menu.querySelectorAll(".option:not(:disabled)")];
    if (!enabled.length) return;
    const current = enabled.indexOf(this.shadowRoot.activeElement);
    let next = current;

    if (event.key === "ArrowDown") next = current < 0 ? 0 : Math.min(current + 1, enabled.length - 1);
    else if (event.key === "ArrowUp") next = current < 0 ? enabled.length - 1 : Math.max(current - 1, 0);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = enabled.length - 1;
    else if (event.key === "Enter" || event.key === " ") {
      if (this.hasAttribute("open") && current >= 0) {
        event.preventDefault();
        this.choose(Number(enabled[current].dataset.index));
      } else if (!this.hasAttribute("open")) {
        event.preventDefault();
        this.open();
      }
      return;
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      this.typeBuffer += event.key.toLocaleLowerCase();
      clearTimeout(this.typeTimer);
      this.typeTimer = setTimeout(() => { this.typeBuffer = ""; }, 600);
      const match = enabled.find((item) => item.textContent.trim().toLocaleLowerCase().startsWith(this.typeBuffer));
      if (match) next = enabled.indexOf(match);
      else return;
    } else return;

    event.preventDefault();
    if (!this.hasAttribute("open")) this.open();
    enabled[next]?.focus();
  }
}

if (!customElements.get("tool-select")) customElements.define("tool-select", ToolSelect);
