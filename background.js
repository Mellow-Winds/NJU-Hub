// background.js - 动态 AI 转发中枢

// Keep the optional message feature separate from existing campus request handlers.
if (typeof importScripts === 'function') importScripts('message/templates.js', 'message/background.js');

// ===== NJU 域名请求头伪装 =====
// NJU 各系统（ehall / 教务 / SeaTable 等）会检查 Origin/Referer，
// 拒绝 chrome-extension:// 或非预期域名来源 → 剥离以伪装成无头请求
const RULE_NAV = 1;   // 扩展发起的 GET 页面导航（避免影响正常站内浏览及 POST 表单 CSRF 校验）
const RULE_XHR = 2;   // 扩展发起的 XHR 请求（SeaTable API 等）
const RULE_HTTPS_UPGRADE = 3;  // HTTP→HTTPS 升级（ggtypt 平台 Mixed Content 修复）

const workerTabIds = new Set();
if (chrome.tabs?.onRemoved?.addListener) {
    chrome.tabs.onRemoved.addListener((tabId) => {
        workerTabIds.delete(tabId);
    });
}

function isExtensionSender(sender) {
    return Boolean(
        sender &&
        sender.id === chrome.runtime.id &&
        (sender.url || '').startsWith(chrome.runtime.getURL(''))
    );
}

function isLmsSender(sender) {
    return Boolean(
        sender &&
        sender.id === chrome.runtime.id &&
        /^https:\/\/lms\.nju\.edu\.cn(\/|$)/.test(sender.url || '')
    );
}

function isXkSender(sender) {
    return Boolean(
        sender &&
        sender.id === chrome.runtime.id &&
        /^https:\/\/(xk|ehallapp)\.nju\.edu\.cn(\/|$)/.test(sender.url || '')
    );
}

function isSeecSender(sender) {
    return Boolean(
        sender &&
        sender.id === chrome.runtime.id &&
        /^https?:\/\/p-nju\.seec\.seecoder\.cn(\/|$)/.test(sender.url || '')
    );
}

function sanitizeDownloadFilename(rawName) {
    let filename = String(rawName || 'download')
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .replace(/^[. ]+|[. ]+$/g, '') || 'download';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(filename)) filename = `_${filename}`;
    return filename;
}

function isPrivateOrDisallowedHost(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!h) return true;
    if (h === 'localhost' || h === '127.0.0.1') return false;
    if (h.endsWith('.local') || h === '::1' || h === '::' || h === '0.0.0.0') return true;
    if (/^(fc|fd)[0-9a-f]{2}:/i.test(h) || /^fe[89ab][0-9a-f]:/i.test(h)) return true;
    const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
        const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
    }
    return false;
}

function validateAiBaseUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch (_) {
        return null;
    }
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const isLocalLoopback = host === 'localhost' || host === '127.0.0.1';
    if (isLocalLoopback) {
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    } else {
        if (parsed.protocol !== 'https:') return null;
        if (isPrivateOrDisallowedHost(host)) return null;
    }
    if (parsed.search || parsed.hash) return null;
    return trimmed;
}

function isAllowedFetchJsonUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (_) {
        return false;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'raw.githubusercontent.com' ||
        host === 'api.github.com' ||
        host === 'table.nju.edu.cn' ||
        host === 'nju.edu.cn' ||
        host.endsWith('.nju.edu.cn');
}

function isAllowedSeatableUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (_) {
        return false;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    return parsed.hostname.toLowerCase() === 'table.nju.edu.cn';
}

function isTrackedWorkerTab(tabId) {
    return new Promise((resolve) => {
        if (workerTabIds.has(tabId)) {
            resolve(true);
            return;
        }
        chrome.tabs.get(tabId, (tab) => {
            if (chrome.runtime.lastError || !tab?.url) {
                resolve(false);
                return;
            }
            try {
                const u = new URL(tab.url);
                if (u.protocol === 'https:' && u.hostname === 'lms.nju.edu.cn' && u.searchParams.get('njuhub_lms_worker') === '1') {
                    workerTabIds.add(tabId);
                    resolve(true);
                    return;
                }
            } catch (_) {}
            resolve(false);
        });
    });
}

