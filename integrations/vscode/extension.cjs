'use strict';

const vscode = require('vscode');
const { randomBytes, randomUUID } = require('node:crypto');
const { join, relative, sep } = require('node:path');
const { defaultOrigin, request, wozOrigin } = require('./client.cjs');
const { relativeFile, workspaceDiff, attachment, stageAttachment, canIncludeActiveFile } = require('./workspace-context.cjs');
const { projectFiles, formatProjectFiles, sourcePath } = require('./project-context.cjs');
const { anchoredChanges } = require('./fix-edits.cjs');

const bindingState = 'woz.projectBindings';
const folderState = 'woz.projectFolder';

function activate(context) {
    const panel = new ProjectChat(context);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('woz.chat', panel),
        vscode.workspace.registerTextDocumentContentProvider('woz-fix', {
            provideTextDocumentContent: (uri) => panel.pendingFix?.documents.get(uri.toString()) ?? '',
        }),
        vscode.commands.registerCommand('woz.focusChat', () => vscode.commands.executeCommand('woz.chat.focus')),
        vscode.commands.registerCommand('woz.attachSelection', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!panel.folder) await panel.workspaceChanged();
            await panel.receive({ type: 'attachSelection' }, editor);
            await vscode.commands.executeCommand('woz.chat.focus');
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => panel.workspaceChanged(true)),
        vscode.window.onDidChangeActiveTextEditor(() => {
            if (!panel.busy) panel.render();
        }),
        vscode.workspace.onDidChangeTextDocument(({ document }) => {
            if (!panel.busy && document === vscode.window.activeTextEditor?.document) panel.render();
        }),
    );
}

class ProjectChat {
    constructor(context) {
        this.context = context;
        this.folder = null;
        this.binding = null;
        this.turns = [];
        this.attachments = [];
        this.pendingFix = null;
        this.busy = false;
        this.epoch = 0;
    }

