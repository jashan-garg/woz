'use strict';

const vscode = acquireVsCodeApi();
const byId = (id) => document.getElementById(id);
const question = byId('question');
const includeActiveFile = byId('include-active-file');
const searchProject = byId('search-project');
for (const [key, control] of Object.entries({ includeActiveFile, searchProject })) {
    control.checked = vscode.getState()?.[key] !== false;
    control.addEventListener('change', () => vscode.setState({ ...vscode.getState(), [key]: control.checked }));
}
const conversation = byId('conversation');
const attachments = byId('attachments');
const modeButtons = [...document.querySelectorAll('button[data-mode]')];
let mode = 'chat';
for (const button of modeButtons) {
    button.addEventListener('click', () => {
        mode = button.dataset.mode;
        for (const control of modeButtons) control.setAttribute('aria-pressed', String(control === button));
    });
}
let state;
let displayedTurns = '';
let displayedAttachments = '';

function textElement(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
}

function drawTurns(turns, scope, fix) {
    const key = JSON.stringify([scope, turns, fix]);
    if (key === displayedTurns) return;
    displayedTurns = key;
    const nearBottom = conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight < 80;
    conversation.replaceChildren();
    for (const turn of turns) {
        const user = textElement('article', 'message user', '');
        user.append(textElement('strong', 'speaker', 'You'), textElement('div', 'messageText', turn.question));

        const reply = textElement('article', 'message reply', '');
        const header = textElement('header', 'replyHeading', '');
        const copy = textElement('button', 'quiet', 'Copy');
        copy.type = 'button';
        copy.setAttribute('aria-label', 'Copy Woz reply');
        copy.addEventListener('click', () => vscode.postMessage({ type: 'copy', id: turn.id }));
        header.append(textElement('strong', 'speaker', 'Woz'), copy);
        reply.append(header, textElement('div', 'messageText', turn.answer));
        if (fix?.turnId === turn.id) {
            const controls = textElement('div', 'fixControls', '');
            if (fix.applied) {
                controls.append(textElement('span', 'fixApplied', 'Changes applied in VS Code'));
            } else {
                fix.paths.forEach((path, index) => {
                    const preview = textElement('button', '', 'Preview ' + path);
                    preview.type = 'button';
                    preview.addEventListener('click', () => vscode.postMessage({ type: 'previewFix', id: turn.id, index }));
                    controls.append(preview);
                });
                const apply = textElement('button', 'primary', 'Apply changes');
                apply.type = 'button';
                apply.addEventListener('click', () => vscode.postMessage({ type: 'applyFix', id: turn.id }));
                controls.append(apply);
            }
            reply.append(controls);
        }
        conversation.append(user, reply);
    }
    if (nearBottom) conversation.scrollTop = conversation.scrollHeight;
}

function drawAttachments(items) {
    const key = JSON.stringify(items);
    if (key === displayedAttachments) return;
    displayedAttachments = key;
    attachments.replaceChildren();
    items.forEach((item, index) => {
        const card = textElement('div', 'attachment', '');
        const name = textElement('span', 'attachmentName', item.name);
        name.title = item.name;
        const size = textElement('span', 'attachmentSize', item.size.toLocaleString() + ' chars');
        const remove = textElement('button', 'quiet remove', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Remove ' + item.name);
        remove.addEventListener('click', () => vscode.postMessage({ type: 'remove', index }));
        card.append(name, size, remove);
        attachments.append(card);
    });
}

function draw(next) {
    if (state?.scope !== next.scope) question.value = '';
    state = next;
    byId('folder').textContent = state.folder === state.project?.name ? '' : state.folder || 'Workspace';
    byId('project').textContent = state.project?.name || '';
    byId('choose').hidden = !state.canChooseFolder;
    byId('onboarding').hidden = Boolean(state.project);
    byId('session').hidden = !state.project;
    byId('connect').hidden = !state.folder;
    byId('guide').textContent = state.folder
        ? 'Choose the project that matches this workspace.'
        : state.hasFolder ? 'Select a workspace folder to get started.' : 'Open a workspace folder to get started.';
    byId('status').textContent = state.error || state.status || '';
    byId('status').classList.toggle('error', Boolean(state.error));
    byId('active-file-context').hidden = !state.activeFile;
    byId('active-file-name').textContent = state.activeFile || '';
    drawTurns(state.turns, state.scope, state.fix);
    drawAttachments(state.attachments);
    for (const control of document.querySelectorAll('button, input, textarea')) control.disabled = state.busy;
}

document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button[data-action]');
    if (button && !button.disabled) vscode.postMessage({ type: button.dataset.action });
});

byId('composer').addEventListener('submit', (event) => {
    event.preventDefault();
    const prompt = question.value.trim();
    if (prompt && !state?.busy) {
        const activeFile = includeActiveFile.checked ? state?.activeFile ?? undefined : null;
        vscode.postMessage({
            type: 'send', mode, question: prompt, activeFile, searchProject: searchProject.checked,
        });
    }
});

window.addEventListener('message', ({ data }) => {
    if (data.type === 'state') draw(data);
    if (data.type === 'clearDraft') question.value = '';
});

vscode.postMessage({ type: 'ready' });
