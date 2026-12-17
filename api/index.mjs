// Vercel entry (temporary hosting). Runs the same Express app as `npm start` / Docker,
// as one serverless function for everything under /api. The website itself is served
// as static files by Vercel (see vercel.json and deploy/vercel-build.mjs).
// Not used by Docker or local development.
import { config } from '../backend/src/config.js';
import { openDatabase } from '../backend/src/db/index.js';
import { createApp } from '../backend/src/server.js';

// Open the database once per warm instance and reuse it between requests.
// No app.listen() and no reminder timer here: serverless functions stop between requests.
let appPromise = null;
function getApp() {
    if (!appPromise) {
        appPromise = openDatabase(config)
            .then(db => createApp(db))
            .catch(err => { appPromise = null; throw err; });   // retry on the next request
    }
    return appPromise;
}

export default async function handler(req, res) {
    let app;
    try {
        app = await getApp();
    } catch (err) {
        console.error('Database connection failed:', err.message);
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ error: 'db_unavailable', message: 'The server could not reach its database. Try again in a moment.' }));
        return;
    }
    return app(req, res);
}
