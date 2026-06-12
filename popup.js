// Получить данные из IndexedDB
const DB_NAME = 'nxf-folders-db';
const DB_VERSION = 1;

async function getData() {
    return new Promise((resolve) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onsuccess = (e) => {
            const db = e.target.result;
            const tx = db.transaction('state', 'readonly');
            const store = tx.objectStore('state');
            const getReq = store.get('data');
            getReq.onsuccess = () => resolve(getReq.result);
            getReq.onerror = () => resolve(null);
        };
        request.onerror = () => resolve(null);
    });
}

async function clearData() {
    return new Promise((resolve) => {
        const request = indexedDB.deleteDatabase(DB_NAME);
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
    });
}

async function updateStats() {
    const data = await getData();
    if (!data || !data.root) {
        document.getElementById('folderCount').textContent = '0';
        document.getElementById('chatCount').textContent = '0';
        return;
    }
    const folders = data.root.folders || [];
    const chats = data.root.chats || [];
    function countChatsInFolder(list) {
        let count = 0;
        for (const item of list) {
            if (item.children) count += countChatsInFolder(item.children);
            else count++;
        }
        return count;
    }
    const totalChats = chats.length + folders.reduce((sum, f) => sum + countChatsInFolder(f.children || []), 0);
    document.getElementById('folderCount').textContent = folders.length;
    document.getElementById('chatCount').textContent = totalChats;
}

updateStats();

document.getElementById('clearDataBtn').addEventListener('click', async () => {
    if (confirm('Удалить все данные о папках и чатах?')) {
        await clearData();
        updateStats();
        alert('Данные очищены. Перезагрузите страницу DeepSeek.');
    }
});

document.getElementById('exportBtn').addEventListener('click', async () => {
    const data = await getData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nxf-backup.json';
    a.click();
    URL.revokeObjectURL(url);
});

document.getElementById('importBtn').addEventListener('click', () => {
    document.getElementById('importFile').click();
});

document.getElementById('importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    try {
        const data = JSON.parse(text);
        if (!data || typeof data !== 'object' || !data.root || !Array.isArray(data.root.folders) || !Array.isArray(data.root.chats)) {
            alert('Неверный формат файла: отсутствуют root.folders или root.chats.');
            return;
        }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onsuccess = (ev) => {
            const db = ev.target.result;
            const tx = db.transaction('state', 'readwrite');
            const store = tx.objectStore('state');
            store.put(data, 'data');
            alert('Данные импортированы. Перезагрузите страницу DeepSeek.');
            updateStats();
        };
    } catch (err) {
        alert('Ошибка импорта: неверный формат файла.');
    }

    document.getElementById('resetAllBtn').addEventListener('click', async () => {
    if (!confirm('Удалить ВСЕ данные аддона? Это действие нельзя отменить.')) return;
    try {
        // Удаляем IndexedDB
        await new Promise((resolve, reject) => {
            const req = indexedDB.deleteDatabase('nxf-folders-db');
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
        // Очищаем storage расширения (на случай, если будем использовать)
        if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
            await browser.storage.local.clear();
        } else if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            await chrome.storage.local.clear();
        }
        // Удаляем возможный localStorage от аддона (обычно не используется, но на всякий)
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('nxf-folders-state');
        }
        alert('Все данные удалены. Перезагрузите страницу DeepSeek, чтобы начать заново.');
    } catch (e) {
        alert('Ошибка при очистке: ' + e.message);
    }
});
});