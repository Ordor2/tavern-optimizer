import { createModeSwitch } from './modes.js';

// Both runtimes use one menu in the top document. When the active chat is
// inside a frame, position relative to the tab strip in that document.
export function createTabPanel(host, mode, closePanel) {
    const doc = host.document;
    const make = (tag, id, title) => {
        const node = doc.createElement(tag);
        node.id = 'tct-' + id;
        node.hidden = true;
        if (title) {
            node.setAttribute('role', 'dialog');
            node.setAttribute('aria-label', title);
        }
        return node;
    };
    const panel = make('section', 'panel', '全部对话');
    const picker = make('div', 'picker');
    const modes = make('section', 'modes', '运行模式');
    const toast = make('div', 'toast');
    toast.setAttribute('role', 'status');
    modes.innerHTML = '<div class="tct-row"><strong class="tct-heading">运行模式</strong><button type="button" class="tct-button tct-icon-button" aria-label="关闭模式菜单">×</button></div>';
    modes.append(createModeSwitch(doc, mode, host.__TCT_SETTINGS_BRIDGE__.switchMode));
    doc.body.append(panel, modes, toast);

    let animation = 0, timer = 0;
    const activeView = () => host.__TAVERN_OPTIMIZER__?.getActiveWindow?.() || host;
    const strip = () => activeView().document.getElementById('tct-chat-tabs');
    function anchor(selector) { return strip()?.querySelector(selector); }
    function expanded() {
        anchor('.tct-tabs-list')?.setAttribute('aria-expanded', String(!panel.hidden && picker.hidden));
        anchor('.tct-tabs-add')?.setAttribute('aria-expanded', String(!panel.hidden && !picker.hidden && panel.dataset.intent !== 'new'));
        anchor('.tct-tabs-new')?.setAttribute('aria-expanded', String(!panel.hidden && !picker.hidden && panel.dataset.intent === 'new'));
        anchor('.tct-tabs-mode')?.setAttribute('aria-expanded', String(!modes.hidden));
    }
    function position() {
        if (modes.hidden && panel.hidden && toast.hidden) return;
        const win = activeView();
        const topFrame = win === host ? null : win.frameElement?.getBoundingClientRect();
        const viewport = host.visualViewport;
        const x = viewport?.offsetLeft || 0, y = viewport?.offsetTop || 0;
        const width = viewport?.width || host.innerWidth, height = viewport?.height || host.innerHeight;
        const box = strip()?.getBoundingClientRect();
        const bottom = y + height - 10;
        const top = Math.max(y + 6, Math.min((box?.bottom ?? 40) + (topFrame?.top || 0) + 6, bottom - Math.min(170, height * .6)));
        let toastTop = bottom;
        if (!toast.hidden) {
            const input = win.document.getElementById('form_sheld');
            const reserve = Math.min(height * .36, (input?.offsetHeight || 46) + 8);
            toast.style.maxWidth = Math.min(500, width - 24) + 'px';
            toast.style.left = x + width / 2 + 'px';
            toastTop = Math.max(y + 6, bottom - reserve - toast.offsetHeight);
            toast.style.top = toastTop + 'px';
        }
        for (const popup of [panel, modes]) {
            if (popup.hidden) continue;
            const size = Math.min(popup === panel ? 436 : 386, width - 16);
            const left = (topFrame?.left || 0) + (popup === panel && picker.hidden ? box?.left || 0 : (box?.right || width) - size);
            popup.style.width = size + 'px';
            popup.style.left = Math.max(x + 8, Math.min(x + width - size - 8, left)) + 'px';
            popup.style.top = top + 'px';
            // On phones reserve a gap for the notice above the keyboard.
            const room = !toast.hidden && toastTop - top >= 230 && left < x + (width + toast.offsetWidth) / 2 &&
                left + size > x + (width - toast.offsetWidth) / 2 ? toastTop - 6 : bottom;
            popup.style.maxHeight = Math.max(70, room - top) + 'px';
        }
    }
    function schedule() {
        if (!animation) animation = host.requestAnimationFrame(() => { animation = 0; position(); });
    }
    function dismiss(focus = false) {
        const trigger = !modes.hidden
            ? '.tct-tabs-mode'
            : (!picker.hidden ? (panel.dataset.intent === 'new' ? '.tct-tabs-new' : '.tct-tabs-add') : '.tct-tabs-list');
        modes.hidden = true;
        if (!panel.hidden) closePanel();
        expanded();
        if (focus) anchor(trigger)?.focus({ preventScroll: true });
    }
    modes.querySelector('button').addEventListener('click', () => dismiss(true));
    function listen(win) {
        const outside = event => {
            if (modes.hidden && panel.hidden) return;
            if (modes.contains(event.target) || panel.contains(event.target) || event.target?.closest?.('.tct-tabs-mode,.tct-tabs-add,.tct-tabs-new,.tct-tabs-list')) return;
            dismiss();
        };
        const escape = event => {
            if ((modes.hidden && panel.hidden) || event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            const cancel = panel.querySelector('.tct-alias-cancel');
            if (cancel && !panel.hidden) { cancel.click(); return; }
            dismiss(true);
        };
        win.addEventListener('pointerdown', outside, true);
        win.addEventListener('keydown', escape, true);
        return () => {
            win.removeEventListener('pointerdown', outside, true);
            win.removeEventListener('keydown', escape, true);
        };
    }
    const unlisten = listen(host);
    const observer = typeof host.ResizeObserver === 'function' ? new host.ResizeObserver(schedule) : null;
    observer?.observe(panel); observer?.observe(modes);
    host.addEventListener('resize', schedule);
    host.visualViewport?.addEventListener('resize', schedule);
    host.visualViewport?.addEventListener('scroll', schedule);
    return {
        panel, picker, listen, position,
        update(open, picking) {
            const resetScroll = panel.hidden || picker.hidden === picking;
            if (open) modes.hidden = true;
            panel.hidden = !open;
            picker.hidden = !picking;
            panel.setAttribute('aria-label', picking ? '打开对话' : '全部对话');
            if (resetScroll && open) panel.scrollTop = 0;
            if (!strip()) modes.hidden = true;
            expanded();
            position();
        },
        toggleMode() {
            modes.hidden = !modes.hidden;
            if (!modes.hidden) {
                modes.scrollTop = 0;
                position();
                modes.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
            }
            expanded();
        },
        theme(night) {
            for (const node of [panel, modes, toast]) node.dataset.night = String(night);
        },
        notify(message) {
            toast.textContent = message;
            toast.hidden = false;
            position();
            host.clearTimeout(timer);
            timer = host.setTimeout(() => { toast.hidden = true; schedule(); }, 4800);
        },
        dispose() {
            host.clearTimeout(timer); host.cancelAnimationFrame(animation);
            unlisten(); observer?.disconnect();
            host.removeEventListener('resize', schedule);
            host.visualViewport?.removeEventListener('resize', schedule);
            host.visualViewport?.removeEventListener('scroll', schedule);
            for (const node of [panel, modes, toast]) node.remove();
        },
    };
}
