// 全ページ共通機能と依存モジュールの読み込みエントリーポイント
const EDITOR2_VERSION = "0.11.23";
window.USEFULTOOLS_EDITOR2_VERSION = EDITOR2_VERSION;
import "/components/collapse.js";
import "/components/switch.js";
import "/components/modal.js";
import "/components/overlay.js";
import "/components/toast.js";
import "/components/button.js";
import "/components/menu.js";
import "/components/search.js";
import "/components/settings.js";
import "/components/sidebar.js";
import "/components/header.js";
import { Modals } from "/managers/modals.js";
import { LibDB, LibDBError } from "https://cdn.jsdelivr.net/gh/YSAS4331/LibDB@main/libdb.min.js";

// common.js は import を持たず、ロード済みの依存を利用する。
window.Modals = Modals;
window.LibDB = LibDB;
window.LibDBError = LibDBError;

await import("./common.js");