async function ensureHeaderRules() {
    const rules = [
        {
            id: RULE_NAV,
            priority: 1,
            action: {
                type: "modifyHeaders",
                requestHeaders: [
                    { header: "referer", operation: "remove" },
                    { header: "origin", operation: "remove" }
                ]
            },
            condition: {
                urlFilter: "*://*.nju.edu.cn/*",
                initiatorDomains: [chrome.runtime.id],
                requestMethods: ["get"],
                resourceTypes: ["main_frame", "sub_frame"]
            }
        },
        {
            id: RULE_XHR,
            priority: 1,
            action: {
                type: "modifyHeaders",
                requestHeaders: [
                    { header: "origin", operation: "remove" },
                    { header: "referer", operation: "remove" }
                ]
            },
            condition: {
                urlFilter: "https://table.nju.edu.cn/api-gateway/*",
                initiatorDomains: [chrome.runtime.id],
                resourceTypes: ["xmlhttprequest"]
            }
        },
        // ggtypt 平台服务器会将未登录请求 302 重定向到 http://ggtypt.nju.edu.cn/pft/login
        // 在 HTTPS 页面中触发 Mixed Content 阻断。此规则将 HTTP 升级为 HTTPS。
        {
            id: RULE_HTTPS_UPGRADE,
            priority: 2,
            action: {
                type: "redirect",
                redirect: { transform: { scheme: "https" } }
            },
            condition: {
                urlFilter: "http://ggtypt.nju.edu.cn/*",
                resourceTypes: ["main_frame", "sub_frame", "xmlhttprequest", "other"]
            }
        }
    ];

    // 先检查是否已注册
    try {
        const existing = await chrome.declarativeNetRequest.getSessionRules({ ruleIds: [RULE_NAV, RULE_XHR, RULE_HTTPS_UPGRADE] });
        if (existing && existing.length === 3) return;
    } catch (_) { /* getSessionRules 不可用则跳过，直接注册 */ }

    await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [RULE_NAV, RULE_XHR, RULE_HTTPS_UPGRADE],
        addRules: rules
    });
}

