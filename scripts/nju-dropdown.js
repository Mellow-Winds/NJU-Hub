/* Shared outlined dropdown used by options and message pages.
 * Menu motion sequence/timings ported from MyBlog assets/js/search.js (Apache-2.0 MD3 menu motion). */
(() => {
    'use strict';

    const CHECK_SVG = '<svg class="nju-dropdown-check" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 12 4 4 8-8"/></svg>';
    const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

    class NjuDropdown {
        constructor(el) {
            this.el = el;
            this.trigger = el.querySelector('.nju-dropdown-trigger');
            this.menu = el.querySelector('.nju-dropdown-menu');
            this.textEl = el.querySelector('.nju-dropdown-text');
            this.options = [...el.querySelectorAll('li[data-value]')];
            this._value = this.options.find(o => o.classList.contains('active'))?.dataset.value || '';
            this._onChange = null;
            this._onThisDocClick = event => { if (!el.contains(event.target)) this.close(); };
            this._card = el.closest('.card');
            this._motion = [];
            this._sequence = 0;
            el._njuDropdown = this;
            this.init();
        }

        _cancelMotion() {
            this._motion.forEach(anim => anim.cancel());
            this._motion = [];
        }

        _animate(element, keyframes, timing) {
            if (typeof element?.animate !== 'function') return null;
            const animation = element.animate(keyframes, { fill: 'both', ...timing });
            this._motion.push(animation);
            return animation;
        }

        _complete(animation, token, callback) {
            if (!animation?.finished) {
                if (token === this._sequence) { this._cancelMotion(); callback(); }
                return;
            }
            animation.finished.then(() => {
                if (token !== this._sequence) return;
                this._cancelMotion();
                callback();
            }).catch(() => {});
        }

        _decorateOption(option) {
            if (option.querySelector('.nju-dropdown-check')) return;
            const label = document.createElement('span');
            label.className = 'nju-dropdown-option-label';
            label.textContent = option.textContent;
            option.textContent = '';
            option.insertAdjacentHTML('afterbegin', CHECK_SVG);
            option.appendChild(label);
        }

        init() {
            this.trigger.addEventListener('click', () => this.toggle());
            this.trigger.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.toggle(); }
                if (event.key === 'ArrowDown') { event.preventDefault(); if (!this.el.classList.contains('open')) this.open(); this._focusNext(); }
                if (event.key === 'ArrowUp') { event.preventDefault(); if (!this.el.classList.contains('open')) this.open(); this._focusPrev(); }
                if (event.key === 'Escape') { this.close(); this.trigger.focus(); }
            });
            this.bindOptions();
            this.setValue(this._value, true);
            this.menu.hidden = true;
            this.menu.setAttribute('aria-hidden', 'true');
        }

        bindOptions() {
            this.options.forEach(option => {
                this._decorateOption(option);
                option.tabIndex = -1;
                option.setAttribute('role', 'option');
                option.addEventListener('click', () => { this.setValue(option.dataset.value); this.close(); this.trigger.focus(); });
                option.addEventListener('keydown', event => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.setValue(option.dataset.value); this.close(); this.trigger.focus(); }
                    if (event.key === 'Escape') { event.preventDefault(); this.close(); this.trigger.focus(); }
                    if (event.key === 'ArrowDown') { event.preventDefault(); this._focusNext(); }
                    if (event.key === 'ArrowUp') { event.preventDefault(); this._focusPrev(); }
                    if (event.key === 'Tab') this.close();
                });
            });
        }

        open() {
            if (this.select?.matches(':disabled')) return;
            NjuDropdown.closeAll(this.el);
            const token = ++this._sequence;
            this._cancelMotion();

            const rect = this.trigger.getBoundingClientRect();
            const margin = 12;
            const spaceBelow = window.innerHeight - rect.bottom - margin;
            const spaceAbove = rect.top - margin;

            this.menu.hidden = false;
            this.menu.setAttribute('aria-hidden', 'false');
            this.menu.style.maxHeight = '';
            const fullHeight = Math.min(256, this.menu.scrollHeight || 192);
            const upward = spaceBelow < Math.min(fullHeight, 180) && spaceAbove > spaceBelow;
            const maxAvail = Math.max(48, Math.min(256, upward ? spaceAbove : spaceBelow));
            const height = Math.min(fullHeight, maxAvail);

            this.el.dataset.placement = upward ? 'above' : 'below';
            this.menu.style.maxHeight = `${maxAvail}px`;
            if (this._card) { this._card.style.position = 'relative'; this._card.style.zIndex = '100'; }
            this.el.classList.add('open');
            this.trigger.setAttribute('aria-expanded', 'true');
            document.addEventListener('pointerdown', this._onThisDocClick);

            if (reducedMotion()) {
                delete this.menu.dataset.motion;
                return;
            }

            this.menu.dataset.motion = 'opening';
            const timing = { duration: 500, easing: 'cubic-bezier(.3,0,0,1)' };
            const surface = this._animate(this.menu, [{ height: '0px' }, { height: `${height}px` }], timing);
            this._animate(this.menu, [{ opacity: 0 }, { opacity: 1 }], { duration: 50 });
            const order = upward ? [...this.options].reverse() : this.options;
            order.forEach((option, i) => {
                this._animate(option, [{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: i * 250 / Math.max(1, this.options.length) });
            });
            this._complete(surface, token, () => {
                this.menu.style.height = '';
                delete this.menu.dataset.motion;
            });
        }

        close(immediate = false) {
            if (this.menu.hidden && !this.el.classList.contains('open')) return;
            const token = ++this._sequence;
            const wasHeight = this.menu.getBoundingClientRect().height || 0;
            const wasOpacity = Number(getComputedStyle(this.menu).opacity) || 1;
            this._cancelMotion();
            document.removeEventListener('pointerdown', this._onThisDocClick);
            this.el.classList.remove('open');
            this.trigger.setAttribute('aria-expanded', 'false');
            this.menu.setAttribute('aria-hidden', 'true');

            const clearCardLayer = () => {
                if (!this._card) return;
                if (!this._card.querySelector('.nju-dropdown.open')) {
                    this._card.style.zIndex = '';
                    this._card.style.position = '';
                }
            };

            if (immediate || reducedMotion() || wasHeight <= 0) {
                this.menu.hidden = true;
                this.menu.style.height = '';
                delete this.menu.dataset.motion;
                clearCardLayer();
                return;
            }

            this.menu.dataset.motion = 'closing';
            const timing = { duration: 150, easing: 'cubic-bezier(.3,0,.8,.15)' };
            const surface = this._animate(this.menu, [{ height: `${wasHeight}px` }, { height: `${wasHeight * .35}px` }], timing);
            this._animate(this.menu, [{ opacity: wasOpacity }, { opacity: 0 }], { duration: 50, delay: 100 });
            const order = this.el.dataset.placement === 'above' ? this.options : [...this.options].reverse();
            order.forEach((option, i) => {
                this._animate(option, [{ opacity: 1 }, { opacity: 0 }], { duration: 50, delay: 50 + i * 50 / Math.max(1, this.options.length) });
            });
            this._complete(surface, token, () => {
                this.menu.hidden = true;
                this.menu.style.height = '';
                delete this.menu.dataset.motion;
                clearCardLayer();
            });
        }

        toggle() { this.el.classList.contains('open') ? this.close() : this.open(); }

        setValue(value, silent = false) {
            if (!silent && this.select?.matches(':disabled')) return;
            this._value = value;
            this.options.forEach(option => {
                const active = option.dataset.value === value;
                option.classList.toggle('active', active);
                option.setAttribute('aria-selected', String(active));
            });
            const selected = this.options.find(option => option.dataset.value === value);
            if (selected) {
                const labelEl = selected.querySelector('.nju-dropdown-option-label');
                this.textEl.textContent = (labelEl ? labelEl.textContent : selected.textContent).trim();
            }
            if (!silent && this._onChange) this._onChange(value);
        }

        getValue() { return this._value; }
        onChange(handler) { this._onChange = handler; return this; }

        _focusNext() {
            const active = this.options.includes(document.activeElement) ? document.activeElement : this.menu.querySelector('li.active') || this.options[0];
            this._setFocus(this.options[(this.options.indexOf(active) + 1) % this.options.length]);
        }

        _focusPrev() {
            const active = this.options.includes(document.activeElement) ? document.activeElement : this.menu.querySelector('li.active') || this.options[0];
            const index = this.options.indexOf(active);
            this._setFocus(this.options[(index - 1 + this.options.length) % this.options.length]);
        }

        _setFocus(option) {
            if (!option) return;
            this.options.forEach(item => item.style.outline = '');
            option.focus();
            option.scrollIntoView({ block: 'nearest' });
        }

        refresh(select = this.select) {
            this.menu.replaceChildren(...[...select.options].map(option => {
                const item = document.createElement('li');
                item.dataset.value = option.value;
                item.textContent = option.textContent;
                return item;
            }));
            this.options = [...this.menu.children];
            this.bindOptions();
            this.setValue(select.value, true);
        }

        static initAll(root = document) {
            root.querySelectorAll('.nju-dropdown').forEach(el => {
                if (!el._njuDropdown) el._njuDropdown = new NjuDropdown(el);
            });
        }

        static closeAll(exceptEl = null) {
            document.querySelectorAll('.nju-dropdown.open').forEach(el => {
                if (el !== exceptEl) el._njuDropdown?.close(true);
            });
        }

        static getById(id) { return document.getElementById(id)?._njuDropdown || null; }

        static fromSelect(select, onChange) {
            const wrapper = document.createElement('div');
            wrapper.className = 'nju-dropdown';
            wrapper.id = `${select.id}-dropdown`;
            wrapper.dataset.name = select.id;
            const trigger = document.createElement('div');
            trigger.className = 'nju-dropdown-trigger';
            trigger.tabIndex = 0;
            trigger.setAttribute('role', 'combobox');
            trigger.setAttribute('aria-expanded', 'false');
            trigger.setAttribute('aria-controls', `${wrapper.id}-menu`);
            const label = document.querySelector(`label[for="${select.id}"]`);
            if (label) {
                label.id ||= `${select.id}-label`;
                trigger.setAttribute('aria-labelledby', label.id);
            }
            const text = document.createElement('span');
            text.className = 'nju-dropdown-text';
            const arrow = document.createElement('span');
            arrow.className = 'nju-dropdown-arrow';
            arrow.setAttribute('aria-hidden', 'true');
            arrow.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
            trigger.append(text, arrow);
            const menu = document.createElement('ul');
            menu.className = 'nju-dropdown-menu';
            menu.id = `${wrapper.id}-menu`;
            menu.setAttribute('role', 'listbox');
            [...select.options].forEach(option => {
                const item = document.createElement('li');
                item.dataset.value = option.value;
                item.textContent = option.textContent;
                menu.append(item);
            });
            wrapper.append(trigger, menu);
            select.hidden = true;
            select.after(wrapper);
            const instance = new NjuDropdown(wrapper);
            instance.select = select;
            instance.onChange(value => { select.value = value; onChange?.(value); });
            instance.setValue(select.value, true);
            return instance;
        }
    }
    globalThis.NjuDropdown = NjuDropdown;
})();
