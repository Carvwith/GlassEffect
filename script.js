"use strict";

const root = document.documentElement;
const captureArea = document.querySelector("#captureArea");
const glass = document.querySelector("#glassPrompt");
const resizeHandle = document.querySelector("#glassResizeHandle");
const radiusHandle = document.querySelector("#glassRadiusHandle");
const panoCanvas = document.querySelector("#panoCanvas");
const panoCtx = panoCanvas?.getContext("2d", { willReadFrequently: true });
const toast = document.querySelector("#toast");
const exportLink = document.querySelector("#exportLink");
const backgroundInput = document.querySelector("#backgroundImage");
let parseExrPromise;

async function loadParseExr() {
  if (!parseExrPromise) {
    parseExrPromise = import("./vendor/parse-exr.js?v=browser-fflate-1").then((module) => module.default);
  }
  return parseExrPromise;
}

const config = {
  blur: ["模糊", 50],
  radius: ["圆角", 60],
  tint: ["玻璃透明", 72],
  scale: ["尺寸", 50],
  edgeLight: ["边缘光", 58],
  edgeWidth: ["边缘厚度", 18],
  edgeSmooth: ["边缘光滑", 64],
  diffusion: ["弥散强度", 56],
  spread: ["扩散范围", 62],
  detail: ["弥散细节", 48],
  grain: ["玻璃颗粒", 17],
  motion: ["弥散速度", 82],
  panoYaw: ["全景视角", 50],
  panoPitch: ["俯仰", 48],
  panoGround: ["地面高度", 50],
  panoZoom: ["空间缩放", 58],
  panoCurve: ["半球弯曲", 72],
  panoExposure: ["环境亮度", 54],
  panoSaturation: ["环境色彩", 62],
  panoSoftness: ["环境柔化", 12],
  delay: ["延迟", 0],
  hold: ["停留", 22],
  overshoot: ["回弹", 36],
  enterBlur: ["入场模糊", 42],
  enterDistance: ["入场位移", 34],
};

const groups = {
  basicControls: ["blur", "radius", "tint", "scale", "edgeLight", "edgeWidth", "edgeSmooth"],
  panoramaControls: ["panoYaw", "panoPitch", "panoGround", "panoZoom", "panoCurve", "panoExposure", "panoSaturation", "panoSoftness"],
  diffusionControls: ["diffusion", "spread", "detail", "grain", "motion"],
  animControls: ["delay", "hold", "overshoot", "enterBlur", "enterDistance"],
};

const palettes = {
  aurora: ["92 220 255", "247 138 255", "255 205 120"],
  coral: ["255 134 116", "255 215 139", "103 205 255"],
  jade: ["94 230 184", "124 190 255", "255 235 156"],
  violet: ["160 143 255", "255 122 213", "122 229 255"],
};

const presets = {
  grow: { seconds: "3.0", easing: "standard", delay: 0, hold: 22, overshoot: 36, enterBlur: 42, enterDistance: 34 },
  rise: { seconds: "3.0", easing: "smooth", delay: 4, hold: 20, overshoot: 24, enterBlur: 32, enterDistance: 58 },
  wipe: { seconds: "3.0", easing: "smooth", delay: 0, hold: 18, overshoot: 12, enterBlur: 18, enterDistance: 26 },
  fold: { seconds: "3.0", easing: "spring", delay: 3, hold: 24, overshoot: 30, enterBlur: 28, enterDistance: 46 },
};

let activeExpansion = "grow";
let activeEasing = "standard";
let activeExport = "single";
let activePosition = null;
let currentAnimation;
let toastTimer;
let lastUrl;
let lastDiffusionTime = 0;
let panoramaSource = null;
let panoramaRenderId = 0;

const diffusionBounds = { min: -18, max: 118 };
const diffusionBlobs = [
  { key: "a", x: 18, y: 30, vx: 0.78, vy: 0.42, speed: 1.04 },
  { key: "b", x: 72, y: 34, vx: -0.36, vy: 0.88, speed: 0.92 },
  { key: "c", x: 48, y: 78, vx: 0.62, vy: -0.7, speed: 1.12 },
];

Object.entries(groups).forEach(([id, names]) => {
  const host = document.querySelector(`#${id}`);
  names.forEach((name) => host.append(createParam(name)));
});

function createParam(name) {
  const [label, value] = config[name];
  const row = document.createElement("div");
  row.className = "param-row";
  row.innerHTML = `<label><span>${label}</span></label><div class="range-pair"><input data-param="${name}" type="range" min="0" max="100" value="${value}"><input class="value-input" data-param-input="${name}" type="number" min="0" max="100" value="${value}" aria-label="${label}数值" readonly></div>`;
  return row;
}

function $(selector) {
  return document.querySelector(selector);
}