// Service Worker 启动时立即注册
ensureHeaderRules().catch(() => {});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || typeof request !== 'object') return false;

    if (request.action === 'lmsOpenWorker') {
        if (!isLmsSender(sender) && !isExtensionSender(sender)) {
            sendResponse({ ok: false, error: '未授权的请求来源' });
            return false;
        }
        const courseId = String(request.courseId || '').match(/^\d+$/)?.[0];
        if (!courseId) {
            sendResponse({ ok: false, error: '无效的课程 ID' });
            return false;
        }

        const workerUrl = `https://lms.nju.edu.cn/course/${courseId}/courseware?njuhub_lms_worker=1#/`;
        chrome.tabs.create({ url: workerUrl, active: false }, (tab) => {
            if (chrome.runtime.lastError || !tab?.id) {
                sendResponse({ ok: false, error: chrome.runtime.lastError?.message || '无法创建后台标签页' });
                return;
            }
            workerTabIds.add(tab.id);
            sendResponse({ ok: true, tabId: tab.id });
        });
        return true;
    }

    if (request.action === 'lmsCloseWorker') {
        if (!isLmsSender(sender) && !isExtensionSender(sender)) {
            sendResponse({ ok: false, error: '未授权的请求来源' });
            return false;
        }
        const tabId = Number(request.tabId);
        if (!Number.isInteger(tabId)) {
            sendResponse({ ok: false, error: '无效的后台标签页 ID' });
            return false;
        }
        isTrackedWorkerTab(tabId).then((allowed) => {
            if (!allowed) {
                sendResponse({ ok: false, error: '仅允许关闭扩展创建的 LMS 后台标签页' });
                return;
            }
            chrome.tabs.remove(tabId, () => {
                workerTabIds.delete(tabId);
                sendResponse({ ok: !chrome.runtime.lastError, error: chrome.runtime.lastError?.message || null });
            });
        });
        return true;
    }

    if (request.action === 'lmsWorkerResolve') {
        if (!isLmsSender(sender) && !isExtensionSender(sender)) {
            sendResponse({ ok: false, error: '未授权的请求来源' });
            return false;
        }
        const tabId = Number(request.tabId);
        if (!Number.isInteger(tabId)) {
            sendResponse({ ok: false, error: '无效的后台标签页 ID' });
            return false;
        }

        const targetUrl = String(request.activityUrl || '');
        if (!/^https:\/\/lms\.nju\.edu\.cn\/course\/\d+\/learning-activity\?njuhub_lms_worker=1#\/\d+/.test(targetUrl)) {
            sendResponse({ ok: false, error: '无效的活动页面地址' });
            return false;
        }

        isTrackedWorkerTab(tabId).then((allowed) => {
            if (!allowed) {
                sendResponse({ ok: false, error: '仅允许操作扩展创建的 LMS 后台标签页' });
                return;
            }

            const forwardResolve = () => {
                const injectBridge = chrome.scripting.executeScript({
                    target: { tabId, allFrames: true },
                    world: 'MAIN',
                    files: ['scripts/lms_preview_bridge.js']
                }).catch(() => null);

                injectBridge.finally(() => setTimeout(() => chrome.tabs.sendMessage(tabId, {
                    action: 'lmsWorkerResolveCurrent',
                    file: request.file || null
                }, (result) => {
                    if (chrome.runtime.lastError) {
                        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                        return;
                    }
                    sendResponse(result || { ok: false, error: '后台页面没有返回结果' });
                }), 150));
            };

            let settled = false;
            const timeout = setTimeout(() => {
                if (settled) return;
                settled = true;
                chrome.tabs.onUpdated.removeListener(onUpdated);
                sendResponse({ ok: false, error: '活动页面加载超时' });
            }, 20000);

            const onUpdated = (updatedTabId, changeInfo) => {
                if (updatedTabId !== tabId || changeInfo.status !== 'complete' || settled) return;
                settled = true;
                clearTimeout(timeout);
                chrome.tabs.onUpdated.removeListener(onUpdated);
                setTimeout(forwardResolve, 300);
            };
            chrome.tabs.onUpdated.addListener(onUpdated);
            chrome.tabs.update(tabId, { url: targetUrl }, () => {
                if (chrome.runtime.lastError && !settled) {
                    settled = true;
                    clearTimeout(timeout);
                    chrome.tabs.onUpdated.removeListener(onUpdated);
                    sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                }
            });
        });
        return true;
    }

    if (request.action === 'lmsDownloadState') {
        if ((!isLmsSender(sender) && !isExtensionSender(sender)) || !Number.isInteger(request.id)) return false;
        // 仅返回本扩展发起的下载状态，不向内容脚本传递本地路径或签名地址。
        chrome.downloads.search({ id: request.id }, ([item] = []) => {
            if (chrome.runtime.lastError || !item || item.byExtensionId !== chrome.runtime.id) {
                sendResponse({ ok: false, error: '无法确认下载状态，请检查浏览器下载记录' });
                return;
            }
            sendResponse({ ok: true, state: item.state, error: item.error, mime: item.mime });
        });
        return true;
    }
    if (request.action === 'lmsWorkerDownload' || request.action === 'seecDownload') {
        const isSeec = request.action === 'seecDownload';
        if (isSeec ? !isSeecSender(sender) : (!isLmsSender(sender) && !isExtensionSender(sender))) {
            sendResponse({ ok: false, error: isSeec ? '下载请求必须来自 SEEC 门户' : '未授权的请求来源' });
            return false;
        }
        const url = String(request.url || '');
        const filename = sanitizeDownloadFilename(request.filename);
        let parsed;
        try { parsed = new URL(url); } catch (_) { parsed = null; }
        const allowedHosts = isSeec
            ? ['seec-portal.oss-cn-hangzhou.aliyuncs.com']
            : ['lms.nju.edu.cn', 'lms-media.nju.edu.cn'];
        if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password ||
            !allowedHosts.includes(parsed.hostname) || (parsed.port && parsed.port !== '443')) {
            sendResponse({ ok: false, error: '下载地址域名不受信任' });
            return false;
        }

        chrome.downloads.download({ url, filename, saveAs: false }, (downloadId) => {
            if (chrome.runtime.lastError || downloadId == null) {
                sendResponse({ ok: false, error: chrome.runtime.lastError?.message || '浏览器下载失败' });
                return;
            }
            sendResponse({ ok: true, downloadId });
        });
        return true;
    }

    if (request.action === 'lmsWorkerCommand') {
        if (!isLmsSender(sender) && !isExtensionSender(sender)) {
            sendResponse({ ok: false, error: '未授权的请求来源' });
            return false;
        }
        const tabId = Number(request.tabId);
        if (!Number.isInteger(tabId)) {
            sendResponse({ ok: false, error: '无效的后台标签页 ID' });
            return false;
        }
        isTrackedWorkerTab(tabId).then((allowed) => {
            if (!allowed) {
                sendResponse({ ok: false, error: '仅允许操作扩展创建的 LMS 后台标签页' });
                return;
            }
            chrome.tabs.sendMessage(tabId, request.command || {}, (result) => {
                if (chrome.runtime.lastError) {
                    sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                    return;
                }
                sendResponse(result || { ok: false, error: '后台页面没有返回结果' });
            });
        });
        return true;
    }

    if (request.action === 'openOptions') {
        if (sender?.id !== chrome.runtime.id) return false;
        chrome.runtime.openOptionsPage();
        return false;
    }

    if (request.action === 'injectNotifyBridge') {
        if (!isXkSender(sender) || !Number.isInteger(sender.tab?.id)) return false;
        // 在主世界注入通知跳转延迟桥接（绕过页面 CSP）
        chrome.scripting.executeScript({
            target: { tabId: sender.tab.id },
            world: 'MAIN',
            files: ['scripts/xk/xk_notify_bridge.js']
        }).catch(err => console.error('[后台] 注入通知桥接失败:', err));
        return false;
    }

    if (request.action === 'callAI') {
        if (!isExtensionSender(sender) && !isXkSender(sender)) {
            sendResponse({ success: false, error: '未授权的请求来源' });
            return false;
        }
        if (!request.payload || typeof request.payload !== 'object') {
            sendResponse({ success: false, error: '无效的请求参数' });
            return false;
        }
        // 解构 payload，提取基础信息和“剩余所有参数” (...rest)
        const { apiKey, baseUrl, model, messages, ...rest } = request.payload;
        const safeBaseUrl = validateAiBaseUrl(baseUrl);
        if (!safeBaseUrl) {
            sendResponse({ success: false, error: '无效或不安全的 API Base URL' });
            return false;
        }

        console.log(`[后台] 接收到请求，准备调用: ${model}`);

        fetch(`${safeBaseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                ...rest, // 将 rest 中其他参数（如 top_p 等）也解构进去
                model: model,
                messages: messages,
                // 动态参数：优先使用 payload 传来的值，否则使用默认值（保留 0）
                max_tokens: rest.max_tokens ?? 500,
                temperature: rest.temperature ?? 0.7
            })
        })
            .then(async response => {
                const rawText = await response.text();
                let data = null;
                try {
                    data = JSON.parse(rawText);
                } catch (_) {
                    data = null;
                }

                if (response.ok && Array.isArray(data?.choices) && data.choices.length > 0 && data.choices[0]?.message) {
                    console.log("[后台] 识别结果:", data.choices[0].message.content);
                    sendResponse({ success: true, data: data.choices[0].message.content });
                } else {
                    const errorMsg = data?.error?.message || rawText.substring(0, 300) || response.statusText || `HTTP ${response.status}`;
                    console.error("[后台] API 报错:", errorMsg);
                    sendResponse({ success: false, error: errorMsg });
                }
            })
            .catch(error => {
                console.error("[后台] 网络错误:", error);
                sendResponse({ success: false, error: error.toString() });
            });

        return true; // 保持异步通道开启
    }

    if (request.action === 'fetchJson') {
        if (!isExtensionSender(sender) && !isXkSender(sender)) {
            sendResponse({ ok: false, status: 0, error: '未授权的请求来源' });
            return false;
        }
        const url = request.payload?.url;
        if (!isAllowedFetchJsonUrl(url)) {
            sendResponse({ ok: false, status: 0, error: '目标域名不在允许列表中' });
            return false;
        }
        fetch(url, { cache: 'no-cache', credentials: 'omit' })
            .then(async response => {
                const text = await response.text();
                try {
                    const data = JSON.parse(text);
                    sendResponse({ ok: response.ok, status: response.status, data });
                } catch (e) {
                    sendResponse({ ok: response.ok, status: response.status, data: null, rawText: text.substring(0, 500), parseError: e.message });
                }
            })
            .catch(error => {
                sendResponse({ ok: false, status: 0, error: error.toString() });
            });
        return true;
    }

    if (request.action === 'seatableRequest') {
        if (!isExtensionSender(sender)) {
            sendResponse({ ok: false, status: 0, error: '未授权的请求来源' });
            return false;
        }
        const { url, method, headers, body } = request.payload || {};
        if (!isAllowedSeatableUrl(url)) {
            sendResponse({ ok: false, status: 0, error: 'SeaTable 请求目标不受信任' });
            return false;
        }

        const fetchOpts = { method, headers, credentials: 'omit' };
        if (body) fetchOpts.body = body;

        // 先确保头剥离规则已注册，再发请求
        ensureHeaderRules().then(() => fetch(url, fetchOpts))
            .then(async response => {
                const text = await response.text();
                try {
                    const data = JSON.parse(text);
                    sendResponse({ ok: response.ok, status: response.status, data });
                } catch (e) {
                    // JSON 解析失败时返回原始文本以便调试
                    sendResponse({ ok: response.ok, status: response.status, data: null, rawText: text.substring(0, 500), parseError: e.message });
                }
            })
            .catch(error => {
                sendResponse({ ok: false, status: 0, error: error.toString() });
            });

        return true; // 保持异步通道开启
    }
});
