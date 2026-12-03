// Button roles: staff post a "role picker" message and members click buttons to give themselves roles
const { ButtonStyle, ComponentType, PermissionFlagsBits, parseEmoji } = require('discord.js');
const { client } = require('./client');
const { EPHEMERAL } = require('./utils');

// ====================================================
// 🎭 BUTTON ROLES
// ====================================================
// /roles create posts a panel with up to 5 role buttons, /roles add and /roles remove edit it (25 buttons max).
// Clicking a button toggles that role. "Single choice" panels only let you hold one of their roles at a time.
// Nothing is saved to disk: each button stores its role ID, and the footer stores the panel's mode,
// so panels keep working after restarts.
const ROLE_BUTTON_PREFIX = 'rolebtn:';
const MAX_ROLE_BUTTONS = 25; // Discord allows 5 rows of 5 buttons
const FOOTER_MULTI = 'Kaleia role picker · click a button to add or remove a role';
const FOOTER_SINGLE = 'Kaleia role picker · you can have one of these roles at a time';

// Roles with any of these permissions can never be handed out by a button, even if staff try
const DANGEROUS_PERMISSIONS = [
    PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.BanMembers, PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.ManageThreads, PermissionFlagsBits.MentionEveryone, PermissionFlagsBits.ManageNicknames,
    PermissionFlagsBits.ManageGuildExpressions, PermissionFlagsBits.ManageEvents, PermissionFlagsBits.ViewAuditLog
];

// Why this role can't go on a panel (or be handed out), or null if it's fine
function roleProblem(role, member = null) {
    if (!role) return '⚠️ I couldn\'t find that role.';
    if (role.id === role.guild.id) return '❌ @everyone can\'t be a button role.';
    if (role.managed) return `❌ **${role.name}** is managed by an integration (a bot or Server Boosts), so it can't be handed out.`;
    if (role.permissions.any(DANGEROUS_PERMISSIONS)) {
        return `❌ **${role.name}** has staff-level permissions (like Manage Messages, Kick, Ban, or Administrator), so it can't be a button role.`;
    }
    if (!role.editable) return `❌ I can't give out **${role.name}**. My role needs to be above it, and I need the **Manage Roles** permission.`;
    if (member && member.id !== role.guild.ownerId && role.position >= member.roles.highest.position) {
        return `❌ You can't add **${role.name}** because it's the same as or above your highest role.`;
    }
    return null;
}

// Reads the buttons on a panel back out: [{ roleId, label, emoji }]
function panelButtons(message) {
    const buttons = [];
    for (const row of message.components || []) {
        for (const c of row.components || []) {
            if (c.customId?.startsWith(ROLE_BUTTON_PREFIX)) {
                buttons.push({ roleId: c.customId.slice(ROLE_BUTTON_PREFIX.length), label: c.label, emoji: c.emoji || null });
            }
        }
    }
    return buttons;
}

const isSingleChoice = (message) => message.embeds?.[0]?.footer?.text === FOOTER_SINGLE;
const isPanel = (message) => message.author?.id === client.user.id && [FOOTER_MULTI, FOOTER_SINGLE].includes(message.embeds?.[0]?.footer?.text);

// Buttons -> action rows (5 per row)
function buildRows(buttons) {
    const rows = [];
    for (let i = 0; i < buttons.length; i += 5) {
        rows.push({
            type: ComponentType.ActionRow,
            components: buttons.slice(i, i + 5).map(b => ({
                type: ComponentType.Button,
                style: ButtonStyle.Secondary,
                custom_id: `${ROLE_BUTTON_PREFIX}${b.roleId}`,
                label: b.label.slice(0, 80),
                ...(b.emoji ? { emoji: b.emoji } : {})
            }))
        });
    }
    return rows;
}

// "🔥" or "<:name:123>" -> emoji object, or null if it isn't one
function toEmoji(input) {
    if (!input) return null;
    const parsed = parseEmoji(input.trim());
    if (!parsed) return null;
    if (parsed.id) return { id: parsed.id, name: parsed.name, animated: parsed.animated };
    // Plain text isn't an emoji: unicode emoji contain at least one non-letter symbol
    return /\p{Extended_Pictographic}/u.test(parsed.name) ? { name: parsed.name } : null;
}

// Finds a panel from a message link or ID (an ID is looked up in the current channel)
async function findPanel(interaction, input) {
    const link = /channels\/\d+\/(\d+)\/(\d+)/.exec(input || '');
    const channelId = link ? link[1] : interaction.channelId;
    const messageId = link ? link[2] : (input || '').trim();
    if (!/^\d{17,20}$/.test(messageId)) {
        return { error: '⚠️ Give me the panel\'s message link (right-click the panel → **Copy Message Link**), or its ID if you\'re in the same channel.' };
    }
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || channel.guildId !== interaction.guildId) return { error: '❌ I couldn\'t find that channel in this server.' };
    const message = await channel.messages?.fetch(messageId).catch(() => null);
    if (!message) return { error: '❌ I couldn\'t find that message. If you used an ID, run the command in the panel\'s channel or use the message link.' };
    if (!isPanel(message)) return { error: '❌ That message isn\'t one of my role pickers. Make one with `/roles create`.' };
    return { message };
}

