// Read the source pixels, independent of the thumbnail's CSS crop or scale.
async function imagePng(img) {
    if (!img.complete) await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('图片加载失败');
    const canvas = img.ownerDocument.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片编码失败')), 'image/png');
    });
}

// Luker's desktop shell has no native image menu. Keep the browser menu elsewhere.
function installDesktopMenu(img, button) {
    const win = img.ownerDocument.defaultView;
    if (!win.LukerDesktop || !button.showPopover) return;
    img.addEventListener('contextmenu', event => {
        if (event.defaultPrevented || button.disabled) return;
        event.preventDefault();
        const menu = button.cloneNode(true);
        menu.className = 'tct-vis-copy-menu';
        menu.popover = 'auto';
        menu.addEventListener('click', e => {
            e.stopPropagation();
            menu.hidePopover();
            button.click();
        });
        menu.addEventListener('toggle', () => {
            if (!menu.matches(':popover-open')) menu.remove();
        });
        img.after(menu);
        menu.showPopover();
        const viewport = img.ownerDocument.documentElement;
        const rect = menu.getBoundingClientRect();
        menu.style.left = Math.max(0, Math.min(event.clientX, viewport.clientWidth - rect.width - 4)) + 'px';
        menu.style.top = Math.max(0, Math.min(event.clientY, viewport.clientHeight - rect.height - 4)) + 'px';
        menu.focus({ preventScroll: true });
    });
}

export function imageCopyButton(img, className, notify) {
    const doc = img.ownerDocument;
    const win = doc.defaultView;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = '复制图片';
    button.title = '将原尺寸图片复制到剪贴板';
    installDesktopMenu(img, button);
    button.addEventListener('click', async event => {
        event.stopPropagation();
        if (!win.navigator.clipboard?.write || !win.ClipboardItem) {
            notify('当前页面不支持复制图片，请使用 Luker 客户端、localhost 或 HTTPS 打开');
            return;
        }
        button.disabled = true;
        try {
            // Start the write during the user gesture, even if PNG encoding takes time.
            const item = new win.ClipboardItem({ 'image/png': imagePng(img) });
            await win.navigator.clipboard.write([item]);
            notify('已复制图片，可按 Ctrl+V 粘贴');
        } catch (err) {
            notify(err.name === 'NotAllowedError'
                ? '复制图片失败，请让窗口保持在前台并允许写入剪贴板'
                : '复制图片失败，请检查图片是否已加载或允许跨域读取');
        } finally {
            button.disabled = false;
        }
    });
    return button;
}

export function handleImageCopyShortcut(event, button) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
        || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'c') return;
    if (event.target?.isContentEditable || event.target?.matches?.('input, textarea, select')
        || button.ownerDocument.getSelection()?.toString()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) button.click();
}