    resolveWebviewView(view) {
        this.view = view;
        const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: [media] };
        view.webview.html = panelHtml(view.webview, media);
        view.webview.onDidReceiveMessage((event) => void this.receive(event));
        view.onDidDispose(() => {
            if (this.view === view) this.view = undefined;
        });
    }

    folders() {
        return (vscode.workspace.workspaceFolders || []).filter((folder) => folder.uri.scheme === 'file');
    }

    async workspaceChanged(reload = false) {
        if (this.folder && this.folders().some(({ uri }) => uri.toString() === this.folder.uri.toString())) {
            if (reload) await this.loadFolder(this.folder);
            else this.render();
            return;
        }
        const selected = this.folders().find(({ uri }) => uri.toString() === this.context.workspaceState.get(folderState));
        const fromEditor = vscode.window.activeTextEditor && vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri);
        const folders = this.folders();
        const current = folders.find(({ uri }) => uri.toString() === fromEditor?.uri.toString());
        await this.loadFolder(selected || current || (folders.length === 1 ? folders[0] : null));
    }

    async loadFolder(folder) {
        const epoch = ++this.epoch;
        this.folder = folder;
        this.binding = folder ? this.context.workspaceState.get(bindingState, {})[folder.uri.toString()] || null : null;
        this.turns = [];
        this.attachments = [];
        this.pendingFix = null;
        this.error = '';
        this.busy = Boolean(this.binding);
        this.render();
        if (!this.binding) return;
        try {
            const binding = this.binding;
            const token = await this.getToken(binding);
            const [info, history] = await Promise.all([
                request(binding.origin, '/api/vscode/connect', { token }),
                request(binding.origin, '/api/vscode/chat?threadId=' + binding.threadId, { token }),
            ]);
            if (epoch !== this.epoch) return;
            if (info.project.id !== binding.project.id) throw new Error('This connection does not match the linked project.');
            this.binding = { ...binding, project: info.project };
            this.turns = history.turns;
        } catch (error) {
            if (epoch === this.epoch) this.error = error.message;
        } finally {
            if (epoch === this.epoch) {
                this.busy = false;
                this.render();
            }
        }
    }

    async getToken(binding = this.binding) {
        const token = binding && await this.context.secrets.get('woz.connection.' + binding.key);
        if (!token) throw new Error('Reconnect this workspace to Woz.');
        return token;
    }

    async saveBinding(folder, binding) {
        const key = folder.uri.toString();
        const bindings = { ...this.context.workspaceState.get(bindingState, {}) };
        if (binding) bindings[key] = binding;
        else delete bindings[key];
        await this.context.workspaceState.update(bindingState, bindings);
    }

    async chooseFolder() {
        const picked = await vscode.window.showQuickPick(
            this.folders().map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
            { placeHolder: 'Choose a workspace folder for Woz' },
        );
        if (!picked) return;
        await this.context.workspaceState.update(folderState, picked.folder.uri.toString());
        await this.loadFolder(picked.folder);
    }

    async connect() {
        const folder = this.folder;
        if (!folder || this.binding) return;
        const epoch = this.epoch;
        const settings = vscode.workspace.getConfiguration('woz').inspect('serverUrl');
        const origin = wozOrigin(settings?.globalValue ?? defaultOrigin);
        await vscode.env.openExternal(vscode.Uri.parse(origin + '/projects'));
        const code = await vscode.window.showInputBox({
            title: 'Connect a Woz project',
            prompt: 'In Woz, choose this project, open VS Code connections, and generate a code.',
            placeHolder: 'Paste connection code',
            password: true,
            ignoreFocusOut: true,
            validateInput: (value) => /^woz_link_[A-Za-z0-9_-]{43}$/.test(value.trim()) ? undefined : 'Paste a connection code from Woz.',
        });
        if (!code || epoch !== this.epoch) return;

        const token = 'woz_vsc_' + randomBytes(32).toString('base64url');
        const { project } = await request(origin, '/api/vscode/connect', {
            method: 'POST', body: { code: code.trim(), token, workspaceName: folder.name.slice(0, 80) },
        });
        const binding = { key: randomUUID(), origin, project, threadId: randomUUID() };
        const secretKey = 'woz.connection.' + binding.key;
        try {
            if (epoch !== this.epoch) throw new Error('The workspace folder changed during connection.');
            await this.context.secrets.store(secretKey, token);
            await this.saveBinding(folder, binding);
            if (epoch === this.epoch) this.binding = binding;
        } catch (error) {
            await request(origin, '/api/vscode/connect', { token, method: 'DELETE' }).catch(() => {});
            await this.context.secrets.delete(secretKey).catch(() => {});
            throw error;
        }
    }

    async disconnect() {
        if (!this.binding || !this.folder) return;
        const binding = this.binding;
        const folder = this.folder;
        const epoch = this.epoch;
        const token = await this.context.secrets.get('woz.connection.' + binding.key);
        if (token) await request(binding.origin, '/api/vscode/connect', { token, method: 'DELETE' });
        await this.saveBinding(folder, null);
        await this.context.secrets.delete('woz.connection.' + binding.key);
        if (epoch === this.epoch) {
            this.binding = null;
            this.turns = [];
            this.attachments = [];
            this.pendingFix = null;
        }
    }

    editorUri(editor) {
        const uri = editor?.document.uri;
        if (uri?.scheme === 'file' && this.folder &&
            vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() === this.folder.uri.toString()) return uri;
    }

    otherFolderPaths() {
        return this.folders().filter(({ uri }) => uri.fsPath !== this.folder.uri.fsPath).map(({ uri }) => uri.fsPath);
    }

    activeFile(editor = vscode.window.activeTextEditor) {
        const uri = this.editorUri(editor);
        if (!uri) return null;
        const { document } = editor;
        const name = relative(this.folder.uri.fsPath, uri.fsPath).split(sep).join('/');
        const length = document.offsetAt(document.lineAt(document.lineCount - 1).range.end);
        return canIncludeActiveFile(name, document.languageId, length) ? name : null;
    }

    async attach(kind, editor = vscode.window.activeTextEditor) {
        if (!this.binding || !this.folder) return;
        const root = this.folder.uri.fsPath;
        const epoch = this.epoch;
        const otherFolders = this.otherFolderPaths();
        let item;
        if (kind === 'diff') {
            item = attachment('diff', 'Git changes', await workspaceDiff(root, otherFolders));
        } else {
            const uri = this.editorUri(editor);
            if (!uri) throw new Error('Open a file in the linked workspace folder.');
            const name = await relativeFile(root, uri.fsPath, otherFolders);
            if (kind === 'selection') {
                if (editor.selection.isEmpty) throw new Error('Select code in a file in the linked folder.');
                item = attachment('selection', name + ':' + (editor.selection.start.line + 1), editor.document.getText(editor.selection));
            } else {
                item = attachment('file', name, editor.document.getText());
            }
        }
        if (epoch === this.epoch) this.attachments = stageAttachment(this.attachments, item);
    }

    async fixDocument(name) {
        if (!sourcePath(name)) throw new Error('The proposed edit targets an unsupported file.');
        const folder = this.folder;
        const file = join(folder.uri.fsPath, name);
        const uri = vscode.Uri.file(file);
        const canonicalName = await relativeFile(folder.uri.fsPath, file, this.otherFolderPaths());
        if (canonicalName !== name || vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() !== folder.uri.toString()) {
            throw new Error('A proposed edit is outside the linked workspace folder.');
        }
        return vscode.workspace.openTextDocument(uri);
    }

    async prepareFix(turnId, edits, editableFiles, epoch) {
        const allowed = new Set(editableFiles.map(({ path }) => path));
        const grouped = new Map();
        for (const edit of edits) {
            if (!allowed.has(edit.path) || typeof edit.before !== 'string' || typeof edit.after !== 'string') {
                throw new Error('Woz returned a change for a file outside the reviewed context.');
            }
            const group = grouped.get(edit.path) || [];
            group.push(edit);
            grouped.set(edit.path, group);
        }
        const files = [];
        const documents = new Map();
        const id = randomUUID();
        for (const [path, group] of grouped) {
            if (epoch !== this.epoch) return;
            const document = await this.fixDocument(path);
            const source = document.getText();
            const { changes, updated } = anchoredChanges(source, group);
            const preview = vscode.Uri.from({ scheme: 'woz-fix', authority: id, path: '/' + path });
            documents.set(preview.toString(), updated);
            files.push({ path, source, changes, preview });
        }
        if (epoch === this.epoch) this.pendingFix = { turnId, files, documents, applied: false };
    }

    async currentFixDocument(file) {
        const document = await this.fixDocument(file.path);
        if (document.getText() !== file.source) {
            throw new Error(file.path + ' changed after the proposal. Ask Woz to regenerate the fix.');
        }
        return document;
    }

    async previewFix(data, epoch) {
        const fix = this.pendingFix;
        const file = fix?.turnId === data.id && !fix.applied && fix.files[data.index];
        if (!file) return;
        const document = await this.currentFixDocument(file);
        if (epoch === this.epoch) {
            await vscode.commands.executeCommand('vscode.diff', document.uri, file.preview, file.path + ' · Woz fix');
        }
    }

    async applyFix(data, epoch) {
        const fix = this.pendingFix;
        if (!fix || fix.turnId !== data.id || fix.applied) return;
        const checked = [];
        for (const file of fix.files) {
            if (epoch !== this.epoch) return;
            checked.push({ file, document: await this.currentFixDocument(file) });
        }
        if (epoch !== this.epoch) return;
        const edit = new vscode.WorkspaceEdit();
        for (const { file, document } of checked) {
            if (document.getText() !== file.source) throw new Error(file.path + ' changed after the proposal.');
            for (const { start, end, replacement } of file.changes) {
                edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), replacement);
            }
        }
        if (!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code could not apply the proposed edits.');
        fix.applied = true;
    }

    async send(data) {
        const binding = this.binding;
        if (!binding || typeof data.question !== 'string') return;
        const question = data.question.trim();
        if (!question || question.length > 4000) return;
        const epoch = this.epoch;
        const mode = data.mode === 'fix' ? 'fix' : data.mode === 'review' ? 'review' : 'chat';
        const attachments = [...this.attachments];
        if (!attachments.length && typeof data.activeFile === 'string') {
            const editor = vscode.window.activeTextEditor;
            const name = this.activeFile(editor);
            if (!name || name !== data.activeFile) throw new Error('The active file changed. Check the file shown and send again.');
            const canonicalName = await relativeFile(this.folder.uri.fsPath, editor.document.uri.fsPath, this.otherFolderPaths());
            if (epoch !== this.epoch) return;
            if (canonicalName !== name || editor !== vscode.window.activeTextEditor || this.activeFile(editor) !== name) {
                throw new Error('The active file could not be included. Check the file shown or attach it explicitly.');
            }
            const source = editor.document.getText();
            if (source.trim()) attachments.push(attachment('file', name, source));
        }
        const available = Math.min(24_000, 40_000 - attachments.reduce((length, item) => length + item.text.length, 0));
        let sources = [];
        if (data.searchProject === true && (mode === 'fix' || attachments.length < 3) && available >= 512) {
            this.render('Searching linked project…');
            const excludedFile = data.activeFile === null ? this.activeFile() : null;
            sources = await projectFiles(this.folder.uri.fsPath, this.otherFolderPaths(), question, attachments, excludedFile, available)
                .catch(() => { throw new Error('Could not search the linked project. Turn off project search to send with your current attachments.'); });
            if (epoch !== this.epoch) return;
        }
        const editableFiles = mode === 'fix' ? [...attachments.filter((item) => item.kind !== 'diff')
            .map((item) => ({ path: item.kind === 'selection' ? item.name.replace(/:\d+$/, '') : item.name, text: item.text }))
            .filter(({ path }) => sourcePath(path)), ...sources] : undefined;
        if (editableFiles && !editableFiles.length) throw new Error('Open a source file or enable project search to propose a fix.');
        if (!editableFiles && sources.length) attachments.push(attachment('file', 'Linked project source excerpts', formatProjectFiles(sources)));
        const body = { id: randomUUID(), threadId: binding.threadId, mode, question,
            attachments: editableFiles ? attachments.filter((item) => item.kind === 'diff') : attachments,
            ...(editableFiles ? { editableFiles } : {}),
        };
        this.render(mode === 'fix' ? 'Preparing a fix…' : mode === 'review' ? 'Reviewing…' : 'Waiting for Woz…');
        const token = await this.getToken(binding);
        if (epoch !== this.epoch) return;
        const { turn: { edits, ...turn } } = await request(binding.origin, '/api/vscode/chat', { method: 'POST', token, body });
        if (epoch === this.epoch) {
            this.turns.push(turn);
            this.attachments = [];
            this.view?.webview.postMessage({ type: 'clearDraft' });
            if (editableFiles) {
                this.pendingFix = null;
                if (Array.isArray(edits) && edits.length && edits.length <= 8) await this.prepareFix(turn.id, edits, editableFiles, epoch);
            }
        }
    }

    async newChat() {
        if (!this.binding || !this.folder) return;
        const binding = { ...this.binding, threadId: randomUUID() };
        const epoch = this.epoch;
        await this.saveBinding(this.folder, binding);
        if (epoch === this.epoch) {
            this.binding = binding;
            this.turns = [];
            this.attachments = [];
            this.pendingFix = null;
        }
    }

    async receive(data, editor) {
        if (!data || typeof data !== 'object' || !vscode.workspace.isTrusted) return;
        if (data.type === 'ready') {
            if (!this.folder && !this.busy) await this.workspaceChanged();
            else this.render();
            return;
        }
        if (this.busy) return;
        this.busy = true;
        this.error = '';
        this.render();
        const epoch = this.epoch;
        try {
            switch (data.type) {
                case 'chooseFolder': await this.chooseFolder(); break;
                case 'connect': await this.connect(); break;
                case 'disconnect': await this.disconnect(); break;
                case 'newChat': await this.newChat(); break;
                case 'attachSelection': await this.attach('selection', editor); break;
                case 'attachFile': await this.attach('file'); break;
                case 'attachDiff': await this.attach('diff'); break;
                case 'send': await this.send(data); break;
                case 'previewFix': await this.previewFix(data, epoch); break;
                case 'applyFix': await this.applyFix(data, epoch); break;
                case 'remove':
                    if (Number.isInteger(data.index)) this.attachments.splice(data.index, 1);
                    break;
                case 'copy': {
                    const turn = this.turns.find((item) => item.id === data.id);
                    if (turn) await vscode.env.clipboard.writeText(turn.answer);
                    break;
                }
            }
        } catch (error) {
            if (epoch === this.epoch) this.error = error.message || 'The Woz action failed.';
        } finally {
            if (epoch === this.epoch) {
                this.busy = false;
                this.render();
            }
        }
    }

    render(status) {
        const key = this.binding ? this.binding.key + ':' + this.binding.threadId : this.folder?.uri.toString();
        this.view?.webview.postMessage({
            type: 'state', scope: key, folder: this.folder?.name, project: this.binding?.project,
            canChooseFolder: this.folders().length > 1, hasFolder: this.folders().length > 0,
            busy: this.busy, error: this.error, status, turns: this.turns,
            activeFile: this.binding && !this.attachments.length ? this.activeFile() : null,
            fix: this.pendingFix && {
                turnId: this.pendingFix.turnId, applied: this.pendingFix.applied,
                paths: this.pendingFix.files.map(({ path }) => path),
            },
            attachments: this.attachments.map(({ kind, name, text }) => ({ kind, name, size: text.length })),
        });
    }
}

