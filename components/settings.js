class UISettings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.openWhenReady = false;
    this.activeTab = "appearance";
    this.handleStorage = (event) => {
      if (event.detail?.key === "Modals" && this.openWhenReady) this.open();
      if (event.detail?.key === "getDatabase") {
        this.loadTheme();
        this.loadData();
      }
    };
    this.handlePopstate = () => {
      this.openWhenReady = false;
      this.syncFromLocation({ allowOpen: false });
    };
  }

  connectedCallback() {
    if (!this.shadowRoot.hasChildNodes()) this.render();
    window.addEventListener("spa:storage", this.handleStorage);
    window.addEventListener("popstate", this.handlePopstate);
    this.loadTheme();
    this.loadData();
  }

  disconnectedCallback() {
    window.removeEventListener("spa:storage", this.handleStorage);
    window.removeEventListener("popstate", this.handlePopstate);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.dataUnsubscribe?.();
    this.dataUnsubscribe = null;
  }

  render() {
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; color:var(--text-primary); }
        :host([hidden]) { display:none; }
        .tabs {
          position:sticky; top:-20px; z-index:5;
          display:flex; gap:0.2em; margin:0 -20px;
          padding:0 1.25em; border-bottom:1px solid var(--border-color);
          background:var(--bg-2); overflow-x:auto; overflow-y:hidden;
        }
        .tab {
          position:relative; flex:none; padding:0.65em 0.8em; border:0;
          background:transparent; color:var(--text-secondary);
          font:inherit; font-size:0.86em; font-weight:600; cursor:pointer;
        }
        .tab[aria-selected="true"] { color:var(--text-primary); }
        .tab[aria-selected="true"]::after {
          content:""; position:absolute; right:0.55em; bottom:-1px; left:0.55em;
          height:2px; border-radius:2px 2px 0 0; background:var(--accent);
        }
        .tab:focus-visible, button:focus-visible, select:focus-visible, input:focus-visible {
          outline:2px solid var(--accent); outline-offset:2px;
        }
        :host-context(html.enhanced-focus) .tab:focus-visible,
        :host-context(html.enhanced-focus) button:focus-visible,
        :host-context(html.enhanced-focus) select:focus-visible,
        :host-context(html.enhanced-focus) input:focus-visible {
          outline-width:3px; outline-offset:3px;
          box-shadow:0 0 0 3px var(--bg),0 0 0 6px color-mix(in srgb,var(--accent) 55%,transparent);
        }
        .tab-panel { padding-top:0.85em; }
        .tab-panel[hidden] { display:none; }
        .setting { display:grid; gap:0.4em; padding:0.55em 0 0.8em; }
        p { margin:0; color:var(--text-secondary); font-size:0.8em; line-height:1.5; }
        .theme-preview { width:1.45em; height:1.05em; flex:none; border:1px solid var(--border-color); border-radius:0.25em; background:linear-gradient(90deg,#fafafa 50%,#1e1e1e 50%); }
        .theme-preview.dracula { background:linear-gradient(90deg,#282a36 50%,#ff79c6 50%); }
        .theme-preview.nord { background:linear-gradient(90deg,#2e3440 50%,#88c0d0 50%); }
        .choices { display:grid; gap:0.1em; }
        .choice {
          display:flex; align-items:center; gap:0.65em; min-height:1.9em;
          padding:0.2em 0.5em; border-radius:0.4375em; color:var(--text-primary);
          font-size:0.86em; font-weight:500; cursor:pointer;
        }
        .choice:hover { background:var(--bg-hover); }
        .choice input { width:1em; height:1em; margin:0; accent-color:var(--accent); }
        .choices:has(input:disabled) { opacity:.6; }
        .section {
          display:grid; gap:0.55em; padding:0.8em 0;
          border-bottom:1px solid var(--border-color);
        }
        .section:first-child { padding-top:0; }
        .section:last-child { border-bottom:0; }
        .section-heading { display:flex; align-items:center; justify-content:space-between; gap:1em; }
        .section-heading h3, .section h3 { margin:0; font-size:0.9em; font-weight:650; }
        .muted { color:var(--text-tertiary); font-size:0.76em; }
        .action {
          justify-self:start; padding:0.45em 0.7em; border:1px solid var(--border-color);
          border-radius:0.4375em; background:var(--bg); color:var(--text-primary);
          font:inherit; font-size:0.8em; cursor:pointer;
        }
        .action:hover { background:var(--bg-hover); }
        .action:disabled { opacity:.45; cursor:default; }
        .action.danger { color:var(--danger, #dc4545); }
        .history-list, .favorite-list {
          display:grid; gap:0.25em; max-height:10em; overflow:auto;
          padding:0; overscroll-behavior:contain;
        }
        .history-item, .favorite-item {
          display:flex; align-items:center; justify-content:space-between; gap:0.7em;
          padding:0.4em 0.5em; border-bottom:1px solid var(--border-color);
        }
        .history-copy, .favorite-copy { display:grid; gap:0.15em; min-width:0; }
        .history-copy strong, .favorite-copy strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:0.82em; }
        .history-copy small { color:var(--text-tertiary); font-size:0.7em; }
        .history-item .action, .favorite-item .action { flex:none; padding:0.3em 0.5em; font-size:0.74em; }
        .empty { padding:0.5em 0; color:var(--text-tertiary); font-size:0.8em; }
        .backup-actions { display:flex; flex-wrap:wrap; gap:0.4em; }
        .status { min-height:1.1em; color:var(--text-secondary); font-size:0.78em; }
        .warning {
          padding:0.55em 0.7em; border-left:2px solid var(--danger, #dc4545);
          background:color-mix(in srgb, var(--danger, #dc4545) 6%, transparent);
          color:var(--text-secondary); font-size:0.76em; line-height:1.5;
        }
        .file-input { display:none; }

        @media (max-width:30em) {
          .tabs { margin:0 -16px; padding:0 1em; }
          .tab { padding:0.65em 0.7em; font-size:0.82em; }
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
      <nav class="tabs" role="tablist" aria-label="設定カテゴリ">
        <button class="tab" id="appearance-tab" type="button" role="tab" aria-selected="true" aria-controls="appearance-panel">見た目</button>
        <button class="tab" id="coding-tab" type="button" role="tab" aria-selected="false" aria-controls="coding-panel">コーディング</button>
        <button class="tab" id="accessibility-tab" type="button" role="tab" aria-selected="false" aria-controls="accessibility-panel">アクセシビリティ</button>
        <button class="tab" id="data-tab" type="button" role="tab" aria-selected="false" aria-controls="data-panel">データ管理</button>
      </nav>
      <section class="tab-panel" id="appearance-panel" role="tabpanel" aria-labelledby="appearance-tab">
        <div class="appearance-settings" style="display:grid; gap:0.65em;">
        <ui-collapse label="テーマ" group="appearance">
          <div class="setting">
            <div class="choices" id="theme" role="radiogroup" aria-label="テーマ">
              <label class="choice"><input type="radio" name="theme" value="system" disabled>システム設定に合わせる</label>
              <label class="choice"><input type="radio" name="theme" value="light" disabled>ライト</label>
              <label class="choice"><input type="radio" name="theme" value="dark" disabled>ダーク</label>
            </div>
            <p>UsefulToolsの配色を設定します。</p>
          </div>
        </ui-collapse>
        <ui-collapse label="テーマカラー" group="appearance">
          <div class="setting">
            <div class="choices" id="accent-color" role="radiogroup" aria-label="テーマカラー">
              <label class="choice"><input type="radio" name="accent-color" value="green" disabled>グリーン（デフォルト）</label>
              <label class="choice"><input type="radio" name="accent-color" value="blue" disabled>ブルー</label>
              <label class="choice"><input type="radio" name="accent-color" value="red" disabled>レッド</label>
              <label class="choice"><input type="radio" name="accent-color" value="purple" disabled>パープル</label>
              <label class="choice"><input type="radio" name="accent-color" value="orange" disabled>オレンジ</label>
              <label class="choice"><input type="radio" name="accent-color" value="pink" disabled>ピンク</label>
            </div>
            <p>アクセントカラーを変更します。</p>
          </div>
        </ui-collapse>
        </div>
      </section>
      <section class="tab-panel" id="coding-panel" role="tabpanel" aria-labelledby="coding-tab" hidden>
        <div class="coding-settings" style="display:grid; gap:0.65em;">
          <ui-collapse label="表示" group="coding">
            <div class="setting">
              <div class="section-heading"><strong>構文エラー</strong><ui-switch id="coding-show-syntax-error" checked>赤線を表示</ui-switch></div>
              <p>エディタ上で構文エラーを赤い波線で表示します。</p>
            </div>
          </ui-collapse>
          <ui-collapse label="配色テーマ" group="coding">
            <div class="setting">
              <div class="choices" id="coding-theme" role="radiogroup" aria-label="エディタの配色テーマ">
                <label class="choice"><input type="radio" name="coding-theme" value="auto">サイトのテーマに合わせる</label>
                <label class="choice"><input type="radio" name="coding-theme" value="light"><span class="theme-preview"></span>ライト</label>
                <label class="choice"><input type="radio" name="coding-theme" value="dark"><span class="theme-preview"></span>ダーク</label>
                <label class="choice"><input type="radio" name="coding-theme" value="dracula"><span class="theme-preview dracula"></span>Dracula</label>
                <label class="choice"><input type="radio" name="coding-theme" value="nord"><span class="theme-preview nord"></span>Nord</label>
              </div>
              <p>エディタの背景色・文字色・構文色を変更します。「サイトのテーマに合わせる」はUsefulToolsのダークモードに連動します。</p>
            </div>
          </ui-collapse>
          <ui-collapse label="インデント" group="coding">
            <div class="setting">
              <strong>インデント形式</strong>
              <div class="choices" id="coding-indent" role="radiogroup" aria-label="インデント形式">
                <label class="choice"><input type="radio" name="coding-indent" value="2">スペース 2 個</label>
                <label class="choice"><input type="radio" name="coding-indent" value="4">スペース 4 個</label>
                <label class="choice"><input type="radio" name="coding-indent" value="tab">タブ</label>
              </div>
              <p>コードやJSONを整形するときに使用するインデントを設定します。</p>
            </div>
          </ui-collapse>
        </div>
      </section>
      <section class="tab-panel" id="accessibility-panel" role="tabpanel" aria-labelledby="accessibility-tab" hidden>
        <div class="accessibility-settings" style="display:grid; gap:0.65em;">
          <ui-collapse label="表示と動き" group="accessibility">
            <div class="setting">
              <div class="section-heading"><strong>アニメーションを減らす</strong><ui-switch id="accessibility-reduce-motion">有効</ui-switch></div>
              <p>画面内のアニメーションやトランジションを抑えます。OSの「視差効果を減らす」設定も尊重します。</p>
            </div>
          </ui-collapse>
          <ui-collapse label="フォーカス表示" group="accessibility">
            <div class="setting">
              <div class="section-heading"><strong>フォーカス表示を強調</strong><ui-switch id="accessibility-enhanced-focus">有効</ui-switch></div>
              <p>キーボードで操作している要素の輪郭を、より見つけやすく表示します。</p>
            </div>
          </ui-collapse>
        </div>
      </section>
      <section class="tab-panel" id="data-panel" role="tabpanel" aria-labelledby="data-tab" hidden>
        <div class="data-settings" style="display:grid; gap:0.65em;">
        <ui-collapse label="閲覧履歴" group="data">
          <div class="section">
          <div class="section-heading"><h3>閲覧履歴</h3><span class="muted" id="history-count">読み込み中...</span></div>
          <p>履歴を個別に削除したり、すべて削除できます。</p>
          <div class="history-list" id="history-list"><div class="empty">履歴を読み込み中...</div></div>
          <button class="action danger" id="clear-history" type="button">履歴をすべて削除</button>
        
          </div>
        </ui-collapse>
        <ui-collapse label="お気に入り" group="data">
          <div class="section">
          <div class="section-heading"><h3>お気に入り</h3><span class="muted" id="favorite-count">読み込み中...</span></div>
          <p>お気に入りを個別に解除したり、すべて解除できます。</p>
          <div class="favorite-list" id="favorite-list"><div class="empty">お気に入りを読み込み中...</div></div>
          <button class="action danger" id="clear-favorites" type="button">お気に入りをすべて解除</button>
        
          </div>
        </ui-collapse>
        <ui-collapse label="バックアップ" group="data">
          <div class="section">
          <h3>バックアップ</h3>
          <p>設定・お気に入り・閲覧履歴をJSONファイルに保存、またはバックアップから復元できます。</p>
          <div class="backup-actions">
            <button class="action" id="export-data" type="button">エクスポート</button>
            <button class="action" id="import-data" type="button">インポート</button>
            <input class="file-input" id="import-file" type="file" accept=".json,application/json">
          </div>
          <p class="muted">インポートすると、現在の設定・お気に入り・履歴はバックアップの内容に置き換わります。</p>
          <p class="status" id="backup-status" role="status" aria-live="polite"></p>
        
          </div>
        </ui-collapse>
        <ui-collapse label="すべて初期化" group="data">
          <div class="section">
          <h3>すべて初期化</h3>
          <p>設定・お気に入り・閲覧履歴をすべて削除し、テーマなどを初期状態に戻します。</p>
          <div class="warning">この操作は取り消せません。必要なデータは先にエクスポートしてください。</div>
          <button class="action danger" id="reset-all" type="button">すべてのデータを初期化</button>
        
          </div>
        </ui-collapse>
        </div>
      </section>
    `;

    this.themeSelect = this.shadowRoot.querySelector("#theme");
    this.accentSelect = this.shadowRoot.querySelector("#accent-color");
    this.historyList = this.shadowRoot.querySelector("#history-list");
    this.favoriteList = this.shadowRoot.querySelector("#favorite-list");
    this.historyCount = this.shadowRoot.querySelector("#history-count");
    this.favoriteCount = this.shadowRoot.querySelector("#favorite-count");
    this.backupStatus = this.shadowRoot.querySelector("#backup-status");
    this.codingIndent = this.shadowRoot.querySelector("#coding-indent");
    this.codingShowSyntaxError = this.shadowRoot.querySelector("#coding-show-syntax-error");
    this.codingTheme = this.shadowRoot.querySelector("#coding-theme");
    this.accessibilityReduceMotion = this.shadowRoot.querySelector("#accessibility-reduce-motion");
    this.accessibilityEnhancedFocus = this.shadowRoot.querySelector("#accessibility-enhanced-focus");

    this.shadowRoot.querySelectorAll('[role="tab"]').forEach((tab) => {
      tab.addEventListener("click", () => {
        this.selectTab(tab.id.replace(/-tab$/, ""));
      });
    });
    this.themeSelect.addEventListener("change", () => this.saveTheme());
    this.accentSelect.addEventListener("change", () => this.saveAccentColor());
    this.codingIndent.addEventListener("change", () => this.saveCodingSettings());
    this.codingShowSyntaxError.addEventListener("change", () => this.saveCodingSettings());
    this.codingTheme.addEventListener("change", () => this.saveCodingSettings());
    this.accessibilityReduceMotion.addEventListener("change", () => this.saveAccessibilitySettings());
    this.accessibilityEnhancedFocus.addEventListener("change", () => this.saveAccessibilitySettings());
    this.shadowRoot.querySelector("#clear-history").addEventListener("click", () => this.clearHistory());
    this.shadowRoot.querySelector("#clear-favorites").addEventListener("click", () => this.clearFavorites());
    this.shadowRoot.querySelector("#export-data").addEventListener("click", () => this.exportData());
    this.shadowRoot.querySelector("#import-data").addEventListener("click", () => this.shadowRoot.querySelector("#import-file").click());
    this.shadowRoot.querySelector("#import-file").addEventListener("change", (event) => this.importData(event));
    this.shadowRoot.querySelector("#reset-all").addEventListener("click", () => this.resetAll());
    this.historyList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-delete-history]");
      if (button) this.deleteHistoryItem(button.dataset.deleteHistory);
    });
    this.favoriteList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-delete-favorite]");
      if (button) this.deleteFavoriteItem(button.dataset.deleteFavorite);
    });
  }

  selectTab(name) {
    this.activeTab = name;
    for (const tab of this.shadowRoot.querySelectorAll('[role="tab"]')) {
      const active = tab.id === `${name}-tab`;
      tab.setAttribute("aria-selected", String(active));
      this.shadowRoot.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
    }
    if (name === "data") this.loadData();
    if (name === "coding" || name === "accessibility") this.loadTheme();

    const url = new URL(location.href);
    if (url.searchParams.has("settings")) {
      url.searchParams.set("tab", name);
      history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    }
  }

  async getDB() {
    const getDatabase = window.spaRouter?.commonStorage?.get("getDatabase");
    if (!getDatabase) throw new Error("データベースを利用できません。");
    return getDatabase();
  }

  async loadTheme() {
    if (!this.themeSelect) return;
    // The header can connect before common.js publishes the database API.
    // commonStorage emits "getDatabase" when it becomes available, triggering
    // this method again without logging a transient initialization error.
    if (!window.spaRouter?.commonStorage?.get("getDatabase")) return;
    try {
      const db = await this.getDB();
      const record = await db.store("settings").get("theme");
      const accent = await db.store("settings").get("accentColor");
      const codingIndent = await db.store("settings").get("codingIndent");
      const codingShowSyntaxError = await db.store("settings").get("codingShowSyntaxError");
      const codingTheme = await db.store("settings").get("codingTheme");
      const reduceMotion = await db.store("settings").get("accessibilityReduceMotion");
      const enhancedFocus = await db.store("settings").get("accessibilityEnhancedFocus");
      const indentValue = ["2", "4", "tab"].includes(codingIndent?.value) ? codingIndent.value : "2";
      this.codingIndent.querySelectorAll('input').forEach(input => {
        input.checked = input.value === indentValue;
        input.disabled = false;
      });
      this.codingShowSyntaxError.checked = codingShowSyntaxError?.value !== false;
      this.codingShowSyntaxError.disabled = false;
      this.codingTheme.querySelectorAll("input").forEach(input => {
        input.checked = input.value === (codingTheme?.value || "auto");
        input.disabled = false;
      });
      this.accessibilityReduceMotion.checked = reduceMotion?.value === true;
      this.accessibilityReduceMotion.disabled = false;
      this.accessibilityEnhancedFocus.checked = enhancedFocus?.value === true;
      this.accessibilityEnhancedFocus.disabled = false;
      this.applyAccessibilitySettings();
      this.themeSelect.querySelectorAll('input').forEach((input) => {
        input.checked = input.value === (record?.value || "system");
        input.disabled = false;
      });
      this.accentSelect.querySelectorAll('input').forEach((input) => {
        input.checked = input.value === (accent?.value || "green");
        input.disabled = false;
      });
      this.unsubscribe?.();
      this.unsubscribe = db.on("change", async (event) => {
        if (!event.stores?.includes("settings") || !this.isConnected) return;
        const saved = await db.store("settings").get("theme");
        const savedAccent = await db.store("settings").get("accentColor");
        const savedIndent = await db.store("settings").get("codingIndent");
        const savedShowSyntaxError = await db.store("settings").get("codingShowSyntaxError");
        const savedCodingTheme = await db.store("settings").get("codingTheme");
        const savedReduceMotion = await db.store("settings").get("accessibilityReduceMotion");
        const savedEnhancedFocus = await db.store("settings").get("accessibilityEnhancedFocus");
        const indentValue = ["2", "4", "tab"].includes(savedIndent?.value) ? savedIndent.value : "2";
        this.codingIndent.querySelectorAll('input').forEach(input => {
          input.checked = input.value === indentValue;
        });
        this.codingShowSyntaxError.checked = savedShowSyntaxError?.value !== false;
        this.codingTheme.querySelectorAll("input").forEach(input => {
          input.checked = input.value === (savedCodingTheme?.value || "auto");
        });
        this.accessibilityReduceMotion.checked = savedReduceMotion?.value === true;
        this.accessibilityEnhancedFocus.checked = savedEnhancedFocus?.value === true;
        this.applyAccessibilitySettings();
        this.themeSelect.querySelectorAll('input').forEach((input) => {
          input.checked = input.value === (saved?.value || "system");
        });
        this.accentSelect.querySelectorAll('input').forEach((input) => {
          input.checked = input.value === (savedAccent?.value || "green");
        });
      });
    } catch (error) {
      console.error("[settings] 設定の読み込みに失敗しました。", error);
    }
  }

  async saveCodingSettings() {
    const controls = [
      ...this.codingIndent.querySelectorAll("input"),
      this.codingShowSyntaxError,
      ...this.codingTheme.querySelectorAll("input")
    ];
    controls.forEach(control => control.disabled = true);
    try {
      const db = await this.getDB();
      const indent = this.codingIndent.querySelector('input:checked')?.value || "2";
      const theme = this.codingTheme.querySelector('input:checked')?.value || "auto";
      await Promise.all([
        db.store("settings").put({ key: "codingIndent", value: indent }),
        db.store("settings").put({ key: "codingShowSyntaxError", value: this.codingShowSyntaxError.checked }),
        db.store("settings").put({ key: "codingTheme", value: theme })
      ]);
    } catch (error) {
      console.error("[settings] コーディング設定の保存に失敗しました。", error);
    } finally {
      controls.forEach(control => control.disabled = false);
    }
  }

  applyAccessibilitySettings() {
    document.documentElement.classList.toggle("reduce-motion", this.accessibilityReduceMotion?.checked === true);
    document.documentElement.classList.toggle("enhanced-focus", this.accessibilityEnhancedFocus?.checked === true);
  }

  async saveAccessibilitySettings() {
    const controls = [this.accessibilityReduceMotion, this.accessibilityEnhancedFocus];
    controls.forEach(control => control.disabled = true);
    this.applyAccessibilitySettings();
    try {
      const db = await this.getDB();
      await Promise.all([
        db.store("settings").put({ key: "accessibilityReduceMotion", value: this.accessibilityReduceMotion.checked }),
        db.store("settings").put({ key: "accessibilityEnhancedFocus", value: this.accessibilityEnhancedFocus.checked })
      ]);
    } catch (error) {
      console.error("[settings] アクセシビリティ設定の保存に失敗しました。", error);
    } finally {
      controls.forEach(control => control.disabled = false);
    }
  }

  async saveAccentColor() {
    const inputs = [...this.accentSelect.querySelectorAll('input')];
    inputs.forEach((input) => input.disabled = true);
    try {
      const db = await this.getDB();
      const value = this.accentSelect.querySelector('input:checked')?.value || "green";
      await db.store("settings").put({ key: "accentColor", value });
    } catch (error) {
      console.error("[settings] テーマカラーの保存に失敗しました。", error);
    } finally {
      inputs.forEach((input) => input.disabled = false);
    }
  }

  async saveTheme() {
    const inputs = [...this.themeSelect.querySelectorAll('input')];
    inputs.forEach((input) => input.disabled = true);
    try {
      const db = await this.getDB();
      const value = this.themeSelect.querySelector('input:checked')?.value || "system";
      await db.store("settings").put({ key: "theme", value });
    } catch (error) {
      console.error("[settings] テーマ設定の保存に失敗しました。", error);
    } finally {
      inputs.forEach((input) => input.disabled = false);
    }
  }

  async loadData() {
    if (!this.historyList || !this.isConnected) return;
    // Wait for common.js to publish the database API; handleStorage retries
    // this load when the "getDatabase" storage entry is added.
    if (!window.spaRouter?.commonStorage?.get("getDatabase")) return;
    try {
      const db = await this.getDB();
      const [history, favorites] = await Promise.all([
        db.store("history").getAll(),
        db.store("favorite").getAll()
      ]);
      if (!this.isConnected) return;
      history.sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0));
      this.historyCount.textContent = `${history.length}件`;
      this.favoriteCount.textContent = `${favorites.length}件`;
      this.historyList.replaceChildren();
      this.favoriteList.replaceChildren();
      if (!history.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "履歴はありません。";
        this.historyList.append(empty);
      } else {
        for (const item of history) {
          const row = document.createElement("div");
          row.className = "history-item";
          const copy = document.createElement("div");
          copy.className = "history-copy";
          const title = document.createElement("strong");
          title.textContent = item.title || item.key || item.id;
          const date = document.createElement("small");
          date.textContent = item.visitedAt ? new Date(item.visitedAt).toLocaleString() : "";
          copy.append(title, date);
          const remove = document.createElement("button");
          remove.className = "action";
          remove.type = "button";
          remove.textContent = "削除";
          remove.dataset.deleteHistory = String(item.id);
          remove.setAttribute("aria-label", (item.title || item.key || item.id) + "を履歴から削除");
          row.append(copy, remove);
          this.historyList.append(row);
        }
      }
      if (!favorites.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "お気に入りはありません。";
        this.favoriteList.append(empty);
      } else {
        for (const item of favorites) {
          const row = document.createElement("div");
          row.className = "favorite-item";
          const copy = document.createElement("div");
          copy.className = "favorite-copy";
          const title = document.createElement("strong");
          title.textContent = item.title || item.key || item.id;
          copy.append(title);
          const remove = document.createElement("button");
          remove.className = "action";
          remove.type = "button";
          remove.textContent = "解除";
          remove.dataset.deleteFavorite = String(item.id);
          remove.setAttribute("aria-label", (item.title || item.key || item.id) + "をお気に入りから解除");
          row.append(copy, remove);
          this.favoriteList.append(row);
        }
      }
      this.dataUnsubscribe?.();
      this.dataUnsubscribe = db.on("change", (event) => {
        if (event.stores?.some((store) => ["history", "favorite"].includes(store))) {
          this.loadData();
        }
      });
    } catch (error) {
      this.historyCount.textContent = "取得できません";
      this.favoriteCount.textContent = "取得できません";
      this.historyList.textContent = "データを読み込めませんでした。";
      console.error("[settings] データの読み込みに失敗しました。", error);
    }
  }

  async deleteHistoryItem(id) {
    try {
      const db = await this.getDB();
      await db.store("history").delete(id);
      await this.loadData();
    } catch (error) {
      this.setStatus("履歴を削除できませんでした。");
      console.error("[settings] 履歴の削除に失敗しました。", error);
    }
  }

  async clearHistory() {
    try {
      const db = await this.getDB();
      const history = db.store("history");
      if (!await history.count()) return;
      if (!confirm("閲覧履歴をすべて削除しますか？")) return;
      await history.clear();
      await this.loadData();
    } catch (error) {
      this.setStatus("履歴を削除できませんでした。");
      console.error("[settings] 履歴の一括削除に失敗しました。", error);
    }
  }

  async deleteFavoriteItem(id) {
    try {
      const db = await this.getDB();
      await db.store("favorite").delete(id);
      await this.loadData();
    } catch (error) {
      this.setStatus("お気に入りを解除できませんでした。");
      console.error("[settings] お気に入りの解除に失敗しました。", error);
    }
  }

  async clearFavorites() {
    try {
      const db = await this.getDB();
      const favorites = db.store("favorite");
      if (!await favorites.count()) return;
      if (!confirm("お気に入りをすべて解除しますか？")) return;
      await favorites.clear();
      await this.loadData();
    } catch (error) {
      this.setStatus("お気に入りをリセットできませんでした。");
      console.error("[settings] お気に入りのリセットに失敗しました。", error);
    }
  }

  setStatus(message) {
    if (this.backupStatus) this.backupStatus.textContent = message;
  }

  async exportData() {
    try {
      const db = await this.getDB();
      const [settings, favorites, history] = await Promise.all([
        db.store("settings").getAll(),
        db.store("favorite").getAll(),
        db.store("history").getAll()
      ]);
      const backup = {
        format: "UsefulTools-backup",
        version: 1,
        exportedAt: new Date().toISOString(),
        data: {
          settings,
          favorites: favorites.map(({ id }) => ({ id })),
          history: history
            .sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0))
            .map(({ id }) => ({ id }))
        }
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `usefultools-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      this.setStatus("バックアップをエクスポートしました。");
    } catch (error) {
      this.setStatus("エクスポートに失敗しました。");
      console.error("[settings] エクスポートに失敗しました。", error);
    }
  }

  validateBackup(backup) {
    if (!backup || backup.format !== "UsefulTools-backup" || backup.version !== 1 || !backup.data) {
      throw new Error("対応していないバックアップ形式です。");
    }
    const { settings, favorites, history } = backup.data;
    if (![settings, favorites, history].every(Array.isArray)) {
      throw new Error("バックアップのデータ構造が不正です。");
    }
    if (!settings.every((item) => item && typeof item.key === "string" && "value" in item)) {
      throw new Error("設定データが不正です。");
    }
    if (![favorites, history].every((items) => items.every((item) =>
      item && (typeof item.id === "string" || typeof item.id === "number")
    ))) {
      throw new Error("お気に入りまたは履歴のデータが不正です。");
    }
    return { settings, favorites, history };
  }

  async importData(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      const data = this.validateBackup(backup);
      const summary = `設定 ${data.settings.length}件、お気に入り ${data.favorites.length}件、履歴 ${data.history.length}件です。\n現在のデータを置き換えて復元しますか？`;
      if (!confirm(summary)) return;
      const db = await this.getDB();
      await db.transaction(["settings", "favorite", "history"], "readwrite", (stores) => {
        const requests = [
          stores.settings.clear(),
          stores.favorite.clear(),
          stores.history.clear()
        ];
        for (const item of data.settings) requests.push(stores.settings.put(item));
        for (const item of data.favorites) requests.push(stores.favorite.put(item));
        for (const item of data.history) requests.push(stores.history.put(item));
        return requests;
      });
      await this.loadTheme();
      await this.loadData();
      this.setStatus("バックアップから復元しました。");
    } catch (error) {
      this.setStatus(error.message || "インポートに失敗しました。");
      console.error("[settings] インポートに失敗しました。", error);
    }
  }

  async resetAll() {
    if (!confirm("設定・お気に入り・履歴をすべて初期化します。\nこの操作は取り消せません。続行しますか？")) return;
    try {
      const db = await this.getDB();
      await db.transaction(["settings", "favorite", "history"], "readwrite", (stores) => [
        stores.settings.clear(),
        stores.favorite.clear(),
        stores.history.clear()
      ]);
      await this.loadTheme();
      await this.loadData();
      this.setStatus("すべてのデータを初期化しました。");
    } catch (error) {
      this.setStatus("初期化に失敗しました。");
      console.error("[settings] 初期化に失敗しました。", error);
    }
  }

  updateSettingsUrl() {
    const url = new URL(location.href);
    url.searchParams.set("settings", "");
    url.searchParams.set("tab", this.activeTab);
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }

  clearSettingsUrl() {
    const url = new URL(location.href);
    url.searchParams.delete("settings");
    url.searchParams.delete("tab");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }

  restoreFromLocation() {
    this.syncFromLocation({ allowOpen: true });
  }

  syncFromLocation({ allowOpen = true } = {}) {
    if (!allowOpen) this.openWhenReady = false;
    const params = new URL(location.href).searchParams;
    const modal = window.spaRouter?.commonStorage?.get("Modals")?.get("settings");

    if (!params.has("settings")) {
      if (modal?.isOpen) modal.close();
      return;
    }

    const requestedTab = params.get("tab");
    const tab = ["appearance", "coding", "accessibility", "data"].includes(requestedTab)
      ? requestedTab
      : "appearance";
    if (this.activeTab !== tab) this.selectTab(tab);

    if (modal?.isOpen || !allowOpen) return;
    this.open();
  }

  open() {
    this.hidden = false;
    const modals = window.spaRouter?.commonStorage?.get("Modals");
    if (!modals) {
      this.openWhenReady = true;
      return;
    }
    this.openWhenReady = false;
    this.updateSettingsUrl();

    const isFirstCreation = !modals.get("settings");
    const modal = modals.create("settings", {
      title: "設定",
      dialogWidth: "min(48em, 94vw)",
      dialogHeight: "min(36em, 80dvh)",
      sheetHeight: "90dvh",
      content: this
    });

    if (!this.boundModal) {
      modal.addEventListener("close", () => this.clearSettingsUrl());
      this.boundModal = modal;
    }

    if (isFirstCreation) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (modal.isConnected) modal.open();
        });
      });
    } else {
      modal.open();
    }
  }
}

customElements.define("ui-settings", UISettings);