function all(selector) {
  return [...document.querySelectorAll(selector)];
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeVector(x, y) {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}

function chooseBlobDirection(blob, hitX = 0, hitY = 0) {
  let [vx, vy] = normalizeVector(Math.random() * 2 - 1, Math.random() * 2 - 1);
  if (hitX < 0) vx = Math.abs(vx);
  if (hitX > 0) vx = -Math.abs(vx);
  if (hitY < 0) vy = Math.abs(vy);
  if (hitY > 0) vy = -Math.abs(vy);
  [blob.vx, blob.vy] = normalizeVector(vx, vy);
}

function setBlobVars() {
  diffusionBlobs.forEach((blob) => {
    root.style.setProperty(`--blob-${blob.key}-x`, `${blob.x.toFixed(2)}%`);
    root.style.setProperty(`--blob-${blob.key}-y`, `${blob.y.toFixed(2)}%`);
  });
}

function tickDiffusion(now) {
  if (!lastDiffusionTime) lastDiffusionTime = now;
  const delta = Math.min(0.05, (now - lastDiffusionTime) / 1000);
  lastDiffusionTime = now;
  const motion = value("motion");

  if (motion > 0) {
    const speed = 3.5 + motion * 0.24;
    diffusionBlobs.forEach((blob) => {
      blob.x += blob.vx * speed * blob.speed * delta;
      blob.y += blob.vy * speed * blob.speed * delta;

      let hitX = 0;
      let hitY = 0;
      if (blob.x <= diffusionBounds.min) {
        blob.x = diffusionBounds.min;
        hitX = -1;
      } else if (blob.x >= diffusionBounds.max) {
        blob.x = diffusionBounds.max;
        hitX = 1;
      }

      if (blob.y <= diffusionBounds.min) {
        blob.y = diffusionBounds.min;
        hitY = -1;
      } else if (blob.y >= diffusionBounds.max) {
        blob.y = diffusionBounds.max;
        hitY = 1;
      }

      if (hitX || hitY) chooseBlobDirection(blob, hitX, hitY);
    });
    setBlobVars();
  }

  requestAnimationFrame(tickDiffusion);
}

function value(name) {
  return clamp(Number($(`[data-param="${name}"]`)?.value) || 0, 0, 100);
}

function setValue(name, next) {
  const clean = Math.round(clamp(Number(next) || 0, 0, 100));
  const range = $(`[data-param="${name}"]`);
  const input = $(`[data-param-input="${name}"]`);
  if (range) range.value = clean;
  if (input) input.value = clean;
}

function scaleValue() {
  return 0.7 + value("scale") * 0.006;
}

function update() {
  $("#previewTitle").textContent = $("#titleText").value || " ";
  $("#previewSubtitle").textContent = $("#subtitleText").value || " ";
  const glassOpacity = (100 - value("tint")) / 100;
  root.style.setProperty("--glass-blur", `${(value("blur") * 0.48).toFixed(1)}px`);
  root.style.setProperty("--glass-radius", `${(value("radius") * 0.5).toFixed(1)}px`);
  root.style.setProperty("--glass-tint", glassOpacity.toFixed(2));
  root.style.setProperty("--glass-presence", glassOpacity.toFixed(2));
  root.style.setProperty("--prompt-scale", scaleValue().toFixed(3));
  root.style.setProperty("--edge-light", (value("edgeLight") / 100).toFixed(2));
  root.style.setProperty("--edge-width", `${(value("edgeWidth") * 0.08).toFixed(1)}px`);
  root.style.setProperty("--edge-smooth", `${(4 + value("edgeSmooth") * 0.28).toFixed(1)}px`);
  root.style.setProperty("--diffusion-opacity", (value("diffusion") / 100).toFixed(2));
  root.style.setProperty("--diffusion-core", `${(8 + value("spread") * 0.16).toFixed(1)}%`);
  root.style.setProperty("--diffusion-edge", `${(24 + value("spread") * 0.42).toFixed(1)}%`);
  root.style.setProperty("--diffusion-blur", `${Math.max(5, 28 - value("detail") * 0.19).toFixed(1)}px`);
  root.style.setProperty("--diffusion-detail-size", `${Math.max(9, 42 - value("detail") * 0.33).toFixed(1)}px`);
  root.style.setProperty("--grain-opacity", (value("grain") / 100).toFixed(2));
  const motion = value("motion");
  const speed = motion === 0 ? 0 : 0.55 + Math.pow(motion / 100, 1.1) * 14;
  root.style.setProperty("--motion-state", motion === 0 ? "paused" : "running");
  root.style.setProperty("--motion-distance", `${(14 + motion * 0.72).toFixed(1)}px`);
  root.style.setProperty("--tint-duration", speed ? `${(26 / speed).toFixed(2)}s` : "1s");
  root.style.setProperty("--diffusion-duration", speed ? `${(30 / speed).toFixed(2)}s` : "1s");
  root.style.setProperty("--grain-duration", speed ? `${(11 / speed).toFixed(2)}s` : "1s");
  root.style.setProperty("--flat-bg-scale", Math.max(1, 1 + (value("panoZoom") - 50) * .01).toFixed(3));
  root.style.setProperty("--horizon-y", `${(50 - ((value("panoGround") - 50) / 50 * .42) * 50).toFixed(1)}%`);
  if (activePosition) requestAnimationFrame(() => placePreset(activePosition));
  requestAnimationFrame(syncCornerHandle);
  schedulePanoramaRender();
}

function zoomBackgroundWithWheel(event) {
  if (event.target.closest("#glassPrompt, #glassResizeHandle, #glassRadiusHandle")) return;
  event.preventDefault();
  const step = (event.deltaMode === 1 ? 6 : 4) * (event.shiftKey ? 2 : event.altKey ? .5 : 1);
  setValue("panoZoom", value("panoZoom") + (event.deltaY < 0 ? step : -step));
  update();
}

function dragPanoramaBackground() {
  let state = null;
  const ignore = "#glassPrompt, #glassResizeHandle, #glassRadiusHandle";
  captureArea.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !panoramaSource || !captureArea.classList.contains("panorama-mode") || event.target.closest(ignore)) return;
    event.preventDefault();
    const frame = captureArea.getBoundingClientRect();
    state = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      yaw: value("panoYaw"),
      pitch: value("panoPitch"),
      width: Math.max(1, frame.width),
      height: Math.max(1, frame.height),
    };
    captureArea.classList.add("background-rotating");
    try { captureArea.setPointerCapture(event.pointerId); } catch {}
  });
  window.addEventListener("pointermove", (event) => {
    if (state?.id !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    setValue("panoYaw", state.yaw - dx / state.width * 100);
    setValue("panoPitch", state.pitch - dy / state.height * 76);
    update();
  });
  const end = (event) => {
    if (state?.id !== event.pointerId) return;
    state = null;
    captureArea.classList.remove("background-rotating");
  };
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

function updateSeconds() {
  const seconds = clamp(Number($("#seconds").value) || 3, 0.2, 8);
  $("#seconds").value = seconds.toFixed(1);
  $("#secondsValue").textContent = seconds.toFixed(1);
}

function setPalette(name) {
  const [a, b, c] = palettes[name];
  root.style.setProperty("--diffusion-a", a);
  root.style.setProperty("--diffusion-b", b);
  root.style.setProperty("--diffusion-c", c);
  all("[data-palette]").forEach((button) => button.classList.toggle("active", button.dataset.palette === name));
}

function setEasing(name) {
  activeEasing = name;
  all("[data-easing]").forEach((button) => button.classList.toggle("active", button.dataset.easing === name));
}

function applyPreset(mode) {
  const preset = presets[mode];
  $("#seconds").value = preset.seconds;
  ["delay", "hold", "overshoot", "enterBlur", "enterDistance"].forEach((name) => setValue(name, preset[name]));
  setEasing(preset.easing);
  updateSeconds();
}

function durationMs() {
  return Math.round(clamp(Number($("#seconds").value) || 3, 0.2, 8) * 1000);
}

function easingCss() {
  return {
    standard: "cubic-bezier(.16,1,.3,1)",
    smooth: "cubic-bezier(.32,.72,0,1)",
    off: "linear",
    spring: "cubic-bezier(.18,1.35,.3,1)",
  }[activeEasing];
}

function ease(t) {
  if (activeEasing === "off") return t;
  if (activeEasing === "smooth") return 1 - Math.pow(1 - t, 4);
  if (activeEasing === "spring") {
    const c1 = 1.58;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }
  return 1 - Math.pow(1 - t, 3);
}

function keyframes() {
  const scale = scaleValue();
  const blur = value("enterBlur") * 0.2;
  const dist = value("enterDistance") * 0.9;
  const over = 1 + value("overshoot") * 0.0012;
  const final = `scale(${scale})`;
  const sx = Math.min(1, 0.9 + value("overshoot") * 0.0012);
  const map = {
    grow: [{ opacity: 0, transform: `scale(${scale * .58})`, filter: `blur(${blur}px)` }, { opacity: .74, transform: `scale(${scale * over})`, filter: `blur(${blur * .18}px)` }, { opacity: 1, transform: final, filter: "blur(0)" }],
    rise: [{ opacity: 0, transform: `translate3d(0,${dist}px,0) scale(${scale * .9})`, filter: `blur(${blur}px)` }, { opacity: .84, transform: `translate3d(0,${-dist * (over - 1)}px,0) scale(${scale * over})`, filter: `blur(${blur * .12}px)` }, { opacity: 1, transform: `translate3d(0,0,0) ${final}`, filter: "blur(0)" }],
    wipe: [{ opacity: 0, transformOrigin: "left center", transform: `scale(${scale * .98}) scaleX(.16)`, filter: `blur(${blur}px)` }, { opacity: .88, transformOrigin: "left center", transform: `scale(${scale * over}) scaleX(${sx})`, filter: `blur(${blur * .1}px)` }, { opacity: 1, transformOrigin: "left center", transform: final, filter: "blur(0)" }],
    fold: [{ opacity: 0, transformOrigin: "center top", transform: `translate3d(0,${-dist * .55}px,0) scale(${scale * .96}) scaleY(.18)`, filter: `blur(${blur}px)` }, { opacity: .92, transformOrigin: "center top", transform: `translate3d(0,${dist * .05}px,0) scale(${scale * over}) scaleY(${sx})`, filter: `blur(${blur * .1}px)` }, { opacity: 1, transformOrigin: "center top", transform: final, filter: "blur(0)" }],
  };
  return map[activeExpansion];
}

function play() {
  currentAnimation?.cancel();
  glass.style.clipPath = "none";
  if (!$("#animationToggle").checked) {
    show("展开动画已关闭");
    return;
  }
  currentAnimation = glass.animate(keyframes(), { duration: durationMs(), delay: value("delay") * 20, easing: easingCss() });
  currentAnimation.onfinish = () => {
    currentAnimation = null;
    glass.style.clipPath = "none";
  };
}

function show(text) {
  toast.textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1400);
}

