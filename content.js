(function () {
    'use strict';

    // ========== IndexedDB (с защитой от гонки) ==========
    const DB_NAME = 'nxf-folders-db';
    const DB_VERSION = 1;
    let db = null;
    let saveQueue = Promise.resolve();

    function openDB() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('state')) {
                    db.createObjectStore('state');
                }
            };
            request.onsuccess = (e) => {
                db = e.target.result;
                resolve(db);
            };
            request.onerror = (e) => reject(e.target.error);
        });
    }

    function loadState() {
        return new Promise((resolve, reject) => {
            if (!db) return reject('DB not open');
            const tx = db.transaction('state', 'readonly');
            const store = tx.objectStore('state');
            const request = store.get('data');
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
        });
    }

    function saveState(data) {
        return new Promise((resolve, reject) => {
            if (!db) return reject('DB not open');
            const tx = db.transaction('state', 'readwrite');
            const store = tx.objectStore('state');
            const request = store.put(JSON.parse(JSON.stringify(data)), 'data');
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    function enqueueSave(data) {
        saveQueue = saveQueue.then(() => saveState(data)).catch(e => console.error('[NXF] Save error:', e));
        return saveQueue;
    }

    // ========== Данные ==========
    let demoData = {
        root: {
            folders: [],
            chats: []
        }
    };

    let isRendering = false;
    let containerObserver = null;
    let contextMenuEl = null;
    let menuCloseTimer = null;

    function getPinnedHeader() {
        let el = document.querySelector('._3098d02 > .f3d18f6a.a9b29780');
        if (el) return el;

        const headers = document.querySelectorAll('._3098d02 > .f3d18f6a');
        for (const h of headers) {
            if (h.textContent.trim() === 'Pinned') return h;
        }

        const container = getChatContainer();
        if (!container) return null;
        for (const el of container.querySelectorAll('*')) {
            const text = el.textContent?.trim() || '';
            if (text === 'Pinned' && (el.querySelector('svg') || el.tagName === 'DIV' || el.tagName === 'SPAN')) {
                return el;
            }
        }
        return null;
    }

    function getChatContainer() {
        return document.querySelector('._3098d02') ||
            document.querySelector('[class*="chat-list"]') ||
            document.querySelector('[class*="conversation-list"]') ||
            document.querySelector('[class*="sidebar"] [class*="list"]') ||
            null;
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function extractChatId(href) {
        if (!href || href === '#') return null;
        const match = href.match(/\/(?:a\/)?chat\/s\/([a-f0-9-]+)(?:[\?#]|$)/i);
        return match ? match[1] : href.replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 40);
    }

    // ========== Вспомогательные функции для данных ==========
    function findItemById(id, list) {
        for (const item of list) {
            if (item.id === id) return item;
            if (item.children) {
                const found = findItemById(id, item.children);
                if (found) return found;
            }
        }
        return null;
    }

    function removeItemById(id, list) {
        for (let i = 0; i < list.length; i++) {
            if (list[i].id === id) return list.splice(i, 1)[0];
            if (list[i].children) {
                const removed = removeItemById(id, list[i].children);
                if (removed) return removed;
            }
        }
        return null;
    }

    function addItemToFolder(folderId, item, list) {
        for (const el of list) {
            if (el.id === folderId) {
                if (!el.children) el.children = [];
                el.children.push(item);
                return true;
            }
            if (el.children) {
                if (addItemToFolder(folderId, item, el.children)) return true;
            }
        }
        return false;
    }

    // ========== Синхронизация видимости чатов ==========
    function syncChatVisibility() {
        const folderChatsHrefs = new Set();
        function collectHrefs(list) {
            for (const item of list) {
                if (item.type === 'chat' && item.href) {
                    folderChatsHrefs.add(item.href);
                } else if (item.children) {
                    collectHrefs(item.children);
                }
            }
        }
        collectHrefs(demoData.root.folders);

        const container = getChatContainer();
        if (!container) return;
        const allChats = container.querySelectorAll('._546d736');
        allChats.forEach(chat => {
            const href = chat.getAttribute('href') || '';
            if (folderChatsHrefs.has(href)) {
                chat.style.display = 'none';
            } else {
                chat.style.display = '';
            }
        });
    }

    // ========== Сбор данных ==========
    function collectRealPinnedChats() {
        const container = getChatContainer();
        if (!container) return;
        const pinnedHeader = getPinnedHeader();
        if (!pinnedHeader) return;

        const folderChatsHrefs = new Set();
        function collectHrefs(list) {
            for (const item of list) {
                if (item.type === 'chat' && item.href) {
                    folderChatsHrefs.add(item.href);
                } else if (item.children) {
                    collectHrefs(item.children);
                }
            }
        }
        collectHrefs(demoData.root.folders);

        demoData.root.chats = [];
        let nextEl = pinnedHeader.nextElementSibling;
        while (nextEl) {
            if (nextEl.tagName === 'A' || nextEl.querySelector('a')) {
                const link = nextEl.tagName === 'A' ? nextEl : nextEl.querySelector('a');
                const title = (link.textContent || '').trim() || 'Чат';
                const href = link.getAttribute('href') || '#';

                if (!folderChatsHrefs.has(href)) {
                    demoData.root.chats.push({
                        id: 'chat_' + extractChatId(href) || 'chat_' + Date.now(),
                        title: String(title),
                        href: String(href),
                        active: false
                    });
                }
            } else if (nextEl.textContent.trim().length > 0) {
                const link = nextEl.querySelector('a[href^="/a/chat/s/"]');
                if (link) {
                    const title = (link.textContent || '').trim() || 'Чат';
                    const href = link.getAttribute('href') || '#';
                    if (!folderChatsHrefs.has(href)) {
                        demoData.root.chats.push({
                            id: 'chat_' + extractChatId(href) || 'chat_' + Date.now(),
                            title: String(title),
                            href: String(href),
                            active: false
                        });
                    }
                } else break;
            }
            nextEl = nextEl.nextElementSibling;
        }
        demoData.root.chats = JSON.parse(JSON.stringify(demoData.root.chats));
    }

    // ========== Модальное окно ==========
    function showCreateFolderModal(onConfirm, defaultValue = '') {
        const overlay = document.createElement('div');
        overlay.className = 'nxf-modal-overlay';
        document.body.appendChild(overlay);

        const modal = document.createElement('div');
        modal.className = 'nxf-modal';
        modal.innerHTML = `
            <div class="ds-input ds-input--none ds-input--bordered ds-input--l" style="--ds-input-padding: 0 20px 0 16px;">
                <input type="text" class="ds-input__input" placeholder="Название папки" autofocus value="${escapeHtml(defaultValue)}">
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;">
                <button class="nxf-btn-cancel">Отмена</button>
                <button class="nxf-btn-create">Создать</button>
            </div>
        `;
        document.body.appendChild(modal);

        const input = modal.querySelector('.ds-input__input');
        const cancelBtn = modal.querySelector('.nxf-btn-cancel');
        const createBtn = modal.querySelector('.nxf-btn-create');

        function close() {
            modal.remove();
            overlay.remove();
            document.removeEventListener('keydown', escHandler);
        }

        function confirm() {
            const name = input.value.trim();
            if (name) {
                onConfirm(name);
                close();
            }
        }

        function escHandler(e) {
            if (e.key === 'Escape') close();
        }

        cancelBtn.addEventListener('click', close);
        overlay.addEventListener('click', close);
        createBtn.addEventListener('click', confirm);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') confirm();
        });
        document.addEventListener('keydown', escHandler);

        input.focus();
    }

    // ========== Построение DOM ==========
    function buildChatDom(chat, parentEl, isInFolder) {
        const el = document.createElement('a');
        const isActive = chat.href && chat.href !== '#' && window.location.href.includes(chat.href.replace('/a/chat/s/', '/chat/'));
        el.className = 'nxf-chat-item' + (isActive ? ' active' : '');
        el.href = chat.href || '#';
        el.innerHTML = `<span class="nxf-chat-name">${escapeHtml(chat.title)}</span>
            <button class="nxf-btn-icon nxf-btn-more" title="Действия">⋯</button>`;

        el.querySelector('.nxf-btn-more').addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            showContextMenu(chat.id, e.clientX, e.clientY, isInFolder);
        });
        parentEl.appendChild(el);
    }

    function buildFolderDom(item, parentEl, depth = 0) {
        if (item.type === 'chat' || !item.children) {
            buildChatDom(item, parentEl, true);
            return;
        }

        const folderEl = document.createElement('div');
        folderEl.className = 'nxf-folder' + (item.collapsed ? ' collapsed' : '');
        folderEl.dataset.id = item.id;

        const titleEl = document.createElement('div');
        titleEl.className = 'nxf-folder-title';
        titleEl.style.setProperty('--nxf-folder-color', item.color || '#bebebe');

        titleEl.innerHTML = `
            <span class="nxf-folder-chevron">▾</span>
            <span class="nxf-folder-name">${escapeHtml(item.title)}</span>
            <div class="nxf-folder-actions">
                <button class="nxf-btn-icon nxf-edit-color-btn" title="Цвет папки">🖌️</button>
                <button class="nxf-btn-icon nxf-add-subfolder" title="Добавить подпапку">+</button>
                <button class="nxf-btn-icon nxf-btn-more" title="Действия">⋯</button>
            </div>
        `;

        const contentEl = document.createElement('div');
        contentEl.className = 'nxf-folder-content';
        item.children.forEach(child => buildFolderDom(child, contentEl, depth + 1));

        folderEl.appendChild(titleEl);
        folderEl.appendChild(contentEl);
        parentEl.appendChild(folderEl);

        titleEl.querySelector('.nxf-folder-chevron').addEventListener('click', (e) => {
            e.stopPropagation();
            item.collapsed = !item.collapsed;
            folderEl.classList.toggle('collapsed', item.collapsed);
            saveCurrentState();
        });

        titleEl.querySelector('.nxf-add-subfolder').addEventListener('click', (e) => {
            e.stopPropagation();
            if (depth >= 3) {
                alert('Максимальная глубина вложенности — 4 папки.');
                return;
            }
            showCreateFolderModal((name) => {
                item.children.push({
                    id: Date.now().toString(),
                    title: name,
                    color: '#bebebe',
                    savedColors: [],
                    collapsed: false,
                    children: []
                });
                renderFolders();
                saveCurrentState();
            });
        });

        titleEl.querySelector('.nxf-edit-color-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            const colorInput = document.createElement('input');
            colorInput.type = 'color';
            colorInput.value = item.color || '#bebebe';
            colorInput.style.position = 'absolute';
            colorInput.style.top = '100%';
            colorInput.style.left = '0';
            colorInput.style.zIndex = '9999';
            colorInput.style.visibility = 'hidden';
            document.body.appendChild(colorInput);
            colorInput.click();
            colorInput.addEventListener('input', () => {
                if (colorInput.value !== item.color) {
                    item.color = colorInput.value;
                    titleEl.style.setProperty('--nxf-folder-color', colorInput.value);
                    saveCurrentState();
                }
            });
            colorInput.addEventListener('blur', () => {
                colorInput.remove();
                saveCurrentState();
            });
        });

        titleEl.querySelector('.nxf-btn-more').addEventListener('click', (e) => {
            e.stopPropagation();
            showFolderContextMenu(item.id, e.clientX, e.clientY);
        });
    }

    // ========== Контекстные меню ==========
    function hideContextMenu() {
        if (contextMenuEl) {
            contextMenuEl.remove();
            contextMenuEl = null;
        }
        if (menuCloseTimer) {
            clearTimeout(menuCloseTimer);
            menuCloseTimer = null;
        }
        window.removeEventListener('scroll', hideContextMenu);
    }

    function showContextMenu(chatId, x, y, isInFolder) {
        hideContextMenu();
        const menu = document.createElement('div');
        menu.className = 'nxf-context-menu';

        const menuWidth = 180;
        const menuHeight = 70;
        let left = x;
        let top = y;
        if (left + menuWidth > window.innerWidth) left = window.innerWidth - menuWidth - 5;
        if (top + menuHeight > window.innerHeight) top = window.innerHeight - menuHeight - 5;
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';

        menu.innerHTML = `
            <div class="nxf-context-item" data-action="move">Переместить в папку</div>
            <div class="nxf-context-item" data-action="delete">Убрать из папки</div>
        `;
        document.body.appendChild(menu);
        contextMenuEl = menu;

        menu.querySelector('[data-action="move"]').addEventListener('click', (e) => {
            e.stopPropagation();
            hideContextMenu();
            showFolderPicker(chatId);
        });

        menu.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
            e.stopPropagation();
            hideContextMenu();
            const item = removeItemById(chatId, demoData.root.folders);
            if (item) {
                // Показываем оригинал обратно
                const originalChat = document.querySelector(`._546d736[href="${item.href}"]`);
                if (originalChat) {
                    originalChat.style.display = '';
                }
                demoData.root.chats.push(item);
                renderFolders();
                saveCurrentState();
            }
        });

        menu.addEventListener('click', (e) => e.stopPropagation());
        window.addEventListener('scroll', hideContextMenu, { once: true });

        menuCloseTimer = setTimeout(() => {
            document.addEventListener('click', function handler(e) {
                if (contextMenuEl && !contextMenuEl.contains(e.target)) {
                    hideContextMenu();
                }
                document.removeEventListener('click', handler);
            });
        }, 50);
    }

    function showFolderContextMenu(folderId, x, y) {
        hideContextMenu();
        const menu = document.createElement('div');
        menu.className = 'nxf-context-menu';
        const menuWidth = 180;
        const menuHeight = 105;
        let left = x;
        let top = y;
        if (left + menuWidth > window.innerWidth) left = window.innerWidth - menuWidth - 5;
        if (top + menuHeight > window.innerHeight) top = window.innerHeight - menuHeight - 5;
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';

        menu.innerHTML = `
            <div class="nxf-context-item" data-action="rename">Переименовать</div>
            <div class="nxf-context-item" data-action="addChats">Добавить чат</div>
            <div class="nxf-context-item" data-action="delete">Удалить папку</div>
        `;
        document.body.appendChild(menu);
        contextMenuEl = menu;

        menu.querySelector('[data-action="rename"]').addEventListener('click', (e) => {
            e.stopPropagation();
            hideContextMenu();
            const folder = findItemById(folderId, demoData.root.folders);
            if (folder) {
                showCreateFolderModal((newName) => {
                    folder.title = newName;
                    renderFolders();
                    saveCurrentState();
                }, folder.title);
            }
        });

        menu.querySelector('[data-action="addChats"]').addEventListener('click', (e) => {
            e.stopPropagation();
            hideContextMenu();
            showAddChatsModal(folderId);
        });

        menu.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
            e.stopPropagation();
            hideContextMenu();
            if (confirm('Удалить папку и все её содержимое?')) {
                // При удалении папки показываем все чаты обратно
                const folder = findItemById(folderId, demoData.root.folders);
                if (folder) {
                    function showAllChats(list) {
                        for (const item of list) {
                            if (item.type === 'chat' && item.href) {
                                const originalChat = document.querySelector(`._546d736[href="${item.href}"]`);
                                if (originalChat) originalChat.style.display = '';
                            } else if (item.children) {
                                showAllChats(item.children);
                            }
                        }
                    }
                    showAllChats(folder.children || []);
                }
                removeItemById(folderId, demoData.root.folders);
                renderFolders();
                saveCurrentState();
            }
        });

        menu.addEventListener('click', (e) => e.stopPropagation());
        window.addEventListener('scroll', hideContextMenu, { once: true });

        menuCloseTimer = setTimeout(() => {
            document.addEventListener('click', function handler(e) {
                if (contextMenuEl && !contextMenuEl.contains(e.target)) {
                    hideContextMenu();
                }
                document.removeEventListener('click', handler);
            });
        }, 50);
    }

    function showAddChatsModal(folderId) {
        const container = getChatContainer();
        if (!container) return;

        const chatElements = container.querySelectorAll('._546d736');
        const chats = [];
        chatElements.forEach(el => {
            if (el.style.display === 'none') return;
            const href = el.getAttribute('href') || '';
            const titleEl = el.querySelector('.c08e6e93');
            const title = titleEl ? titleEl.textContent.trim() : (el.textContent.trim() || 'Без названия');
            if (href && href !== '#') {
                chats.push({
                    element: el,
                    title: String(title),
                    href: String(href)
                });
            }
        });

        if (chats.length === 0) {
            alert('Нет доступных чатов для добавления.');
            return;
        }

        const overlay = document.createElement('div');
        overlay.className = 'nxf-modal-overlay';
        document.body.appendChild(overlay);

        const modal = document.createElement('div');
        modal.className = 'nxf-modal';
        modal.style.maxHeight = '400px';
        modal.style.overflowY = 'auto';
        modal.innerHTML = `
            <div class="nxf-picker-title">Выберите чаты для добавления</div>
            <div id="nxf-chats-checkboxes"></div>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">
                <button class="nxf-btn-cancel">Отмена</button>
                <button class="nxf-btn-create">Добавить</button>
            </div>
        `;
        document.body.appendChild(modal);

        const checkboxesContainer = modal.querySelector('#nxf-chats-checkboxes');
        chats.forEach((chat, index) => {
            const label = document.createElement('label');
            label.style.display = 'flex';
            label.style.alignItems = 'center';
            label.style.gap = '8px';
            label.style.padding = '4px 0';
            label.style.color = 'var(--nxf-text-primary)';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = index;
            label.appendChild(checkbox);
            label.appendChild(document.createTextNode(chat.title));
            checkboxesContainer.appendChild(label);
        });

        function close() {
            modal.remove();
            overlay.remove();
            document.removeEventListener('keydown', escHandler);
        }

        function confirm() {
            const checked = modal.querySelectorAll('input[type="checkbox"]:checked');
            if (checked.length === 0) {
                alert('Выберите хотя бы один чат.');
                return;
            }
            const folder = findItemById(folderId, demoData.root.folders);
            if (!folder) {
                close();
                return;
            }
            if (!folder.children) folder.children = [];

            checked.forEach(cb => {
                const chat = chats[parseInt(cb.value)];
                const href = chat.href;

                folder.children.push({
                    type: 'chat',
                    id: 'chat_' + extractChatId(href) || 'chat_' + Date.now(),
                    title: chat.title,
                    href: href,
                    active: false
                });

                chat.element.style.display = 'none';
            });

            renderFolders();
            saveCurrentState();
            close();
        }

        function escHandler(e) {
            if (e.key === 'Escape') close();
        }

        modal.querySelector('.nxf-btn-cancel').addEventListener('click', close);
        overlay.addEventListener('click', close);
        modal.querySelector('.nxf-btn-create').addEventListener('click', confirm);
        document.addEventListener('keydown', escHandler);
    }
    
    function showFolderPicker(chatId) {
        const picker = document.createElement('div');
        picker.className = 'nxf-folder-picker';
        picker.innerHTML = '<div class="nxf-picker-title">Выберите папку</div>';
        const list = document.createElement('div');
        list.className = 'nxf-picker-list';

        const rootOption = document.createElement('div');
        rootOption.className = 'nxf-picker-item';
        rootOption.textContent = '📁 Корень (без папки)';
        rootOption.addEventListener('click', () => {
            let item = removeItemById(chatId, demoData.root.folders);
            if (!item) {
                const idx = demoData.root.chats.findIndex(c => c.id === chatId);
                if (idx !== -1) item = demoData.root.chats.splice(idx, 1)[0];
            }
            if (item) demoData.root.chats.push(item);
            renderFolders();
            saveCurrentState();
            picker.remove();
        });
        list.appendChild(rootOption);

        function addFolderOptions(folders, indent = '') {
            folders.forEach(f => {
                if (!f.children) f.children = [];
                const option = document.createElement('div');
                option.className = 'nxf-picker-item';
                option.textContent = indent + '📁 ' + f.title;
                option.addEventListener('click', () => {
                    let item = removeItemById(chatId, demoData.root.folders);
                    if (!item) {
                        const idx = demoData.root.chats.findIndex(c => c.id === chatId);
                        if (idx !== -1) item = demoData.root.chats.splice(idx, 1)[0];
                    }
                    if (item) addItemToFolder(f.id, item, demoData.root.folders);
                    renderFolders();
                    saveCurrentState();
                    picker.remove();
                });
                list.appendChild(option);
                if (f.children.length > 0) addFolderOptions(f.children, indent + '  ');
            });
        }
        addFolderOptions(demoData.root.folders);
        picker.appendChild(list);
        document.body.appendChild(picker);

        picker.addEventListener('click', (e) => e.stopPropagation());
        document.addEventListener('click', () => picker.remove(), { once: true });
    }

    function saveCurrentState() {
        enqueueSave(demoData);
    }

    async function renderFolders() {
        if (isRendering) return;
        isRendering = true;
        try {
            const container = getChatContainer();
            if (!container) {
                const ourBlock = document.getElementById('nxf-folders-container');
                if (ourBlock) ourBlock.remove();
                return;
            }

            let rootContainer = document.getElementById('nxf-folders-container');
            const isNew = !rootContainer;
            if (isNew) {
                rootContainer = document.createElement('div');
                rootContainer.id = 'nxf-folders-container';
            }

            rootContainer.innerHTML = '';

            const foldersHeader = document.createElement('div');
            foldersHeader.className = 'nxf-root-header';
            foldersHeader.innerHTML = `
                <span class="nxf-header-title">Папки</span>
                <button class="nxf-btn-icon nxf-add-root-folder" title="Добавить папку">+</button>
                <button class="nxf-btn-icon" id="nxf-toggle-tree" title="Свернуть">
                    <span class="nxf-header-chevron">▾</span>
                </button>
            `;

            const treeContainer = document.createElement('div');
            treeContainer.id = 'nxf-folder-tree';
            demoData.root.folders.forEach(folder => buildFolderDom(folder, treeContainer, 0));

            let isFoldersVisible = true;
            const foldersTitleSpan = foldersHeader.querySelector('.nxf-header-title');

            function updateFoldersTitle() {
                foldersTitleSpan.textContent = isFoldersVisible ? 'Папки' : `Папки ${demoData.root.folders.length}`;
            }

            foldersHeader.querySelector('#nxf-toggle-tree').addEventListener('click', (e) => {
                e.stopPropagation();
                isFoldersVisible = !isFoldersVisible;
                treeContainer.style.display = isFoldersVisible ? '' : 'none';
                foldersHeader.classList.toggle('collapsed', !isFoldersVisible);
                updateFoldersTitle();
            });

            foldersHeader.querySelector('.nxf-add-root-folder').addEventListener('click', (e) => {
                e.stopPropagation();
                showCreateFolderModal((name) => {
                    demoData.root.folders.push({
                        id: Date.now().toString(),
                        title: name,
                        color: '#bebebe',
                        savedColors: [],
                        collapsed: false,
                        children: []
                    });
                    renderFolders();
                    saveCurrentState();
                });
            });

            rootContainer.appendChild(foldersHeader);
            rootContainer.appendChild(treeContainer);

            if (isNew) {
                container.insertBefore(rootContainer, container.firstChild);
            } else {
                ensureFoldersOnTop();
            }

            syncChatVisibility();

        } catch (err) {
            console.error('[NXF] Render error:', err);
        } finally {
            isRendering = false;
        }
    }

    function waitForContainerAndRender() {
        if (getChatContainer()) {
            renderFolders();
        } else {
            setTimeout(waitForContainerAndRender, 200);
        }
    }

    function ensureFoldersOnTop() {
        const container = getChatContainer();
        const foldersBlock = document.getElementById('nxf-folders-container');
        if (container && foldersBlock && container.firstChild !== foldersBlock) {
            container.insertBefore(foldersBlock, container.firstChild);
        }
        syncChatVisibility();
    }

    function startObserving() {
        if (containerObserver) containerObserver.disconnect();
        containerObserver = new MutationObserver(() => {
            const ourBlock = document.getElementById('nxf-folders-container');
            if (!ourBlock) {
                renderFolders();
            } else {
                ensureFoldersOnTop();
            }
        });
        containerObserver.observe(document.body, { childList: true, subtree: true });
    }

    async function init() {
        await openDB();
        const saved = await loadState();
        if (saved) {
            demoData = JSON.parse(JSON.stringify(saved));
        } else {
            collectRealPinnedChats();
            saveCurrentState();
        }
        waitForContainerAndRender();
        startObserving();

        window.addEventListener('popstate', () => {
            setTimeout(() => renderFolders(), 100);
        });
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        init();
    } else {
        window.addEventListener('DOMContentLoaded', init);
    }
})();













