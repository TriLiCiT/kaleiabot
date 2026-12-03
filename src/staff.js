// Staff roles: who counts as staff for tickets, suggestions, and the mod log
const { PermissionFlagsBits } = require('discord.js');

// ====================================================
// 👮 STAFF ROLES
// ====================================================
// Members with any of these roles are staff. They get pinged for new support tickets, can see the mod log,
// and can use the staff-only parts of tickets and suggestions. Names must match exactly (capitals and
// symbols included). If you rename a role in Discord, update it here too.
const STAFF_ROLE_NAMES = ['{DnS}SysAdmin', '{DnS}Admin'];

// Ping the staff roles when a new support ticket comes in
const PING_STAFF_ON_NEW_TICKET = true;

// The staff Role objects that exist in this server (missing names are skipped)
function getStaffRoles(guild) {
    if (!guild) return [];
    return STAFF_ROLE_NAMES
        .map(name => guild.roles.cache.find(r => r.name === name))
        .filter(Boolean);
}

// Staff = has a staff role, or has `fallbackPermission` (Manage Messages by default), or is the owner.
// The permission fallback keeps things working if a staff role gets renamed.
function isStaff(member, fallbackPermission = PermissionFlagsBits.ManageMessages) {
    if (!member?.guild) return false;
    if (member.id === member.guild.ownerId) return true;
    if (member.permissions?.has?.(fallbackPermission)) return true;
    // A cached GuildMember has roles.cache; a raw interaction member has a plain array of role IDs
    const memberRoleIds = Array.isArray(member.roles) ? member.roles : [...(member.roles?.cache?.keys?.() || [])];
    const staffIds = new Set(getStaffRoles(member.guild).map(r => r.id));
    return memberRoleIds.some(id => staffIds.has(id));
}

// "<@&id> <@&id>" plus allowedMentions that ping exactly those roles
function staffPing(guild) {
    const roles = getStaffRoles(guild);
    return {
        text: roles.map(r => `<@&${r.id}>`).join(' '),
        allowedMentions: { parse: [], roles: roles.map(r => r.id) }
    };
}

module.exports = { PING_STAFF_ON_NEW_TICKET, STAFF_ROLE_NAMES, getStaffRoles, isStaff, staffPing };