function dragElement() {
  let state = null;
  let resizeState = null;
  let radiusState = null;
  const isPrimaryPointer = (event) => event.button === 0 || event.button === -1 || event.button == null;
  glass.addEventListener("pointerdown", (event) => {
    if (!isPrimaryPointer(event) || event.target.closest(".glass-radius-handle")) return;
    activePosition = null;
    all("[data-pos]").forEach((button) => button.classList.remove("active"));
    const frame = captureArea.getBoundingClientRect();
    const box = glass.getBoundingClientRect();
    state = { id: event.pointerId, ox: event.clientX - box.left, oy: event.clientY - box.top, w: box.width, h: box.height };
    glass.classList.add("dragging");
    try { glass.setPointerCapture(event.pointerId); } catch {}
    move(event, frame);
  });
  window.addEventListener("pointermove", (event) => {
    updateCornerProximity(event);
    if (state?.id === event.pointerId) move(event, captureArea.getBoundingClientRect());
    if (resizeState?.id === event.pointerId) resize(event, captureArea.getBoundingClientRect());
    if (radiusState?.id === event.pointerId) resizeRadius(event);
  });
  window.addEventListener("mousemove", updateCornerProximity);
  window.addEventListener("pointerup", (event) => { end(event); endResize(event); endRadius(event); });
  window.addEventListener("pointercancel", (event) => { end(event); endResize(event); endRadius(event); });
  window.addEventListener("blur", clearCornerMode);
  resizeHandle?.addEventListener("pointerdown", (event) => {
    if (!isPrimaryPointer(event) || event.target.closest(".glass-radius-handle")) return;
    event.preventDefault();
    event.stopPropagation();
    activePosition = null;
    all("[data-pos]").forEach((button) => button.classList.remove("active"));
    const frame = captureArea.getBoundingClientRect();
    const box = glass.getBoundingClientRect();
    resizeState = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: box.left - frame.left,
      top: box.top - frame.top,
      centerX: box.left - frame.left + box.width / 2,
      centerY: box.top - frame.top + box.height / 2,
      width: box.width,
      height: box.height,
      scale: scaleValue(),
      scaleParam: value("scale"),
      proportional: $("#proportionalScale")?.checked,
    };
    glass.classList.add("resizing");
    captureArea.classList.add("resizing");
    try { resizeHandle.setPointerCapture(event.pointerId); } catch {}
    resize(event, frame);
  });
  radiusHandle?.addEventListener("pointerdown", (event) => {
    if (!isPrimaryPointer(event)) return;
    event.preventDefault();
    event.stopPropagation();
    activePosition = null;
    all("[data-pos]").forEach((button) => button.classList.remove("active"));
    radiusState = { id: event.pointerId, startX: event.clientX, startY: event.clientY, startValue: value("radius") };
    glass.classList.add("radiusing");
    try { radiusHandle.setPointerCapture(event.pointerId); } catch {}
    resizeRadius(event);
  });
  function move(event, frame) {
    const left = clamp(event.clientX - frame.left - state.ox, 0, frame.width - state.w);
    const top = clamp(event.clientY - frame.top - state.oy, 0, frame.height - state.h);
    root.style.setProperty("--prompt-left", `${(left / frame.width * 100).toFixed(2)}%`);
    root.style.setProperty("--prompt-top", `${(top / frame.height * 100).toFixed(2)}%`);
    requestAnimationFrame(syncCornerHandle);
  }
  function resize(event, frame) {
    const dx = event.clientX - resizeState.startX;
    const dy = event.clientY - resizeState.startY;
    if (resizeState.proportional) {
      resizeProportionally(event, frame, dx, dy);
      return;
    }
    const minWidth = Math.min(230 * resizeState.scale, frame.width * .72);
    const minHeight = Math.min(112 * resizeState.scale, frame.height * .58);
    let left = resizeState.left;
    let top = resizeState.top;
    let width;
    let height;
    if (event.altKey) {
      const maxWidth = Math.max(minWidth, 2 * Math.min(resizeState.centerX, frame.width - resizeState.centerX));
      const maxHeight = Math.max(minHeight, 2 * Math.min(resizeState.centerY, frame.height - resizeState.centerY));
      width = clamp(resizeState.width + dx * 2, minWidth, maxWidth);
      height = clamp(resizeState.height + dy * 2, minHeight, maxHeight);
      left = resizeState.centerX - width / 2;
      top = resizeState.centerY - height / 2;
      root.style.setProperty("--prompt-left", `${(left / frame.width * 100).toFixed(2)}%`);
      root.style.setProperty("--prompt-top", `${(top / frame.height * 100).toFixed(2)}%`);
    } else {
      width = clamp(resizeState.width + dx, minWidth, Math.max(minWidth, frame.width - resizeState.left));
      height = clamp(resizeState.height + dy, minHeight, Math.max(minHeight, frame.height - resizeState.top));
    }
    root.style.setProperty("--prompt-width", `${(width / resizeState.scale).toFixed(1)}px`);
    root.style.setProperty("--prompt-height", `${(height / resizeState.scale).toFixed(1)}px`);
    requestAnimationFrame(syncCornerHandle);
  }
  function resizeProportionally(event, frame, dx, dy) {
    const nextValue = resizeState.scaleParam + (dx + dy) * .18;
    setValue("scale", nextValue);
    const nextScale = scaleValue();
    if (event.altKey) {
      const width = resizeState.width / resizeState.scale * nextScale;
      const height = resizeState.height / resizeState.scale * nextScale;
      const left = clamp(resizeState.centerX - width / 2, 0, Math.max(0, frame.width - width));
      const top = clamp(resizeState.centerY - height / 2, 0, Math.max(0, frame.height - height));
      root.style.setProperty("--prompt-left", `${(left / frame.width * 100).toFixed(2)}%`);
      root.style.setProperty("--prompt-top", `${(top / frame.height * 100).toFixed(2)}%`);
    }
    update();
  }
  function updateCornerProximity(event) {
    if (!resizeHandle || resizeState || radiusState) {
      setCornerMode(resizeState ? "size" : radiusState ? "radius" : null);
      return;
    }
    const sizeBox = resizeHandle.getBoundingClientRect();
    const radiusBox = radiusHandle?.getBoundingClientRect();
    const insideSize = event.clientX >= sizeBox.left - 12 && event.clientX <= sizeBox.right + 12 && event.clientY >= sizeBox.top - 12 && event.clientY <= sizeBox.bottom + 12;
    const insideRadius = radiusBox && event.clientX >= radiusBox.left - 16 && event.clientX <= radiusBox.right + 16 && event.clientY >= radiusBox.top - 16 && event.clientY <= radiusBox.bottom + 16;
    setCornerMode(insideRadius ? "radius" : insideSize ? "size" : null);
  }
  function setCornerMode(mode) {
    captureArea.classList.toggle("corner-size-hover", mode === "size");
    glass.classList.toggle("corner-radius-hover", mode === "radius");
  }
  function clearCornerMode() {
    captureArea.classList.remove("corner-size-hover");
    glass.classList.remove("corner-radius-hover");
  }
  function resizeRadius(event) {
    const inward = (radiusState.startX - event.clientX + radiusState.startY - event.clientY) / 2;
    setValue("radius", radiusState.startValue + inward * .55);
    update();
  }
  function end(event) {
    if (state?.id !== event.pointerId) return;
    state = null;
    glass.classList.remove("dragging");
  }
  function endResize(event) {
    if (resizeState?.id !== event.pointerId) return;
    resizeState = null;
    glass.classList.remove("resizing");
    captureArea.classList.remove("resizing");
    syncCornerHandle();
  }
  function endRadius(event) {
    if (radiusState?.id !== event.pointerId) return;
    radiusState = null;
    glass.classList.remove("radiusing");
  }
}

