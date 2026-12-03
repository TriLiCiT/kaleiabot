// Data storage: the data folder, safe JSON read/write, and userData (XP, levels, coins)
const fs = require('fs');
const path = require('path');

// --- LIGHTWEIGHT LOCAL DATABASE (userData.json) ---
// On Railway, save to the attached volume so data survives redeploys; locally, save in the project folder next to index.js
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..');
const DATA_FILE = path.join(DATA_DIR, 'userData.json');
let userData = {};

// Load existing data on startup
if (fs.existsSync(DATA_FILE)) {
    try {
        userData = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    } catch (err) {
        console.error('Error loading userData.json:', err);
        userData = {};
    }
}

// Writes JSON safely: write a temp file, then swap it in, so a crash mid-write can't corrupt the real file
function writeJsonFile(file, data) {
    try {
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, file);
    } catch (err) {
        console.error(`Error saving ${path.basename(file)}:`, err);
    }
}

// Reads a JSON file, or returns `fallback` if it's missing or broken
function readJsonFile(file, fallback) {
    try {
        if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
        console.error(`Error loading ${path.basename(file)}:`, err);
    }
    return fallback;
}

// Function to save user data
function saveData() {
    writeJsonFile(DATA_FILE, userData);
}

// Helper to initialize missing user fields
function initUser(userId) {
    const defaults = {
        xp: 0,
        level: 1,
        balance: 100, // 100 starting coins
        lastXpEarned: 0,
        lastDaily: 0,
        streak: 0,
        bestStreak: 0,
        lastWork: 0,
        lastWeekly: 0
    };

    if (!userData[userId]) {
        userData[userId] = { ...defaults };
    } else {
        // Backfill any fields missing from existing records (e.g. schema
        // changes made after the record was first created) without
        // touching values that are already set.
        userData[userId] = { ...defaults, ...userData[userId] };
    }
}

module.exports = { DATA_DIR, initUser, readJsonFile, saveData, userData, writeJsonFile };
