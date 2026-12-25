const SWITCH_CHECK_SVG = '<svg class="switch-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 12 4 4 8-8"/></svg>';

function decorateSwitches() {
    document.querySelectorAll('.ios-switch .slider').forEach((slider) => {
        if (!slider.querySelector('.switch-check')) {
            slider.insertAdjacentHTML('beforeend', SWITCH_CHECK_SVG);
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    decorateSwitches();
    updateGreeting();
    loadDashboardData();
    bindEvents();
    initRipples();
    loadTheme();
});

// ── MD3 Ripple Effect ──────────────────────────────────────────────

function initRipples() {
    const targets = document.querySelectorAll('.primary-btn, .settings-trigger');
    targets.forEach(el => {
        el.style.position = el.style.position || 'relative';
        el.style.overflow = 'hidden';
        el.addEventListener('pointerdown', (e) => {
            const rect = el.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            const size = Math.max(el.clientWidth, el.clientHeight) * 2;
            const ripple = document.createElement('span');
            ripple.className = 'ripple';
            ripple.style.width = ripple.style.height = size + 'px';
            ripple.style.left = (x - size / 2) + 'px';
            ripple.style.top = (y - size / 2) + 'px';
            el.appendChild(ripple);
            ripple.offsetHeight; // force reflow
            ripple.classList.add('animate');
            ripple.addEventListener('animationend', () => ripple.remove());
        });
    });
}

// ── Material Color Utilities — Theme ───────────────────────────────

function loadTheme() {
    const MCU = window.MaterialColorUtils;
    if (!MCU) return;

    chrome.storage.sync.get(['ui_theme_color'], (uiData) => {
        const color = uiData.ui_theme_color || '#0ea5e9';
        MCU.applyTheme(color, false);
        document.documentElement.dataset.theme = 'light';
        document.documentElement.dataset.njuGlobalMode = 'liquid-glass';
    });
}

const DASHBOARD_TOGGLE_KEYS = [
    'toggle-login',
    'toggle-spoc-redirect',
    'toggle-schedule',
    'toggle-eval',
    'toggle-lms',
    'toggle-seec-workpanel',
    'toggle-selearning',
    'toggle-ehall',
    'toggle-gpa',
    'toggle-pe-score'
];

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.ui_theme_color) loadTheme();
    if (area === 'local') {
        DASHBOARD_TOGGLE_KEYS.forEach((id) => {
            if (!Object.prototype.hasOwnProperty.call(changes, id)) return;
            const el = document.getElementById(id);
            if (el) el.checked = changes[id].newValue !== false;
        });
    }
});

// ── Dynamic Greeting ───────────────────────────────────────────────

function updateGreeting() {
    const hours = new Date().getHours();
    const greetingText = document.getElementById('greeting-text');
    let timeGreeting = "你好";

    if (hours >= 5 && hours < 12) timeGreeting = "上午好";
    else if (hours >= 12 && hours < 18) timeGreeting = "下午好";
    else timeGreeting = "晚上好";

    chrome.storage.local.get(['common-name', 'student_id'], (res) => {
        const displayName = res['common-name'] || res['student_id'] || "NJUer";
        greetingText.innerText = `${timeGreeting}，${displayName}`;
    });

    const options = { month: 'long', day: 'numeric', weekday: 'long' };
    document.getElementById('current-date').innerText = new Date().toLocaleDateString('zh-CN', options);
}

// ── Dashboard State ────────────────────────────────────────────────

function loadDashboardData() {
    chrome.storage.local.get(DASHBOARD_TOGGLE_KEYS, (data) => {
        DASHBOARD_TOGGLE_KEYS.forEach((id) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.checked = data[id] !== false;
        });
    });
}

// ── Event Bindings ─────────────────────────────────────────────────

function bindEvents() {
    // Settings page
    document.getElementById('btn-options').onclick = () => chrome.runtime.openOptionsPage();

    // Feature toggles
    document.querySelectorAll('input[type="checkbox"][id^="toggle-"]').forEach((input) => {
        input.addEventListener('change', () => {
            chrome.storage.local.set({ [input.id]: input.checked });
        });
    });

    // GPA quick access
    document.getElementById('btn-gpa').onclick = () => {
        chrome.tabs.create({ url: 'http://elite.nju.edu.cn/exchangesystem/' });
    };

    // PE score quick access
    document.getElementById('btn-pe-score').onclick = () => {
        chrome.tabs.create({ url: 'https://ggtypt.nju.edu.cn/ggtypt/home' });
    };

    // Webportal quick access
    document.getElementById('btn-webportal').onclick = () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('webportal/webportal.html') });
    };

    // Course red-black list quick access
    document.getElementById('btn-red-black').onclick = () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('red-black/index.html') });
    };

    document.getElementById('btn-message').onclick = () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('message/settings.html') });
    };


}
