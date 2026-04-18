const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const db = new sqlite3.Database('./lunar_keys.db');

db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS lunar_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key_code TEXT UNIQUE NOT NULL,
        hwid TEXT DEFAULT NULL,
        days INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        status TEXT DEFAULT 'active'
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS lunar_blacklist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hwid TEXT UNIQUE NOT NULL,
        reason TEXT,
        banned_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT
    )`);
});

function generateKey() {
    const numbers = Math.floor(1000 + Math.random() * 9000);
    const randomLetters = crypto.randomBytes(8).toString('hex').toUpperCase();
    return `LUNAR-${numbers}-${randomLetters}`;
}

app.post('/api/generate', (req, res) => {
    const days = parseInt(req.body.days) || 30;
    const count = parseInt(req.body.count) || 1;
    const keys = [];
    let completed = 0;
    
    for (let i = 0; i < count; i++) {
        const key = generateKey();
        const expires = new Date();
        expires.setDate(expires.getDate() + days);
        
        db.run(`INSERT INTO lunar_keys (key_code, days, expires_at) VALUES (?, ?, ?)`, 
            [key, days, expires.toISOString()], (err) => {
            if (!err) keys.push(key);
            completed++;
            if (completed === count) {
                res.json({ success: true, keys, days, count });
            }
        });
    }
});

app.post('/api/verify', (req, res) => {
    const { key, hwid } = req.body;
    
    if (!key || !hwid) {
        return res.json({ success: false, error: 'Missing key or HWID' });
    }
    
    db.get(`SELECT id FROM lunar_blacklist WHERE hwid = ?`, [hwid], (err, blacklisted) => {
        if (blacklisted) {
            return res.json({ success: false, error: 'HWID BANNED' });
        }
        
        db.get(`SELECT * FROM lunar_keys WHERE key_code = ?`, [key], (err, row) => {
            if (!row) {
                return res.json({ success: false, error: 'Invalid key' });
            }
            
            if (row.status === 'used') {
                return res.json({ success: false, error: 'Key already used' });
            }
            
            const expires = new Date(row.expires_at);
            const now = new Date();
            
            if (expires < now) {
                return res.json({ success: false, error: 'Key expired' });
            }
            
            db.run(`UPDATE lunar_keys SET hwid = ?, status = 'used' WHERE key_code = ?`, [hwid, key]);
            
            res.json({ 
                success: true, 
                expires: row.expires_at,
                days: row.days,
                message: 'License activated successfully'
            });
        });
    });
});

app.get('/api/check', (req, res) => {
    const { hwid } = req.query;
    
    if (!hwid) {
        return res.json({ success: false, error: 'Missing HWID' });
    }
    
    db.get(`SELECT * FROM lunar_keys WHERE hwid = ? AND status = 'used'`, [hwid], (err, row) => {
        if (!row) {
            return res.json({ success: false, error: 'No active license found' });
        }
        
        const expires = new Date(row.expires_at);
        const now = new Date();
        
        if (expires < now) {
            return res.json({ success: false, error: 'License expired' });
        }
        
        res.json({ 
            success: true, 
            expires: row.expires_at,
            key: row.key_code,
            days_left: Math.ceil((expires - now) / (1000 * 60 * 60 * 24))
        });
    });
});

app.post('/api/blacklist', (req, res) => {
    const { hwid, reason } = req.body;
    
    db.run(`INSERT INTO lunar_blacklist (hwid, reason) VALUES (?, ?)`, [hwid, reason || 'Violation'], (err) => {
        if (err) {
            res.json({ success: false, error: 'HWID already blacklisted' });
        } else {
            res.json({ success: true, message: 'HWID blacklisted' });
        }
    });
});

app.get('/api/stats', (req, res) => {
    db.get(`SELECT COUNT(*) as total_keys FROM lunar_keys`, [], (err, total) => {
        db.get(`SELECT COUNT(*) as used_keys FROM lunar_keys WHERE status = 'used'`, [], (err, used) => {
            db.get(`SELECT COUNT(*) as active_keys FROM lunar_keys WHERE status = 'active' AND expires_at > datetime('now')`, [], (err, active) => {
                db.get(`SELECT COUNT(*) as banned FROM lunar_blacklist`, [], (err, banned) => {
                    res.json({
                        success: true,
                        stats: {
                            total_keys: total.total_keys,
                            used_keys: used.used_keys,
                            active_keys: active.active_keys,
                            banned_hwid: banned.banned
                        }
                    });
                });
            });
        });
    });
});

app.post('/api/dialog', (req, res) => {
    const { enabled, header, text, button_text, button_url } = req.body;
    
    db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, ['dialog_enabled', enabled ? '1' : '0']);
    db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, ['dialog_header', header || 'MAINTENANCE MOD']);
    db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, ['dialog_text', text || 'This version has been expired. Please update to continue.']);
    db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, ['dialog_button_text', button_text || 'UPDATE NOW']);
    db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, ['dialog_button_url', button_url || 'https://t.me/your_channel']);
    
    res.json({ success: true });
});

app.get('/api/dialog', (req, res) => {
    db.get(`SELECT value FROM settings WHERE key = 'dialog_enabled'`, [], (err, enabled) => {
        db.get(`SELECT value FROM settings WHERE key = 'dialog_header'`, [], (err, header) => {
            db.get(`SELECT value FROM settings WHERE key = 'dialog_text'`, [], (err, text) => {
                db.get(`SELECT value FROM settings WHERE key = 'dialog_button_text'`, [], (err, button_text) => {
                    db.get(`SELECT value FROM settings WHERE key = 'dialog_button_url'`, [], (err, button_url) => {
                        res.json({
                            success: true,
                            enabled: enabled?.value === '1',
                            header: header?.value || "MAINTENANCE MOD",
                            text: text?.value || "This version has been expired. Please update to continue.",
                            button_text: button_text?.value || "UPDATE NOW",
                            button_url: button_url?.value || "https://t.me/your_channel"
                        });
                    });
                });
            });
        });
    });
});

app.get('/', (req, res) => {
    res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=yes">
    <title>LUNAR OFC DASHBOARD</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #0f0c29, #302b63, #24243e);
            min-height: 100vh;
            padding: 20px;
        }
        
        .container {
            max-width: 1200px;
            margin: 0 auto;
        }
        
        .header {
            text-align: center;
            padding: 40px 20px;
            background: rgba(255,255,255,0.05);
            border-radius: 40px;
            margin-bottom: 30px;
            backdrop-filter: blur(10px);
            border: 1px solid rgba(255,255,255,0.1);
        }
        
        .header h1 {
            font-size: 48px;
            background: linear-gradient(135deg, #a855f7, #d946ef);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            letter-spacing: 2px;
        }
        
        .header p {
            color: #a1a1aa;
            margin-top: 10px;
        }
        
        .stats {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }
        
        .stat-card {
            background: rgba(255,255,255,0.05);
            backdrop-filter: blur(10px);
            border-radius: 24px;
            padding: 20px;
            text-align: center;
            border: 1px solid rgba(255,255,255,0.1);
        }
        
        .stat-card h3 {
            color: #a1a1aa;
            font-size: 14px;
            margin-bottom: 10px;
        }
        
        .stat-card .value {
            font-size: 36px;
            font-weight: bold;
            background: linear-gradient(135deg, #a855f7, #d946ef);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }
        
        .card {
            background: rgba(255,255,255,0.05);
            backdrop-filter: blur(10px);
            border-radius: 24px;
            padding: 24px;
            margin-bottom: 24px;
            border: 1px solid rgba(255,255,255,0.1);
        }
        
        .card h2 {
            color: white;
            font-size: 20px;
            margin-bottom: 20px;
            display: flex;
            align-items: center;
            gap: 10px;
        }
        
        .input-group {
            margin-bottom: 16px;
        }
        
        label {
            display: block;
            color: #a1a1aa;
            font-size: 12px;
            margin-bottom: 6px;
            text-transform: uppercase;
            letter-spacing: 1px;
        }
        
        input, select {
            width: 100%;
            padding: 12px 16px;
            background: rgba(0,0,0,0.4);
            border: 1px solid rgba(255,255,255,0.1);
            border-radius: 12px;
            color: white;
            font-size: 14px;
            outline: none;
        }
        
        input:focus {
            border-color: #a855f7;
        }
        
        button {
            background: linear-gradient(135deg, #a855f7, #d946ef);
            border: none;
            padding: 12px 24px;
            border-radius: 30px;
            color: white;
            font-weight: 600;
            cursor: pointer;
            width: 100%;
        }
        
        button:active {
            transform: scale(0.98);
        }
        
        .key-list {
            margin-top: 16px;
        }
        
        .key-item {
            background: rgba(0,0,0,0.3);
            padding: 12px;
            border-radius: 12px;
            margin-bottom: 8px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 8px;
        }
        
        .key-code {
            font-family: monospace;
            color: #a855f7;
            font-size: 12px;
            word-break: break-all;
        }
        
        .copy-btn {
            width: auto;
            padding: 6px 12px;
            font-size: 11px;
        }
        
        .toast {
            position: fixed;
            bottom: 30px;
            left: 50%;
            transform: translateX(-50%);
            background: #a855f7;
            color: white;
            padding: 12px 24px;
            border-radius: 40px;
            font-size: 14px;
            opacity: 0;
            transition: opacity 0.3s;
            pointer-events: none;
        }
        
        .toast.show { opacity: 1; }
        
        .grid-2 {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(350px, 1fr));
            gap: 24px;
        }
        
        @media (max-width: 768px) {
            .header h1 { font-size: 32px; }
            .grid-2 { grid-template-columns: 1fr; }
        }
        
        .success-msg {
            color: #10b981;
            background: rgba(16,185,129,0.1);
            padding: 12px;
            border-radius: 12px;
        }
        
        .error-msg {
            color: #ef4444;
            background: rgba(239,68,68,0.1);
            padding: 12px;
            border-radius: 12px;
        }
        
        .checkbox-label {
            display: flex;
            align-items: center;
            gap: 10px;
            cursor: pointer;
        }
        
        .checkbox-label input {
            width: 20px;
            height: 20px;
            margin: 0;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>🌙 LUNAR OFC DASHBOARD</h1>
            <p>Zaru's Key Management System | Format: LUNAR-XXXX-RANDOM</p>
        </div>
        
        <div class="stats" id="stats">
            <div class="stat-card"><h3>Total Keys</h3><div class="value" id="totalKeys">-</div></div>
            <div class="stat-card"><h3>Used Keys</h3><div class="value" id="usedKeys">-</div></div>
            <div class="stat-card"><h3>Active Keys</h3><div class="value" id="activeKeys">-</div></div>
            <div class="stat-card"><h3>Banned HWID</h3><div class="value" id="bannedHwid">-</div></div>
        </div>
        
        <div class="grid-2">
            <div class="card">
                <h2>✨ GENERATE KEYS</h2>
                <div class="input-group">
                    <label>Days Valid</label>
                    <input type="number" id="days" value="30">
                </div>
                <div class="input-group">
                    <label>Number of Keys</label>
                    <input type="number" id="count" value="1" min="1" max="10">
                </div>
                <button onclick="generateKeys()">🎲 Generate Keys</button>
                <div id="generateResult" class="key-list"></div>
            </div>
            
            <div class="card">
                <h2>🔑 VERIFY KEY</h2>
                <div class="input-group">
                    <label>License Key</label>
                    <input type="text" id="verifyKey" placeholder="LUNAR-XXXX-XXXXXXXX">
                </div>
                <div class="input-group">
                    <label>HWID</label>
                    <input type="text" id="hwid" placeholder="Hardware ID">
                </div>
                <button onclick="verifyKey()">✅ Verify & Activate</button>
                <div id="verifyResult" style="margin-top:16px;"></div>
            </div>
            
            <div class="card">
                <h2>🔍 CHECK LICENSE</h2>
                <div class="input-group">
                    <label>HWID</label>
                    <input type="text" id="checkHwid" placeholder="Hardware ID">
                </div>
                <button onclick="checkLicense()">🔍 Check Status</button>
                <div id="checkResult" style="margin-top:16px;"></div>
            </div>
            
            <div class="card">
                <h2>⚠️ BLACKLIST HWID</h2>
                <div class="input-group">
                    <label>HWID to Ban</label>
                    <input type="text" id="banHwid" placeholder="Hardware ID">
                </div>
                <div class="input-group">
                    <label>Reason</label>
                    <input type="text" id="banReason" placeholder="Violation reason">
                </div>
                <button onclick="blacklistHwid()">🚫 Ban HWID</button>
                <div id="banResult" style="margin-top:16px;"></div>
            </div>
            
            <div class="card">
                <h2>⚠️ DIALOG CONTROL</h2>
                <div class="input-group">
                    <label class="checkbox-label">
                        <input type="checkbox" id="dialogEnabled" onchange="updateDialog()">
                        Enable Dialog (Show maintenance/expired message)
                    </label>
                </div>
                <div class="input-group">
                    <label>Header Title</label>
                    <input type="text" id="dialogHeader" value="MAINTENANCE MOD">
                </div>
                <div class="input-group">
                    <label>Message Text</label>
                    <input type="text" id="dialogText" value="This version has been expired. Please update to continue.">
                </div>
                <div class="input-group">
                    <label>Button Text</label>
                    <input type="text" id="dialogButtonText" value="UPDATE NOW">
                </div>
                <div class="input-group">
                    <label>Button URL</label>
                    <input type="text" id="dialogButtonUrl" value="https://t.me/your_channel">
                </div>
                <button onclick="updateDialog()">💾 APPLY DIALOG SETTINGS</button>
                <div id="dialogResult" style="margin-top:16px;"></div>
            </div>
        </div>
    </div>
    
    <div id="toast" class="toast">📋 Copied!</div>
    
    <script>
        async function loadStats() {
            const res = await fetch('/api/stats');
            const data = await res.json();
            if (data.success) {
                document.getElementById('totalKeys').innerText = data.stats.total_keys;
                document.getElementById('usedKeys').innerText = data.stats.used_keys;
                document.getElementById('activeKeys').innerText = data.stats.active_keys;
                document.getElementById('bannedHwid').innerText = data.stats.banned_hwid;
            }
        }
        
        async function loadDialogSettings() {
            const res = await fetch('/api/dialog');
            const data = await res.json();
            if (data.success) {
                document.getElementById('dialogEnabled').checked = data.enabled;
                document.getElementById('dialogHeader').value = data.header;
                document.getElementById('dialogText').value = data.text;
                document.getElementById('dialogButtonText').value = data.button_text;
                document.getElementById('dialogButtonUrl').value = data.button_url;
            }
        }
        
        async function generateKeys() {
            const days = document.getElementById('days').value;
            const count = document.getElementById('count').value;
            
            const res = await fetch('/api/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ days, count })
            });
            const data = await res.json();
            
            if (data.success) {
                let html = '<div style="margin-top:16px;"><strong>✨ Generated Keys:</strong></div>';
                data.keys.forEach(key => {
                    html += \`
                        <div class="key-item">
                            <span class="key-code">\${key}</span>
                            <button class="copy-btn" onclick="copyToClipboard('\${key}')">Copy</button>
                        </div>
                    \`;
                });
                html += \`<p style="margin-top:12px; font-size:12px; color:#a855f7;">✅ Valid for \${data.days} days</p>\`;
                document.getElementById('generateResult').innerHTML = html;
                loadStats();
            }
        }
        
        async function verifyKey() {
            const key = document.getElementById('verifyKey').value;
            const hwid = document.getElementById('hwid').value;
            
            if (!key || !hwid) {
                document.getElementById('verifyResult').innerHTML = '<div class="error-msg">❌ Please enter both Key and HWID</div>';
                return;
            }
            
            const res = await fetch('/api/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key, hwid })
            });
            const data = await res.json();
            
            if (data.success) {
                document.getElementById('verifyResult').innerHTML = \`<div class="success-msg">✅ \${data.message}<br>📅 Expires: \${new Date(data.expires).toLocaleDateString()}<br>📆 Days: \${data.days}</div>\`;
                loadStats();
            } else {
                document.getElementById('verifyResult').innerHTML = \`<div class="error-msg">❌ \${data.error}</div>\`;
            }
        }
        
        async function checkLicense() {
            const hwid = document.getElementById('checkHwid').value;
            
            if (!hwid) {
                document.getElementById('checkResult').innerHTML = '<div class="error-msg">❌ Please enter HWID</div>';
                return;
            }
            
            const res = await fetch(\`/api/check?hwid=\${encodeURIComponent(hwid)}\`);
            const data = await res.json();
            
            if (data.success) {
                document.getElementById('checkResult').innerHTML = \`<div class="success-msg">✅ Active License<br>📅 Expires: \${new Date(data.expires).toLocaleDateString()}<br>📆 Days Left: \${data.days_left}<br>🔑 Key: \${data.key}</div>\`;
            } else {
                document.getElementById('checkResult').innerHTML = \`<div class="error-msg">❌ \${data.error}</div>\`;
            }
        }
        
        async function blacklistHwid() {
            const hwid = document.getElementById('banHwid').value;
            const reason = document.getElementById('banReason').value;
            
            if (!hwid) {
                document.getElementById('banResult').innerHTML = '<div class="error-msg">❌ Please enter HWID to ban</div>';
                return;
            }
            
            const res = await fetch('/api/blacklist', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hwid, reason })
            });
            const data = await res.json();
            
            if (data.success) {
                document.getElementById('banResult').innerHTML = '<div class="success-msg">✅ HWID banned successfully</div>';
                loadStats();
            } else {
                document.getElementById('banResult').innerHTML = \`<div class="error-msg">❌ \${data.error}</div>\`;
            }
        }
        
        async function updateDialog() {
            const data = {
                enabled: document.getElementById('dialogEnabled').checked,
                header: document.getElementById('dialogHeader').value,
                text: document.getElementById('dialogText').value,
                button_text: document.getElementById('dialogButtonText').value,
                button_url: document.getElementById('dialogButtonUrl').value
            };
            
            const res = await fetch('/api/dialog', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            const result = await res.json();
            
            if (result.success) {
                document.getElementById('dialogResult').innerHTML = '<div class="success-msg">✅ Dialog settings updated!</div>';
                setTimeout(() => {
                    document.getElementById('dialogResult').innerHTML = '';
                }, 3000);
            }
        }
        
        function copyToClipboard(text) {
            navigator.clipboard.writeText(text);
            const toast = document.getElementById('toast');
            toast.classList.add('show');
            setTimeout(() => toast.classList.remove('show'), 1500);
        }
        
        loadStats();
        loadDialogSettings();
        setInterval(loadStats, 30000);
    </script>
</body>
</html>
    `);
});

app.listen(PORT, () => {
    console.log(`🌙 LUNAR OFC DASHBOARD running on port ${PORT}`);
});