function panelHtml(webview, media) {
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.css'));
    const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.js'));
    const nonce = randomBytes(18).toString('base64url');
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}"><title>Woz Project Chat</title></head><body>
<header class="project">
  <div><span id="folder"></span><strong id="project"></strong></div>
  <button id="choose" class="quiet" data-action="chooseFolder" hidden>Switch folder</button>
</header>
<p id="status" role="status"></p>
<section id="onboarding">
  <h2>Link a Woz project</h2>
  <p id="guide">Choose the project that matches this workspace.</p>
  <button id="connect" class="primary" data-action="connect">Connect project</button>
</section>
<main id="session" hidden>
  <nav aria-label="Chat controls"><button class="quiet" data-action="newChat">New chat</button><button class="quiet" data-action="disconnect">Disconnect</button></nav>
  <section id="conversation" aria-label="Conversation" aria-live="polite"></section>
  <form id="composer">
    <label id="active-file-context" class="activeFile" hidden>
      <input type="checkbox" id="include-active-file" checked>
      <span>Include <strong id="active-file-name"></strong></span>
    </label>
    <label class="activeFile">
      <input type="checkbox" id="search-project" checked>
      <span>Search linked project files</span>
    </label>
    <div class="attachments" id="attachments" aria-label="Attachments"></div>
    <div class="attach" aria-label="Add context">
      <button type="button" data-action="attachSelection">Selection</button>
      <button type="button" data-action="attachFile">File</button>
      <button type="button" data-action="attachDiff">Git diff</button>
    </div>
    <label for="question" class="sr-only">Message Woz</label>
    <textarea id="question" rows="3" required maxlength="4000" placeholder="Ask about this project…"></textarea>
    <div class="send">
      <div class="modes" role="group" aria-label="Mode">
        <button type="button" data-mode="chat" aria-pressed="true">Chat</button>
        <button type="button" data-mode="review" aria-pressed="false">Review</button>
        <button type="button" data-mode="fix" aria-pressed="false">Fix</button>
      </div>
      <button id="send" type="submit" class="primary">Send</button>
    </div>
  </form>
</main>
<script nonce="${nonce}" src="${script}"></script>
</body></html>`;
}

module.exports = { activate };
