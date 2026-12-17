'use strict';

const path = require('path');
const express = require('express');

const apiRouter = require('./src/routes/api');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3000;

// Tiny request logger. Production should swap in morgan or similar.
app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
        const elapsed = Date.now() - started;
        console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${elapsed}ms)`);
    });
    next();
});

// MAINTENANCE MODE: the site is closed to visitors. Anyone without the access
// password gets a 503 maintenance page with a password box (JSON 503 for /api).
// The password is read from SITE_ACCESS_PASSWORD (a value, not a switch). If it
// is not set, nobody can unlock. Unlocking sets a signed HttpOnly cookie.
// To reopen the site to everyone, delete this block.
const crypto = require('crypto');
const ACCESS_PASSWORD = process.env.SITE_ACCESS_PASSWORD || '';
const ACCESS_COOKIE = 'ih_access';
const accessToken = () => crypto.createHmac('sha256', ACCESS_PASSWORD || 'unset')
    .update('ee-invoice-history-access').digest('hex');
const safeEq = (a, b) => {
    const x = crypto.createHash('sha256').update(String(a)).digest();
    const y = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(x, y);
};
const readCookie = (req, name) => {
    const m = (req.headers.cookie || '').split(';').map(c => c.trim())
        .find(c => c.startsWith(name + '='));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
};
const maintenancePage = (msg) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Under maintenance</title>
<style>
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:#0b1b33;color:#fff;font-family:system-ui,Segoe UI,Roboto,sans-serif;text-align:center}
main{padding:24px;max-width:480px}
h1{font-size:28px;margin:0 0 12px;color:#f5a623}
p{margin:0 0 18px;line-height:1.5;color:#c9d3e3}
form{display:flex;gap:8px;justify-content:center}
input{padding:10px 12px;border-radius:6px;border:1px solid #3a4d6b;background:#12284a;color:#fff}
button{padding:10px 16px;border-radius:6px;border:0;background:#f5a623;color:#0b1b33;font-weight:600;cursor:pointer}
.err{color:#ff8a8a}
</style></head><body><main>
<h1>Under maintenance</h1>
<p>This site is temporarily closed. Enter the access password to continue.</p>
${msg ? '<p class="err">' + msg + '</p>' : ''}
<form method="post" action="/__access">
<input type="password" name="password" placeholder="Password" autofocus required>
<button type="submit">Enter</button>
</form>
</main></body></html>`;

app.post('/__access', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
    const given = (req.body && req.body.password) || '';
    if (ACCESS_PASSWORD && safeEq(given, ACCESS_PASSWORD)) {
        res.set('Set-Cookie', `${ACCESS_COOKIE}=${accessToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
        return res.redirect(303, '/');
    }
    res.set('Cache-Control', 'no-store');
    return res.status(401).type('html').send(maintenancePage('Wrong password.'));
});

app.use((req, res, next) => {
    if (req.path === '/api/healthz') return next();
    if (ACCESS_PASSWORD && safeEq(readCookie(req, ACCESS_COOKIE), accessToken())) return next();
    res.set('Retry-After', '3600');
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    if (req.path.startsWith('/api')) {
        return res.status(503).json({ ok: false, error: 'Under maintenance' });
    }
    return res.status(503).type('html').send(maintenancePage(''));
});

app.use(express.json({ limit: '64kb' }));

// JSON API.
app.use('/api', apiRouter);

// Static frontend. Served from /public. The index.html is the SPA.
app.use(express.static(path.join(__dirname, 'public'), {
    index: 'index.html',
    extensions: ['html']
}));

// 404 fallback for unknown /api paths. Unknown non-/api paths fall through to
// index.html (handled by express.static with index:'index.html' and the
// static middleware's default behavior).
app.use('/api', (req, res) => {
    res.status(404).json({ ok: false, error: 'Not found' });
});

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`ee-invoice-history listening on http://localhost:${PORT}`);
        console.log(`  UI:        http://localhost:${PORT}/`);
        console.log(`  Health:    http://localhost:${PORT}/api/healthz`);
        console.log(`  History:   http://localhost:${PORT}/api/invoices/<bubbleId>/history`);
        console.log(`  Activity:  http://localhost:${PORT}/api/invoices/<bubbleId>/viewer-activity`);
    });
}

module.exports = app;
