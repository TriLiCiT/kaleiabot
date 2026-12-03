// Weather from wttr.in
// --- HELPER FUNCTION: WEATHER ---
// Add/remove cities here to change what shows up when someone runs `!weather` with no city given
const DEFAULT_WEATHER_LOCATIONS = ['Bellevue, NE', 'Sulphur, OK', 'Seattle, WA', 'Hayden, ID', 'Stockton, CA', 'Portland, ME', 'Orlando, FL', 'Cheyenne, WY'];

const WEATHER_TIMEOUT_MS = 10 * 1000;

async function getWeather(location) {
    try {
        // %l location, %c condition icon, %t temperature, %T local time, %Z local timezone
        const format = '%l: %c %t | 🕒 %T (%Z)';
        // Give up after 10 seconds so a slow wttr.in can't leave /weather hanging forever
        const response = await fetch(`https://wttr.in/${encodeURIComponent(location)}?format=${encodeURIComponent(format)}`, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) });
        if (!response.ok) throw new Error('Weather fetch failed');
        const data = await response.text();
        return data.trim();
    } catch (error) {
        return `Could not retrieve weather for 📍 ${location}. Please check the location name or try using the zip code`;
    }
}

module.exports = { DEFAULT_WEATHER_LOCATIONS, getWeather };