function syncCornerHandle() {
  if (!resizeHandle) return;
  const frame = captureArea.getBoundingClientRect();
  const box = glass.getBoundingClientRect();
  const handleSize = resizeHandle.offsetWidth || 44;
  const arcStart = handleSize - 6 - 14;
  const edgeGap = 0;
  const left = clamp(box.right - frame.left + edgeGap - arcStart, 4, Math.max(4, frame.width - handleSize - 4));
  const top = clamp(box.bottom - frame.top + edgeGap - arcStart, 4, Math.max(4, frame.height - handleSize - 4));
  root.style.setProperty("--corner-left", `${left.toFixed(1)}px`);
  root.style.setProperty("--corner-top", `${top.toFixed(1)}px`);
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.addEventListener("load", () => resolve(image), { once: true });
    image.addEventListener("error", () => reject(new Error("Image load failed")), { once: true });
    image.src = url;
  });
}

function preparePanoramaSource(image) {
  const maxWidth = 1024;
  const scale = Math.min(1, maxWidth / image.naturalWidth);
  const width = Math.max(2, Math.round(image.naturalWidth * scale));
  const height = Math.max(2, Math.round(image.naturalHeight * scale));
  const sourceCanvas = document.createElement("canvas");
  sourceCanvas.width = width;
  sourceCanvas.height = height;
  const sourceCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  sourceCtx.drawImage(image, 0, 0, width, height);
  panoramaSource = { width, height, data: sourceCtx.getImageData(0, 0, width, height).data };
}

async function applyPanoramaBackgroundUrl(url) {
  captureArea.style.setProperty("--custom-bg", `url("${url}")`);
  captureArea.classList.add("has-custom-bg");
  const image = await loadImage(url);
  preparePanoramaSource(image);
  captureArea.classList.add("panorama-mode");
  schedulePanoramaRender();
}

function clearPanorama() {
  panoramaSource = null;
  captureArea.classList.remove("panorama-mode");
  if (panoCtx && panoCanvas) panoCtx.clearRect(0, 0, panoCanvas.width, panoCanvas.height);
}

function sizePanoramaCanvas() {
  if (!panoCanvas) return [0, 0];
  const rect = captureArea.getBoundingClientRect();
  const aspect = rect.width / Math.max(1, rect.height);
  const width = Math.max(2, Math.round(Math.min(960, rect.width || 960)));
  const height = Math.max(2, Math.round(width / Math.max(.1, aspect)));
  if (panoCanvas.width !== width || panoCanvas.height !== height) {
    panoCanvas.width = width;
    panoCanvas.height = height;
  }
  return [width, height];
}

function schedulePanoramaRender() {
  if (!panoramaSource || !panoCtx || !panoCanvas) return;
  if (!panoramaRenderId) panoramaRenderId = requestAnimationFrame(renderPanorama);
}

function samplePanorama(source, u, v) {
  const x = ((Math.floor(u * source.width) % source.width) + source.width) % source.width;
  const y = Math.round(clamp(v * source.height, 0, source.height - 1));
  const index = (y * source.width + x) * 4;
  return [source.data[index], source.data[index + 1], source.data[index + 2]];
}

function colorGrade([r, g, b], saturation, exposure, shade) {
  const gray = r * .2126 + g * .7152 + b * .0722;
  const map = (channel) => clamp((gray + (channel - gray) * saturation) * exposure * shade, 0, 255);
  return [map(r), map(g), map(b)];
}

