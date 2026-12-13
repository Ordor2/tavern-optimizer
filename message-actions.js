import { createBranch } from '../../../bookmarks.js';
import { getLastMessageId } from '../../../macros.js';
import { saveItemizedPrompts, syncSwipeToMes } from '../../../../script.js';

// This module runs in each document. Native branches must snapshot the
// originating document's messages, metadata and selected swipe.
export function installBranching(owner) {
    const context = () => window.SillyTavern.getContext();
    const controller = () => owner.__TAVERN_OPTIMIZER__;
    const report = text => controller()?.notify?.(text);
    function enabled() {
        const c = context();
        return controller()?.isEnabled?.() && !c.groupId && c.characters[c.characterId]?.avatar && c.chatId;
    }
    function sameSource(source) {
        const c = context();
        return !c.groupId && c.characters[c.characterId]?.avatar === source.avatar && c.chatId === source.chatId
            && c.chat[source.index] === source.message && controller()?.getActiveWindow() === window;
    }

    // saveChat() can report a failed write through a toast and still resolve.
    // Check the actual snapshot before opening a new file in SillyTavern.
    async function verifyBranch(source, name) {
        const response = await window.fetch('/api/chats/get', {
            method: 'POST', headers: context().getRequestHeaders(),
            body: JSON.stringify({ avatar_url: source.avatar, ch_name: source.name, file_name: name }),
            signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(30000) : undefined,
        });
        if (!response.ok) return false;
        const chat = await response.json();
        const info = chat?.[0]?.chat_metadata;
        return source.writeOk !== false && Array.isArray(chat) && chat.length === source.index + 2 && info?.main_chat === source.chatId
            && (source.swipeId === null || (chat.at(-1)?.swipe_id === source.swipeId && chat.at(-1)?.mes === source.selectedText))
            && !!info.integrity && info.integrity !== source.originalIntegrity
            && (!source.writtenIntegrity || (source.committedIntegrity || source.writtenIntegrity) === info.integrity);
    }
    async function branch(index, swipeId = null, popup = null) {
        const app = controller();
        const c = context();
        if (owner.__TCT_BRANCH__) return '';
        if (!Number.isInteger(index) || !c.chat[index]) { report('没有找到要创建分支的消息。'); return ''; }
        if (!app?.canBranch(window) || document.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea')) {
            report('请先完成当前聊天的生成、编辑或保存，再创建分支。');
            return '';
        }
        const character = c.characters[c.characterId];
        const source = {
            win: window, index, avatar: character.avatar, name: character.name, chatId: c.chatId,
            swipeId, selectedText: swipeId === null ? null : c.chat[index].swipes?.[swipeId],
            originalIntegrity: c.chatMetadata?.integrity, message: c.chat[index],
            // A new branch has its own write result. A failed branch must not
            // leave a phantom unsaved reply attached to the parent chat.
            matches(payload) {
                const info = payload?.chat?.[0]?.chat_metadata;
                if (payload?.avatar_url !== this.avatar || !payload?.file_name || payload.file_name === this.chatId
                    || info?.main_chat !== this.chatId || !info.integrity || payload.chat.length !== index + 2) return false;
                this.writtenIntegrity = info.integrity;
                return true;
            },
            // Luker's repo creates a new version token on every successful
            // commit. Compare the read-back to that token, never to the
            // pre-save token from the branch snapshot.
            async recordSave(init, send) {
                this.writeOk = false;
                if (window.Luker && swipeId !== null) {
                    // Luker 2.10 rebuilds saveChat's messages from the active
                    // chat even when createBranch passed a swipe snapshot.
                    // Fix only this new file's wire copy, never the original.
                    const payload = JSON.parse(init.body);
                    const target = payload.chat.at(-1);
                    if (!syncSwipeToMes(null, swipeId, target) || target.mes !== this.selectedText) {
                        throw new Error('所选候选回复已变化，请重新打开候选列表。');
                    }
                    init = { ...init, body: JSON.stringify(payload) };
                }
                const response = await send(init);
                if (response.ok) {
                    const result = await response.clone().json().catch(() => null);
                    if (typeof result?.integrity === 'string') this.committedIntegrity = result.integrity;
                    this.writeOk = !result?.error && result?.ok !== false;
                }
                return response;
            },
        };
        owner.__TCT_BRANCH__ = source;
        document.documentElement.dataset.tctBranching = 'true';
        let name, verified = false;
        try {
            if (popup) await popup.completeCancelled();
            if (!sameSource(source)) throw new Error('source changed');
            name = await createBranch(index, { swipeId });
            if (!name || !sameSource(source) || !await verifyBranch(source, name)) throw new Error('branch verification failed');
            verified = true;
            await saveItemizedPrompts(name);
        } catch {
            // Only undo the link just appended by the native helper. Never
            // delete a file on an inconclusive read or retry a branch save.
            const links = source.message?.extra?.branches;
            if (!verified && name && Array.isArray(links) && links.at(-1) === name) links.pop();
            report('未能确认分支已保存，保留原对话。请先查看「其他对话」中的历史记录。');
            return '';
        } finally {
            delete document.documentElement.dataset.tctBranching;
            if (owner.__TCT_BRANCH__ === source) delete owner.__TCT_BRANCH__;
        }
        if (!sameSource(source) || !app.isEnabled()) {
            report('分支已保存，可从「其他对话」打开。');
            return name;
        }
        try { await app.openBranch(source.avatar, name); }
        catch { report('分支已保存，打开时出错，可从「其他对话」重试。'); }
        return name;
    }

    const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    const click = event => {
        const target = event.target;
        if (owner.__TCT_BRANCH__?.win === window && target?.closest?.('#sheld, #rm_print_characters_block, #options, #tct-panel, #tct-modes')) {
            stop(event); return;
        }
        const action = target?.closest?.('#chat .mes_create_branch, .swipe_picker_block .swipe_picker_branch');
        if (!action || !enabled()) return;
        if (action.classList.contains('swipe_picker_branch')) {
            const popup = context().Popup?.util?.popups?.find(p => p.dlg.contains(action));
            const pickerId = popup?.dlg.querySelector('input[id^="swipe_picker_id_"]')?.id;
            const match = /^swipe_picker_id_(\d+)$/.exec(pickerId || '');
            const swipeId = Number(action.closest('.swipe_picker_block').dataset.swipeId);
            if (!match || !Number.isInteger(swipeId)) return;
            stop(event);
            void branch(Number(match[1]), swipeId, popup);
            return;
        }
        const message = action.closest('.mes[mesid]');
        if (!message) return;
        stop(event);
        void branch(Number(message.getAttribute('mesid')));
    };
    const keydown = event => {
        if (owner.__TCT_BRANCH__?.win !== window) return;
        if ((event.key === 'Enter' && event.target?.id === 'send_textarea') || event.altKey || event.key.startsWith('Arrow')) stop(event);
    };
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', keydown, true);
    // Both hosts trigger a synthetic textarea click shortly after CHAT_LOADED
    // to focus the composer. If a user already opened a message menu, that
    // click would reach the document's outside-click handler and close it.
    const c = context(), loaded = (c.eventTypes || c.event_types)?.CHAT_LOADED;
    const input = window.jQuery?.('#send_textarea');
    let loadedAt = 0;
    const onLoaded = () => { loadedAt = Date.now(); };
    const keepMenu = event => {
        if (!event.isTrigger || event.originalEvent || Date.now() - loadedAt > 1000) return;
        if (document.querySelector('#chat .extraMesButtons.visible') && enabled()) {
            event.preventDefault();
            event.stopPropagation();
        }
    };
    if (loaded && input?.length) {
        c.eventSource.on(loaded, onLoaded);
        input.on('click.tctMessageMenu', keepMenu);
    }
    const command = context().SlashCommandParser?.commands?.['branch-create'];
    const original = command?.callback;
    async function createCommand(args, text) {
        if (!enabled()) return original.call(this, args, text);
        return await branch(Number(args?.mesId ?? (text === '' ? null : text) ?? getLastMessageId()));
    }
    if (typeof original === 'function') command.callback = createCommand;
    return () => {
        window.removeEventListener('click', click, true);
        window.removeEventListener('keydown', keydown, true);
        if (loaded && input?.length) {
            input.off('click.tctMessageMenu', keepMenu);
            if (c.eventSource.removeListener) c.eventSource.removeListener(loaded, onLoaded);
            else c.eventSource.off?.(loaded, onLoaded);
        }
        if (command?.callback === createCommand) command.callback = original;
    };
}