/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
////////// Кнопка RIP 31.05.26 22:17 - Эта поебень, при перемещении чата в папку, ломает сайт, фиксить мне лень.                                                                                           //
//        const ripBtn = document.createElement('div');                                                                                                                                                    //
//        ripBtn.className = 'nxf-reset-key';                                                                                                                                                              //
//        ripBtn.title = 'Сбросить все данные аддона (RIP)';                                                                                                                                               //
//        ripBtn.innerHTML = `<svg viewBox="0 0 160 110" xmlns="http://www.w3.org/2000/svg">                                                                                                               //
//  <!-- Тень под клавишей -->                                                                                                                                                                             //
//  <polygon points="35,100 135,100 160,75 60,75" fill="rgba(0,0,0,0.45)"/>                                                                                                                              //
//  <!-- Передняя грань -->                                                                                                                                                                                //
//  <polygon points="30,95 130,95 130,60 30,60" fill="#2a2a2a" stroke="#555" stroke-width="1.5"/>                                                                                                      //
//  <!-- Боковая грань (правая) -->                                                                                                                                                                        //
//  <polygon points="130,60 160,35 160,70 130,95" fill="#1a1a1a" stroke="#444" stroke-width="1.5"/>                                                                                                    //
//  <!-- Верхняя грань -->                                                                                                                                                                                 //
//  <polygon points="30,60 130,60 160,35 60,35" fill="url(#keyTopGrad)" stroke="#777" stroke-width="1.5"/>                                                                                               //
//  <!-- Блик на верхней грани -->                                                                                                                                                                         //
//  <polygon points="35,58 125,58 150,37 65,37" fill="rgba(255,255,255,0.06)"/>                                                                                                                          //
//  <!-- Текст RIP -->                                                                                                                                                                                     //
//  <text x="95" y="55" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" font-weight="900" fill="rgba(0,0,0,0.3)" letter-spacing="2" transform="rotate(-3 95 55)">RIP</text>          //
//  <text x="95" y="53" text-anchor="middle" font-family="Arial, sans-serif" fняont-size="28" font-weight="900" fill="#452445ff" letter-spacing="2" transform="rotate(-3 95 53)">RIP</text>              //
//  <defs>                                                                                                                                                                                                 //
//    <linearGradient id="keyTopGrad" x1="0%" y1="0%" x2="0%" y2="100%">                                                                                                                                   //
//      <stop offset="0%" stop-color="#4a4a4a"/>                                                                                                                                                         //
//      <stop offset="100%" stop-color="#2a2a2a"/>                                                                                                                                                       //
//    </linearGradient>                                                                                                                                                                                    //
//  </defs>                                                                                                                                                                                                //
//</svg>`;                                                                                                                                                                                                 //
/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
