function renderPanorama() {
  panoramaRenderId = 0;
  if (!panoramaSource || !panoCtx || !panoCanvas) return;
  const [width, height] = sizePanoramaCanvas();
  const frame = panoCtx.createImageData(width, height);
  const out = frame.data;
  const aspect = width / height;
  const yaw = ((value("panoYaw") - 50) / 50) * Math.PI;
  const pitch = ((value("panoPitch") - 50) / 50) * Math.PI / 3;
  const fov = (94 - value("panoZoom") * .58) * Math.PI / 180;
  const tanFov = Math.tan(fov / 2);
  const curve = value("panoCurve") / 100;
  const ground = (value("panoGround") - 50) / 50 * .42;
  const exposure = .58 + value("panoExposure") * .018;
  const saturation = .34 + value("panoSaturation") * .016;
  const softness = value("panoSoftness") * .035;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  panoCanvas.style.filter = `blur(${softness.toFixed(2)}px)`;

  for (let y = 0; y < height; y++) {
    const py = 1 - (y + .5) / height * 2 - ground;
    for (let x = 0; x < width; x++) {
      const px = ((x + .5) / width * 2 - 1) * aspect;
      const lensX = px / aspect;
      const radius = Math.hypot(lensX, py);
      const warp = 1 + curve * radius * radius * .72;
      let dx = px * tanFov * warp;
      let dy = py * tanFov * warp;
      let dz = 1 - curve * radius * radius * .12;
      const length = Math.hypot(dx, dy, dz) || 1;
      dx /= length; dy /= length; dz /= length;

      const pitchedY = dy * cp - dz * sp;
      const pitchedZ = dy * sp + dz * cp;
      const rx = dx * cy + pitchedZ * sy;
      const rz = -dx * sy + pitchedZ * cy;
      const ry = clamp(pitchedY, -1, 1);
      const lon = Math.atan2(rx, rz);
      const lat = Math.asin(ry);
      const u = lon / (Math.PI * 2) + .5;
      const v = .5 - lat / Math.PI;
      const horizonGlow = Math.exp(-Math.pow(py * 3.1, 2)) * curve * 18;
      const shade = 1 - Math.min(.34, radius * radius * curve * .18);
      const [r, g, b] = colorGrade(samplePanorama(panoramaSource, u, v), saturation, exposure, shade);
      const index = (y * width + x) * 4;
      out[index] = clamp(r + horizonGlow, 0, 255);
      out[index + 1] = clamp(g + horizonGlow, 0, 255);
      out[index + 2] = clamp(b + horizonGlow, 0, 255);
      out[index + 3] = 255;
    }
  }
  panoCtx.putImageData(frame, 0, 0);
}

function placePreset(pos) {
  const frame = captureArea.getBoundingClientRect();
  const box = glass.getBoundingClientRect();
  const gap = Math.max(12, frame.width * 0.025);
  const targets = {
    tl: [gap, gap],
    tr: [frame.width - box.width - gap, gap],
    bl: [gap, frame.height - box.height - gap],
    br: [frame.width - box.width - gap, frame.height - box.height - gap],
  };
  const [rawLeft, rawTop] = targets[pos] || targets.tl;
  const left = clamp(rawLeft, 0, Math.max(0, frame.width - box.width));
  const top = clamp(rawTop, 0, Math.max(0, frame.height - box.height));
  root.style.setProperty("--prompt-left", `${(left / frame.width * 100).toFixed(2)}%`);
  root.style.setProperty("--prompt-top", `${(top / frame.height * 100).toFixed(2)}%`);
  requestAnimationFrame(syncCornerHandle);
}

function rounded(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function rgb(text) {
  return text.trim().split(/\s+/).map(Number);
}

function rgba(color, alpha) {
  return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}

function exportShape(progress) {
  if (!$("#animationToggle").checked) return { alpha: 1, scale: 1, sx: 1, sy: 1, x: 0, y: 0, origin: "center" };
  const e = ease(clamp(progress, 0, 1));
  const settle = progress > .98 ? 1 : Math.min(e * (1 + value("overshoot") * .0012), 1.08);
  const dist = value("enterDistance") * .9;
  return {
    grow: { alpha: progress, scale: .58 + settle * .42, sx: 1, sy: 1, x: 0, y: 0, origin: "center" },
    rise: { alpha: progress, scale: .9 + settle * .1, sx: 1, sy: 1, x: 0, y: (1 - e) * dist, origin: "center" },
    wipe: { alpha: Math.min(1, progress * 1.25), scale: .98 + settle * .02, sx: .16 + e * .84, sy: 1, x: 0, y: 0, origin: "left" },
    fold: { alpha: Math.min(1, progress * 1.25), scale: .96 + settle * .04, sx: 1, sy: .18 + e * .82, x: 0, y: (1 - e) * -dist * .55, origin: "top" },
  }[activeExpansion];
}

function drawFrame(ctx, canvas, progress, phase) {
  const colors = [rgb(getComputedStyle(root).getPropertyValue("--diffusion-a")), rgb(getComputedStyle(root).getPropertyValue("--diffusion-b")), rgb(getComputedStyle(root).getPropertyValue("--diffusion-c"))];
  const shape = exportShape(progress);
  const cw = 680, ch = 216, x = -cw / 2, y = -ch / 2;
  const radius = value("radius") * .9;
  const edge = value("edgeLight") / 100;
  const edgeWidth = value("edgeWidth") * .08;
  const smooth = value("edgeSmooth") / 100;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2 + shape.x, canvas.height / 2 + shape.y);
  ctx.scale(scaleValue() * shape.scale, scaleValue() * shape.scale);
  if (shape.origin === "left") { ctx.translate(x, 0); ctx.scale(shape.sx, 1); ctx.translate(-x, 0); }
  if (shape.origin === "top") { ctx.translate(0, y); ctx.scale(1, shape.sy); ctx.translate(0, -y); }
  ctx.globalAlpha = shape.alpha;
  ctx.shadowColor = "rgba(46,32,26,.24)";
  ctx.shadowBlur = 64; ctx.shadowOffsetY = 22;
  rounded(ctx, x, y, cw, ch, radius);
  const base = ctx.createLinearGradient(x, y, x + cw, y + ch);
  const mist = (100 - value("tint")) / 100;
  base.addColorStop(0, rgba(colors[0], mist * .22));
  base.addColorStop(.48, `rgba(255,255,255,${mist * .2})`);
  base.addColorStop(1, rgba(colors[2], mist * .2));
  ctx.fillStyle = base; ctx.fill();
  ctx.save(); rounded(ctx, x, y, cw, ch, radius); ctx.clip(); ctx.globalCompositeOperation = "screen";
  const drift = phase * Math.PI * 2;
  [[colors[0], .2 + Math.sin(drift) * .12, .34, 245, .52], [colors[1], .72 + Math.cos(drift * .8) * .12, .38, 235, .44], [colors[2], .5 + Math.sin(drift * 1.2) * .1, .78, 220, .38]].forEach(([color, px, py, size, alpha]) => {
    const g = ctx.createRadialGradient(x + cw * px, y + ch * py, 0, x + cw * px, y + ch * py, size);
    g.addColorStop(0, rgba(color, alpha * value("diffusion") / 100));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x + cw * px, y + ch * py, size, 0, Math.PI * 2); ctx.fill();
  });
  ctx.restore();
  if (edgeWidth > 0) {
    ctx.shadowColor = `rgba(255,255,255,${mist * edge * .18})`; ctx.shadowBlur = 10 + smooth * 28;
    rounded(ctx, x + edgeWidth / 2, y + edgeWidth / 2, cw - edgeWidth, ch - edgeWidth, Math.max(0, radius - edgeWidth / 2));
    ctx.strokeStyle = `rgba(255,255,255,${mist * (.04 + edge * .34)})`; ctx.lineWidth = edgeWidth; ctx.stroke();
  }
  ctx.shadowColor = "rgba(72,59,54,.34)"; ctx.shadowBlur = 18;
  ctx.fillStyle = "rgba(255,255,255,.92)"; ctx.font = "700 50px Inter, Arial, sans-serif"; ctx.fillText($("#titleText").value || " ", x + 64, y + 88);
  ctx.fillStyle = "rgba(255,255,255,.76)"; ctx.font = "600 27px Inter, Arial, sans-serif"; ctx.fillText($("#subtitleText").value || " ", x + 64, y + 148);
  ctx.restore();
}

function canvasBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function download(blob, name) {
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(blob);
  exportLink.href = lastUrl;
  exportLink.download = name;
  exportLink.hidden = false;
  exportLink.click();
}

function makeCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = 900; canvas.height = 360;
  return canvas;
}

function totalMs() {
  return $("#animationToggle").checked ? value("delay") * 20 + durationMs() + value("hold") * 20 : 1000;
}

function progressAt(elapsed, total) {
  const delay = value("delay") * 20;
  if (!$("#animationToggle").checked) return 1;
  if (elapsed <= delay) return 0;
  if (elapsed >= total - value("hold") * 20) return 1;
  return clamp((elapsed - delay) / durationMs(), 0, 1);
}

async function exportImage(event) {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    if (activeExport === "single") {
      const canvas = makeCanvas();
      drawFrame(canvas.getContext("2d", { alpha: true }), canvas, 1, 1);
      download(await canvasBlob(canvas), "glass-prompt.png");
      show("透明PNG已导出");
    } else {
      const fps = Number($("#fps").value);
      const total = totalMs();
      const frames = Math.max(2, Math.ceil(total / 1000 * fps));
      const canvas = makeCanvas(), ctx = canvas.getContext("2d", { alpha: true });
      const files = [];
      for (let i = 0; i < frames; i++) {
        const elapsed = i / Math.max(1, frames - 1) * total;
        drawFrame(ctx, canvas, progressAt(elapsed, total), i / Math.max(1, frames - 1));
        files.push({ name: `glass_frame_${String(i).padStart(4, "0")}.png`, blob: await canvasBlob(canvas) });
      }
      download(await zip(files), "glass-prompt-png-sequence.zip");
      show("PNG序列已导出");
    }
  } catch (error) {
    console.error(error); show("图片导出失败");
  } finally { button.disabled = false; }
}

async function exportVideo(event) {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const fps = Number($("#fps").value);
    const total = totalMs();
    const count = Math.max(2, Math.ceil(total / 1000 * fps));
    const canvas = makeCanvas(), ctx = canvas.getContext("2d", { alpha: true, willReadFrequently: true });
    const frames = [];
    for (let i = 0; i < count; i++) {
      const elapsed = i / Math.max(1, count - 1) * total;
      drawFrame(ctx, canvas, progressAt(elapsed, total), i / Math.max(1, count - 1));
      frames.push(toBgra(ctx.getImageData(0, 0, canvas.width, canvas.height).data));
    }
    download(new Blob([avi(frames, canvas.width, canvas.height, fps)], { type: "video/avi" }), "glass-prompt-transparent.avi");
    show("透明AVI已导出");
  } catch (error) {
    console.error(error); show("视频导出失败");
  } finally { button.disabled = false; }
}

function toBgra(rgba) {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) { out[i] = rgba[i + 2]; out[i + 1] = rgba[i + 1]; out[i + 2] = rgba[i]; out[i + 3] = rgba[i + 3]; }
  return out;
}

function bytes(text) { return Uint8Array.from(text, (char) => char.charCodeAt(0)); }
function join(parts) { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; parts.forEach((p) => { out.set(p, o); o += p.length; }); return out; }
function chunk(id, data) { const out = new Uint8Array(8 + data.length + data.length % 2); const view = new DataView(out.buffer); out.set(bytes(id), 0); view.setUint32(4, data.length, true); out.set(data, 8); return out; }
function list(type, chunks) { const body = join(chunks); const out = new Uint8Array(12 + body.length); const view = new DataView(out.buffer); out.set(bytes("LIST"), 0); view.setUint32(4, 4 + body.length, true); out.set(bytes(type), 8); out.set(body, 12); return out; }

function avi(frames, width, height, fps) {
  const size = width * height * 4;
  const avih = new Uint8Array(56), a = new DataView(avih.buffer);
  [Math.round(1e6 / fps), size * fps, 0, 0x10, frames.length, 0, 1, size, width, height, 0, 0, 0, 0].forEach((v, i) => a.setUint32(i * 4, v >>> 0, true));
  const strh = new Uint8Array(64), s = new DataView(strh.buffer);
  strh.set(bytes("vids"), 0); strh.set(bytes("DIB "), 4); s.setUint32(20, 1, true); s.setUint32(24, fps, true); s.setUint32(32, frames.length, true); s.setUint32(36, size, true); s.setUint32(40, 0xffffffff, true); s.setInt32(56, width, true); s.setInt32(60, height, true);
  const strf = new Uint8Array(40), f = new DataView(strf.buffer);
  f.setUint32(0, 40, true); f.setInt32(4, width, true); f.setInt32(8, -height, true); f.setUint16(12, 1, true); f.setUint16(14, 32, true); f.setUint32(20, size, true);
  const chunks = frames.map((frame) => chunk("00db", frame));
  const idx = new Uint8Array(frames.length * 16), iv = new DataView(idx.buffer);
  let offset = 4;
  chunks.forEach((part, i) => { idx.set(bytes("00db"), i * 16); iv.setUint32(i * 16 + 4, 0x10, true); iv.setUint32(i * 16 + 8, offset, true); iv.setUint32(i * 16 + 12, size, true); offset += part.length; });
  const body = join([bytes("AVI "), list("hdrl", [chunk("avih", avih), list("strl", [chunk("strh", strh), chunk("strf", strf)])]), list("movi", chunks), chunk("idx1", idx)]);
  const riff = new Uint8Array(8 + body.length), rv = new DataView(riff.buffer);
  riff.set(bytes("RIFF"), 0); rv.setUint32(4, body.length, true); riff.set(body, 8); return riff;
}

let table;
function crc32(data) {
  if (!table) {
    table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[i] = c >>> 0; }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function zip(files) {
  const encoder = new TextEncoder(), locals = [], centrals = [];
  let offset = 0;
  for (const file of files) {
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const name = encoder.encode(file.name), crc = crc32(data);
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); local.set(name, 30);
    locals.push(local, data);
    const central = new Uint8Array(46 + name.length), cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); central.set(name, 46);
    centrals.push(central); offset += local.length + data.length;
  }
  const centralSize = centrals.reduce((n, p) => n + p.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  return new Blob([...locals, ...centrals, end], { type: "application/zip" });
}

