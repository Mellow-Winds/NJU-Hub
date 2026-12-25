(() => {
    const fields = document.getElementById('fields');
    const form = document.getElementById('settings-form');
    const api = document.getElementById('api-key');
    const email = document.getElementById('self-email');
    const name = document.getElementById('from-name');
    const nickname = document.getElementById('nickname');
    const apiStatus = document.getElementById('api-key-status');
    const draftCount = document.getElementById('draft-count');
    const EYE_OPEN_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    const SAVED_KEY_LABEL = '已保存密钥（留空不变，输入将覆盖）';

    let hasSavedKey = false;
    let busy = false;
    let testId = sessionStorage.getItem('nju-message-test-id');
    if (!testId) { testId = crypto.randomUUID(); sessionStorage.setItem('nju-message-test-id', testId); }

    function updateApiStatus(saved) {
        hasSavedKey = Boolean(saved);
        if (api) api.required = !hasSavedKey;
        if (apiStatus?.classList) {
            apiStatus.textContent = hasSavedKey ? SAVED_KEY_LABEL : '未配置';
            apiStatus.classList.toggle('is-saved', hasSavedKey);
        }
    }

    function resetApiInput() {
        if (!api) return;
        api.value = '';
        api.type = 'password';
        const toggle = document.querySelectorAll?.('[data-toggle-pw="api-key"]')?.[0];
        if (toggle?.innerHTML !== undefined && toggle.setAttribute) {
            toggle.innerHTML = EYE_OPEN_SVG;
            toggle.setAttribute('aria-pressed', 'false');
            toggle.setAttribute('aria-label', '显示密码');
        }
    }

    function initNavigation() {
        const navItems = Array.from(document.querySelectorAll?.('.message-nav-item') || [])
            .filter(item => item?.dataset?.panelTarget);
        if (!navItems.length) return;

        const activate = (targetId) => {
            navItems.forEach(item => {
                const active = item.dataset.panelTarget === targetId;
                item.classList?.toggle('active', active);
                item.setAttribute('aria-selected', String(active));
                if (active) item.dataset.liquidGlass = 'capsule';
                else delete item.dataset.liquidGlass;
                const panel = document.getElementById(item.dataset.panelTarget);
                if (panel) {
                    panel.hidden = !active;
                    panel.classList?.toggle('active', active);
                }
            });
            window.NjuLiquidGlass?.refresh();
        };

        navItems.forEach(item => {
            item.addEventListener('click', () => activate(item.dataset.panelTarget));
        });
    }

    async function save() {
        // Store only on this browser; never sync credentials to a browser account.
        const enteredKey = api.value.trim();
        if (enteredKey && /\s/.test(enteredKey)) throw new Error('请填写有效的 API Key。');
        const stored = await chrome.storage.local.get(['resend_api_key']);
        const finalKey = enteredKey || (stored.resend_api_key || '').trim();
        if (!finalKey || /\s/.test(finalKey)) throw new Error('请填写有效的 API Key。');
        if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email.value.trim())) throw new Error('请填写一个有效的 Resend 注册邮箱。');
        if (/[<>\r\n\x00-\x1f]/.test(name.value)) throw new Error('显示名不能包含尖括号或换行。');

        const payload = {
            resend_self_email: email.value.trim(),
            resend_from_name: name.value.trim(),
            resend_nickname: nickname.value.trim().slice(0, 80)
        };
        if (enteredKey) payload.resend_api_key = enteredKey;
        await chrome.storage.local.set(payload);

        updateApiStatus(true);
        if (enteredKey) resetApiInput();
    }

    async function run(test) {
        if (busy || !form.reportValidity()) return;
        busy = true;
        fields.disabled = true;
        try {
            if (!await messageConsent()) { location.href = '../options/options.html'; return; }
            await save();
            if (test) messageStatus('正在发送测试邮件…');
            if (test) {
                const result = await messageSend({ requestId: testId, subject: 'NJU-Hub 消息订阅测试', text: '这是一封来自 NJU-Hub 的测试邮件。', presentation: { templateId: 'custom', nickname: nickname.value } });
                messageStatus(messageResult(result));
                await messageNotice('测试邮件已提交', messageResult(result));
                testId = crypto.randomUUID();
                sessionStorage.setItem('nju-message-test-id', testId);
            } else await messageNotice('配置已保存', '消息订阅配置已保存在本地。');
        } catch (error) {
            if (test && !/未确认|冲突|超过安全重试期限/.test(error?.message || '')) {
                testId = crypto.randomUUID();
                sessionStorage.setItem('nju-message-test-id', testId);
            }
            messageStatus(error.message, true);
            await messageNotice('操作失败', error.message, true);
        }
        finally { fields.disabled = false; busy = false; }
    }

    form.addEventListener('submit', event => { event.preventDefault(); run(false); });
    document.getElementById('test-send').addEventListener('click', () => run(true));
    document.getElementById('review-consent').addEventListener('click', async () => {
        try {
            const enabled = await messageConsent(true);
            fields.disabled = !enabled;
            if (!enabled) await messageNotice('服务已暂停', '消息订阅服务已暂停。', true);
            else await messageNotice('服务已恢复', '消息订阅服务已恢复。');
        } catch (error) { messageStatus(error.message, true); await messageNotice('操作失败', error.message, true); }
    });

    async function renderDrafts() {
        const data = await chrome.storage.local.get(null);
        const list = document.getElementById('draft-list');
        const drafts = Object.entries(data)
            .filter(([key, value]) => key.startsWith('NJU_MESSAGE_DRAFT_') && value && !data[`NJU_MESSAGE_ATTEMPT_${key.slice('NJU_MESSAGE_DRAFT_'.length)}`]?.result)
            .sort((a, b) => (b[1].updatedAt || b[1].createdAt || 0) - (a[1].updatedAt || a[1].createdAt || 0));

        if (draftCount) {
            draftCount.textContent = String(drafts.length);
            draftCount.hidden = drafts.length === 0;
        }

        list.replaceChildren();
        if (!drafts.length) {
            const empty = document.createElement('p');
            empty.className = 'hint-text draft-empty';
            empty.textContent = '暂无未发送草稿';
            list.append(empty);
            return;
        }
        for (const [key, draft] of drafts) {
            const id = key.slice('NJU_MESSAGE_DRAFT_'.length);
            if (!/^[a-zA-Z0-9-]{16,80}$/.test(id)) continue;
            const row = document.createElement('article'); row.className = 'draft-row';
            const heading = document.createElement('h3'); heading.textContent = draft.subject || '未命名消息'; heading.title = draft.subject || '未命名消息';
            const meta = document.createElement('p'); meta.className = 'hint-text';
            meta.textContent = `${MessageModel.templates.find(t => t.id === draft.templateId)?.label || '自定义消息'} · ${new Date(draft.updatedAt || draft.createdAt || Date.now()).toLocaleString()}`;
            const actions = document.createElement('div'); actions.className = 'actions';
            const resume = document.createElement('a');
            resume.className = 'message-btn ripple-container';
            resume.dataset.njuRipple = '';
            resume.dataset.liquidGlass = 'capsule';
            resume.textContent = '继续编辑';
            resume.href = `compose.html?draftId=${encodeURIComponent(id)}`;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'message-btn message-btn--danger ripple-container';
            remove.dataset.njuRipple = '';
            remove.dataset.liquidGlass = 'capsule';
            remove.textContent = '删除草稿';
            remove.addEventListener('click', async () => {
                if (!await messageConfirm({ title: '删除草稿', message: `删除草稿“${draft.subject || '未命名消息'}”？删除后无法恢复，也不会取消已提交给 Resend 的邮件。`, confirmText: '删除', dangerous: true })) return;
                remove.disabled = true;
                try { await chrome.storage.local.remove(key); await renderDrafts(); }
                catch (_) { remove.disabled = false; messageStatus('草稿删除失败，请重试。', true); await messageNotice('删除失败', '草稿删除失败，请重试。', true); }
            });
            actions.append(resume, remove); row.append(heading, meta, actions); list.append(row); globalThis.NjuRipple?.attachAll(row);
        }
        window.NjuLiquidGlass?.refresh();
    }

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.NJU_MESSAGE_PAUSED) {
            const paused = changes.NJU_MESSAGE_PAUSED.newValue === true;
            fields.disabled = paused;
            if (changes.NJU_MESSAGE_PAUSED.oldValue !== undefined) messageNotice(paused ? '服务已暂停' : '服务已恢复', paused ? '消息订阅服务已暂停。' : '消息订阅服务已恢复。', paused);
        }
        if (Object.keys(changes).some(k => k.startsWith('NJU_MESSAGE_DRAFT_') || k.startsWith('NJU_MESSAGE_ATTEMPT_'))) renderDrafts().catch(() => { messageStatus('草稿列表读取失败。', true); messageNotice('读取失败', '草稿列表读取失败。', true); });
    });

    initNavigation();

    (async () => {
        if (!await messageConsent()) { location.href = '../options/options.html'; return; }
        const data = await chrome.storage.local.get(['resend_api_key', 'resend_self_email', 'resend_from_name', 'resend_nickname']);
        // Write-only API key: never echo plaintext back into the DOM.
        api.value = '';
        updateApiStatus(Boolean(data.resend_api_key));
        email.value = data.resend_self_email || '';
        name.value = data.resend_from_name ?? 'NJU-Hub 消息订阅';
        nickname.value = data.resend_nickname || '';
        messageRefreshFields();
        fields.disabled = false;
        await renderDrafts();
    })().catch(() => { messageStatus('读取配置失败，请重新加载插件后重试。', true); messageNotice('读取失败', '读取配置失败，请重新加载插件后重试。', true); });
})();