const roleSubcommands = {
    async create(interaction) {
        const member = interaction.member;
        const channel = interaction.options.getChannel('channel') || interaction.channel;
        const single = interaction.options.getBoolean('single_choice') ?? false;
        const title = interaction.options.getString('title', true);
        const description = interaction.options.getString('description')?.replace(/\\n/g, '\n') || 'Click a button below to get a role. Click it again to remove it.';

        // Up to 5 roles, duplicates ignored
        const roles = [];
        for (const name of ['role', 'role2', 'role3', 'role4', 'role5']) {
            const role = interaction.options.getRole(name);
            if (role && !roles.some(r => r.id === role.id)) roles.push(role);
        }
        for (const role of roles) {
            const problem = roleProblem(interaction.guild.roles.cache.get(role.id), member);
            if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL });
        }

        const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];
        if (!channel?.isTextBased?.() || !channel.permissionsFor?.(member)?.has(needed)) {
            return interaction.reply({ content: '❌ Pick a text channel you can post in.', flags: EPHEMERAL });
        }
        if (!channel.permissionsFor(interaction.guild.members.me)?.has([...needed, PermissionFlagsBits.EmbedLinks])) {
            return interaction.reply({ content: `❌ I need **Send Messages** and **Embed Links** in <#${channel.id}>.`, flags: EPHEMERAL });
        }

        const buttons = roles.map(r => ({ roleId: r.id, label: r.name }));
        try {
            const panel = await channel.send({
                embeds: [{ color: 0x9b59b6, title: title.slice(0, 256), description: description.slice(0, 4000), footer: { text: single ? FOOTER_SINGLE : FOOTER_MULTI } }],
                components: buildRows(buttons),
                allowedMentions: { parse: [] }
            });
            return interaction.reply({ content: `✅ Role picker posted: ${panel.url}\nAdd more roles (with emoji) using \`/roles add\` and this message link.`, flags: EPHEMERAL });
        } catch (err) {
            console.error('Role panel create error:', err);
            return interaction.reply({ content: `⚠️ I couldn't post the role picker in <#${channel.id}>.`, flags: EPHEMERAL });
        }
    },

    async add(interaction) {
        const found = await findPanel(interaction, interaction.options.getString('message', true));
        if (found.error) return interaction.reply({ content: found.error, flags: EPHEMERAL });
        const role = interaction.guild.roles.cache.get(interaction.options.getRole('role', true).id);
        const problem = roleProblem(role, interaction.member);
        if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL });

        const buttons = panelButtons(found.message);
        if (buttons.some(b => b.roleId === role.id)) return interaction.reply({ content: `⚠️ **${role.name}** is already on that panel.`, flags: EPHEMERAL });
        if (buttons.length >= MAX_ROLE_BUTTONS) return interaction.reply({ content: `❌ A panel can hold ${MAX_ROLE_BUTTONS} roles at most. Make another one with \`/roles create\`.`, flags: EPHEMERAL });

        const emojiInput = interaction.options.getString('emoji');
        const emoji = toEmoji(emojiInput);
        if (emojiInput && !emoji) return interaction.reply({ content: '⚠️ That doesn\'t look like an emoji. Use a normal emoji like 🎮 or a server emoji.', flags: EPHEMERAL });

        buttons.push({ roleId: role.id, label: interaction.options.getString('label') || role.name, emoji });
        try {
            await found.message.edit({ components: buildRows(buttons) });
        } catch (err) {
            console.error('Role panel add error:', err);
            return interaction.reply({ content: '⚠️ Discord rejected that button. If you used a server emoji, make sure it\'s from a server I\'m in.', flags: EPHEMERAL });
        }
        return interaction.reply({ content: `✅ Added **${role.name}** to the panel: ${found.message.url}`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
    },

    async remove(interaction) {
        const found = await findPanel(interaction, interaction.options.getString('message', true));
        if (found.error) return interaction.reply({ content: found.error, flags: EPHEMERAL });
        const roleId = interaction.options.getRole('role', true).id;
        const buttons = panelButtons(found.message);
        if (!buttons.some(b => b.roleId === roleId)) return interaction.reply({ content: '⚠️ That role isn\'t on that panel.', flags: EPHEMERAL });

        await found.message.edit({ components: buildRows(buttons.filter(b => b.roleId !== roleId)) });
        return interaction.reply({ content: `🗑️ Removed <@&${roleId}> from the panel. Members who already have it keep it.`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
    }
};

// A member clicked a role button
async function handleRoleButton(interaction) {
    if (!interaction.guild) return;
    const roleId = interaction.customId.slice(ROLE_BUTTON_PREFIX.length);
    const role = interaction.guild.roles.cache.get(roleId);
    // Checked again on every click, in case the role's permissions or position changed after the panel was made
    const problem = roleProblem(role);
    if (problem) {
        return interaction.reply({ content: role ? '⚠️ That role can\'t be handed out right now. Let a staff member know.' : '⚠️ That role doesn\'t exist anymore.', flags: EPHEMERAL });
    }

    const member = await interaction.guild.members.fetch(interaction.user.id);
    try {
        if (member.roles.cache.has(roleId)) {
            await member.roles.remove(roleId, 'Role picker');
            return interaction.reply({ content: `➖ Removed <@&${roleId}>.`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
        }

        // Single-choice panels: drop the other roles from this panel first
        let swapped = [];
        if (isSingleChoice(interaction.message)) {
            swapped = panelButtons(interaction.message).map(b => b.roleId).filter(id => id !== roleId && member.roles.cache.has(id));
            if (swapped.length) await member.roles.remove(swapped, 'Role picker (single choice)');
        }
        await member.roles.add(roleId, 'Role picker');
        const note = swapped.length ? ` (swapped out ${swapped.map(id => `<@&${id}>`).join(', ')})` : '';
        return interaction.reply({ content: `✅ Gave you <@&${roleId}>${note}.`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
    } catch (err) {
        console.error('Role button error:', err);
        return interaction.reply({ content: '⚠️ I couldn\'t change your roles. My role might be below that one now.', flags: EPHEMERAL });
    }
}

module.exports = { ROLE_BUTTON_PREFIX, handleRoleButton, roleSubcommands, toEmoji, roleProblem };