function cssSnippet() {
  const presence = getComputedStyle(root).getPropertyValue("--glass-presence").trim();
  const edge = getComputedStyle(root).getPropertyValue("--edge-light").trim();
  const edgeWidth = getComputedStyle(root).getPropertyValue("--edge-width").trim();
  const promptWidth = getComputedStyle(root).getPropertyValue("--prompt-width").trim();
  const promptHeight = getComputedStyle(root).getPropertyValue("--prompt-height").trim();
  return `.glass-prompt{--glass-presence:${presence};--edge-light:${edge};--edge-width:${edgeWidth};width:min(${promptWidth},calc(100% - 24px));min-height:${promptHeight};border:var(--edge-width) solid rgba(255,255,255,calc(var(--glass-presence)*var(--edge-light)*.39));border-radius:${getComputedStyle(root).getPropertyValue("--glass-radius").trim()};background:rgba(255,255,255,calc(var(--glass-presence)*.16));backdrop-filter:blur(${getComputedStyle(root).getPropertyValue("--glass-blur").trim()}) saturate(1.24);box-shadow:inset 0 1px 0 rgba(255,255,255,calc(var(--glass-presence)*var(--edge-light)*.45)),inset 0 0 ${getComputedStyle(root).getPropertyValue("--edge-smooth").trim()} rgba(255,255,255,calc(var(--glass-presence)*var(--edge-light)*.22)),0 24px 80px rgba(46,32,26,.24)}`;
}

function isHdrFile(file) {
  return /\.hdr$/i.test(file.name);
}

function isExrFile(file) {
  return /\.exr$/i.test(file.name);
}

function readAsciiLine(bytes, cursor) {
  let end = cursor;
  while (end < bytes.length && bytes[end] !== 10) end++;
  const line = new TextDecoder("ascii").decode(bytes.subarray(cursor, bytes[end - 1] === 13 ? end - 1 : end));
  return { line, next: end + 1 };
}

function decodeHdrPixels(bytes, offset, width, height) {
  const pixels = new Uint8Array(width * height * 4);
  let cursor = offset;
  const scanline = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (width < 8 || width > 0x7fff || bytes[cursor] !== 2 || bytes[cursor + 1] !== 2) {
      pixels.set(bytes.subarray(cursor, cursor + (width * height * 4)), 0);
      return pixels;
    }
    const scanWidth = (bytes[cursor + 2] << 8) | bytes[cursor + 3];
    cursor += 4;
    if (scanWidth !== width) throw new Error("HDR scanline width mismatch");
    for (let channel = 0; channel < 4; channel++) {
      let x = 0;
      while (x < width) {
        const code = bytes[cursor++];
        if (!code) throw new Error("Invalid HDR RLE data");
        if (code > 128) {
          const count = code - 128;
          if (x + count > width) throw new Error("Invalid HDR RLE run");
          const value = bytes[cursor++];
          scanline.fill(value, channel * width + x, channel * width + x + count);
          x += count;
        } else {
          if (x + code > width) throw new Error("Invalid HDR RLE literals");
          scanline.set(bytes.subarray(cursor, cursor + code), channel * width + x);
          cursor += code;
          x += code;
        }
      }
    }
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      const target = row + x * 4;
      pixels[target] = scanline[x];
      pixels[target + 1] = scanline[width + x];
      pixels[target + 2] = scanline[width * 2 + x];
      pixels[target + 3] = scanline[width * 3 + x];
    }
  }
  return pixels;
}

function rgbeToRgb(r, g, b, e) {
  if (!e) return [0, 0, 0];
  const scale = Math.pow(2, e - 136);
  return [r * scale, g * scale, b * scale];
}

function toneMapHdrToDataUrl({ width, height, pixels, flipX, flipY }) {
  let logSum = 0, count = 0;
  const total = width * height;
  const step = Math.max(1, Math.floor(total / 180000));
  for (let i = 0; i < total; i += step) {
    const p = i * 4;
    const [r, g, b] = rgbeToRgb(pixels[p], pixels[p + 1], pixels[p + 2], pixels[p + 3]);
    const lum = .2126 * r + .7152 * g + .0722 * b;
    logSum += Math.log(1e-4 + lum);
    count++;
  }
  const exposure = .48 / Math.max(1e-4, Math.exp(logSum / Math.max(1, count)));
  const maxSide = 2048;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(outW, outH);
  for (let y = 0; y < outH; y++) {
    const sy = flipY ? height - 1 - Math.min(height - 1, Math.floor(y / scale)) : Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < outW; x++) {
      const sx = flipX ? width - 1 - Math.min(width - 1, Math.floor(x / scale)) : Math.min(width - 1, Math.floor(x / scale));
      const source = (sy * width + sx) * 4;
      const target = (y * outW + x) * 4;
      const [r, g, b] = rgbeToRgb(pixels[source], pixels[source + 1], pixels[source + 2], pixels[source + 3]);
      image.data[target] = Math.round(Math.pow(1 - Math.exp(-r * exposure), 1 / 2.2) * 255);
      image.data[target + 1] = Math.round(Math.pow(1 - Math.exp(-g * exposure), 1 / 2.2) * 255);
      image.data[target + 2] = Math.round(Math.pow(1 - Math.exp(-b * exposure), 1 / 2.2) * 255);
      image.data[target + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

function toneMapLinearToDataUrl({ width, height, data, format }, { flipY = false } = {}) {
  const channels = format === 1028 ? 1 : 4;
  let logSum = 0, count = 0;
  const total = width * height;
  const step = Math.max(1, Math.floor(total / 180000));
  for (let i = 0; i < total; i += step) {
    const p = i * channels;
    const r = data[p] || 0;
    const g = channels === 1 ? r : data[p + 1] || 0;
    const b = channels === 1 ? r : data[p + 2] || 0;
    const lum = Math.max(0, .2126 * r + .7152 * g + .0722 * b);
    logSum += Math.log(1e-4 + lum);
    count++;
  }
  const exposure = .48 / Math.max(1e-4, Math.exp(logSum / Math.max(1, count)));
  const maxSide = 2048;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(outW, outH);
  const map = (value) => {
    const mapped = Math.pow(1 - Math.exp(-Math.max(0, value) * exposure), 1 / 2.2) * 255;
    return Number.isFinite(mapped) ? Math.round(mapped) : 0;
  };
  for (let y = 0; y < outH; y++) {
    const sourceY = Math.min(height - 1, Math.floor(y / scale));
    const sy = flipY ? height - 1 - sourceY : sourceY;
    for (let x = 0; x < outW; x++) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      const source = (sy * width + sx) * channels;
      const target = (y * outW + x) * 4;
      const r = data[source] || 0;
      const g = channels === 1 ? r : data[source + 1] || 0;
      const b = channels === 1 ? r : data[source + 2] || 0;
      image.data[target] = map(r);
      image.data[target + 1] = map(g);
      image.data[target + 2] = map(b);
      image.data[target + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

async function hdrToDataUrl(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let cursor = 0, sizeMatch = null;
  while (cursor < bytes.length) {
    const read = readAsciiLine(bytes, cursor);
    cursor = read.next;
    sizeMatch = read.line.match(/^([+-])Y\s+(\d+)\s+([+-])X\s+(\d+)$/);
    if (sizeMatch) break;
  }
  if (!sizeMatch) throw new Error("Invalid HDR header");
  const height = Number(sizeMatch[2]);
  const width = Number(sizeMatch[4]);
  const pixels = decodeHdrPixels(bytes, cursor, width, height);
  return toneMapHdrToDataUrl({ width, height, pixels, flipY: sizeMatch[1] === "+", flipX: sizeMatch[3] === "-" });
}

async function exrToDataUrl(file) {
  const FloatType = 1015;
  const parseExr = await loadParseExr();
  const image = parseExr(await file.arrayBuffer(), FloatType);
  return toneMapLinearToDataUrl(image, { flipY: true });
}

function applyBackgroundUrl(url) {
  clearPanorama();
  captureArea.style.setProperty("--custom-bg", `url("${url}")`);
  captureArea.classList.add("has-custom-bg");
}

function setBuiltInHdriActive(activeButton) {
  all("[data-hdri]").forEach((button) => button.classList.toggle("active", button === activeButton));
}

function requestBlob(url) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "blob";
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
      else reject(new Error(`HDRI ${xhr.status}`));
    });
    xhr.addEventListener("error", () => reject(new Error("HDRI request failed")));
    xhr.send();
  });
}

function blobToArrayBuffer(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(reader.error || new Error("Blob read failed")));
    reader.readAsArrayBuffer(blob);
  });
}

