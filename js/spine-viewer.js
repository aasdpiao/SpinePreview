/* global PIXI */
/**
 * SpineViewer — PixiJS 6 + pixi-spine 3.8 viewer for Spine 3.8 file sets.
 * Handles loading, rendering, playback, skins, flipping and the camera.
 */
(function (global) {
  "use strict";

  if (!global.PIXI) throw new Error("PixiJS 未加载");
  if (!global.PIXI.spine) throw new Error("pixi-spine 未加载");

  const MIN_ZOOM = 0.02;
  const MAX_ZOOM = 8;
  const MIN_SKELETON_SCALE = 0.05;
  const MAX_SKELETON_SCALE = 5;

  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

  function baseName(name) {
    return String(name || "")
      .replace(/[?#].*$/, "")
      .split(/[\\/]/)
      .pop()
      .trim();
  }

  function stripBom(text) {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  function isSkeletonJson(name) {
    const n = name.toLowerCase();
    return n.endsWith(".json") || n.endsWith(".json.txt");
  }

  function isSkeletonBinary(name) {
    const n = name.toLowerCase();
    return n.endsWith(".skel") || n.endsWith(".skel.bytes") || n.endsWith(".skel.txt");
  }

  function isAtlas(name) {
    const n = name.toLowerCase();
    return n.endsWith(".atlas") || n.endsWith(".atlas.txt");
  }

  function isPng(name) {
    return name.toLowerCase().endsWith(".png");
  }

  function skeletonBase(name) {
    return String(name).replace(/\.(json(\.txt)?|skel(\.bytes|\.txt)?)$/i, "");
  }

  function atlasBase(name) {
    return String(name).replace(/\.atlas(\.txt)?$/i, "");
  }

  async function fileText(file) {
    if (typeof file.text === "function") return file.text();
    return new Response(file).text();
  }

  async function fileArrayBuffer(file) {
    if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
    return new Response(file).arrayBuffer();
  }

  /** Decode an image, rejecting with a readable message. */
  function loadImage(url, label) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`无法加载纹理：${label}`));
      img.src = url;
      if (img.complete && img.naturalWidth > 0) resolve(img);
    }).then(async (img) => {
      if (img.decode) {
        try {
          await img.decode();
        } catch {
          /* onload already succeeded; decode() can reject in some browsers */
        }
      }
      return img;
    });
  }

  /** Read the page-image names from an atlas so missing textures fail early. */
  function atlasPageNames(atlasText) {
    const lines = String(atlasText).split(/\r?\n/);
    const pages = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.includes(":")) continue;
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const next = (lines[j] || "").trim();
      if (/^(size|format|filter|repeat)\s*:/i.test(next)) pages.push(line);
    }
    return pages;
  }

  class SpineViewer {
    constructor(container, options = {}) {
      this.container = container;
      this.canvas = options.canvas || container.querySelector("canvas");
      if (!this.canvas) throw new Error("找不到预览画布");

      this.app = null;
      this.world = null;
      this.spine = null;
      this.spineData = null;
      this.atlas = null;
      this.info = null;
      this.currentAnimation = null;
      this.playing = false;
      this.loop = true;
      this.speed = 1;
      this.skeletonScale = 1;
      this.alphaMode = PIXI.ALPHA_MODES.PMA;
      this.autoFit = true;
      this._fitBounds = null;
      this.loadToken = 0;

      this._listeners = new Map();
      this._assetDispose = null;
      this._resizeObserver = null;
      this._dragging = false;
      this._lastPointer = null;
      this._boundTick = this._tick.bind(this);
      this._onWheel = this._onWheel.bind(this);
      this._onPointerDown = this._onPointerDown.bind(this);
      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      this._onDoubleClick = this._onDoubleClick.bind(this);
    }

    /* ---------------------------------------------------------------- */
    /* events                                                           */
    /* ---------------------------------------------------------------- */

    on(event, handler) {
      if (!this._listeners.has(event)) this._listeners.set(event, new Set());
      this._listeners.get(event).add(handler);
      return () => this.off(event, handler);
    }

    off(event, handler) {
      this._listeners.get(event)?.delete(handler);
    }

    _emit(event, payload) {
      const set = this._listeners.get(event);
      if (!set) return;
      for (const handler of set) {
        try {
          handler(payload);
        } catch (err) {
          console.error(err);
        }
      }
    }

    /* ---------------------------------------------------------------- */
    /* lifecycle                                                        */
    /* ---------------------------------------------------------------- */

    init() {
      if (this.app) return;
      const rect = this.container.getBoundingClientRect();
      this.app = new PIXI.Application({
        view: this.canvas,
        width: Math.max(1, Math.floor(rect.width)),
        height: Math.max(1, Math.floor(rect.height)),
        antialias: true,
        autoDensity: true,
        resolution: Math.min(global.devicePixelRatio || 1, 2),
        backgroundAlpha: 0,
        powerPreference: "high-performance",
      });

      this.world = new PIXI.Container();
      this.app.stage.addChild(this.world);
      this.app.ticker.add(this._boundTick);

      this.canvas.addEventListener("wheel", this._onWheel, { passive: false });
      this.canvas.addEventListener("pointerdown", this._onPointerDown);
      this.canvas.addEventListener("pointermove", this._onPointerMove);
      this.canvas.addEventListener("pointerup", this._onPointerUp);
      this.canvas.addEventListener("pointercancel", this._onPointerUp);
      this.canvas.addEventListener("dblclick", this._onDoubleClick);

      if (global.ResizeObserver) {
        this._resizeObserver = new ResizeObserver(() => this._resize());
        this._resizeObserver.observe(this.container);
      } else {
        global.addEventListener("resize", () => this._resize());
      }

      this._resize();
    }

    destroy() {
      this.loadToken++;
      this.app?.ticker.remove(this._boundTick);
      this._resizeObserver?.disconnect();
      this.canvas.removeEventListener("wheel", this._onWheel);
      this.canvas.removeEventListener("pointerdown", this._onPointerDown);
      this.canvas.removeEventListener("pointermove", this._onPointerMove);
      this.canvas.removeEventListener("pointerup", this._onPointerUp);
      this.canvas.removeEventListener("pointercancel", this._onPointerUp);
      this.canvas.removeEventListener("dblclick", this._onDoubleClick);
      if (this.spine && this.world) {
        this.world.removeChild(this.spine);
      }
      this._assetDispose?.();
      this._assetDispose = null;
      this.spine = null;
      this.spineData = null;
      this.app?.destroy(false, { children: true, texture: false, baseTexture: false });
      this.app = null;
      this.world = null;
      this._listeners.clear();
    }

    /* ---------------------------------------------------------------- */
    /* loading                                                          */
    /* ---------------------------------------------------------------- */

    /**
     * Load a Spine 3.8 file set.
     * @param {File[]} files
     * @param {{alphaMode?: "pma"|"unpack"}} options
     * @returns {Promise<object|null>} info, or null if superseded by a newer load
     */
    async loadFileSet(files, options = {}) {
      if (!this.app) throw new Error("预览器尚未初始化");
      const token = ++this.loadToken;
      const alphaMode =
        options.alphaMode === "unpack" ? PIXI.ALPHA_MODES.UNPACK : PIXI.ALPHA_MODES.PMA;
      this.alphaMode = alphaMode;
      this._emit("loading", true);

      let built = null;
      try {
        built = await this._buildSkeleton(files || [], alphaMode);
        if (token !== this.loadToken) {
          built.dispose();
          return null;
        }
        this._swap(built);
        return this.info;
      } catch (err) {
        built?.dispose();
        throw err;
      } finally {
        if (token === this.loadToken) this._emit("loading", false);
      }
    }

    async _buildSkeleton(files, alphaMode) {
      const skels = [];
      const atlases = [];
      const pngs = [];
      for (const file of files) {
        const name = file.name || "";
        if (isAtlas(name)) atlases.push(file);
        else if (isSkeletonJson(name)) skels.push({ file, kind: "json" });
        else if (isSkeletonBinary(name)) skels.push({ file, kind: "skel" });
        else if (isPng(name)) pngs.push(file);
      }

      if (!skels.length) throw new Error("文件集中缺少 .json 或 .skel 骨架文件");
      if (!atlases.length) throw new Error("文件集中缺少 .atlas 图集文件");
      if (!pngs.length) throw new Error("文件集中缺少 .png 纹理");

      // Prefer a pair whose base names match; otherwise fall back to the first.
      const ordered = [...skels].sort((a, b) =>
        a.kind === b.kind ? 0 : a.kind === "json" ? -1 : 1,
      );
      let skel = ordered[0];
      let atlas = atlases[0];
      let matched = false;
      for (const at of atlases) {
        const ab = atlasBase(at.name).toLowerCase();
        const match = ordered.find(
          (s) => skeletonBase(s.file.name).toLowerCase() === ab,
        );
        if (match) {
          skel = match;
          atlas = at;
          matched = true;
          break;
        }
      }

      const warnings = [];
      const setKeys = new Set();
      for (const s of skels) setKeys.add(skeletonBase(s.file.name).toLowerCase());
      if (setKeys.size > 1 || atlases.length > 1) {
        warnings.push(
          `检测到多套文件，已加载 ${baseName(skel.file.name)}（如需其他套请单独拖入）`,
        );
      }
      if (!matched && setKeys.size === 1 && atlases.length > 1) {
        warnings.push("多个 .atlas 的基名与骨架不一致，已使用第一个图集");
      }

      const resources = { baseTextures: [], objectUrls: [], spine: null };
      let disposed = false;
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        if (resources.spine?.parent) {
          resources.spine.parent.removeChild(resources.spine);
        }
        try {
          resources.spine?.destroy({ children: true, texture: false, baseTexture: false });
        } catch (err) {
          console.warn("销毁骨架失败", err);
        }
        for (const bt of resources.baseTextures) {
          try {
            bt.destroy();
          } catch (err) {
            console.warn("销毁纹理失败", err);
          }
        }
        for (const url of resources.objectUrls) URL.revokeObjectURL(url);
        resources.spine = null;
        resources.baseTextures.length = 0;
        resources.objectUrls.length = 0;
      };

      try {
        const atlasText = stripBom(await fileText(atlas));
        const atlasPages = atlasPageNames(atlasText);
        const textureMap = new Map();
        for (const file of pngs) {
          const url = URL.createObjectURL(file);
          resources.objectUrls.push(url);
          const img = await loadImage(url, file.name);
          const texture = new PIXI.BaseTexture(img, {
            alphaMode,
            scaleMode: PIXI.SCALE_MODES.LINEAR,
          });
          // The options object is honored in Pixi 6, but set it explicitly too.
          texture.alphaMode = alphaMode;
          texture.scaleMode = PIXI.SCALE_MODES.LINEAR;
          resources.baseTextures.push(texture);
          const key = baseName(file.name).toLowerCase();
          if (textureMap.has(key)) warnings.push(`存在同名纹理：${file.name}，后一个会覆盖前一个`);
          textureMap.set(key, texture);
        }

        for (const page of atlasPages) {
          const key = baseName(page).toLowerCase();
          if (!textureMap.has(key)) {
            throw new Error(`Atlas 引用的纹理未找到：${page}`);
          }
        }

        const atlasObj = new PIXI.spine.TextureAtlas(atlasText, (pageName, callback) => {
          const key = baseName(pageName).toLowerCase();
          const texture = textureMap.get(key);
          if (!texture) throw new Error(`Atlas 引用的纹理未找到：${pageName}`);
          callback(texture);
        });

        const attachmentLoader = new PIXI.spine.AtlasAttachmentLoader(atlasObj);
        let data;
        let version = "";
        let jsonSkeletonHash = "";

        if (skel.kind === "json") {
          const text = stripBom(await fileText(skel.file));
          let json;
          try {
            json = JSON.parse(text);
          } catch (err) {
            throw new Error(`JSON 解析失败：${err.message}`);
          }
          version =
            (json && json.skeleton && (json.skeleton.spine || json.skeleton.version)) || "";
          jsonSkeletonHash = (json && json.skeleton && json.skeleton.hash) || "";
          if (typeof version === "string") {
            if (/^4\./.test(version)) {
              throw new Error(`仅支持 Spine 3.8 数据（当前文件为 ${version}）`);
            }
            if (/^2\./.test(version)) {
              throw new Error(`仅支持 Spine 3.8 数据（当前文件为 ${version}）`);
            }
            if (!/^3\.8(\.|$)/.test(version)) {
              warnings.push(`数据版本为 ${version}，按 Spine 3.8 解析，可能不完全兼容`);
            }
          }
          if (json.skins && !Array.isArray(json.skins)) {
            throw new Error(
              "无法读取皮肤：该 JSON 不是 Spine 3.8 格式（skins 应为数组）",
            );
          }
          try {
            const parser = new PIXI.spine.SkeletonJson(attachmentLoader);
            parser.scale = 1;
            data = parser.readSkeletonData(json);
          } catch (err) {
            throw new Error(`Spine JSON 解析失败：${err.message}`);
          }
        } else {
          const buffer = await fileArrayBuffer(skel.file);
          try {
            const parser = new PIXI.spine.SkeletonBinary(attachmentLoader);
            parser.scale = 1;
            data = parser.readSkeletonData(new Uint8Array(buffer));
          } catch (err) {
            throw new Error(
              `无法解析 .skel（请确认是 Spine 3.8 二进制数据）：${err.message}`,
            );
          }
          version = data.version || "";
        }

        if (!data) throw new Error("无法读取骨架数据");
        if (!data.skins || data.skins.length === 0) {
          warnings.push("没有可用皮肤/附件，骨架可能是空的");
        }

        const spine = new PIXI.spine.Spine(data);
        resources.spine = spine;
        spine.autoUpdate = false;
        spine.scale.set(1);
        spine.state.timeScale = this.speed;

        const defaultSkin = data.skins && data.skins[0];
        if (defaultSkin) {
          try {
            spine.skeleton.setSkinByName(defaultSkin.name);
            spine.skeleton.setSlotsToSetupPose();
          } catch (err) {
            warnings.push(`默认皮肤设置失败：${err.message}`);
          }
        }

        const animations = (data.animations || []).map((a) => ({
          name: a.name,
          duration: a.duration || 0,
        }));
        const firstAnimation =
          animations.find((a) => a.duration > 0) || animations[0] || null;

        // Fit the initial camera to the setup pose + the first animation.
        // Later animations may intentionally throw parts far off-screen; the user
        // can press "适配" on any frame to fit that pose.
        const animationBounds = this._sampleAnimationBounds(
          spine,
          animations.slice(0, 1),
        );

        let playing = false;
        if (firstAnimation) {
          // A fresh load always starts with looping enabled (see _swap).
          const track = spine.state.setAnimation(0, firstAnimation.name, true);
          playing = !!track && firstAnimation.duration > 0;
        } else {
          spine.skeleton.setToSetupPose();
        }
        spine.update(0);

        const info = {
          name: skeletonBase(baseName(skel.file.name)),
          hash: data.hash || jsonSkeletonHash || "",
          version: version || data.version || "3.8",
          bones: (data.bones || []).length,
          slots: (data.slots || []).length,
          animations,
          skins: (data.skins || []).map((s) => s.name),
          textures: pngs.length,
          files: files.map((f) => ({
            name: f.name,
            size: f.size || 0,
            kind: isAtlas(f.name)
              ? "ATLAS"
              : isPng(f.name)
                ? "PNG"
                : isSkeletonJson(f.name)
                  ? "JSON"
                  : isSkeletonBinary(f.name)
                    ? "SKEL"
                    : "FILE",
          })),
          warnings,
        };

        const built = {
          spine,
          data,
          atlas: atlasObj,
          info,
          firstAnimation,
          animationBounds,
          playing,
          dispose,
        };
        return built;
      } catch (err) {
        dispose();
        throw err;
      }
    }

    _swap(built) {
      if (this.spine && this.world) {
        this.world.removeChild(this.spine);
      }
      this._assetDispose?.();

      this.spine = built.spine;
      this.spineData = built.data;
      this.atlas = built.atlas;
      this.info = built.info;
      this._assetDispose = built.dispose;
      this.currentAnimation = built.firstAnimation ? built.firstAnimation.name : null;
      this.playing = built.playing;
      this.loop = true;
      this.skeletonScale = 1;
      this.spine.scale.set(1);
      this.spine.state.timeScale = this.speed;

      this.world.addChild(this.spine);
      this.spine.update(0);
      this._fitBounds = built.animationBounds || null;
      this._applyFit(this._fitBounds || this._visibleBounds());

      this._emit("loaded", this.getInfo());
      this._emit("state", this.getState());
      this._emit("time", { time: this.getTime(), duration: this.getDuration() });
    }

    /* ---------------------------------------------------------------- */
    /* playback                                                         */
    /* ---------------------------------------------------------------- */

    _track() {
      return this.spine?.state?.tracks?.[0] || null;
    }

    getDuration() {
      const track = this._track();
      return track?.animation?.duration || 0;
    }

    getTime() {
      const track = this._track();
      if (!track) return 0;
      const duration = track.animation?.duration || 0;
      if (duration <= 0) return 0;
      let time =
        typeof track.getAnimationTime === "function"
          ? track.getAnimationTime()
          : track.trackTime;
      if (!Number.isFinite(time)) time = 0;
      return clamp(time, 0, duration);
    }

    play() {
      const track = this._track();
      if (!track) return;
      const duration = track.animation?.duration || 0;
      if (duration <= 0) return;
      if (!track.loop && track.trackTime >= duration) track.trackTime = 0;
      this.playing = true;
      this._emit("state", this.getState());
    }

    pause() {
      this.playing = false;
      this._emit("state", this.getState());
    }

    toggle() {
      if (this.playing) this.pause();
      else this.play();
    }

    restart() {
      const track = this._track();
      if (!track) return;
      track.trackTime = 0;
      this.spine.update(0);
      this.playing = (track.animation?.duration || 0) > 0;
      this._emit("state", this.getState());
      this._emit("time", { time: 0, duration: this.getDuration() });
    }

    seek(time) {
      const track = this._track();
      if (!track) return;
      const duration = track.animation?.duration || 0;
      const target = clamp(Number(time) || 0, 0, duration);
      this.playing = false;
      track.trackTime = target;
      this.spine.update(0);
      this._emit("time", { time: this.getTime(), duration });
      this._emit("state", this.getState());
    }

    setAnimation(name) {
      if (!this.spine) return;
      if (!name) {
        this.resetPose();
        return;
      }
      const wasPlaying = this.playing;
      const state = this.spine.state;
      state.clearTracks();
      this.spine.skeleton.setToSetupPose();
      const track = state.setAnimation(0, name, this.loop);
      if (!track) {
        this._emit("warning", `找不到动画：${name}`);
        return;
      }
      state.timeScale = this.speed;
      this.currentAnimation = name;
      const duration = track.animation?.duration || 0;
      this.playing = wasPlaying && duration > 0;
      this.spine.update(0);
      this._emit("state", this.getState());
      this._emit("time", { time: this.getTime(), duration });
    }

    setLoop(loop) {
      this.loop = !!loop;
      const track = this._track();
      if (track) track.loop = this.loop;
      this._emit("state", this.getState());
    }

    setSpeed(speed) {
      this.speed = clamp(Number(speed) || 1, 0.1, 4);
      if (this.spine) this.spine.state.timeScale = this.speed;
      this._emit("state", this.getState());
    }

    resetPose() {
      if (!this.spine) return;
      this.playing = false;
      this.spine.state.clearTracks();
      this.spine.skeleton.setToSetupPose();
      this.spine.update(0);
      this.currentAnimation = null;
      this._emit("state", this.getState());
      this._emit("time", { time: 0, duration: 0 });
    }

    setSkin(name) {
      if (!this.spine || !name) return;
      const skin = (this.spineData?.skins || []).find((s) => s.name === name);
      if (!skin) return;
      const track = this._track();
      const animation = this.currentAnimation;
      const time = track ? this.getTime() : 0;
      const wasPlaying = this.playing;
      this.spine.skeleton.setSkin(skin);
      this.spine.skeleton.setSlotsToSetupPose();
      if (animation) {
        this.spine.state.clearTracks();
        const nextTrack = this.spine.state.setAnimation(0, animation, this.loop);
        if (nextTrack) nextTrack.trackTime = time;
      }
      this.spine.state.timeScale = this.speed;
      this.spine.update(0);
      this.playing = wasPlaying;
      this._emit("state", this.getState());
      this._emit("time", { time: this.getTime(), duration: this.getDuration() });
    }

    setSkeletonScale(scale) {
      this.skeletonScale = clamp(
        Number(scale) || 1,
        MIN_SKELETON_SCALE,
        MAX_SKELETON_SCALE,
      );
      if (this.spine) {
        this.spine.scale.set(this.skeletonScale);
        this.spine.update(0);
      }
      this._emit("state", this.getState());
    }

    flipX() {
      if (!this.spine) return false;
      // Spine 3.8's deprecated `flipX` setter is inverted (true => scaleX 1),
      // so flip the root scale directly.
      this.spine.skeleton.scaleX = -this.spine.skeleton.scaleX;
      this.spine.update(0);
      if (this._fitBounds) {
        this._fitBounds = {
          x: -(this._fitBounds.x + this._fitBounds.w),
          y: this._fitBounds.y,
          w: this._fitBounds.w,
          h: this._fitBounds.h,
        };
      }
      this._emit("state", this.getState());
      return !!this.spine.skeleton.flipX;
    }

    /* ---------------------------------------------------------------- */
    /* camera                                                           */
    /* ---------------------------------------------------------------- */

    _resize() {
      if (!this.app) return;
      const rect = this.container.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      if (this.app.renderer.width === width && this.app.renderer.height === height) {
        return;
      }
      this.app.renderer.resize(width, height);
      if (this.autoFit) this._applyFit(this._fitBounds || this._visibleBounds());
      else this._emit("zoom", { zoom: this.world.scale.x, autoFit: false });
    }

    _visibleBounds() {
      return this.spine ? this._boundsOf(this.spine) : null;
    }

    _boundsOf(spine) {
      const skeleton = spine.skeleton;
      skeleton.updateWorldTransform();
      const RegionAttachment = PIXI.spine.RegionAttachment;
      const MeshAttachment = PIXI.spine.MeshAttachment;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let count = 0;

      const add = (x, y) => {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      };

      for (const slot of skeleton.slots) {
        const attachment = slot.getAttachment();
        if (!attachment) continue;
        if (slot.color && slot.color.a <= 0.001) continue;
        if (slot.bone && slot.bone.active === false) continue;
        try {
          if (attachment instanceof RegionAttachment) {
            // RegionAttachment offsets are only computed when the slot sprite is created,
            // so refresh them before reading world vertices.
            attachment.updateOffset?.();
            const vertices = new Float32Array(8);
            attachment.computeWorldVertices(slot.bone, vertices, 0, 2);
            for (let i = 0; i < vertices.length; i += 2) add(vertices[i], vertices[i + 1]);
            count++;
          } else if (attachment instanceof MeshAttachment) {
            const length = attachment.worldVerticesLength || 0;
            if (length < 2) continue;
            const vertices = new Float32Array(length);
            attachment.computeWorldVertices(slot, 0, length, vertices, 0, 2);
            for (let i = 0; i < vertices.length; i += 2) add(vertices[i], vertices[i + 1]);
            count++;
          }
        } catch (err) {
          // A malformed attachment should not break the whole preview.
          console.warn("附件包围盒计算失败", attachment.name, err);
        }
      }

      if (!count || !Number.isFinite(minX)) return null;
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }

    _unionBounds(a, b) {
      if (!a) return b;
      if (!b) return a;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const right = Math.max(a.x + a.w, b.x + b.w);
      const bottom = Math.max(a.y + a.h, b.y + b.h);
      return { x, y, w: right - x, h: bottom - y };
    }

    /**
     * Auto-fit should cover more than frame 0 (chibi assets often assemble over
     * time). Sample the setup pose and the provided animations, then union.
     */
    _sampleAnimationBounds(spine, animations) {
      const sample = () => this._boundsOf(spine);
      const previousTimeScale = spine.state.timeScale;
      spine.state.timeScale = 1;
      let union = null;

      spine.state.clearTracks();
      spine.skeleton.setToSetupPose();
      spine.update(0);
      union = sample();

      const list = (animations || []).slice(0, 12);
      const per = list.length
        ? Math.min(16, Math.max(4, Math.floor(80 / list.length)))
        : 0;
      for (const animation of list) {
        const duration = animation.duration || 0;
        const steps = duration > 0 ? per : 0;
        for (let i = 0; i <= steps; i++) {
          const time = duration > 0 ? (duration * i) / steps : 0;
          spine.state.clearTracks();
          spine.skeleton.setToSetupPose();
          const track = spine.state.setAnimation(0, animation.name, true);
          if (!track) continue;
          spine.update(time);
          union = this._unionBounds(union, sample());
        }
      }

      // Leave the skeleton in a clean setup pose; the caller selects the real animation.
      spine.state.clearTracks();
      spine.skeleton.setToSetupPose();
      spine.update(0);
      spine.state.timeScale = previousTimeScale;
      return union;
    }

    fitView() {
      this._fitBounds = null;
      this._applyFit(this._visibleBounds());
    }

    _applyFit(bounds) {
      if (!this.app || !this.spine) return;
      const b = bounds || { x: -100, y: -100, w: 200, h: 200 };
      const viewWidth = this.app.screen.width;
      const viewHeight = this.app.screen.height;
      if (viewWidth <= 0 || viewHeight <= 0) return;

      const scaleX = Math.abs(this.spine.scale.x) || 1;
      const scaleY = Math.abs(this.spine.scale.y) || 1;
      const width = Math.max(1, b.w * scaleX);
      const height = Math.max(1, b.h * scaleY);
      const padding = 56;
      let zoom = Math.min(
        (viewWidth - padding * 2) / width,
        (viewHeight - padding * 2) / height,
      );
      zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);

      const centerX = (b.x + b.w / 2) * scaleX;
      const centerY = (b.y + b.h / 2) * scaleY;
      this.world.scale.set(zoom);
      this.world.position.set(
        viewWidth / 2 - centerX * zoom,
        viewHeight / 2 - centerY * zoom,
      );
      this.autoFit = true;
      this._emit("zoom", { zoom, autoFit: true });
    }

    resetView() {
      if (!this.app) return;
      const viewWidth = this.app.screen.width;
      const viewHeight = this.app.screen.height;
      const bounds = this.spine ? this._visibleBounds() : null;
      const scaleX = this.spine ? Math.abs(this.spine.scale.x) || 1 : 1;
      const scaleY = this.spine ? Math.abs(this.spine.scale.y) || 1 : 1;
      const centerX = bounds ? (bounds.x + bounds.w / 2) * scaleX : 0;
      const centerY = bounds ? (bounds.y + bounds.h / 2) * scaleY : 0;
      this.world.scale.set(1);
      this.world.position.set(viewWidth / 2 - centerX, viewHeight / 2 - centerY);
      this._fitBounds = null;
      this.autoFit = false;
      this._emit("zoom", { zoom: 1, autoFit: false });
    }

    zoomBy(factor, point) {
      if (!this.app || !this.world) return;
      const oldZoom = this.world.scale.x;
      const nextZoom = clamp(oldZoom * factor, MIN_ZOOM, MAX_ZOOM);
      if (Math.abs(nextZoom - oldZoom) < 1e-6) return;
      const anchor = point || {
        x: this.app.screen.width / 2,
        y: this.app.screen.height / 2,
      };
      this.world.updateTransform();
      const local = this.world.toLocal(new PIXI.Point(anchor.x, anchor.y));
      this.world.scale.set(nextZoom);
      this.world.position.set(
        anchor.x - local.x * nextZoom,
        anchor.y - local.y * nextZoom,
      );
      this._fitBounds = null;
      this.autoFit = false;
      this._emit("zoom", { zoom: nextZoom, autoFit: false });
    }

    /* ---------------------------------------------------------------- */
    /* input                                                            */
    /* ---------------------------------------------------------------- */

    _onWheel(event) {
      event.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      this.zoomBy(Math.exp(-event.deltaY * 0.0015), {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    }

    _onPointerDown(event) {
      if (event.button !== 0) return;
      this._dragging = true;
      this._lastPointer = { x: event.clientX, y: event.clientY };
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      this.canvas.classList.add("is-dragging");
    }

    _onPointerMove(event) {
      if (!this._dragging || !this._lastPointer) return;
      const dx = event.clientX - this._lastPointer.x;
      const dy = event.clientY - this._lastPointer.y;
      this._lastPointer = { x: event.clientX, y: event.clientY };
      this.world.position.x += dx;
      this.world.position.y += dy;
      this._fitBounds = null;
      this.autoFit = false;
      this._emit("zoom", { zoom: this.world.scale.x, autoFit: false });
    }

    _onPointerUp(event) {
      if (!this._dragging) return;
      this._dragging = false;
      this._lastPointer = null;
      try {
        this.canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      this.canvas.classList.remove("is-dragging");
    }

    _onDoubleClick() {
      this.fitView();
    }

    /* ---------------------------------------------------------------- */
    /* frame loop                                                       */
    /* ---------------------------------------------------------------- */

    _tick() {
      if (!this.spine || !this.playing) return;
      const dt = Math.min(this.app.ticker.deltaMS / 1000, 0.05);
      this.spine.update(dt);

      const track = this._track();
      if (track && !track.loop) {
        const duration = track.animation?.duration || 0;
        if (duration > 0 && track.trackTime >= duration) {
          track.trackTime = duration;
          this.spine.update(0);
          this.playing = false;
          this._emit("state", this.getState());
        }
      }
      this._emit("time", { time: this.getTime(), duration: this.getDuration() });
    }

    /* ---------------------------------------------------------------- */
    /* state                                                            */
    /* ---------------------------------------------------------------- */

    getInfo() {
      return this.info;
    }

    getState() {
      return {
        loaded: !!this.spine,
        playing: this.playing,
        loop: this.loop,
        speed: this.speed,
        animation: this.currentAnimation,
        time: this.getTime(),
        duration: this.getDuration(),
        flipX: this.spine ? !!this.spine.skeleton.flipX : false,
        skeletonScale: this.skeletonScale,
        zoom: this.world ? this.world.scale.x : 1,
        skin: this.spine?.skeleton?.skin?.name || null,
        info: this.info,
      };
    }
  }

  global.SpineViewer = SpineViewer;
})(window);
