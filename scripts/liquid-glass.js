import { vertexShaderSource, fragmentShaderSource } from './liquid-glass-shaders.js';

// Ported directly from MyBlog assets/js/liquid-glass.js to sample NJU-Hub's live
// pastel / seasonal CSS gradient tokens (--nju-gradient-a / b / c).
const preset = Object.freeze({
  edge: 12, strength: 46, tintAlpha: 0.10, frost: 1, chromatic: 9,
  top: [-14, 21, 60, 0], bottom: [31, -15, 48, 0.27]
});

function start() {
  window.NjuLiquidGlass?.destroy();
  const listeners = new AbortController();
  const contrast = matchMedia('(prefers-contrast: more)');
  const forced = matchMedia('(forced-colors: active)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const source = document.createElement('canvas');
  const theme = document.createElement('canvas');
  const themeContext = theme.getContext('2d');
  const layers = new Map();
  const selector = '[data-liquid-glass]';
  let gl, program, buffer, texture, uniforms;
  let frame = 0, frames = 0, backgroundUpdates = 0, dirtyBackground = true;
  let failed = false, lost = false, destroyed = false, suspended = false;
  let needsDiscovery = true, painted = 0, batches = 0;

  const blocked = () => contrast.matches || forced.matches;
  const listen = (target, event, callback, options = {}) => (
    target.addEventListener(event, callback, { ...options, signal: listeners.signal })
  );

  function fallback(state) {
    layers.forEach(layer => { layer.target.dataset.glassState = state; release(layer); });
  }
  function fail(error) {
    failed = true;
    fallback('fallback');
    console.warn('[liquid-glass] Using CSS material:', error);
  }
  function schedule() {
    if (!frame && !destroyed && !suspended && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function backgroundChanged() {
    dirtyBackground = true;
    schedule();
  }
  function release(layer) {
    if (layer.canvas.width || layer.canvas.height) layer.canvas.width = layer.canvas.height = 0;
  }
  function discover() {
    needsDiscovery = false;
    for (const [target, layer] of layers) {
      if (target.isConnected && target.matches(selector)) continue;
      visibility.unobserve(target);
      resize.unobserve(target);
      layer.canvas.remove();
      release(layer);
      delete target.dataset.glassState;
      layers.delete(target);
    }
    document.querySelectorAll(selector).forEach(target => {
      const known = layers.get(target);
      if (known) {
        if (known.canvas.parentNode !== target) target.prepend(known.canvas);
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.className = 'liquid-glass-layer';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = canvas.height = 0;
      target.prepend(canvas);
      layers.set(target, { target, canvas, context: canvas.getContext('2d'), intersecting: false });
      visibility.observe(target);
      resize.observe(target);
    });
  }
  function compile(type, code) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(log || 'Shader compilation failed');
    }
    return shader;
  }
  function initialize() {
    gl ||= source.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl || !themeContext || [...layers.values()].some(layer => !layer.context)) {
      throw new Error('Canvas rendering is unavailable');
    }
    program = gl.createProgram();
    const shaders = [];
    try {
      shaders.push(compile(gl.VERTEX_SHADER, vertexShaderSource));
      shaders.push(compile(gl.FRAGMENT_SHADER, fragmentShaderSource));
      shaders.forEach(shader => gl.attachShader(program, shader));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    } finally {
      shaders.forEach(shader => gl.deleteShader(shader));
    }
    gl.useProgram(program);
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    uniforms = Object.fromEntries(
      ['background', 'viewport', 'origin', 'size', 'clipOffset', 'clipSize', 'opticalWeight', 'radius', 'scale', 'edge', 'strength', 'tintAlpha', 'frost', 'chromatic', 'top', 'bottom']
        .map(name => [name, gl.getUniformLocation(program, `u_${name}`)])
    );
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(uniforms.background, 0);
    ['edge', 'strength', 'tintAlpha', 'frost', 'chromatic'].forEach(name => gl.uniform1f(uniforms[name], preset[name]));
    gl.uniform4fv(uniforms.top, preset.top);
    gl.uniform4fv(uniforms.bottom, preset.bottom);
    dirtyBackground = true;
  }

  function paintBackground() {
    const width = Math.max(1, innerWidth), height = Math.max(1, innerHeight);
    const limit = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const scale = Math.min(1, limit / Math.max(width, height));
    theme.width = Math.max(1, Math.round(width * scale));
    theme.height = Math.max(1, Math.round(height * scale));
    themeContext.setTransform(theme.width / width, 0, 0, theme.height / height, 0, 0);

    const probe = document.createElement('span');
    probe.dataset.glassProbe = '';
    probe.hidden = true;
    document.body.append(probe);
    const swatch = document.createElement('canvas');
    swatch.width = swatch.height = 1;
    const swatchContext = swatch.getContext('2d', { willReadFrequently: true });
    const resolveColor = (value, fallback) => {
      probe.style.color = value || fallback;
      const computed = getComputedStyle(probe).color;
      return computed || fallback;
    };
    try {
      const rootStyle = getComputedStyle(document.documentElement);
      const seasonal = document.documentElement.dataset.njuSeasonalEnabled === 'true';
      const tones = ['a', 'b', 'c'].map((key, idx) => {
        const seasonalVal = seasonal ? rootStyle.getPropertyValue(`--nju-seasonal-${key}`).trim() : '';
        const globalVal = rootStyle.getPropertyValue(`--nju-global-gradient-${key}`).trim();
        const fallback = ['#d9f4ff', '#f5dcf4', '#e4d9ff'][idx];
        return resolveColor(seasonalVal || globalVal || fallback, fallback);
      });
      const halfLine = (width + height) / 4;
      const gradient = themeContext.createLinearGradient(
        width / 2 - halfLine, height / 2 - halfLine,
        width / 2 + halfLine, height / 2 + halfLine
      );
      const oklch = CSS.supports('background', 'linear-gradient(135deg in oklch, red, blue)');
      const stops = [0, 0.54, 1];
      for (let segment = 0; segment < 2; segment++) {
        for (let step = 0; step <= 24; step++) {
          const t = step / 24;
          gradient.addColorStop(
            stops[segment] + (stops[segment + 1] - stops[segment]) * t,
            resolveColor(`color-mix(in ${oklch ? 'oklch' : 'srgb'}, ${tones[segment]} ${(1 - t) * 100}%, ${tones[segment + 1]})`, tones[segment])
          );
        }
      }
      themeContext.fillStyle = gradient;
      themeContext.fillRect(0, 0, width, height);

      // Soft wash and corner glow matching scripts/material-global.css
      themeContext.fillStyle = 'rgba(249, 249, 255, .26)';
      themeContext.fillRect(0, 0, width, height);

      [[0.10, 0.08, 0.48, 'rgba(255, 255, 255, .30)'], [0.92, 0.92, 0.46, 'rgba(26, 27, 33, .08)']].forEach(([x, y, stop, tone]) => {
        const cx = x * width, cy = y * height;
        const radius = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy)) * stop;
        const radial = themeContext.createRadialGradient(cx, cy, 0, cx, cy, radius);
        swatchContext.clearRect(0, 0, 1, 1);
        swatchContext.fillStyle = tone;
        swatchContext.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = swatchContext.getImageData(0, 0, 1, 1).data;
        radial.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${a / 255})`);
        radial.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        themeContext.fillStyle = radial;
        themeContext.fillRect(0, 0, width, height);
      });
    } finally {
      probe.remove();
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, theme);
    gl.uniform2f(uniforms.viewport, width, height);
    backgroundUpdates++;
    dirtyBackground = false;
  }

  function draw() {
    frame = 0;
    if (destroyed || suspended || document.hidden) return;
    if (needsDiscovery) discover();
    if (blocked()) { fallback('accessible'); return; }
    if (failed || lost) { fallback('fallback'); return; }
    try {
      if (!program) initialize();
      if (dirtyBackground) paintBackground();
      const styles = new Map(), rectangles = new Map(), motionNodes = new Set();
      const styleOf = node => { if (!styles.has(node)) styles.set(node, getComputedStyle(node)); return styles.get(node); };
      const rectOf = node => { if (!rectangles.has(node)) rectangles.set(node, node.getBoundingClientRect()); return rectangles.get(node); };
      const visible = [...layers.values()].flatMap(layer => {
        const { target } = layer;
        if (!layer.intersecting) { release(layer); target.dataset.glassState = 'offscreen'; return []; }
        const rect = target.getBoundingClientRect();
        const style = styleOf(target);
        let left = Math.max(0, rect.left), top = Math.max(0, rect.top);
        let right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom);
        let hidden = !rect.width || !rect.height;
        for (let node = target; node; node = node.parentElement) {
          motionNodes.add(node);
          const nodeStyle = styleOf(node);
          if (nodeStyle.display === 'none' || nodeStyle.visibility === 'hidden' || Number(nodeStyle.opacity) === 0) hidden = true;
          if (node === target) continue;
          const bounds = rectOf(node);
          const sx = node.offsetWidth ? bounds.width / node.offsetWidth : 1;
          const sy = node.offsetHeight ? bounds.height / node.offsetHeight : 1;
          if (/(auto|scroll|hidden|clip)/.test(nodeStyle.overflowX)) {
            left = Math.max(left, bounds.left + node.clientLeft * sx);
            right = Math.min(right, bounds.left + (node.clientLeft + node.clientWidth) * sx);
          }
          if (/(auto|scroll|hidden|clip)/.test(nodeStyle.overflowY)) {
            top = Math.max(top, bounds.top + node.clientTop * sy);
            bottom = Math.min(bottom, bounds.top + (node.clientTop + node.clientHeight) * sy);
          }
        }
        const width = target.clientWidth, height = target.clientHeight;
        if (hidden || right <= left || bottom <= top || !width || !height) {
          release(layer); target.dataset.glassState = 'hidden'; return [];
        }
        const scaleX = rect.width / target.offsetWidth, scaleY = rect.height / target.offsetHeight;
        const originX = rect.left + target.clientLeft * scaleX, originY = rect.top + target.clientTop * scaleY;
        left = Math.max(left, originX); top = Math.max(top, originY);
        right = Math.min(right, originX + width * scaleX); bottom = Math.min(bottom, originY + height * scaleY);
        if (right <= left || bottom <= top) { release(layer); return []; }
        return [{ ...layer, style, width, height, scaleX, scaleY, originX, originY,
          clipX: left - originX, clipY: top - originY, clipWidth: right - left, clipHeight: bottom - top }];
      });
      const active = !reduced.matches && [...motionNodes].some(node => node.getAnimations().some(animation => ['running', 'pending'].includes(animation.playState)));
      painted = visible.length; batches = 0;
      const limit = Math.min(2048, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE));
      const area = visible.reduce((sum, layer) => sum + layer.clipWidth * layer.clipHeight / layer.scaleX / layer.scaleY, 0);
      const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(6 * 1024 * 1024 / Math.max(1, area)));
      visible.forEach(layer => {
        const w = layer.clipWidth / layer.scaleX, h = layer.clipHeight / layer.scaleY;
        const density = Math.min(ratio, limit / w, limit / h);
        layer.pixelWidth = Math.max(1, Math.min(limit, Math.ceil(w * density)));
        layer.pixelHeight = Math.max(1, Math.min(limit, Math.ceil(h * density)));
      });
      let batch = [], batchHeight = 0;
      for (const layer of visible) {
        if (batchHeight + layer.pixelHeight > limit) { paintBatch(batch); batch = []; batchHeight = 0; }
        batch.push(layer); batchHeight += layer.pixelHeight;
      }
      if (batch.length) paintBatch(batch);
      frames++;
      if (active) schedule();
    } catch (error) { fail(error); }
  }

  function paintBatch(batch) {
    const atlasWidth = Math.max(...batch.map(layer => layer.pixelWidth));
    const atlasHeight = batch.reduce((sum, layer) => sum + layer.pixelHeight, 0);
    if (source.width !== atlasWidth) source.width = atlasWidth;
    if (source.height !== atlasHeight) source.height = atlasHeight;
    gl.clear(gl.COLOR_BUFFER_BIT);
    let y = 0;
    for (const layer of batch) {
      const { target, style, width, height, scaleX, scaleY, originX, originY, clipX, clipY, clipWidth, clipHeight, pixelWidth, pixelHeight } = layer;
      gl.viewport(0, y, pixelWidth, pixelHeight);
      gl.uniform2f(uniforms.origin, originX, originY);
      gl.uniform2f(uniforms.size, width * scaleX, height * scaleY);
      gl.uniform2f(uniforms.clipOffset, clipX, clipY);
      gl.uniform2f(uniforms.clipSize, clipWidth, clipHeight);
      const radius = style.borderTopLeftRadius.includes('%') ? Math.min(width, height) * parseFloat(style.borderTopLeftRadius) / 100 : parseFloat(style.borderTopLeftRadius);
      gl.uniform1f(uniforms.radius, Math.min(radius || 0, width / 2, height / 2) * Math.min(scaleX, scaleY));
      gl.uniform1f(uniforms.scale, Math.min(1, Math.min(width, height) / 80) * Math.min(scaleX, scaleY));
      const type = target.dataset.liquidGlass;
      gl.uniform1f(uniforms.strength, type === 'panel' ? 26 : preset.strength);
      gl.uniform1f(uniforms.chromatic, type === 'panel' ? 5 : preset.chromatic);
      gl.uniform1f(uniforms.opticalWeight, type === 'panel' ? .75 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      layer.atlasY = atlasHeight - y - pixelHeight;
      y += pixelHeight;
    }
    for (const { target, canvas, context, scaleX, scaleY, clipX, clipY, clipWidth, clipHeight, pixelWidth, pixelHeight, atlasY } of batch) {
      if (!context) throw new Error('Canvas surface is unavailable');
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      const properties = { left: `${clipX / scaleX + target.scrollLeft}px`, top: `${clipY / scaleY + target.scrollTop}px`, width: `${clipWidth / scaleX}px`, height: `${clipHeight / scaleY}px` };
      Object.entries(properties).forEach(([name, value]) => { if (canvas.style[name] !== value) canvas.style[name] = value; });
      context.clearRect(0, 0, pixelWidth, pixelHeight);
      context.drawImage(source, 0, atlasY, pixelWidth, pixelHeight, 0, 0, pixelWidth, pixelHeight);
      target.dataset.glassState = 'ready';
    }
    batches++;
  }

  const resize = new ResizeObserver(schedule);
  const visibility = new IntersectionObserver(entries => {
    entries.forEach(entry => { const layer = layers.get(entry.target); if (layer) layer.intersecting = entry.isIntersecting; });
    schedule();
  });
  const bodyObserver = new MutationObserver(records => {
    let relevant = false;
    for (const record of records) {
      if (record.target instanceof Element && record.target.classList.contains('liquid-glass-layer')) continue;
      if (record.type === 'childList') {
        const changed = [...record.addedNodes, ...record.removedNodes].filter(node =>
          !(node instanceof Element) || !node.matches('.liquid-glass-layer, [data-glass-probe]'));
        if (!changed.length) continue;
        for (const node of changed) {
          if (!(node instanceof Element)) continue;
          if (node.matches(selector) || node.querySelector(selector)) needsDiscovery = true;
        }
        const owner = record.target instanceof Element && record.target.closest(selector);
        if (owner) { relevant = true; if (layers.get(owner)?.canvas.parentNode !== owner) needsDiscovery = true; }
        if (record.target instanceof Element && record.target.querySelector(selector)) relevant = true;
      } else {
        if (record.attributeName === 'data-liquid-glass') needsDiscovery = true;
        const node = record.target;
        if (node instanceof Element && (node.closest(selector) || node.querySelector(selector))) relevant = true;
      }
    }
    if (relevant || needsDiscovery) schedule();
  });
  bodyObserver.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-hidden', 'data-state', 'data-liquid-glass'] });
  const rootObserver = new MutationObserver(backgroundChanged);
  rootObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'data-nju-season', 'data-nju-seasonal-enabled', 'data-nju-gradient-enabled']
  });
  const related = node => node instanceof Element && (layers.has(node) || node.querySelector(selector));
  for (const event of ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel']) {
    listen(document, event, e => { if (related(e.target)) schedule(); }, { capture: true });
  }
  listen(window, 'resize', backgroundChanged);
  if (window.visualViewport) {
    listen(window.visualViewport, 'resize', backgroundChanged);
    listen(window.visualViewport, 'scroll', schedule);
  }
  listen(window, 'scroll', schedule, { capture: true, passive: true });
  listen(document, 'visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; }
    else backgroundChanged();
  });
  listen(window, 'pagehide', () => { suspended = true; cancelAnimationFrame(frame); frame = 0; });
  listen(window, 'pageshow', () => { suspended = false; backgroundChanged(); });
  [contrast, forced, reduced].forEach(query => listen(query, 'change', backgroundChanged));
  listen(source, 'webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    fallback('fallback');
    console.warn('[liquid-glass] WebGL context lost; using CSS material.');
  });
  listen(source, 'webglcontextrestored', () => {
    program = buffer = texture = null;
    failed = lost = false;
    schedule();
  });
  window.NjuLiquidGlass = {
    refresh: backgroundChanged,
    get status() {
      return { frames, backgroundUpdates, pending: !!frame, failed, lost, blocked: blocked(), surfaces: layers.size, painted, batches,
        atlas: [source.width, source.height], bufferedPixels: [...layers.values()].reduce((sum, layer) => sum + layer.canvas.width * layer.canvas.height, 0) };
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frame); frame = 0;
      listeners.abort();
      resize.disconnect(); visibility.disconnect(); bodyObserver.disconnect(); rootObserver.disconnect();
      layers.forEach(({ target, canvas }) => {
        canvas.remove();
        delete target.dataset.glassState;
        canvas.width = canvas.height = 0;
      });
      layers.clear();
      if (gl && !lost) {
        gl.deleteTexture(texture); gl.deleteBuffer(buffer); gl.deleteProgram(program);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    }
  };
  schedule();
}

start();