async function loadBuiltInHdri(button) {
  const fileName = button.dataset.hdri;
  const label = button.textContent.trim();
  all("[data-hdri]").forEach((item) => { item.disabled = true; item.classList.toggle("loading", item === button); });
  show(`${label} HDRI处理中`);
  try {
    const blob = await requestBlob(`./HDRI/${fileName}`);
    const file = { name: fileName, type: fileName.endsWith(".exr") ? "image/x-exr" : "image/vnd.radiance", arrayBuffer: () => blobToArrayBuffer(blob) };
    await applyPanoramaBackgroundUrl(isExrFile(file) ? await exrToDataUrl(file) : await hdrToDataUrl(file));
    if (backgroundInput) backgroundInput.value = "";
    setBuiltInHdriActive(button);
    show(`${label}已应用`);
  } catch (error) {
    console.error(error);
    show("内置HDRI加载失败");
  } finally {
    all("[data-hdri]").forEach((item) => { item.disabled = false; item.classList.remove("loading"); });
  }
}

async function importBackground(file) {
  if (!file) return;
  setBuiltInHdriActive(null);
  if (isExrFile(file)) {
    show("EXR处理中");
    try {
      await applyPanoramaBackgroundUrl(await exrToDataUrl(file));
      show("EXR已导入");
    } catch {
      show("EXR解析失败");
    }
    return;
  }
  if (isHdrFile(file)) {
    show("HDRI处理中");
    try {
      await applyPanoramaBackgroundUrl(await hdrToDataUrl(file));
      show("HDRI已导入");
    } catch {
      show("HDRI解析失败");
    }
    return;
  }
  if (!file.type.startsWith("image/")) {
    show("请选择图片或.hdr文件");
    return;
  }
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    applyBackgroundUrl(reader.result);
    show("背景已导入");
  });
  reader.addEventListener("error", () => show("导入失败"));
  reader.readAsDataURL(file);
}

function resetBackground() {
  clearPanorama();
  captureArea.style.removeProperty("--custom-bg");
  captureArea.classList.remove("has-custom-bg");
  setBuiltInHdriActive(null);
  if (backgroundInput) backgroundInput.value = "";
  show("背景已重置");
}

all("[data-param]").forEach((range) => range.addEventListener("input", () => { setValue(range.dataset.param, range.value); update(); }));
document.addEventListener("input", (event) => {
  if (event.target.matches("[data-param-input]")) { setValue(event.target.dataset.paramInput, event.target.value); update(); }
  if (event.target.id === "titleText" || event.target.id === "subtitleText") update();
});
document.addEventListener("focusin", (event) => {
  if (event.target.matches("[data-param-input]")) {
    event.target.removeAttribute("readonly");
    event.target.select();
  }
});
document.addEventListener("focusout", (event) => {
  if (event.target.matches("[data-param-input]")) {
    setValue(event.target.dataset.paramInput, event.target.value);
    event.target.setAttribute("readonly", "");
    update();
  }
});
$("#seconds").addEventListener("input", updateSeconds);
$("#fps").addEventListener("input", () => { $("#fpsNumber").value = $("#fps").value; $("#fpsValue").textContent = $("#fps").value; });
$("#fpsNumber").addEventListener("input", () => { $("#fps").value = clamp(Number($("#fpsNumber").value) || 18, 8, 30); $("#fpsValue").textContent = $("#fps").value; });
all("[data-palette]").forEach((button) => button.addEventListener("click", () => setPalette(button.dataset.palette)));
all("[data-expand]").forEach((button) => button.addEventListener("click", () => {
  const nextExpansion = button.dataset.expand;
  const keepEditedParams = nextExpansion === activeExpansion;
  all("[data-expand]").forEach((b) => b.classList.remove("active"));
  button.classList.add("active");
  activeExpansion = nextExpansion;
  if (!keepEditedParams) applyPreset(activeExpansion);
  play();
}));
all("[data-easing]").forEach((button) => button.addEventListener("click", () => { setEasing(button.dataset.easing); play(); }));
all("[data-export]").forEach((button) => button.addEventListener("click", () => { all("[data-export]").forEach((b) => b.classList.remove("active")); button.classList.add("active"); activeExport = button.dataset.export; }));
all("[data-pos]").forEach((button) => button.addEventListener("click", () => {
  activePosition = button.dataset.pos;
  all("[data-pos]").forEach((item) => item.classList.toggle("active", item === button));
  placePreset(activePosition);
}));
all("[data-hdri]").forEach((button) => button.addEventListener("click", () => loadBuiltInHdri(button)));
$("#exportImage").addEventListener("click", exportImage);
$("#exportVideo").addEventListener("click", exportVideo);
backgroundInput?.addEventListener("change", () => importBackground(backgroundInput.files?.[0]));
$("#resetBackground").addEventListener("click", resetBackground);
captureArea.addEventListener("wheel", zoomBackgroundWithWheel, { passive: false });
$("#copyCss").addEventListener("click", async () => { try { await navigator.clipboard.writeText(cssSnippet()); show("CSS已复制"); } catch { show("复制失败"); } });
window.addEventListener("resize", () => {
  if (activePosition) placePreset(activePosition);
  requestAnimationFrame(syncCornerHandle);
  schedulePanoramaRender();
});
$("#randomize").addEventListener("click", () => {
  Object.keys(config).forEach((name) => setValue(name, Math.floor(20 + Math.random() * 70)));
  ["delay", "hold", "overshoot", "enterBlur", "enterDistance"].forEach((name) => setValue(name, presets[activeExpansion][name]));
  setPalette(Object.keys(palettes)[Math.floor(Math.random() * 4)]);
  update(); play();
});

setPalette("aurora");
applyPreset("grow");
update();
syncCornerHandle();
setBlobVars();
requestAnimationFrame(tickDiffusion);
dragElement();
dragPanoramaBackground();
