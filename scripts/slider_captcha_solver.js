/**
 * scripts/slider_captcha_solver.js
 *
 * 统一认证（authserver.nju.edu.cn）滑块验证码自动求解
 *
 * 纯前端图像识别：不依赖 OpenCV / ONNX 或任何外部服务，验证码图片不会离开浏览器。
 * 缺口定位算法移植自 Do1e/NJUlogin（MIT License）的 locate_gap：
 *   1. 按拼图 smallImage 的 alpha 通道求包围盒并裁出模板
 *   2. 背景与模板分别做 Canny 边缘检测（高斯模糊 → Sobel → 非极大值抑制 → 滞后阈值）
 *   3. 在背景中与模板相同的行带内沿 x 方向做归一化互相关（TM_CCOEFF_NORMED）匹配，峰值即缺口左边缘
 *   4. 换算为网页 280px 滑块坐标：floor(left * 278 / bgWidth + 0.5) + 2
 *
 * 拖动通过向页面组件派发合成 MouseEvent 完成；轨迹采样、AES 签名、服务端验证和
 * 登录表单提交全部由 authserver 自带的 longbow.slidercaptcha 组件处理，本文件不接触加密逻辑。
 */
(function (root) {
    'use strict';

    // 页面把背景绘制到 (width - 2) = 278px 宽的 canvas，并在滑块位置上补偿 2px 边框
    const CANVAS_DRAW_WIDTH = 278;
    const DEFAULT_WIDGET_WIDTH = 280;
    // 组件忽略 w + 40 > width 的移动，因此滑块最大有效位移为 240
    const MAX_SLIDER_DISTANCE = 240;
    // 仿人拖动进度曲线（先快后慢），与 NJUlogin 的 _MOVE_PROFILE 一致
    const MOVE_PROFILE = [
        0.0667, 0.122, 0.211, 0.367, 0.5, 0.622, 0.733, 0.778,
        0.822, 0.867, 0.889, 0.911, 0.944, 0.967, 1.0
    ];
    // performDrag 从按下到松开的大致耗时，供调用方安排最短等待
    const DRAG_DURATION_MS = 900;

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // ── 图像基础 ──

    // 灰度化（与 OpenCV BGR2GRAY 权重一致）
    function toGray(img) {
        const { width: w, height: h, data } = img;
        const g = new Float32Array(w * h);
        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
            g[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        }
        return { g, w, h };
    }

    // 5x5 高斯模糊，sigma≈1（与 OpenCV Canny 默认模糊核一致）
    function gaussianBlur({ g, w, h }) {
        const k = [0.0545, 0.2442, 0.4026, 0.2442, 0.0545];
        const tmp = new Float32Array(w * h);
        const out = new Float32Array(w * h);
        const cx = (x) => Math.min(w - 1, Math.max(0, x));
        const cy = (y) => Math.min(h - 1, Math.max(0, y));
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                let s = 0;
                for (let i = -2; i <= 2; i++) s += g[y * w + cx(x + i)] * k[i + 2];
                tmp[y * w + x] = s;
            }
        }
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                let s = 0;
                for (let i = -2; i <= 2; i++) s += tmp[cy(y + i) * w + x] * k[i + 2];
                out[y * w + x] = s;
            }
        }
        return { g: out, w, h };
    }

    // Sobel 梯度：幅值取 L1（OpenCV 默认 L2gradient=false），方向量化为 4 档
    //   0：水平边 → 比较左右；2：竖直边 → 比较上下；1 / 3：两条对角线
    function sobel({ g, w, h }) {
        const mag = new Float32Array(w * h);
        const dir = new Uint8Array(w * h);
        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                const i = y * w + x;
                const gx = -g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1] + g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1];
                const gy = -g[i - w - 1] - 2 * g[i - w] - g[i - w + 1] + g[i + w - 1] + 2 * g[i + w] + g[i + w + 1];
                mag[i] = Math.abs(gx) + Math.abs(gy);
                let a = Math.atan2(gy, gx) * (180 / Math.PI);
                if (a < 0) a += 180;
                dir[i] = a < 22.5 || a >= 157.5 ? 0 : a < 67.5 ? 1 : a < 112.5 ? 2 : 3;
            }
        }
        return { mag, dir, w, h };
    }

    // 沿梯度方向做非极大值抑制
    function nonMaxSuppress({ mag, dir, w, h }) {
        const nms = new Float32Array(w * h);
        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                const i = y * w + x;
                let p, q;
                switch (dir[i]) {
                    case 0: p = mag[i - 1]; q = mag[i + 1]; break;
                    case 1: p = mag[i - w - 1]; q = mag[i + w + 1]; break;
                    case 2: p = mag[i - w]; q = mag[i + w]; break;
                    default: p = mag[i - w + 1]; q = mag[i + w - 1];
                }
                const m = mag[i];
                if (m >= p && m >= q) nms[i] = m;
            }
        }
        return nms;
    }

    // 滞后阈值：强边缘（≥ high）出发，8 邻域内连接的弱边缘（≥ low）一并保留
    function hysteresis(nms, w, h, low, high) {
        const e = new Uint8Array(w * h);
        const stack = [];
        for (let i = 0; i < nms.length; i++) {
            if (nms[i] >= high) { e[i] = 1; stack.push(i); }
        }
        while (stack.length) {
            const i = stack.pop();
            const x = i % w;
            const y = (i / w) | 0;
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (!dx && !dy) continue;
                    const xx = x + dx;
                    const yy = y + dy;
                    if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
                    const k = yy * w + xx;
                    if (!e[k] && nms[k] >= low) { e[k] = 1; stack.push(k); }
                }
            }
        }
        return e;
    }

    // Canny 边缘图（阈值与 cv2.Canny(gray, 50, 150) 一致）
    function canny(img, low = 50, high = 150) {
        const { mag, dir, w, h } = sobel(gaussianBlur(toGray(img)));
        return { e: hysteresis(nonMaxSuppress({ mag, dir, w, h }), w, h, low, high), w, h };
    }

    // 拼图非透明区域包围盒
    function alphaBBox(img) {
        const { width: w, height: h, data } = img;
        let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (data[(y * w + x) * 4 + 3] > 0) {
                    if (x < x0) x0 = x;
                    if (x > x1) x1 = x;
                    if (y < y0) y0 = y;
                    if (y > y1) y1 = y;
                }
            }
        }
        if (x1 < 0) return null;
        return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    }

    /**
     * 定位缺口。
     * @param bgImg    背景图 ImageData（#slider-img1）
     * @param pieceImg 拼图 ImageData（#slider-img2，带 alpha 通道）
     * @returns {{left:number, confidence:number, second:{left:number,score:number},
     *            moveLength:number, bgWidth:number, piece:object}|null}
     */
    function locateGap(bgImg, pieceImg) {
        const bbox = alphaBBox(pieceImg);
        if (!bbox) return null;
        const { x: bx, y: by, w: pw, h: ph } = bbox;

        const bg = canny(bgImg);
        const tpl = canny(pieceImg);
        if (by + ph > bg.h || pw > bg.w) return null;

        // 模板均值与方差（TM_CCOEFF_NORMED 的模板项）
        let tSum = 0, tSq = 0;
        for (let y = 0; y < ph; y++) {
            for (let x = 0; x < pw; x++) {
                const v = tpl.e[(by + y) * tpl.w + bx + x];
                tSum += v;
                tSq += v * v;
            }
        }
        const n = pw * ph;
        const tMean = tSum / n;
        const tVar = tSq - n * tMean * tMean;
        if (tVar <= 0) return null;

        // 在背景同一行带内沿 x 滑动，计算归一化互相关
        let best = { left: 0, score: -1 };
        let second = { left: -1, score: -1 };
        for (let ox = 0; ox + pw <= bg.w; ox++) {
            let sSum = 0, sSq = 0, cross = 0;
            for (let y = 0; y < ph; y++) {
                const row = (by + y) * bg.w + ox;
                const trow = (by + y) * tpl.w + bx;
                for (let x = 0; x < pw; x++) {
                    const s = bg.e[row + x];
                    sSum += s;
                    sSq += s * s;
                    cross += s * (tpl.e[trow + x] - tMean);
                }
            }
            const sMean = sSum / n;
            const sVar = sSq - n * sMean * sMean;
            const score = sVar > 0 ? cross / Math.sqrt(sVar * tVar) : 0;
            if (score > best.score) {
                // 与新峰值相邻（±5px）的旧峰值属于同一处，不作为次峰
                if (Math.abs(best.left - ox) > 5) second = best;
                best = { left: ox, score };
            } else if (score > second.score && Math.abs(ox - best.left) > 5) {
                second = { left: ox, score };
            }
        }

        return {
            left: best.left,
            confidence: best.score,
            second,
            moveLength: scaleMoveLength(best.left, bg.w),
            bgWidth: bg.w,
            piece: bbox
        };
    }

    // 原图缺口坐标 → 网页滑块位移（像素）
    function scaleMoveLength(left, bgWidth, widgetWidth = DEFAULT_WIDGET_WIDTH) {
        return Math.floor(left * (widgetWidth - 2) / bgWidth + 0.5) + 2;
    }

    /**
     * 在滑块把手上派发合成鼠标事件完成拖动。
     * 组件只记录间隔 ≥ 20ms 且位移 ≥ 2px 的采样点，因此每步停顿 24~38ms。
     * @param handle     .slider 把手元素
     * @param moveLength 目标位移（CSS 像素）
     * @param rng        随机源（测试时可注入）
     */
    async function performDrag(handle, moveLength, rng = Math.random) {
        const rect = handle.getBoundingClientRect();
        const sx = Math.round(rect.left + rect.width / 2);
        const sy = Math.round(rect.top + rect.height / 2);
        const fire = (target, type, x, y) => target.dispatchEvent(new MouseEvent(type, {
            bubbles: true, cancelable: true, clientX: x, clientY: y,
            button: 0, buttons: type === 'mouseup' ? 0 : 1
        }));

        // 组件在 .slider 上监听 mousedown，在 document 上监听 mousemove / mouseup
        fire(handle, 'mousedown', sx, sy);
        await sleep(30 + rng() * 20);

        let last = 0;
        let vy = 0;
        for (const p of MOVE_PROFILE) {
            const jitter = p < 1 ? (rng() - 0.5) * 0.016 : 0;
            const pos = Math.min(moveLength, Math.max(last, Math.floor(moveLength * (p + jitter) + 0.5)));
            if (pos - last < 2 && p < 1) continue;
            await sleep(24 + rng() * 14);
            // 轻微上下抖动，像真人拖动
            if (rng() < 0.3) vy = Math.max(-2, Math.min(2, vy + (rng() < 0.5 ? -1 : 1)));
            fire(document, 'mousemove', sx + pos, sy + vy);
            last = pos;
        }
        if (last !== moveLength) {
            await sleep(24 + rng() * 14);
            fire(document, 'mousemove', sx + moveLength, sy + vy);
        }
        // 到位后停顿再松开，模拟真人确认
        await sleep(280 + rng() * 120);
        fire(document, 'mouseup', sx + moveLength, sy + vy);
    }

    const api = {
        CANVAS_DRAW_WIDTH,
        DEFAULT_WIDGET_WIDTH,
        MAX_SLIDER_DISTANCE,
        MOVE_PROFILE,
        DRAG_DURATION_MS,
        canny,
        alphaBBox,
        locateGap,
        scaleMoveLength,
        performDrag
    };
    root.NJUSliderSolver = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
