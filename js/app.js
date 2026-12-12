/* global SpineViewer, JSZip */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

  const els = {
    stage: $("stage"),
    canvas: $("spineCanvas"),
    emptyState: $("emptyState"),
    emptyTitle: $("emptyTitle"),
    emptyText: $("emptyText"),
    emptyOpenBtn: $("emptyOpenBtn"),
    emptyDemoBtn: $("emptyDemoBtn"),
    loadingOverlay: $("loadingOverlay"),
    dropOverlay: $("dropOverlay"),
    dropZone: $("dropZone"),
    fileInput: $("fileInput"),
    openBtn: $("openBtn"),
    fileStatus: $("fileStatus"),
    fileStatusText: $("fileStatusText"),
    stageBadge: $("stageBadge"),
    badgeName: $("badgeName"),
    badgeMeta: $("badgeMeta"),
    zoomLabel: $("zoomLabel"),
    zoomInBtn: $("zoomInBtn"),
    zoomOutBtn: $("zoomOutBtn"),
    fitBtn: $("fitBtn"),
    oneBtn: $("oneBtn"),
    playBtn: $("playBtn"),
    playIcon: $("playIcon"),
    restartBtn: $("restartBtn"),
    timeline: $("timeline"),
    timeLabel: $("timeLabel"),
    loopChk: $("loopChk"),
    speedSelect: $("speedSelect"),
    animSelect: $("animSelect"),
    skinSelect: $("skinSelect"),
    resetPoseBtn: $("resetPoseBtn"),
    flipBtn: $("flipBtn"),
    scaleRange: $("scaleRange"),
    scaleLabel: $("scaleLabel"),
    bgColor: $("bgColor"),
    transparentChk: $("transparentChk"),
    premultipliedChk: $("premultipliedChk"),
    spineSidebar: $("spineSidebar"),
    spineSidebarMeta: $("spineSidebarMeta"),
    spineSidebarToggle: $("spineSidebarToggle"),
    spineRecordList: $("spineRecordList"),
    spineListEmpty: $("spineListEmpty"),
    infoList: $("infoList"),
    fileList: $("fileList"),
    fileCount: $("fileCount"),
    reloadBtn: $("reloadBtn"),
    demoBtn: $("demoBtn"),
    toasts: $("toasts"),
  };

  const state = {
    lastFiles: null,
    source: null,
    alphaMode: "pma",
    info: null,
  };

  const SPINE_ALIAS_KEY = "spine-preview.spine-aliases.v1";
  const SPINE_SIDEBAR_KEY = "spine-preview.spine-sidebar-collapsed";
  const SPINE_DB_NAME = "spine-preview-db";
  const SPINE_DB_STORE = "records";
  const MAX_SPINE_RECORDS = 20;
  let spineAliases = loadJsonStore(SPINE_ALIAS_KEY);
  const spineRecords = [];
  let currentSpineKey = "";

  let viewer = null;
  let loadSeq = 0;

  /* ------------------------------------------------------------------ */
  /* bootstrap                                                          */
  /* ------------------------------------------------------------------ */

  function boot() {
    if (typeof SpineViewer !== "function") {
      fatal(new Error("预览器脚本未加载"));
      return;
    }
    if (!window.PIXI || !window.PIXI.spine) {
      fatal(new Error("PixiJS / pixi-spine 未加载"));
      return;
    }
    try {
      viewer = new SpineViewer(els.stage, { canvas: els.canvas });
      viewer.init();
    } catch (err) {
      fatal(err);
      return;
    }

    viewer.on("loaded", handleLoaded);
    viewer.on("time", handleTime);
    viewer.on("state", handleState);
    viewer.on("zoom", handleZoom);
    viewer.on("warning", (message) => showToast(message, "warn"));

    bindUI();
    applyBackground();
    window.SpinePreview = {
      loadFiles: (files, options) => loadFiles(files, options),
      loadDemo: (options) => loadDemo(options),
      getViewer: () => viewer,
      getState: () => (viewer ? viewer.getState() : null),
    };
    restoreSpineRecords();
    loadDemo({ silent: true });
  }

  function fatal(error) {
    console.error(error);
    els.emptyState.classList.remove("is-hidden");
    els.emptyTitle.textContent = "无法初始化预览器";
    els.emptyText.textContent = error && error.message ? error.message : String(error);
    els.emptyOpenBtn.disabled = true;
    els.emptyDemoBtn.disabled = true;
    showToast("初始化失败：" + (error && error.message ? error.message : error), "error", 9000);
  }

  /* ------------------------------------------------------------------ */
  /* data loading                                                       */
  /* ------------------------------------------------------------------ */

  function demoFiles() {
    const demo = window.SPINE_DEMO;
    if (!demo) return null;
    const png = base64ToUint8(demo.pngBase64);
    return [
      new File([demo.json], "demo.json", { type: "application/json" }),
      new File([demo.atlas], "demo.atlas", { type: "text/plain" }),
      new File([png], "demo.png", { type: "image/png" }),
    ];
  }

  async function loadDemo(options = {}) {
    const files = demoFiles();
    if (!files) {
      showToast("内置示例资源未加载", "error");
      return;
    }
    state.source = "demo";
    await loadFiles(files, { ...options, demo: true });
  }

  async function loadFiles(files, options = {}) {
    if (!viewer) return;
    const seq = ++loadSeq;
    setLoading(true);
    try {
      const expanded = await expandZip(files);
      if (seq !== loadSeq) return;
      if (!expanded.length) throw new Error("没有找到可加载的文件");

      const info = await viewer.loadFileSet(expanded, { alphaMode: state.alphaMode });
      if (!info || seq !== loadSeq) return;

      state.lastFiles = expanded;
      state.source = options.demo ? "demo" : "files";
      els.reloadBtn.disabled = false;
      recordSpineLoad(info, expanded, state.source);
      updateFileStatus(info, state.source);
      if (!options.silent) showToast(`已加载 ${info.name}`, "success");
      if (info.warnings && info.warnings.length) {
        showToast(info.warnings.join("；"), "warn", 5600);
      }
    } catch (err) {
      if (seq === loadSeq) {
        console.error(err);
        showToast(err && err.message ? err.message : "加载失败", "error", 6500);
      }
    } finally {
      if (seq === loadSeq) setLoading(false);
    }
  }

  async function expandZip(files) {
    const out = [];
    for (const file of files) {
      if (!/\.zip$/i.test(file.name)) {
        out.push(file);
        continue;
      }
      if (!window.JSZip) throw new Error("ZIP 支持库未加载");
      let zip;
      try {
        zip = await JSZip.loadAsync(file);
      } catch (err) {
        throw new Error(`ZIP 解压失败：${err.message}`);
      }
      const entries = Object.values(zip.files).filter(
        (entry) =>
          !entry.dir &&
          !/(^|\/)__MACOSX\//.test(entry.name) &&
          !/(^|\/)\._/.test(entry.name) &&
          !/\.DS_Store$/i.test(entry.name) &&
          !/Thumbs\.db$/i.test(entry.name),
      );
      for (const entry of entries) {
        const name = entry.name.split(/[\\/]/).pop();
        if (!name) continue;
        const buffer = await entry.async("arraybuffer");
        out.push(new File([buffer], name, { type: mimeForName(name) }));
      }
    }
    return out;
  }

  function mimeForName(name) {
    const n = name.toLowerCase();
    if (n.endsWith(".png")) return "image/png";
    if (n.endsWith(".json")) return "application/json";
    if (n.endsWith(".atlas") || n.endsWith(".txt")) return "text/plain";
    return "application/octet-stream";
  }

  function base64ToUint8(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  /* ------------------------------------------------------------------ */
  /* viewer events                                                      */
  /* ------------------------------------------------------------------ */

  function handleLoaded(info) {
    state.info = info;
    els.emptyState.classList.add("is-hidden");
    els.stageBadge.classList.remove("is-hidden");
    els.badgeName.textContent = info.name;
    els.badgeMeta.textContent = `Spine ${info.version} · ${info.animations.length} 个动画`;

    populateAnimations(info);
    populateSkins(info);
    renderInfo(info);
    renderFileList(info);
    els.reloadBtn.disabled = false;
    handleState(viewer.getState());
    handleTime({ time: viewer.getTime(), duration: viewer.getDuration() });
    document.title = `Spine Preview · ${info.name}`;
  }

  function handleTime(payload) {
    const duration = Math.max(0, Number(payload.duration) || 0);
    let time = Math.max(0, Number(payload.time) || 0);
    if (duration > 0) time = Math.min(time, duration);
    els.timeline.max = String(duration);
    els.timeline.value = String(time);
    els.timeLabel.textContent = `${formatTime(time)} / ${formatTime(duration)} s`;
    els.timeline.style.setProperty(
      "--p",
      duration > 0 ? `${clamp((time / duration) * 100, 0, 100)}%` : "0%",
    );
  }

  function handleState(s) {
    els.playIcon.setAttribute("href", s.playing ? "#icon-pause" : "#icon-play");
    els.playBtn.setAttribute("aria-label", s.playing ? "暂停" : "播放");
    els.playBtn.classList.toggle("is-playing", !!s.playing);

    els.loopChk.checked = !!s.loop;
    els.speedSelect.value = String(s.speed);

    els.flipBtn.classList.toggle("is-active", !!s.flipX);
    els.flipBtn.setAttribute("aria-pressed", String(!!s.flipX));

    const pct = Math.round(s.skeletonScale * 100);
    els.scaleRange.value = String(pct);
    els.scaleLabel.textContent = `${pct}%`;
    els.scaleRange.style.setProperty(
      "--p",
      `${clamp(((pct - 25) / (300 - 25)) * 100, 0, 100)}%`,
    );

    if (!els.animSelect.disabled) {
      els.animSelect.value = s.animation || "";
    }
    if (!els.skinSelect.disabled) {
      els.skinSelect.value = s.skin || "";
    }

    const hasAnimation = !!s.loaded && s.duration > 0;
    els.playBtn.disabled = !hasAnimation;
    els.restartBtn.disabled = !hasAnimation;
    els.timeline.disabled = !hasAnimation;
    els.loopChk.disabled = !hasAnimation;
    els.speedSelect.disabled = !hasAnimation;
    els.scaleRange.disabled = !s.loaded;
    els.flipBtn.disabled = !s.loaded;
    els.resetPoseBtn.disabled = !s.loaded;
    if (s.info) {
      els.animSelect.disabled = s.info.animations.length === 0;
      els.skinSelect.disabled = s.info.skins.length === 0;
    }
  }

  function handleZoom(payload) {
    els.zoomLabel.textContent = `${Math.round(payload.zoom * 100)}%`;
  }

  /* ------------------------------------------------------------------ */
  /* spine load record                                                   */
  /* ------------------------------------------------------------------ */

  function loadJsonStore(key) {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }

  function saveJsonStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* localStorage can be unavailable (private mode / file:// restrictions) */
    }
  }

  function openSpineDb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("indexedDB unavailable"));
        return;
      }
      const request = indexedDB.open(SPINE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SPINE_DB_STORE)) {
          db.createObjectStore(SPINE_DB_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function persistSpineRecord(record) {
    try {
      const db = await openSpineDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(SPINE_DB_STORE, "readwrite");
        tx.objectStore(SPINE_DB_STORE).put({
          key: record.key,
          info: record.info,
          source: record.source,
          loadedAt: record.loadedAt,
          files: record.files.map((file) => ({
            name: file.name,
            type: file.type,
            lastModified: file.lastModified,
            blob: file,
          })),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (err) {
      console.warn("保存 Spine 记录失败", err);
    }
  }

  async function deleteStoredSpineRecord(key) {
    try {
      const db = await openSpineDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(SPINE_DB_STORE, "readwrite");
        tx.objectStore(SPINE_DB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (err) {
      console.warn("删除 Spine 记录失败", err);
    }
  }

  async function restoreSpineRecords() {
    try {
      const db = await openSpineDb();
      const stored = await new Promise((resolve, reject) => {
        const tx = db.transaction(SPINE_DB_STORE, "readonly");
        const request = tx.objectStore(SPINE_DB_STORE).getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
      });
      db.close();

      for (const entry of stored) {
        if (!entry || !entry.key || !entry.info || !entry.info.name) continue;
        if (!Array.isArray(entry.files) || entry.files.length === 0) continue;
        if (spineRecords.some((record) => record.key === entry.key)) continue;
        const files = entry.files
          .map((file) => {
            if (!file || !file.blob) return null;
            return new File([file.blob], file.name || "file", {
              type: file.type || "",
              lastModified: file.lastModified || Date.now(),
            });
          })
          .filter(Boolean);
        if (!files.length) continue;
        spineRecords.push({
          key: entry.key,
          info: entry.info,
          source: entry.source || "files",
          files,
          loadedAt: entry.loadedAt || 0,
        });
      }
      spineRecords.sort((a, b) => (b.loadedAt || 0) - (a.loadedAt || 0));
      renderSpineRecords();
    } catch (err) {
      console.warn("恢复 Spine 记录失败", err);
    }
  }

  function spineRecordKey(info) {
    if (!info) return "";
    if (info.hash) return `hash:${info.hash}`;
    const names = (info.animations || []).map((a) => a.name).join("|");
    return `set:${info.name}::${info.version || ""}::${names}`;
  }

  function recordSpineLoad(info, files, source) {
    if (!info) return;
    const key = spineRecordKey(info);
    currentSpineKey = key;

    let record = spineRecords.find((r) => r.key === key);
    if (record) {
      record.info = info;
      record.files = files;
      record.source = source;
      record.loadedAt = Date.now();
    } else {
      record = { key, info, files, source, loadedAt: Date.now() };
      spineRecords.push(record);
    }

    // Newest first; the current record is always at the top.
    spineRecords.sort((a, b) => (b.loadedAt || 0) - (a.loadedAt || 0));

    // Keep the list and IndexedDB bounded; never evict the current record.
    while (spineRecords.length > MAX_SPINE_RECORDS) {
      const index = spineRecords.findIndex((r) => r.key !== currentSpineKey);
      if (index === -1) break;
      const [evicted] = spineRecords.splice(index, 1);
      if (evicted) deleteStoredSpineRecord(evicted.key);
    }
    renderSpineRecords();
    persistSpineRecord(record);
  }

  function renderSpineRecords() {
    els.spineSidebarMeta.textContent = spineRecords.length
      ? `${spineRecords.length} 个已加载`
      : "未加载";
    els.spineRecordList.replaceChildren(
      ...spineRecords.map((record) =>
        createSpineRow(record, record.key === currentSpineKey),
      ),
    );
    els.spineListEmpty.classList.toggle("is-hidden", spineRecords.length > 0);
  }

  function createSpineRow(record, isCurrent) {
    const alias = spineAliases[record.key] || "";
    const displayName = alias || record.info.name;
    const animations = record.info.animations || [];
    const meta = alias
      ? `实际: ${record.info.name} · ${animations.length} 个动画`
      : `Spine ${record.info.version || "3.8"} · ${animations.length} 个动画`;

    const row = document.createElement("div");
    row.className = `spine-row${isCurrent ? " is-current" : ""}`;
    row.dataset.key = record.key;

    const main = document.createElement("div");
    main.className = "spine-row-main";
    main.setAttribute("role", "button");
    main.tabIndex = 0;
    main.title = isCurrent ? "当前 Spine" : "点击加载这个 Spine";
    main.setAttribute(
      "aria-label",
      `${isCurrent ? "当前 Spine：" : "加载 "}${displayName}`,
    );

    const name = document.createElement("span");
    name.className = "spine-row-name";
    name.textContent = displayName;
    const detail = document.createElement("span");
    detail.className = "spine-row-meta";
    detail.textContent = meta;
    main.append(name, detail);

    const load = () => {
      if (isCurrent) return;
      loadFiles(record.files, { demo: record.source === "demo" });
    };
    main.addEventListener("click", load);
    main.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        load();
      }
    });

    const actions = document.createElement("div");
    actions.className = "spine-row-actions";

    const edit = document.createElement("button");
    edit.className = "icon-btn icon-btn-xs";
    edit.type = "button";
    edit.title = "修改显示名";
    edit.setAttribute("aria-label", `修改 ${displayName} 的显示名`);
    edit.innerHTML = `<svg aria-hidden="true"><use href="#icon-pencil"></use></svg>`;
    edit.addEventListener("click", (event) => {
      event.stopPropagation();
      startSpineAliasEdit(row, record);
    });

    const remove = document.createElement("button");
    remove.className = "icon-btn icon-btn-xs";
    remove.type = "button";
    remove.disabled = isCurrent;
    remove.title = isCurrent ? "当前 Spine 不可删除" : "移除这条记录";
    remove.setAttribute("aria-label", `移除记录 ${displayName}`);
    remove.innerHTML = `<svg aria-hidden="true"><use href="#icon-trash"></use></svg>`;
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      if (isCurrent) return;
      deleteSpineRecord(record);
    });

    actions.append(edit, remove);
    row.append(main, actions);
    return row;
  }

  function startSpineAliasEdit(row, record) {
    if (row.querySelector(".spine-name-input")) return;
    const nameEl = row.querySelector(".spine-row-name");
    if (!nameEl) return;

    const input = document.createElement("input");
    input.className = "spine-name-input";
    input.type = "text";
    input.maxLength = 40;
    input.value = spineAliases[record.key] || record.info.name;
    input.setAttribute("aria-label", "Spine 显示名");
    nameEl.replaceWith(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = (save) => {
      if (finished) return;
      finished = true;
      if (save) {
        const value = input.value.trim();
        if (!value || value === record.info.name) delete spineAliases[record.key];
        else spineAliases[record.key] = value;
        saveJsonStore(SPINE_ALIAS_KEY, spineAliases);
      }
      renderSpineRecords();
    };

    input.addEventListener("click", (event) => event.stopPropagation());
    input.addEventListener("mousedown", (event) => event.stopPropagation());
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
  }

  function deleteSpineRecord(record) {
    if (record.key === currentSpineKey) return;
    const index = spineRecords.findIndex((r) => r.key === record.key);
    if (index === -1) return;
    spineRecords.splice(index, 1);
    renderSpineRecords();
    deleteStoredSpineRecord(record.key);
    showToast(
      `已移除记录「${spineAliases[record.key] || record.info.name}」`,
      "info",
      2400,
    );
  }

  function setSpineSidebarCollapsed(collapsed, persist = true) {
    els.spineSidebar.classList.toggle("is-collapsed", collapsed);
    els.spineSidebarToggle.setAttribute("aria-expanded", String(!collapsed));
    els.spineSidebarToggle.title = collapsed ? "展开 Spine 记录" : "收起 Spine 记录";
    if (persist) {
      try {
        localStorage.setItem(SPINE_SIDEBAR_KEY, collapsed ? "1" : "0");
      } catch {
        /* ignore */
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* rendering the side panels                                          */
  /* ------------------------------------------------------------------ */

  function populateAnimations(info) {
    els.animSelect.replaceChildren();
    els.animSelect.add(new Option("— 不播放 —", ""));
    for (const animation of info.animations) {
      const duration = animation.duration > 0 ? ` · ${animation.duration.toFixed(2)}s` : "";
      els.animSelect.add(new Option(`${animation.name}${duration}`, animation.name));
    }
    els.animSelect.value = viewer.currentAnimation || "";
    els.animSelect.disabled = info.animations.length === 0;
  }

  function populateSkins(info) {
    els.skinSelect.replaceChildren();
    if (!info.skins.length) {
      els.skinSelect.add(new Option("—", ""));
      els.skinSelect.disabled = true;
      return;
    }
    for (const name of info.skins) els.skinSelect.add(new Option(name, name));
    const current = viewer.getState().skin || info.skins[0];
    els.skinSelect.value = current;
    els.skinSelect.disabled = info.skins.length <= 1;
  }

  function renderInfo(info) {
    const rows = [
      ["名称", info.name],
      ["Spine", info.version || "未知"],
      ["骨骼", String(info.bones)],
      ["插槽", String(info.slots)],
      ["动画", String(info.animations.length)],
      ["皮肤", info.skins.length ? info.skins.join(" / ") : "—"],
      ["纹理", `${info.textures} 张`],
    ];
    els.infoList.replaceChildren(
      ...rows.map(([label, value]) => {
        const row = document.createElement("div");
        const dt = document.createElement("dt");
        dt.textContent = label;
        const dd = document.createElement("dd");
        dd.textContent = value;
        row.append(dt, dd);
        return row;
      }),
    );
  }

  function renderFileList(info) {
    const order = { JSON: 0, SKEL: 1, ATLAS: 2, PNG: 3, FILE: 4 };
    const files = [...info.files].sort(
      (a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9),
    );
    els.fileList.replaceChildren(
      ...files.map((file) => {
        const row = document.createElement("div");
        row.className = "file-row";
        const kind = document.createElement("span");
        kind.className = `file-kind kind-${file.kind.toLowerCase()}`;
        kind.textContent = file.kind;
        const name = document.createElement("span");
        name.className = "file-name";
        name.textContent = file.name;
        name.title = file.name;
        const size = document.createElement("span");
        size.className = "file-size";
        size.textContent = formatBytes(file.size);
        row.append(kind, name, size);
        return row;
      }),
    );
    els.fileCount.textContent = `${files.length} 个文件`;
  }

  function updateFileStatus(info, source) {
    const prefix = source === "demo" ? "示例" : "已加载";
    els.fileStatusText.textContent = `${prefix} · ${info.name} · ${info.files.length} 个文件`;
    els.fileStatus.classList.add("is-loaded");
  }

  /* ------------------------------------------------------------------ */
  /* UI                                                                 */
  /* ------------------------------------------------------------------ */

  function bindUI() {
    const openPicker = () => els.fileInput.click();
    els.openBtn.addEventListener("click", openPicker);
    els.dropZone.addEventListener("click", openPicker);
    els.dropZone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openPicker();
      }
    });
    els.emptyOpenBtn.addEventListener("click", openPicker);

    els.fileInput.addEventListener("change", () => {
      const files = Array.from(els.fileInput.files || []);
      els.fileInput.value = "";
      if (files.length) loadFiles(files);
    });

    const loadDemoClick = () => loadDemo();
    els.demoBtn.addEventListener("click", loadDemoClick);
    els.emptyDemoBtn.addEventListener("click", loadDemoClick);
    els.reloadBtn.addEventListener("click", () => {
      if (state.source === "demo") loadDemo();
      else if (state.lastFiles) loadFiles(state.lastFiles);
    });

    els.playBtn.addEventListener("click", () => viewer.toggle());
    els.restartBtn.addEventListener("click", () => viewer.restart());
    els.loopChk.addEventListener("change", () => viewer.setLoop(els.loopChk.checked));
    els.speedSelect.addEventListener("change", () =>
      viewer.setSpeed(parseFloat(els.speedSelect.value)),
    );
    els.timeline.addEventListener("input", () =>
      viewer.seek(parseFloat(els.timeline.value)),
    );

    els.animSelect.addEventListener("change", () => {
      if (els.animSelect.value) viewer.setAnimation(els.animSelect.value);
      else viewer.resetPose();
    });
    els.skinSelect.addEventListener("change", () => viewer.setSkin(els.skinSelect.value));

    els.scaleRange.addEventListener("input", () =>
      viewer.setSkeletonScale(parseFloat(els.scaleRange.value) / 100),
    );
    els.flipBtn.addEventListener("click", () => viewer.flipX());
    els.resetPoseBtn.addEventListener("click", () => viewer.resetPose());

    els.zoomInBtn.addEventListener("click", () => viewer.zoomBy(1.25));
    els.zoomOutBtn.addEventListener("click", () => viewer.zoomBy(0.8));
    els.fitBtn.addEventListener("click", () => viewer.fitView());
    els.oneBtn.addEventListener("click", () => viewer.resetView());

    els.transparentChk.addEventListener("change", applyBackground);
    els.bgColor.addEventListener("input", applyBackground);

    els.premultipliedChk.addEventListener("change", async () => {
      state.alphaMode = els.premultipliedChk.checked ? "pma" : "unpack";
      showToast(
        state.alphaMode === "pma"
          ? "已切换为预乘 Alpha，正在重新加载…"
          : "已切换为直通 Alpha，正在重新加载…",
        "info",
        2600,
      );
      if (state.source === "demo") await loadDemo({ silent: true });
      else if (state.lastFiles) await loadFiles(state.lastFiles, { silent: true });
      else await loadDemo({ silent: true });
    });

    els.spineSidebarToggle.addEventListener("click", () => {
      setSpineSidebarCollapsed(
        !els.spineSidebar.classList.contains("is-collapsed"),
      );
    });
    try {
      if (localStorage.getItem(SPINE_SIDEBAR_KEY) === "1") {
        setSpineSidebarCollapsed(true, false);
      }
    } catch {
      /* ignore */
    }

    bindDragAndDrop();
    bindKeyboard();

    window.addEventListener("beforeunload", () => viewer && viewer.destroy());
  }

  function bindDragAndDrop() {
    let depth = 0;
    const hasFiles = (event) =>
      event.dataTransfer &&
      Array.from(event.dataTransfer.types || []).includes("Files");
    const hideOverlay = () => {
      depth = 0;
      els.dropOverlay.classList.add("is-hidden");
    };

    window.addEventListener("dragenter", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth++;
      els.dropOverlay.classList.remove("is-hidden");
    });
    window.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    window.addEventListener("dragleave", (event) => {
      if (!depth) return;
      depth = Math.max(0, depth - 1);
      const outside =
        event.clientX <= 0 ||
        event.clientY <= 0 ||
        event.clientX >= window.innerWidth ||
        event.clientY >= window.innerHeight;
      if (!depth || outside) hideOverlay();
    });
    window.addEventListener("drop", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      hideOverlay();
      const files = Array.from(event.dataTransfer.files || []);
      if (files.length) loadFiles(files);
      else showToast("请拖入文件或 .zip（暂不支持文件夹）", "warn");
    });
    window.addEventListener("dragend", hideOverlay);
    window.addEventListener("blur", hideOverlay);
  }

  function bindKeyboard() {
    window.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      const tag = target && target.tagName ? target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "select" || tag === "textarea" || target?.isContentEditable) {
        return;
      }
      switch (event.key) {
        case " ":
          event.preventDefault();
          viewer.toggle();
          break;
        case "r":
        case "R":
          viewer.restart();
          break;
        case "f":
        case "F":
          viewer.fitView();
          break;
        case "l":
        case "L":
          viewer.setLoop(!viewer.loop);
          break;
        case "ArrowLeft":
          event.preventDefault();
          viewer.seek(viewer.getTime() - 0.1);
          break;
        case "ArrowRight":
          event.preventDefault();
          viewer.seek(viewer.getTime() + 0.1);
          break;
        default:
          break;
      }
    });
  }

  function applyBackground() {
    const transparent = els.transparentChk.checked;
    els.stage.classList.toggle("solid-bg", !transparent);
    els.stage.style.backgroundColor = transparent ? "" : els.bgColor.value;
  }

  function setLoading(loading) {
    els.loadingOverlay.classList.toggle("is-hidden", !loading);
  }

  /* ------------------------------------------------------------------ */
  /* helpers                                                            */
  /* ------------------------------------------------------------------ */

  function showToast(message, type = "info", duration = 4200) {
    if (!els.toasts) return;
    while (els.toasts.children.length >= 4) {
      els.toasts.firstElementChild?.remove();
    }
    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;
    toast.setAttribute("role", type === "error" ? "alert" : "status");

    const icon = document.createElement("span");
    icon.className = "toast-icon";
    const iconId =
      type === "success"
        ? "check"
        : type === "error" || type === "warn"
          ? "alert"
          : "sparkles";
    icon.innerHTML = `<svg aria-hidden="true"><use href="#icon-${iconId}"></use></svg>`;

    const text = document.createElement("span");
    text.className = "toast-text";
    text.textContent = message;

    const close = document.createElement("button");
    close.className = "toast-close";
    close.type = "button";
    close.setAttribute("aria-label", "关闭提示");
    close.innerHTML = `<svg aria-hidden="true"><use href="#icon-close"></use></svg>`;
    close.addEventListener("click", () => toast.remove());

    toast.append(icon, text, close);
    els.toasts.appendChild(toast);
    window.setTimeout(() => {
      toast.classList.add("is-out");
      window.setTimeout(() => toast.remove(), 180);
    }, duration);
  }

  function formatTime(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(2) : "0.00";
  }

  function formatBytes(value) {
    const n = Number(value) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
