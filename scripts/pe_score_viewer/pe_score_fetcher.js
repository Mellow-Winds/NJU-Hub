/**
 * scripts/pe_score_viewer/pe_score_fetcher.js
 *
 * 数据抓取层：从公共体育教育平台静默 fetch 体测(PFT)和教学(PTM)成绩
 * 暴露 window.__PE_SCORE__ 命名空间，供 pe_score_main.js 调用
 *
 * 数据来源:
 *   PFT(体测): /pft/myresult → #dataTables-main 表格 + 运动处方
 *   PTM(教学): /ptm/student/score/course?termId=xxx → 课程列表
 *              /ptm/student/score/detail?courseId=xxx → 成绩详情
 */

(function () {
    'use strict';

    window.__PE_SCORE__ = window.__PE_SCORE__ || {};

    const PTM_CACHE_KEY = 'njuhub_ptm_cache_v1';
    const PTM_CACHE_TTL = 10 * 60 * 1000;

    function stripTags(html) {
        if (!html) return '';
        const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
        return (parsed.body.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function readPtmCache() {
        try {
            const raw = sessionStorage.getItem(PTM_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed.savedAt !== 'number' || !parsed.data || !Array.isArray(parsed.data.courses)) {
                return null;
            }
            if (Date.now() - parsed.savedAt > PTM_CACHE_TTL) {
                sessionStorage.removeItem(PTM_CACHE_KEY);
                return null;
            }
            return parsed.data;
        } catch (_) {
            return null;
        }
    }

    function writePtmCache(data) {
        try {
            sessionStorage.setItem(PTM_CACHE_KEY, JSON.stringify({
                savedAt: Date.now(),
                data
            }));
        } catch (_) {
            // Ignore quota or storage restriction errors.
        }
    }

    // ── 工具函数 ──────────────────────────────────────────

    /**
     * fetch HTML 并解析为 Document
     * 检测登录重定向：如果返回的页面是登录页，抛出错误
     */
    async function fetchDoc(url) {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        // 检测登录重定向页面
        if (doc.querySelector('form[action*="login"]') || doc.querySelector('input[name="username"]')) {
            throw new Error('登录已过期，请重新登录');
        }
        return doc;
    }

    /**
     * 从首页 b 标签提取用户信息
     * 格式: <b>学生:251250226/代添瑞</b>
     */
    function extractUserInfo(doc) {
        let name = '未知', uid = '未知';
        const b = doc.querySelector('b');
        if (b) {
            const text = b.textContent.trim();
            // "学生:251250226/代添瑞，欢迎使用3"
            const match = text.match(/学生:\s*(\S+)\/([^\s，]+)/);
            if (match) {
                uid = match[1];
                name = match[2];
            }
        }
        // 备用: user-info span
        if (name === '未知') {
            const userInfo = doc.querySelector('.user-info');
            if (userInfo) name = userInfo.textContent.trim();
        }
        return { name, uid };
    }

    // ── PFT 体测成绩 ──────────────────────────────────────

    /**
     * 抓取体测成绩
     * 表格 #dataTables-main，每项成绩格式: "成绩/得分/等级" (如 "4054/74/及格")
     * 运动处方在 label.col-sm-7.control-label 中
     */
    async function fetchPftScore() {
        const doc = await fetchDoc('/pft/myresult');
        const userInfo = extractUserInfo(doc);

        const table = doc.querySelector('#dataTables-main');
        if (!table) return { ...userInfo, error: '未找到体测成绩表格', period: '', items: [], totalScore: '', prescriptions: [], records: [], periods: [] };

        const headers = [];
        table.querySelectorAll('thead th').forEach(th => headers.push(th.textContent.trim()));

        const rows = Array.from(table.querySelectorAll('tbody tr'));
        if (rows.length === 0) return { ...userInfo, error: '体测成绩表格无数据', period: '', items: [], totalScore: '', prescriptions: [], records: [], periods: [] };

        // 解析各项成绩 (格式: "成绩/得分/等级" 或纯数字)
        function parseScoreCell(text) {
            if (!text || text.trim() === '') return { raw: '', score: '', points: '', grade: '' };
            text = text.trim();
            const parts = text.split('/');
            if (parts.length >= 3) {
                return { raw: text, score: parts[0], points: parts[1], grade: parts[2] };
            } else if (parts.length === 2) {
                return { raw: text, score: parts[0], points: parts[1], grade: '' };
            }
            return { raw: text, score: text, points: '', grade: '' };
        }

        // 表头索引映射
        const headerMap = {};
        headers.forEach((h, i) => { headerMap[h] = i; });

        const itemHeaders = ['肺活量', '50米跑', '立定跳远', '坐位体前屈', '800/1000米跑', '引体向上/仰卧起坐'];
        const visionHeaders = ['左裸眼', '右裸眼', '左屈光', '右屈光', '左串镜', '右串镜'];

        const records = [];
        for (const row of rows) {
            const cells = row.querySelectorAll('td');
            if (cells.length < 2) continue;
            const cellTexts = [];
            cells.forEach(c => cellTexts.push(c.textContent.trim()));

            const rowUserInfo = { ...userInfo };
            const period = cellTexts[headerMap['期次']] || '';
            const nameUid = cellTexts[headerMap['姓名/学号']] || '';
            const nameUidParts = nameUid.split('/');
            if (nameUidParts.length === 2) {
                rowUserInfo.name = nameUidParts[0];
                rowUserInfo.uid = nameUidParts[1];
            }

            const bmi = cellTexts[headerMap['身高体重比（BMI）']] || '';
            const height = cellTexts[headerMap['身高']] || '';
            const weight = cellTexts[headerMap['体重']] || '';
            const bonus = cellTexts[headerMap['加分']] || '';
            const totalScore = cellTexts[headerMap['总分（含单项加分）']] || '';

            const items = [];
            for (const h of itemHeaders) {
                if (headerMap[h] !== undefined) {
                    const cell = cellTexts[headerMap[h]];
                    const parsed = parseScoreCell(cell);
                    items.push({ name: h, ...parsed });
                }
            }

            const visionItems = [];
            for (const h of visionHeaders) {
                if (headerMap[h] !== undefined) {
                    const val = cellTexts[headerMap[h]];
                    if (val) visionItems.push({ name: h, value: val });
                }
            }

            records.push({
                ...rowUserInfo,
                period,
                bmi,
                height,
                weight,
                bonus,
                totalScore,
                items,
                visionItems,
                prescriptions: []
            });
        }

        if (records.length === 0) {
            return { ...userInfo, error: '体测成绩表格无数据', period: '', items: [], totalScore: '', prescriptions: [], records: [], periods: [] };
        }

        // 运动处方：从 innerHTML 解析 <font> 标签，避免 textContent 吞掉结构后正则失效
        const prescriptions = [];
        const prescriptionHeaders = doc.querySelectorAll('label.col-sm-7.control-label');
        prescriptionHeaders.forEach(label => {
            const text = label.textContent.trim();
            if (!text.includes('建议以下运动处方')) return;
            const rawHtml = label.innerHTML || '';
            const match = text.match(/【(.+?)】/);
            const itemName = match ? match[1].trim() : '未知';

            const scoreHtmlMatch = rawHtml.match(/成绩[：:]\s*<font[^>]*>([\s\S]*?)<\/font>/i);
            const gradeHtmlMatch = rawHtml.match(/等级[：:]\s*<font[^>]*>([\s\S]*?)<\/font>/i);
            const scoreAlt = text.match(/成绩[：:]\s*([^\s，。；;]+)/);
            const gradeAlt = text.match(/等级[：:]\s*(优秀|良好|及格|合格|不及格|不合格|[^\s，。；;：:]+)/);

            let score = scoreHtmlMatch ? stripTags(scoreHtmlMatch[1]) : (scoreAlt ? scoreAlt[1].replace(/等级[：:].*$/, '').trim() : '');
            let grade = gradeHtmlMatch ? stripTags(gradeHtmlMatch[1]) : (gradeAlt ? gradeAlt[1].replace(/(?:建议|请|为了).*$/, '').trim() : '');

            const rxItems = [];
            const rowDiv = label.parentElement?.nextElementSibling;
            if (rowDiv) {
                const forms = rowDiv.querySelectorAll('form');
                forms.forEach(form => {
                    const labels = form.querySelectorAll('label');
                    if (labels.length >= 4) {
                        const rxName = labels[1]?.textContent.trim() || '';
                        const rxDesc = labels[2]?.textContent.trim() || '';
                        const rxDosage = labels[3]?.textContent.trim() || '';
                        if (rxName || rxDesc || rxDosage) {
                            rxItems.push({ name: rxName, desc: rxDesc, dosage: rxDosage });
                        }
                    }
                });
            }
            const entry = { itemName, score, grade, items: rxItems };
            prescriptions.push(entry);

            const targetRecord = records.find(r => r.period && text.includes(r.period)) || records[0];
            targetRecord.prescriptions.push(entry);
        });

        const latest = records[0];
        return {
            ...latest,
            prescriptions: latest.prescriptions.length ? latest.prescriptions : prescriptions,
            records,
            periods: records.map((r, i) => r.period || `记录 ${i + 1}`)
        };
    }

    // ── PTM 教学成绩 ──────────────────────────────────────

    /**
     * 抓取教学成绩
     * 1. 获取所有学期列表
     * 2. 遍历有课程的学期，获取课程列表
     * 3. 遍历每门课程，获取成绩详情
     */
    async function fetchPtmScore(options = {}) {
        const forceRefresh = Boolean(options && options.forceRefresh);
        if (!forceRefresh) {
            const cached = readPtmCache();
            if (cached) return cached;
        }

        // 先用一个默认 termId 获取学期列表
        const doc = await fetchDoc('/ptm/student/score/course?termId=123');
        const userInfo = extractUserInfo(doc);

        // 提取所有学期
        const termOptions = doc.querySelectorAll('#termId option');
        const terms = [];
        termOptions.forEach(opt => {
            const value = opt.getAttribute('value');
            const name = opt.textContent.trim();
            if (value && name) terms.push({ value, name });
        });

        // 遍历每个学期，获取课程列表
        const allCourses = [];
        for (const term of terms) {
            try {
                const termDoc = await fetchDoc(`/ptm/student/score/course?termId=${term.value}`);
                const tbody = termDoc.querySelector('tbody');
                if (!tbody) continue;
                const rows = tbody.querySelectorAll('tr');
                for (const row of rows) {
                    const cells = row.querySelectorAll('td');
                    if (cells.length < 4) continue;
                    const courseInfo = cells[1]?.textContent.trim() || '';
                    const link = row.querySelector('a[href*="courseId"]');
                    if (!link) continue;
                    const href = link.getAttribute('href');
                    const courseIdMatch = href.match(/courseId=([^&]+)/);
                    if (!courseIdMatch) continue;
                    const courseId = courseIdMatch[1];

                    // 解析课程信息: "体适能 | 星期四 第5，6节 | 赵岚"
                    const parts = courseInfo.split('|').map(s => s.trim());
                    const courseName = parts[0] || '';
                    const schedule = parts[1] || '';
                    const teacher = parts[2] || '';

                    allCourses.push({
                        termName: term.name,
                        termValue: term.value,
                        courseId,
                        courseName,
                        schedule,
                        teacher,
                        scores: {}
                    });
                }
            } catch (e) {
                // 跳过出错的学期
            }
        }

        // 获取每门课程的成绩详情
        for (const course of allCourses) {
            try {
                const detailDoc = await fetchDoc(`/ptm/student/score/detail?courseId=${course.courseId}&`);
                const profileRows = detailDoc.querySelectorAll('.profile-info-row');
                profileRows.forEach(row => {
                    const nameEl = row.querySelector('.profile-info-name');
                    const valueEl = row.querySelector('.profile-info-value');
                    if (nameEl && valueEl) {
                        const name = nameEl.textContent.trim();
                        const value = valueEl.textContent.trim();
                        course.scores[name] = value;
                    }
                });
            } catch (e) {
                // 跳过出错课程
            }
        }

        const result = { ...userInfo, courses: allCourses };
        writePtmCache(result);
        return result;
    }

    // ── 暴露接口 ──────────────────────────────────────────

    window.__PE_SCORE__.fetchPftScore = fetchPftScore;
    window.__PE_SCORE__.fetchPtmScore = fetchPtmScore;
})();
