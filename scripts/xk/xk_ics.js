/**
 * scripts/xk/xk_ics.js
 *
 * 南京大学作息时间表、原始课程时间串解析与 RFC 5545 (.ics) 导出工具
 * 同时暴露 window.__XK_ICS__（浏览器）与 module.exports（Node 测试）
 */
(function (root) {
    'use strict';

    // 南京大学官方本科作息时间表（第 1–11 节；午休 12:00–14:00）
    const NJU_BELL_TIMES = Object.freeze({
        1:  { start: '08:00', end: '08:50' },
        2:  { start: '09:00', end: '09:50' },
        3:  { start: '10:10', end: '11:00' },
        4:  { start: '11:10', end: '12:00' },
        5:  { start: '14:00', end: '14:50' },
        6:  { start: '15:00', end: '15:50' },
        7:  { start: '16:10', end: '17:00' },
        8:  { start: '17:10', end: '18:00' },
        9:  { start: '18:30', end: '19:20' },
        10: { start: '19:30', end: '20:20' },
        11: { start: '20:30', end: '21:20' }
    });

    const CN_DAY = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
    const DAY_LABELS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

    const RE_DAY = /(?:周|星期|礼拜)([一二三四五六日天1-7])/;
    const RE_DAY_GLOBAL = /(?:周|星期|礼拜)[一二三四五六日天1-7]/g;
    const RE_SEC = /(?:第)?(\d{1,2})(?:\s*[-–—~～]\s*(?:第)?(\d{1,2}))?节/;
    // 匹配多段周次列表（如 "1-4,6-16周"、"1,3-5周"、"1-16周(单)"、"1-5周(单),6-10周(双)"、"第5周"）
    const RE_WEEK_CLAUSE = /(?:第)?\d{1,2}(?:\s*-\s*(?:第)?\d{1,2})?(?:\s*[\(（]?\s*[单双]周?\s*[\)）]?)?(?:\s*[,，、]\s*(?:第)?\d{1,2}(?:\s*-\s*(?:第)?\d{1,2})?(?:\s*[\(（]?\s*[单双]周?\s*[\)）]?)?)*\s*周(?:\s*[\(（]?\s*[单双]周?\s*[\)）]?)?/g;

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));

    const normalizeDashes = (str) => String(str || '').replace(/(\d)\s*[-–—~～]\s*(\d)/g, '$1-$2');

    /**
     * 将周次表达式解析为升序去重的周次数组（1..30）
     * 支持："1-4,6-16周"、"1,3-5周"、"1-16周(单)"、"1-16周(双)"、"第5周"、"1-16单"
     * @param {string|number[]} weekInput
     * @returns {number[]}
     */
    const parseWeeksToken = (weekInput) => {
        if (Array.isArray(weekInput)) {
            return [...new Set(weekInput.map(Number).filter((w) => Number.isInteger(w) && w >= 1 && w <= 30))]
                .sort((a, b) => a - b);
        }
        const raw = normalizeDashes(weekInput).trim();
        if (!raw) return [];

        const weeks = new Set();
        const clauses = raw.match(RE_WEEK_CLAUSE) || [raw];

        for (const clause of clauses) {
            const trailingParityMatch = clause.match(/周\s*[\(（]?\s*([单双])周?\s*[\)）]?\s*$/);
            const trailingParity = trailingParityMatch ? trailingParityMatch[1] : '';

            const body = clause
                .replace(/周\s*[\(（]?\s*[单双]?周?\s*[\)）]?\s*$/, '')
                .replace(/周/g, '');

            const parts = body.split(/[,，、]+/).map((p) => p.trim()).filter(Boolean);
            for (const part of parts) {
                const m = part.match(/^(?:第)?(\d{1,2})(?:-(?:第)?(\d{1,2}))?(?:\s*[\(（]?\s*([单双])周?\s*[\)）]?)?$/);
                if (!m) continue;
                const start = parseInt(m[1], 10);
                const end = m[2] ? parseInt(m[2], 10) : start;
                const parity = m[3] || trailingParity;
                if (start < 1 || end < start || end > 30) continue;
                for (let w = start; w <= end; w++) {
                    if (parity === '单' && w % 2 === 0) continue;
                    if (parity === '双' && w % 2 !== 0) continue;
                    weeks.add(w);
                }
            }
        }
        return [...weeks].sort((a, b) => a - b);
    };

    const parseSingleSegment = (seg) => {
        const text = normalizeDashes(seg).trim();
        if (!text) return null;

        const dayMatch = text.match(RE_DAY);
        if (!dayMatch) return null;
        const dayText = dayMatch[1];
        const day = /^[1-7]$/.test(dayText) ? parseInt(dayText, 10) : CN_DAY[dayText];
        if (!day || day < 1 || day > 7) return null;

        const secMatch = text.match(RE_SEC);
        if (!secMatch) return null;
        const startPeriod = parseInt(secMatch[1], 10);
        const endPeriod = secMatch[2] ? parseInt(secMatch[2], 10) : startPeriod;
        if (startPeriod < 1 || endPeriod < startPeriod || endPeriod > 20) return null;

        const weekMatches = text.match(RE_WEEK_CLAUSE) || [];
        const weeks = weekMatches.length ? parseWeeksToken(weekMatches.join(', ')) : [];

        // 去掉星期、节次、周次后清理首尾分隔符，保留教室编号中的 - 和 /
        let room = text
            .replace(RE_DAY_GLOBAL, ' ')
            .replace(RE_SEC, ' ')
            .replace(RE_WEEK_CLAUSE, ' ')
            .replace(/[\s,，;；、|]+/g, ' ')
            .replace(/^[\(\[（【]+|[\)\]）】]+$/g, '')
            .trim();
        // 清理残余的孤立空括号
        room = room.replace(/\(\s*\)|（\s*）/g, '').trim();

        // 与 schedule_parser.js 约定一致：e 为结束节（不含）
        return { day, s: startPeriod, e: endPeriod + 1, weeks, room };
    };

    /**
     * 解析原始课程时间串为结构化数组
     * 绝不在周次逗号列表（如 "1-4,6-16周"）内部提前切分
     * @param {string} timeStr
     * @returns {Array<{day: number, s: number, e: number, weeks: number[], room: string}>}
     */
    const parseRawTimeSlots = (timeStr) => {
        const normalized = normalizeDashes(timeStr).trim();
        if (!normalized) return [];

        // 先按换行/分号/新星期前缀切分，绝不无条件按逗号切分以保护 "1-4,6-16周"
        const segments = normalized
            .split(/\r?\n+|[;；]+|[,，、]\s*(?=(?:周|星期|礼拜)[一二三四五六日天1-7])|(?=(?:周|星期|礼拜)[一二三四五六日天1-7])/)
            .map((seg) => seg.replace(/^[,，;；、\s]+|[,，;；、\s]+$/g, '').trim())
            .filter(Boolean);

        const slots = [];
        for (const seg of segments) {
            const parsed = parseSingleSegment(seg);
            if (parsed) slots.push(parsed);
        }
        return slots;
    };

    /**
     * 将升序周次数组压缩为易读描述（如 [1,2,3,4,6,7,8] -> "1-4,6-8周"）
     */
    const formatWeeksSummary = (weeks) => {
        const sorted = parseWeeksToken(weeks);
        if (!sorted.length) return '';
        const ranges = [];
        let start = sorted[0];
        let prev = sorted[0];
        for (let i = 1; i <= sorted.length; i++) {
            const cur = sorted[i];
            if (cur === prev + 1) {
                prev = cur;
            } else {
                ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
                start = cur;
                prev = cur;
            }
        }
        return `第${ranges.join(',')}周`;
    };

    // RFC 5545 文本转义
    const escapeIcsText = (value) => String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/\r\n|\r|\n/g, '\\n')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,');

    // RFC 5545 75-octet 折行（不在 UTF-8 多字节字符中间截断）
    const foldIcsLine = (line) => {
        const str = String(line);
        const chars = Array.from(str);
        const out = [];
        let current = '';
        let currentBytes = 0;

        const utf8ByteLength = (ch) => {
            const code = ch.codePointAt(0);
            if (code <= 0x7f) return 1;
            if (code <= 0x7ff) return 2;
            if (code <= 0xffff) return 3;
            return 4;
        };

        for (const ch of chars) {
            const bytes = utf8ByteLength(ch);
            const limit = out.length === 0 ? 75 : 74; // 续行含前导空格占 1 字节
            if (current && currentBytes + bytes > limit) {
                out.push(current);
                current = ch;
                currentBytes = bytes;
            } else {
                current += ch;
                currentBytes += bytes;
            }
        }
        if (current || out.length === 0) out.push(current);
        return out.join('\r\n ');
    };

    const parseDateYmd = (dateStr) => {
        const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        const y = parseInt(m[1], 10);
        const mo = parseInt(m[2], 10);
        const d = parseInt(m[3], 10);
        const dt = new Date(Date.UTC(y, mo - 1, d));
        if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
            return null;
        }
        return dt;
    };

    const pad2 = (n) => String(n).padStart(2, '0');

    const formatYmdCompact = (utcDate) => (
        `${utcDate.getUTCFullYear()}${pad2(utcDate.getUTCMonth() + 1)}${pad2(utcDate.getUTCDate())}`
    );

    const formatUtcStamp = (date) => {
        const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
        return (
            `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
            `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
        );
    };

    const addUtcDays = (utcDate, days) => {
        const next = new Date(utcDate.getTime());
        next.setUTCDate(next.getUTCDate() + days);
        return next;
    };

    // 确定性 FNV-1a 32-bit 哈希，保证重复导出 UID 一致
    const stableHash = (str) => {
        let hash = 0x811c9dc5;
        const s = String(str);
        for (let i = 0; i < s.length; i++) {
            hash ^= s.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193);
        }
        return (hash >>> 0).toString(16).padStart(8, '0');
    };

    const isSelectedCourse = (course) => {
        if (!course || typeof course !== 'object') return false;
        if (course.source !== undefined && course.source !== null && course.source !== '') {
            return course.source === 'selected';
        }
        if (course.cls !== undefined && course.cls !== null && course.cls !== '') {
            return course.cls === 'sel';
        }
        return false;
    };

    const resolveCourseRawSlots = (course) => {
        if (Array.isArray(course.rawSlots) && course.rawSlots.length) {
            return course.rawSlots.map((slot) => ({
                day: Number(slot.day),
                s: Number(slot.s),
                e: Number(slot.e),
                weeks: parseWeeksToken(slot.weeks),
                room: String(slot.room || '').trim()
            }));
        }
        if (Array.isArray(course.slots) && course.slots.length) {
            return course.slots.map((slot) => ({
                day: Number(slot.day),
                s: Number(slot.s),
                e: Number(slot.e),
                weeks: parseWeeksToken(slot.weeks),
                room: String(slot.room || '').trim()
            }));
        }
        if (course.day && course.s && course.e) {
            return [{
                day: Number(course.day),
                s: Number(course.s),
                e: Number(course.e),
                weeks: parseWeeksToken(course.weeks),
                room: String(course.room || '').trim()
            }];
        }
        return parseRawTimeSlots(course.timeStr || course.time || course.timeRaw || '');
    };

    /**
     * 生成 RFC 5545 VCALENDAR 字符串
     * @param {Array} courses
     * @param {{firstMonday: string, includePreselect?: boolean, calName?: string, now?: Date}} options
     * @returns {{ics: string, eventCount: number, skippedCount: number, dateCount: number}}
     */
    const buildIcsContent = (courses, options = {}) => {
        const {
            firstMonday,
            includePreselect = false,
            calName = 'NJU 课表',
            now = new Date()
        } = options;

        const baseMonday = parseDateYmd(firstMonday);
        if (!baseMonday) {
            throw new Error('Invalid firstMonday date; expected YYYY-MM-DD');
        }

        const dtstamp = formatUtcStamp(now);
        const list = Array.isArray(courses) ? courses : [];
        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//NJU-Hub//Course Timetable Exporter//ZH',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            `X-WR-CALNAME:${escapeIcsText(calName)}`,
            'X-WR-TIMEZONE:Asia/Shanghai',
            'BEGIN:VTIMEZONE',
            'TZID:Asia/Shanghai',
            'X-LIC-LOCATION:Asia/Shanghai',
            'BEGIN:STANDARD',
            'TZOFFSETFROM:+0800',
            'TZOFFSETTO:+0800',
            'TZNAME:CST',
            'DTSTART:19700101T000000',
            'END:STANDARD',
            'END:VTIMEZONE'
        ];

        let eventCount = 0;
        let skippedCount = 0;
        let dateCount = 0;

        for (const course of list) {
            if (!course || typeof course !== 'object') continue;
            const selected = isSelectedCourse(course);
            if (!includePreselect && !selected) continue;

            const name = String(course.name || '').trim();
            if (!name) {
                skippedCount++;
                continue;
            }

            const slots = resolveCourseRawSlots(course);
            let courseEvents = 0;
            const seenKeys = new Set();

            for (const slot of slots) {
                if (!slot || !Number.isInteger(slot.day) || slot.day < 1 || slot.day > 7) continue;
                const startBell = NJU_BELL_TIMES[slot.s];
                const endPeriod = slot.e - 1;
                const endBell = NJU_BELL_TIMES[endPeriod];
                if (!startBell || !endBell || endPeriod < slot.s) continue;

                const weeks = parseWeeksToken(slot.weeks);
                if (!weeks.length) continue;

                const room = String(slot.room || course.room || course.campus || '').trim();
                const dedupKey = `${slot.day}|${slot.s}|${slot.e}|${weeks.join(',')}|${room}`;
                if (seenKeys.has(dedupKey)) continue;
                seenKeys.add(dedupKey);

                const concreteDates = weeks.map((week) => (
                    formatYmdCompact(addUtcDays(baseMonday, (week - 1) * 7 + (slot.day - 1)))
                ));
                if (!concreteDates.length) continue;

                const startTime = startBell.start.replace(':', '') + '00';
                const endTime = endBell.end.replace(':', '') + '00';
                const firstDate = concreteDates[0];
                const restDates = concreteDates.slice(1);

                const summary = selected ? name : `${name} [预选]`;
                const descParts = [];
                if (course.teacher) descParts.push(`教师：${course.teacher}`);
                const periodLabel = slot.s === endPeriod ? `第${slot.s}节` : `第${slot.s}-${endPeriod}节`;
                descParts.push(`时间：${DAY_LABELS[slot.day]} ${periodLabel} (${startBell.start}-${endBell.end})`);
                descParts.push(`周次：${formatWeeksSummary(weeks)}`);
                if (course.code) descParts.push(`课程号：${course.code}`);
                if (course.clsName) descParts.push(`教学班：${course.clsName}`);
                if (!selected) descParts.push('状态：预选待抽签');
                if (course.note) descParts.push(`备注：${course.note}`);

                const uidSeed = `${name}|${course.teacher || ''}|${course.tcid || ''}|${slot.day}|${slot.s}|${slot.e}|${firstDate}|${room}|${selected ? 'sel' : 'pre'}`;
                const uid = `njuhub-${stableHash(uidSeed)}-${firstDate}@nju-hub.local`;

                lines.push('BEGIN:VEVENT');
                lines.push(`UID:${uid}`);
                lines.push(`DTSTAMP:${dtstamp}`);
                lines.push(`DTSTART;TZID=Asia/Shanghai:${firstDate}T${startTime}`);
                lines.push(`DTEND;TZID=Asia/Shanghai:${firstDate}T${endTime}`);
                if (restDates.length) {
                    const rdates = restDates.map((d) => `${d}T${startTime}`).join(',');
                    lines.push(`RDATE;TZID=Asia/Shanghai:${rdates}`);
                }
                lines.push(`SUMMARY:${escapeIcsText(summary)}`);
                if (room) lines.push(`LOCATION:${escapeIcsText(room)}`);
                if (descParts.length) lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
                lines.push(`STATUS:${selected ? 'CONFIRMED' : 'TENTATIVE'}`);
                lines.push('END:VEVENT');

                eventCount++;
                courseEvents++;
                dateCount += concreteDates.length;
            }

            if (courseEvents === 0) skippedCount++;
        }

        lines.push('END:VCALENDAR');
        const ics = lines.map(foldIcsLine).join('\r\n') + '\r\n';
        return { ics, eventCount, skippedCount, dateCount };
    };

    const downloadIcs = (ics, filename = 'NJU_课表.ics') => {
        if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
            return false;
        }
        const safeName = String(filename || 'NJU_课表.ics').replace(/[\\/:*?"<>|]/g, '_');
        const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = safeName;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
    };

    const api = {
        NJU_BELL_TIMES,
        parseWeeksToken,
        parseRawTimeSlots,
        formatWeeksSummary,
        escapeIcsText,
        escapeHtml,
        isSelectedCourse,
        buildIcsContent,
        downloadIcs
    };

    if (root) {
        root.__XK_ICS__ = api;
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
